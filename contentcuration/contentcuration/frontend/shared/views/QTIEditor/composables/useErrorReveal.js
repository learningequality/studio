import { computed, inject, onBeforeUnmount, provide, ref, watch } from 'vue';
import { BaseType, SENTINEL_MARKER } from '../constants';
import { parseXML } from '../serialization/xml';
import { hasRichTextContent } from 'shared/views/TipTapEditor/TipTapEditor/utils/comparisonKey';

const ERROR_REVEAL = Symbol('errorReveal');

// A path names a part of a question, such as `['answers', choiceId]`. JSON keeps its parts
// apart, whatever characters the ids hold.
const keyOf = path => JSON.stringify(path);

// A build fills what the schema needs and the question lacks with placeholders, which are not
// content.
function hasContent(bodyXml) {
  if (!bodyXml) return false;
  const body = parseXML(bodyXml).documentElement;
  body.querySelectorAll(`[${SENTINEL_MARKER}]`).forEach(node => node.remove());
  return hasRichTextContent(new XMLSerializer().serializeToString(body));
}

// Typed answers, such as text entry's, live in the response declarations. Other declarations
// hold only identifiers of parts in the body.
const TYPED_BASE_TYPES = [BaseType.STRING, BaseType.INTEGER, BaseType.FLOAT];

function hasTypedAnswer(responseDeclarations = []) {
  return responseDeclarations.some(declarationXml => {
    const declaration = parseXML(declarationXml).documentElement;
    if (!TYPED_BASE_TYPES.includes(declaration.getAttribute('base-type'))) return false;
    const values = [...declaration.querySelectorAll('qti-value')].map(value => value.textContent);
    const mapKeys = [...declaration.querySelectorAll('qti-map-entry')].map(entry =>
      entry.getAttribute('map-key'),
    );
    return [...values, ...mapKeys].some(answer => answer?.trim());
  });
}

// Outside a card, such as a read-only render, every error shows.
const revealedScope = {
  isRevealed: () => true,
  touch: () => {},
  markAdded: () => {},
};

/**
 * Decides which errors a question shows. An error about a part the author added shows once they
 * have left it; any other error shows at once. Every part of a new question counts as added.
 * Closing the card reveals everything, as does a type change that leaves the question with
 * content.
 *
 * Provided by the card, so it survives the editor remounting on a type change.
 *
 * @param {Object} options
 * @param {boolean} options.isNew whether the question was created in this session
 * @param {Function} options.isOpen () => whether the card is open for editing
 * @param {Function} options.questionType () => the question's type
 * @param {Function} options.bodyXml () => the question's interaction body
 * @param {Function} options.responseDeclarations () => the interaction's response declarations
 */
export function provideErrorReveal({ isNew, isOpen, questionType, bodyXml, responseDeclarations }) {
  // Replaced rather than mutated: Vue 2 does not track changes inside a Set.
  const touched = ref(new Set());
  const added = ref(new Set());
  const isAllAdded = ref(isNew);

  // `['answers', id]` and each shorter path it starts with.
  const keysOf = path => path.map((_, index) => keyOf(path.slice(0, index + 1)));

  // Leaving `['answers', id]` leaves `['answers']` too.
  function touchNow(path) {
    const keys = keysOf(path);
    if (keys.every(key => touched.value.has(key))) return;
    touched.value = new Set([...touched.value, ...keys]);
  }

  const isTouched = path => touched.value.has(keyOf(path));
  // A part of an added part, such as an added pair's item, counts as added too.
  const isAdded = path => isAllAdded.value || keysOf(path).some(key => added.value.has(key));

  function markAdded(path) {
    added.value = new Set([...added.value, keyOf(path)]);
  }

  // Parts added after this wait again.
  function revealAll() {
    isAllAdded.value = false;
    added.value = new Set();
  }

  // A click blurs the field at mousedown. A message shown then would push the clicked button
  // away before the release, so touches wait until the press ends: at pointerup, contextmenu
  // (no pointerup follows) or pointercancel. A tap blurs after pointerup, so it waits for click,
  // or with no click (iOS on plain text) for the next release, keypress or the card closing.
  let isPressing = false;
  let heldPaths = [];

  const release = () => {
    isPressing = false;
    const paths = heldPaths;
    heldPaths = [];
    paths.forEach(touchNow);
  };

  const listeners = [
    [
      'pointerdown',
      () => {
        isPressing = true;
      },
    ],
    ['pointerup', event => event.pointerType !== 'touch' && release()],
    ['click', release],
    ['pointercancel', release],
    ['contextmenu', release],
    // A key, such as Tab, is no part of a press.
    ['keydown', release],
  ];

  const listen = on => {
    const method = on ? 'addEventListener' : 'removeEventListener';
    listeners.forEach(([type, handler]) => window[method](type, handler, true));
  };

  watch(
    isOpen,
    open => {
      listen(open);
      if (open) return;
      release();
      revealAll();
    },
    { immediate: true },
  );

  onBeforeUnmount(() => listen(false));

  // The author has to see what to fix in what a type change carried over. A blank question
  // carried nothing. The first type is not a change.
  watch(questionType, (type, previous) => {
    if (!previous) return;
    if (hasContent(bodyXml()) || hasTypedAnswer(responseDeclarations())) revealAll();
  });

  provide(ERROR_REVEAL, {
    isRevealed: path => isTouched(path) || !isAdded(path),
    touch: path => {
      // A tab or window switch blurs the field, but the author has not left it.
      if (!document.hasFocus()) return;
      if (isPressing) heldPaths.push(path);
      else touchNow(path);
    },
    markAdded,
  });
}

/**
 * The errors an editor may show, under the nearest `provideErrorReveal`.
 *
 * @param {import('vue').Ref<Array<{ code: string, id?: string }>>} errors
 * @param {Object} options
 * @param {Function} options.subjectOf (error) => the path of the part it is about, as the
 *   editor's `touch` calls name it
 * @returns {{
 *   shownErrors: import('vue').ComputedRef<Array<{ code: string, id?: string }>>,
 *   isRevealed: (...path: string[]) => boolean,
 *   touch: (...path: string[]) => void,
 *   markAdded: (...path: string[]) => void,
 * }} `isRevealed`, for faults an editor works out from its state rather than `errors`. `touch`,
 *   when the author leaves a part. `markAdded`, when they add one.
 */
export function useErrorReveal(errors, { subjectOf }) {
  const scope = inject(ERROR_REVEAL, revealedScope);
  const shownErrors = computed(() =>
    errors.value.filter(error => scope.isRevealed(subjectOf(error))),
  );
  return {
    shownErrors,
    isRevealed: (...path) => scope.isRevealed(path),
    touch: (...path) => scope.touch(path),
    markAdded: (...path) => scope.markAdded(path),
  };
}
