import { render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import VueRouter from 'vue-router';
import GapMatchEditor from '../Editor.vue';
import { gapMatchInteractionDescriptor as descriptor } from '../Descriptor';
import { getGaps } from '../parse';
import { QuestionType, ValidationError } from '../../../constants';
import { qtiEditorStrings as tr } from '../../../qtiEditorStrings';
import { updates } from '../../../utils/testingFixtures';
import { renderFocused } from '../../__tests__/renderFocused';
import { renderExistingQuestion, renderNewQuestion } from '../../__tests__/renderInCard';
import { tabOutOf } from '../../__tests__/tabOutOf';
import { gap } from './renderPassage';
import { stubProseMirrorLayout } from 'shared/utils/testing';

// jsdom defines `ontouchstart`, which would put the editor in its touch layout.
jest.mock('shared/utils/browserInfo', () => ({ isTouchDevice: false }));
jest.mock('kolibri-design-system/lib/composables/useKResponsiveWindow', () => {
  const { ref } = require('vue');
  return {
    __esModule: true,
    default: () => ({ windowIsSmall: ref(false) }),
  };
});
jest.mock('kolibri-design-system/lib/composables/useKLiveRegion', () => ({
  __esModule: true,
  default: () => ({ sendPoliteMessage: jest.fn(), sendAssertiveMessage: jest.fn() }),
}));

const PASSAGE = `<p>Snow falls in ${gap('gap_a', 'winter')} and the sun is hottest in ${gap(
  'gap_b',
  '<strong>summer</strong>',
)}.</p>`;

const DISTRACTORS = [{ id: 'choice_spring', content: 'spring' }];

const interactionOf = state =>
  descriptor.buildXML(
    { prompt: '<p>Fill in the seasons</p>', passage: PASSAGE, distractors: DISTRACTORS, ...state },
    QuestionType.GAP_MATCH,
  );

const GAP = { name: /gap \d/i };

async function renderEditor(props = {}) {
  const user = userEvent.setup();
  const rendered = render(GapMatchEditor, {
    props: {
      interaction: interactionOf(),
      questionType: QuestionType.GAP_MATCH,
      mode: 'edit',
      ...props,
    },
    routes: new VueRouter(),
  });
  if (props.mode !== 'view') {
    await user.click(await screen.findByRole('button', { name: tr.editPassageLabel$() }));
  }
  return { ...rendered, user };
}

/** The part of the editor under the heading with that name: its field, help and errors. */
const section = name => screen.getByRole('heading', { name }).parentElement;

/** The state of the last interaction the editor emitted, as saved and read back. */
function saved(emitted) {
  const [interaction] = emitted['update:interaction'].at(-1);
  return descriptor.parse(interaction.bodyXml, interaction.responseDeclarations);
}

const lastErrors = emitted => emitted['update:errors'].at(-1)[0];

describe('GapMatchEditor', () => {
  stubProseMirrorLayout();

  it('shows the optional question, the passage editor and the distractors with their help', async () => {
    await renderEditor();

    expect(screen.getByRole('heading', { name: tr.questionOptionalLabel$() })).toBeInTheDocument();
    expect(section(tr.passageEditorLabel$())).toHaveTextContent(tr.gapPassageEditorDescription$());
    expect(section(tr.distractorsLabel$())).toHaveTextContent(tr.distractorsDescription$());
  });

  it('opens on the question, focused, with the passage closed, when its card opens', async () => {
    renderFocused(GapMatchEditor, {
      props: { interaction: interactionOf(), questionType: QuestionType.GAP_MATCH, mode: 'edit' },
      routes: new VueRouter(),
    });
    const editPassage = await screen.findByRole('button', { name: tr.editPassageLabel$() });
    await waitFor(() =>
      expect(screen.getByText('Fill in the seasons').closest('.ProseMirror')).toHaveFocus(),
    );
    expect(screen.queryByRole('button', { name: tr.insertGap$() })).not.toBeInTheDocument();
    expect(editPassage).toBeInTheDocument();
  });

  it('leaves the question closed, and focus where it was, when it only mounts', async () => {
    render(GapMatchEditor, {
      props: { interaction: interactionOf(), questionType: QuestionType.GAP_MATCH, mode: 'edit' },
      routes: new VueRouter(),
    });
    await screen.findByRole('button', { name: tr.editPassageLabel$() });
    expect(
      await screen.findByRole('button', { name: tr.editQuestionLabel$() }),
    ).toBeInTheDocument();
    expect(document.body).toHaveFocus();
  });

  it('shows each gap, named by its answer and position', async () => {
    await renderEditor();

    expect(
      await screen.findByRole('group', {
        name: tr.gapWithAnswer$({ answer: 'winter', number: 1 }),
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: tr.gapWithAnswer$({ answer: 'summer', number: 2 }) }),
    ).toBeInTheDocument();
  });

  it('adds a gap with Insert, which the saved item holds', async () => {
    const { user, emitted } = await renderEditor();
    await waitFor(() => expect(screen.getAllByRole('group', GAP)).toHaveLength(2));

    await user.click(screen.getByRole('button', { name: tr.insertGap$() }));

    await waitFor(() => expect(getGaps(saved(emitted()).passage)).toHaveLength(3));
  });

  describe('distractors', () => {
    it('adds a distractor, which the saved item holds', async () => {
      const { user, emitted } = await renderEditor({
        interaction: interactionOf({ distractors: [] }),
      });

      await user.click(screen.getByRole('button', { name: tr.addDistractorBtn$() }));
      const draft = await within(section(tr.distractorsLabel$())).findByRole('textbox', {
        name: /text editor/,
      });
      // jsdom does not edit a contenteditable element as a browser does, so ProseMirror would
      // see no typing.
      draft.querySelector('.ProseMirror').editor.chain().focus().insertContent('autumn').run();
      await user.click(screen.getByRole('button', { name: tr.saveChipBtn$() }));

      await waitFor(() =>
        expect(saved(emitted()).distractors).toEqual([
          { id: expect.any(String), content: expect.stringContaining('autumn') },
        ]),
      );
    });

    it('removes a distractor, which the saved item no longer holds', async () => {
      const { user, emitted } = await renderEditor();

      await user.click(
        screen.getByRole('button', { name: tr.deleteDistractorBtn$({ number: 1 }) }),
      );

      await waitFor(() => expect(saved(emitted()).distractors).toEqual([]));
    });

    it('edits a distractor on a single line', async () => {
      const { user } = await renderEditor();

      await user.click(
        screen.getByRole('button', { name: tr.editDistractorLabel$({ number: 1 }) }),
      );

      const chipEditor = await within(section(tr.distractorsLabel$())).findByRole('textbox', {
        name: /text editor/,
      });
      expect(chipEditor).toHaveAttribute('aria-multiline', 'false');
    });
  });

  it('restores the question, every answer and the distractors when a saved item reopens', async () => {
    const { user, emitted, unmount } = await renderEditor({
      interaction: interactionOf({
        distractors: [...DISTRACTORS, { id: 'choice_x', content: 'x' }],
      }),
    });
    await user.click(screen.getByRole('button', { name: tr.deleteDistractorBtn$({ number: 2 }) }));
    await waitFor(() => expect(updates(emitted)).toHaveLength(1));
    const [interaction] = updates(emitted).at(-1);
    unmount();

    await renderEditor({ interaction });

    expect(
      await screen.findByRole('group', {
        name: tr.gapWithAnswer$({ answer: 'winter', number: 1 }),
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: tr.gapWithAnswer$({ answer: 'summer', number: 2 }) }),
    ).toBeInTheDocument();
    expect(section(tr.distractorsLabel$())).toHaveTextContent('spring');
    expect(section(tr.questionOptionalLabel$())).toHaveTextContent('Fill in the seasons');
  });

  describe('emits', () => {
    it('does not emit update:interaction on opening the passage editor', async () => {
      const { emitted } = await renderEditor();
      await waitFor(() => expect(screen.getAllByRole('group', GAP)).toHaveLength(2));
      expect(updates(emitted)).toHaveLength(0);
    });

    it('does not emit update:interaction when the mode changes', async () => {
      const { emitted, updateProps } = await renderEditor({ mode: 'view' });
      await updateProps({ mode: 'edit' });
      await updateProps({ mode: 'view' });
      expect(updates(emitted)).toHaveLength(0);
    });

    it('does not emit update:interaction when the question is left without content', async () => {
      const { user, emitted } = await renderEditor({ interaction: interactionOf({ prompt: '' }) });
      await user.click(screen.getByRole('button', { name: tr.editQuestionLabel$() }));
      const question = await within(section(tr.questionOptionalLabel$())).findByRole('textbox', {
        name: /text editor/,
      });
      question.querySelector('.ProseMirror').editor.chain().focus().insertContent(' ').run();
      expect(updates(emitted)).toHaveLength(0);
    });

    it('emits update:interaction for an edit made as the card closes', async () => {
      const { emitted, updateProps } = await renderEditor();
      screen.getByRole('button', { name: tr.deleteDistractorBtn$({ number: 1 }) }).click();
      await updateProps({ mode: 'view' });
      expect(updates(emitted)).toHaveLength(1);
    });
  });

  describe('validation', () => {
    const distractorChip = number =>
      screen.getByRole('button', { name: tr.editDistractorLabel$({ number }) });

    it('shows a gap with no answer and marks the question incomplete', async () => {
      const { emitted } = await renderEditor({
        interaction: interactionOf({
          passage: `<p>Snow falls in ${gap('gap_a')}, sun in ${gap('gap_b', 'summer')}.</p>`,
        }),
      });

      expect(section(tr.passageEditorLabel$())).toHaveTextContent(tr.errorEmptyGap$());
      expect(await screen.findByRole('group', { name: tr.gapEmpty$({ number: 1 }) })).toHaveClass(
        'has-errors',
      );
      expect(
        screen.getByRole('group', { name: tr.gapWithAnswer$({ answer: 'summer', number: 2 }) }),
      ).not.toHaveClass('has-errors');
      expect(lastErrors(emitted())).toContainEqual({
        code: ValidationError.EMPTY_ANSWER_CONTENT,
        id: 'gap_a',
      });
    });

    it('shows a passage with no gap and marks the question incomplete', async () => {
      const { emitted } = await renderEditor({
        interaction: interactionOf({ passage: '<p>No gaps here</p>' }),
      });

      expect(section(tr.passageEditorLabel$())).toHaveTextContent(tr.errorNoGap$());
      expect(lastErrors(emitted())).toEqual([{ code: ValidationError.NO_CORRECT_ANSWER }]);
    });

    it('describes a blank distractor’s chip by its message', async () => {
      const { emitted } = await renderEditor({
        interaction: interactionOf({
          distractors: [
            { id: 'choice_ok', content: 'spring' },
            { id: 'choice_x', content: '' },
          ],
        }),
      });

      expect(distractorChip(2)).toHaveAccessibleDescription(tr.errorEmptyChoiceContent$());
      expect(distractorChip(1)).not.toHaveAccessibleDescription();
      expect(lastErrors(emitted())).toContainEqual({
        code: ValidationError.EMPTY_CHOICE_CONTENT,
        id: 'choice_x',
      });
    });

    it('describes the chip of a distractor that repeats an answer by its message', async () => {
      const { emitted } = await renderEditor({
        interaction: interactionOf({
          distractors: [
            { id: 'choice_ok', content: 'spring' },
            { id: 'choice_x', content: 'winter' },
          ],
        }),
      });

      expect(distractorChip(2)).toHaveAccessibleDescription(tr.errorDuplicateDistractorContent$());
      expect(distractorChip(1)).not.toHaveAccessibleDescription();
      expect(lastErrors(emitted())).toContainEqual(
        expect.objectContaining({ code: ValidationError.DUPLICATE_DISTRACTOR_CONTENT }),
      );
    });
  });

  describe('view mode', () => {
    it('shows the question and the passage under Answers, without the distractors', async () => {
      await renderEditor({ mode: 'view', showAnswers: true });

      expect(screen.getByRole('heading', { name: tr.questionLabel$() })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: tr.gapMatchAnswersLabel$() })).toBeInTheDocument();
      expect(
        screen.queryByRole('heading', { name: tr.distractorsLabel$() }),
      ).not.toBeInTheDocument();
    });

    it('shows the answers when answers are shown', async () => {
      await renderEditor({ mode: 'view', showAnswers: true });

      expect(
        await screen.findByRole('group', {
          name: tr.gapWithAnswer$({ answer: 'winter', number: 1 }),
        }),
      ).toBeInTheDocument();
    });

    it('keeps the gaps when an item with no question closes', async () => {
      const { updateProps } = await renderEditor({
        interaction: interactionOf({ prompt: '' }),
        showAnswers: true,
      });

      await updateProps({ mode: 'view' });

      expect(
        await screen.findByRole('group', {
          name: tr.gapWithAnswer$({ answer: 'winter', number: 1 }),
        }),
      ).toBeInTheDocument();
    });

    it('hides the answers when answers are hidden', async () => {
      await renderEditor({ mode: 'view', showAnswers: false });

      expect(
        await screen.findByRole('group', { name: tr.gapHidden$({ number: 1 }) }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('group', { name: /winter/ })).not.toBeInTheDocument();
    });
  });

  describe('on a new question', () => {
    it("shows a blank distractor's message once the author tabs out of the distractors", async () => {
      const user = userEvent.setup();
      renderNewQuestion(GapMatchEditor, {
        props: {
          interaction: interactionOf({ distractors: [{ id: 'choice_x', content: '' }] }),
          questionType: QuestionType.GAP_MATCH,
          mode: 'edit',
        },
        routes: new VueRouter(),
      });
      const label = tr.editDistractorLabel$({ number: 1 });
      await screen.findByRole('button', { name: label });
      await user.click(screen.getByRole('button', { name: tr.addDistractorBtn$() }));

      await tabOutOf(user, screen.getByRole('list', { name: tr.distractorsLabel$() }));

      expect(screen.getByRole('button', { name: label })).toHaveAccessibleDescription(
        tr.errorEmptyChoiceContent$(),
      );
    });

    it("shows a blank distractor's message once the author leaves the distractors", async () => {
      const user = userEvent.setup();
      renderNewQuestion(GapMatchEditor, {
        props: {
          interaction: interactionOf({ distractors: [{ id: 'choice_x', content: '' }] }),
          questionType: QuestionType.GAP_MATCH,
          mode: 'edit',
        },
        routes: new VueRouter(),
      });
      const label = tr.editDistractorLabel$({ number: 1 });
      const distractor = () => screen.getByRole('button', { name: label });
      await screen.findByRole('button', { name: label });
      expect(distractor()).not.toHaveAccessibleDescription();
      // Opening a blank one and closing it would discard it.
      await user.click(screen.getByRole('button', { name: tr.addDistractorBtn$() }));

      // Editing something else closes the distractors.
      await user.click(screen.getByRole('button', { name: tr.editPassageLabel$() }));

      expect(distractor()).toHaveAccessibleDescription(tr.errorEmptyChoiceContent$());
    });

    it("shows an added distractor's message once its draft is committed", async () => {
      const user = userEvent.setup();
      renderNewQuestion(GapMatchEditor, {
        props: {
          interaction: interactionOf(),
          questionType: QuestionType.GAP_MATCH,
          mode: 'edit',
        },
        routes: new VueRouter(),
      });
      await user.click(await screen.findByRole('button', { name: tr.addDistractorBtn$() }));
      // The draft takes focus as it opens.
      await waitFor(() => expect(document.activeElement).toHaveClass('ProseMirror'));
      // jsdom does not edit a contenteditable element as a browser does.
      document.activeElement.editor.chain().insertContent('winter').run();

      // Opening another distractor commits the draft, with the distractors still open.
      await user.click(
        screen.getByRole('button', { name: tr.editDistractorLabel$({ number: 1 }) }),
      );

      expect(
        screen.getByRole('button', { name: tr.editDistractorLabel$({ number: 2 }) }),
      ).toHaveAccessibleDescription(tr.errorDuplicateDistractorContent$());
    });

    it('keeps the passage messages back while the author is still in the passage', async () => {
      const user = userEvent.setup();
      renderNewQuestion(GapMatchEditor, {
        props: {
          interaction: interactionOf({ passage: '<p>Snow falls in winter.</p>' }),
          questionType: QuestionType.GAP_MATCH,
          mode: 'edit',
        },
        routes: new VueRouter(),
      });
      await user.click(await screen.findByRole('button', { name: tr.editPassageLabel$() }));
      await user.click(screen.getByRole('button', { name: tr.insertGap$() }));
      await waitFor(() => expect(screen.getAllByRole('group', GAP)).toHaveLength(1));
      // Out of the gap, into the rest of the passage.
      await user.keyboard('{ArrowRight}');

      await user.keyboard('{Control>}z{/Control}');

      await waitFor(() => expect(screen.queryAllByRole('group', GAP)).toHaveLength(0));
      expect(screen.queryByText(tr.errorNoGap$())).not.toBeInTheDocument();
    });

    it('announces the passage messages once the author leaves the passage', async () => {
      const user = userEvent.setup();
      renderNewQuestion(GapMatchEditor, {
        props: {
          interaction: interactionOf({ passage: '<p>Snow falls in winter.</p>' }),
          questionType: QuestionType.GAP_MATCH,
          mode: 'edit',
        },
        routes: new VueRouter(),
      });
      await user.click(await screen.findByRole('button', { name: tr.editPassageLabel$() }));
      const passage = await waitFor(() => {
        const editor = screen.getByText(/Snow falls in/).closest('.ProseMirror');
        expect(editor).toHaveFocus();
        return editor;
      });
      expect(screen.queryByText(tr.errorNoGap$())).not.toBeInTheDocument();

      // Focus leaves the passage, which stays open.
      passage.blur();

      expect(await screen.findByRole('alert')).toHaveTextContent(tr.errorNoGap$());
    });
  });

  describe('on a question that is not new', () => {
    async function insertBlankGap() {
      const user = userEvent.setup();
      renderExistingQuestion(GapMatchEditor, {
        props: { interaction: interactionOf(), questionType: QuestionType.GAP_MATCH, mode: 'edit' },
        routes: new VueRouter(),
      });
      await user.click(await screen.findByRole('button', { name: tr.editPassageLabel$() }));
      await waitFor(() => expect(screen.getAllByRole('group', GAP)).toHaveLength(2));
      // The caret goes into the gap it inserts.
      await user.click(screen.getByRole('button', { name: tr.insertGap$() }));
      await waitFor(() => expect(screen.getAllByRole('group', GAP)).toHaveLength(3));
      const passage = within(section(tr.passageEditorLabel$()));
      expect(passage.queryByText(tr.errorEmptyGap$())).not.toBeInTheDocument();
      return user;
    }

    it('shows the message of a gap the author inserts once the caret leaves it', async () => {
      const user = await insertBlankGap();

      // From the end of the gap's answer, out past the gap.
      await user.keyboard('{ArrowRight}');

      const passage = within(section(tr.passageEditorLabel$()));
      expect(await passage.findByText(tr.errorEmptyGap$())).toBeInTheDocument();
      // The author is still typing in the passage.
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('keeps the message of a gap the author inserts, undoes and redoes until the caret leaves it', async () => {
      const user = await insertBlankGap();

      await user.keyboard('{Control>}z{/Control}');
      await waitFor(() => expect(screen.getAllByRole('group', GAP)).toHaveLength(2));
      await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
      await waitFor(() => expect(screen.getAllByRole('group', GAP)).toHaveLength(3));

      const passage = within(section(tr.passageEditorLabel$()));
      expect(passage.queryByText(tr.errorEmptyGap$())).not.toBeInTheDocument();
      await user.keyboard('{ArrowRight}');
      expect(await passage.findByText(tr.errorEmptyGap$())).toBeInTheDocument();
    });

    it('announces the message of a gap the author inserts once the passage is left from it', async () => {
      await insertBlankGap();

      screen
        .getByText(/Snow falls in/)
        .closest('.ProseMirror')
        .blur();

      expect(await screen.findByRole('alert')).toHaveTextContent(tr.errorEmptyGap$());
    });
  });
});
