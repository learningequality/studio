import { computed, inject, onBeforeUnmount, provide, ref, watch } from 'vue';

const ERROR_REVEAL = Symbol('errorReveal');

// A path names a part of a question, such as `['answers', choiceId]`. JSON keeps its parts
// apart, whatever characters the ids hold.
const keyOf = path => JSON.stringify(path);

// Outside a card, such as a read-only render, every error shows.
const revealedScope = {
  isRevealed: () => true,
  touch: () => {},
  markAdded: () => {},
};

/**
 * Decides which errors a question shows. An error about a part the author added shows once they
 * have left it; any other error shows at once. Every part of a new question counts as added.
 * Closing the card reveals everything.
 *
 * Provided by the card, so it survives the editor remounting on a type change.
 *
 * @param {Object} options
 * @param {boolean} options.isNew whether the question was created in this session
 * @param {Function} options.isOpen () => whether the card is open for editing
 * @returns {{
 *   revealAll: () => void,
 *   forgetLeftParts: (options: { except: string[] }) => void,
 * }} `revealAll` shows every error, as closing the card does. `forgetLeftParts` counts every
 *   part as not yet left, but the part at `except`, and every part of a new question as added
 *   again.
 */
export function provideErrorReveal({ isNew, isOpen }) {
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

  function forgetLeftParts({ except }) {
    const kept = keyOf(except);
    touched.value = new Set([...touched.value].filter(key => key === kept));
    isAllAdded.value = isNew;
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

  return { revealAll, forgetLeftParts };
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
