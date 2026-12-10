import { fireEvent, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { computed, nextTick } from 'vue';
import VueRouter from 'vue-router';
import { provideErrorReveal, useErrorReveal } from '../useErrorReveal';
import { gapMatchInteractionDescriptor } from '../../interactions/gapMatch/Descriptor';
import { textEntryInteractionDescriptor } from '../../interactions/textEntry/Descriptor';
import { QuestionType } from '../../constants';

const subjectOf = ({ code, id }) => {
  if (code === 'PROMPT') return ['prompt'];
  if (code === 'PART') return ['answers', id, 'part'];
  return id ? ['answers', id] : ['answers'];
};

/** Stands in for an interaction editor: a field per subject, and the errors it shows. */
const Editor = {
  setup(props) {
    const { shownErrors, isRevealed, touch, markAdded } = useErrorReveal(
      computed(() => props.errors),
      { subjectOf },
    );
    // Used by the string template below, which the lint rule cannot read.
    // eslint-disable-next-line vue/no-unused-properties
    return { shownErrors, isRevealed, touch, markAdded };
  },
  props: {
    errors: { type: Array, required: true },
  },
  template: `<div>
    <input aria-label="Question" @blur="touch('prompt')" />
    <input aria-label="Answer a" @blur="touch('answers', 'a')" />
    <input aria-label="Answer b" @blur="touch('answers', 'b')" />
    <input aria-label="Answer c" @blur="touch('answers', 'c')" />
    <button @click="markAdded('answers', 'c')">Add answer c</button>
    <input aria-label="Answer a, part b" @blur="touch('answers', 'a', 'b')" />
    <input aria-label="Answer c, part" @blur="touch('answers', 'c', 'part')" />
    <p v-if="isRevealed('answers', 'b')">Answer b revealed</p>
    <ul>
      <li v-for="error in shownErrors" :key="error.code + error.id">
        {{ [error.code, error.id].filter(Boolean).join(' ') }}
      </li>
    </ul>
  </div>`,
};

/** Stands in for the card: owns the scope, and gives it the question as it stands. */
const Card = {
  components: { Editor },
  setup(props) {
    provideErrorReveal({
      isNew: props.isNew,
      isOpen: () => props.open,
      questionType: () => props.questionType,
      bodyXml: () => props.bodyXml,
      responseDeclarations: () => props.responseDeclarations,
    });
  },
  props: {
    isNew: { type: Boolean, default: true },
    // eslint-disable-next-line vue/no-unused-properties
    open: { type: Boolean, default: true },
    // eslint-disable-next-line vue/no-unused-properties
    errors: { type: Array, required: true },
    questionType: { type: String, default: 'single' },
    // eslint-disable-next-line vue/no-unused-properties
    bodyXml: { type: String, default: '<qti-prompt><p>Pick one</p></qti-prompt>' },
    // eslint-disable-next-line vue/no-unused-properties
    responseDeclarations: { type: Array, default: () => [] },
  },
  template: `<div>
    <Editor :key="questionType" :errors="errors" />
    <button>Outside</button>
  </div>`,
};

const EMPTY_C = { code: 'EMPTY', id: 'c' };

// What a type change builds for a question with nothing in it: a placeholder gap text.
const BLANK_GAP_MATCH = gapMatchInteractionDescriptor.buildXML(
  gapMatchInteractionDescriptor.parse('', []),
  QuestionType.GAP_MATCH,
).bodyXml;

// A text entry question with nothing in it, and one whose only content is its answer.
const BLANK_TEXT_ENTRY = textEntryInteractionDescriptor.buildXML(
  textEntryInteractionDescriptor.parse('', []),
  QuestionType.TEXT_ENTRY,
);
const typedAnswer = value => {
  const state = textEntryInteractionDescriptor.parse('', []);
  return textEntryInteractionDescriptor.buildXML(
    { ...state, answers: [{ ...state.answers[0], value }] },
    QuestionType.TEXT_ENTRY,
  );
};

const ERRORS = [
  { code: 'PROMPT' },
  { code: 'NO_CORRECT_ANSWER' },
  { code: 'EMPTY', id: 'a' },
  { code: 'EMPTY', id: 'b' },
];

const renderCard = props =>
  render(Card, { props: { errors: ERRORS, ...props }, routes: new VueRouter() });

const shown = () => screen.queryAllByRole('listitem').map(item => item.textContent.trim());

const field = name => screen.getByRole('textbox', { name });

// jsdom has no PointerEvent, and fireEvent drops a `pointerType` the event it builds lacks.
const firePointer = async (target, type, pointerType) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  event.pointerType = pointerType;
  await fireEvent(target, event);
};

describe('useErrorReveal', () => {
  // A spy left by a failing test would break every test after it.
  afterEach(() => jest.restoreAllMocks());

  it('shows every error outside a card', () => {
    render(Editor, { props: { errors: ERRORS }, routes: new VueRouter() });

    expect(shown()).toEqual(['PROMPT', 'NO_CORRECT_ANSWER', 'EMPTY a', 'EMPTY b']);
  });

  it('shows every error of a question that is not new', () => {
    renderCard({ isNew: false });

    expect(shown()).toEqual(['PROMPT', 'NO_CORRECT_ANSWER', 'EMPTY a', 'EMPTY b']);
  });

  it('shows no errors of a new question until the author leaves a field', () => {
    renderCard();

    expect(shown()).toEqual([]);
  });

  it('does not count a field as left when the window loses focus', async () => {
    renderCard();
    field('Question').focus();
    // A tab or window switch blurs the field while the page is no longer focused.
    jest.spyOn(document, 'hasFocus').mockReturnValue(false);

    field('Question').blur();
    await nextTick();

    expect(shown()).toEqual([]);
  });

  it('shows the errors of a field the author has left', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(field('Question'));
    await user.tab();

    expect(shown()).toEqual(['PROMPT']);
  });

  it('shows the errors of an answer the author has left, and those of the answers', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(field('Answer a'));
    await user.tab();

    expect(shown()).toEqual(['NO_CORRECT_ANSWER', 'EMPTY a']);
  });

  it("tells whether a part's errors may show, for errors an editor works out itself", async () => {
    const user = userEvent.setup();
    renderCard();
    expect(screen.queryByText('Answer b revealed')).not.toBeInTheDocument();

    await user.click(field('Answer b'));
    await user.tab();

    expect(screen.getByText('Answer b revealed')).toBeInTheDocument();
  });

  it('tells apart paths whose parts join to the same text', async () => {
    const user = userEvent.setup();
    renderCard({ errors: [{ code: 'EMPTY', id: 'a,b' }] });

    await user.click(field('Answer a, part b'));
    await user.tab();

    expect(shown()).toEqual([]);
  });

  it('shows an error that appears on a field the author has already left', async () => {
    const user = userEvent.setup();
    const { updateProps } = renderCard({ errors: [] });
    await user.click(field('Question'));
    await user.tab();

    await updateProps({ errors: [{ code: 'PROMPT' }] });

    expect(shown()).toEqual(['PROMPT']);
  });

  it('shows every error once the card closes', async () => {
    const { updateProps } = renderCard();

    await updateProps({ open: false });

    expect(shown()).toEqual(['PROMPT', 'NO_CORRECT_ANSWER', 'EMPTY a', 'EMPTY b']);
  });

  describe('a part the author adds', () => {
    const add = async (user, updateProps) => {
      await user.click(screen.getByRole('button', { name: 'Add answer c' }));
      await updateProps({ errors: [...ERRORS, EMPTY_C] });
    };

    it('waits until it is left, on a question that is not new', async () => {
      const user = userEvent.setup();
      const { updateProps } = renderCard({ isNew: false });

      await add(user, updateProps);
      expect(shown()).toEqual(['PROMPT', 'NO_CORRECT_ANSWER', 'EMPTY a', 'EMPTY b']);

      await user.click(field('Answer c'));
      await user.tab();
      expect(shown()).toEqual(['PROMPT', 'NO_CORRECT_ANSWER', 'EMPTY a', 'EMPTY b', 'EMPTY c']);
    });

    it('waits until it is left, after the card has closed and opened again', async () => {
      const user = userEvent.setup();
      const { updateProps } = renderCard();
      await updateProps({ open: false });
      await updateProps({ open: true });

      await add(user, updateProps);

      expect(shown()).toEqual(['PROMPT', 'NO_CORRECT_ANSWER', 'EMPTY a', 'EMPTY b']);
    });

    it('shows its errors once the card closes', async () => {
      const user = userEvent.setup();
      const { updateProps } = renderCard({ isNew: false });
      await add(user, updateProps);

      await updateProps({ open: false });

      expect(shown()).toContain('EMPTY c');
    });
  });

  it('holds back a part of a part the author adds until that part is left', async () => {
    const user = userEvent.setup();
    renderCard({ isNew: false, errors: [{ code: 'PART', id: 'c' }] });
    await user.click(screen.getByRole('button', { name: 'Add answer c' }));
    expect(shown()).toEqual([]);

    // Leaving answer c as a whole is not leaving its part.
    await user.click(field('Answer c'));
    await user.tab();
    expect(shown()).toEqual([]);

    await user.click(field('Answer c, part'));
    await user.tab();
    expect(shown()).toEqual(['PART c']);
  });

  describe('a type change', () => {
    it('shows every error of a question with content', async () => {
      const { updateProps } = renderCard();

      await updateProps({ questionType: 'multiple' });

      expect(shown()).toEqual(['PROMPT', 'NO_CORRECT_ANSWER', 'EMPTY a', 'EMPTY b']);
    });

    it('leaves a blank new question quiet, though the author has left a field', async () => {
      const user = userEvent.setup();
      const { updateProps } = renderCard({ bodyXml: '<qti-prompt><p></p></qti-prompt>' });
      await user.click(field('Question'));
      await user.tab();

      await updateProps({ questionType: 'multiple' });

      expect(shown()).toEqual(['PROMPT']);
    });

    it('leaves a new question quiet when only placeholders were built into it', async () => {
      const { updateProps } = renderCard({ bodyXml: BLANK_GAP_MATCH });

      await updateProps({ questionType: QuestionType.GAP_MATCH });

      expect(shown()).toEqual([]);
    });

    it('shows every error of a question whose only content is a typed answer', async () => {
      const { updateProps } = renderCard({
        bodyXml: BLANK_TEXT_ENTRY.bodyXml,
        responseDeclarations: typedAnswer('cat').responseDeclarations,
      });

      await updateProps({ questionType: QuestionType.NUMERIC });

      expect(shown()).toEqual(['PROMPT', 'NO_CORRECT_ANSWER', 'EMPTY a', 'EMPTY b']);
    });

    it('leaves a new question quiet when its typed answers are blank', async () => {
      const { updateProps } = renderCard(BLANK_TEXT_ENTRY);

      await updateProps({ questionType: QuestionType.NUMERIC });

      expect(shown()).toEqual([]);
    });

    it('shows the errors of the parts added before it', async () => {
      const user = userEvent.setup();
      const { updateProps } = renderCard({ isNew: false });
      await user.click(screen.getByRole('button', { name: 'Add answer c' }));

      await updateProps({ questionType: 'multiple', errors: [...ERRORS, EMPTY_C] });

      expect(shown()).toContain('EMPTY c');
    });
  });

  describe('when a press moves focus out of a field', () => {
    // Shown at mousedown, a message moves what is below it before the click lands.
    it('waits for the press to be released', async () => {
      const user = userEvent.setup();
      renderCard();
      await user.click(field('Question'));

      await user.pointer({
        keys: '[MouseLeft>]',
        target: screen.getByRole('button', { name: 'Outside' }),
      });
      expect(field('Question')).not.toHaveFocus();
      expect(shown()).toEqual([]);

      await user.pointer({ keys: '[/MouseLeft]' });
      expect(shown()).toEqual(['PROMPT']);
    });

    it('waits for the click of a tap, which blurs after its pointerup', async () => {
      renderCard();
      field('Question').focus();
      const outside = screen.getByRole('button', { name: 'Outside' });

      await firePointer(outside, 'pointerdown', 'touch');
      await firePointer(outside, 'pointerup', 'touch');
      outside.focus();
      await nextTick();
      expect(shown()).toEqual([]);

      await fireEvent.click(outside);
      expect(shown()).toEqual(['PROMPT']);
    });

    it('stops waiting at a keypress after a tap that sent no click', async () => {
      const user = userEvent.setup();
      renderCard();
      field('Question').focus();
      const outside = screen.getByRole('button', { name: 'Outside' });
      // iOS sends no click for a tap on plain text.
      await firePointer(outside, 'pointerdown', 'touch');
      await firePointer(outside, 'pointerup', 'touch');

      await user.tab();

      expect(shown()).toEqual(['PROMPT']);
    });

    it('stops waiting when the press is cancelled', async () => {
      renderCard();
      field('Question').focus();
      const outside = screen.getByRole('button', { name: 'Outside' });

      await firePointer(outside, 'pointerdown', 'mouse');
      outside.focus();
      await nextTick();
      expect(shown()).toEqual([]);

      await firePointer(outside, 'pointercancel', 'mouse');
      expect(shown()).toEqual(['PROMPT']);
    });

    it('stops waiting when a context menu opens, which no pointerup follows', async () => {
      renderCard();
      field('Question').focus();
      const outside = screen.getByRole('button', { name: 'Outside' });

      await firePointer(outside, 'pointerdown', 'mouse');
      outside.focus();
      await nextTick();
      expect(shown()).toEqual([]);

      await fireEvent.contextMenu(outside);
      expect(shown()).toEqual(['PROMPT']);
    });

    it('shows every error when the card closes before the press is released', async () => {
      const { updateProps } = renderCard();
      field('Question').focus();
      const outside = screen.getByRole('button', { name: 'Outside' });
      await firePointer(outside, 'pointerdown', 'mouse');
      outside.focus();

      await updateProps({ open: false });

      expect(shown()).toEqual(['PROMPT', 'NO_CORRECT_ANSWER', 'EMPTY a', 'EMPTY b']);
    });
  });

  it('holds nothing back while the card is closed', async () => {
    renderCard({ isNew: false, open: false, errors: [...ERRORS, EMPTY_C] });
    await fireEvent.click(screen.getByRole('button', { name: 'Add answer c' }));
    field('Answer c').focus();
    const outside = screen.getByRole('button', { name: 'Outside' });

    await firePointer(outside, 'pointerdown', 'mouse');
    outside.focus();
    await nextTick();

    expect(shown()).toContain('EMPTY c');
  });

  it('removes every listener it adds when the card unmounts', () => {
    const add = jest.spyOn(window, 'addEventListener');
    const remove = jest.spyOn(window, 'removeEventListener');
    const { unmount } = renderCard();
    // Its own are captured; the router adds one that is not.
    const added = add.mock.calls.filter(([, , capture]) => capture === true);

    unmount();

    expect(added.length).toBeGreaterThan(0);
    added.forEach(call => expect(remove).toHaveBeenCalledWith(...call));
  });
});
