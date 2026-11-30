import { render, screen, fireEvent, within, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { nextTick } from 'vue';
import VueRouter from 'vue-router';
import useKLiveRegion from 'kolibri-design-system/lib/composables/useKLiveRegion';
import ChoiceInteractionEditor from '../Editor.vue';
import { renderFocused } from '../../__tests__/renderFocused';
import { renderExistingQuestion, renderNewQuestion } from '../../__tests__/renderInCard';

import {
  CHOICE_SINGLE_SELECT_XML,
  CHOICE_MULTI_SELECT_XML,
  CHOICE_NO_PROMPT_XML,
  CHOICE_SINGLE_DECL_XML as SINGLE_DECL,
  CHOICE_MULTI_DECL_XML as MULTI_DECL,
  mockInteractionBlock as block,
  mockInteractionBlockWithDecl as blockWithDecl,
  updates,
} from '../../../utils/testingFixtures';
import { QuestionType } from '../../../constants';
import { qtiEditorStrings as tr } from '../../../qtiEditorStrings';
import { blankInteraction } from '../../../conversion/__tests__/questions';
import { dragSortStrings as dragTr } from 'shared/views/dragSort/dragSortStrings';

jest.mock('shared/views/TipTapEditor/TipTapEditor/TipTapEditor');
// jsdom cannot produce the pointer events real SortableJS listens for, so the tests
// call the captured `onEnd` instead.
let mockSortableInstances;
jest.mock('sortablejs', () =>
  jest.fn().mockImplementation((el, options) => {
    const instance = { el, options, option: jest.fn(), destroy: jest.fn() };
    mockSortableInstances.push(instance);
    return instance;
  }),
);
jest.mock('kolibri-design-system/lib/composables/useKResponsiveWindow', () => {
  const { ref } = require('vue');
  return {
    __esModule: true,
    default: () => ({ windowIsSmall: ref(false) }),
  };
});
// `useDraggableUniverse` destructures this composable too, so the automock has to return
// a usable object rather than undefined.
jest.mock('kolibri-design-system/lib/composables/useKLiveRegion');

let teleportContainer;
let sendPoliteMessage;

beforeEach(() => {
  mockSortableInstances = [];
  sendPoliteMessage = jest.fn();
  useKLiveRegion.mockReturnValue({ sendPoliteMessage });
  teleportContainer = document.createElement('div');
  teleportContainer.id = 'test-settings-target';
  document.body.appendChild(teleportContainer);
});

afterEach(() => {
  if (teleportContainer && teleportContainer.parentNode) {
    teleportContainer.parentNode.removeChild(teleportContainer);
  }
});

const choiceLabel = number => tr.$tr('choiceItemLabel', { number });
const moveUpName = number => dragTr.$tr('moveItemUpLabel', { item: choiceLabel(number) });
const moveDownName = number => dragTr.$tr('moveItemDownLabel', { item: choiceLabel(number) });
const deleteButtons = () => screen.getAllByRole('button', { name: tr.$tr('deleteChoiceBtn') });

// `focused` renders it as its card does when the card opens.
const renderEditor = (props = {}, { focused = false } = {}) =>
  (focused ? renderFocused : render)(ChoiceInteractionEditor, {
    props: { mode: 'edit', teleportTargetId: 'test-settings-target', ...props },
    routes: new VueRouter(),
  });

const openTextarea = () => screen.queryAllByRole('textbox').find(el => el.tagName === 'TEXTAREA');

const dragFirstRowToLast = async () => {
  const { options, el } = mockSortableInstances[mockSortableInstances.length - 1];
  options.onEnd({
    item: el.children[0],
    from: el,
    to: el,
    oldIndex: 0,
    oldDraggableIndex: 0,
    newDraggableIndex: el.children.length - 1,
  });
  await nextTick();
};

describe('ChoiceInteractionEditor', () => {
  describe('prompt rendering', () => {
    it('renders the prompt text from the XML', () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      expect(screen.getByText('Which planet is closest to the Sun?')).toBeInTheDocument();
    });

    it('renders no prompt when the XML has no <qti-prompt>', () => {
      renderEditor({
        interaction: block(CHOICE_NO_PROMPT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      expect(screen.queryByText('Which planet is closest to the Sun?')).not.toBeInTheDocument();
    });
  });

  describe('singleSelect (KRadioButton)', () => {
    it('renders a radio button for each choice', () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      expect(screen.getAllByRole('radio')).toHaveLength(3);
    });

    it('renders the correct choice labels', () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      expect(screen.getByText('Mercury')).toBeInTheDocument();
      expect(screen.getByText('Venus')).toBeInTheDocument();
      expect(screen.getByText('Earth')).toBeInTheDocument();
    });

    it('pre-checks the correct choice radio', () => {
      renderEditor({
        interaction: blockWithDecl(CHOICE_SINGLE_SELECT_XML, SINGLE_DECL),
        questionType: QuestionType.SINGLE_SELECT,
      });
      const radios = screen.getAllByRole('radio');
      expect(radios[0]).toBeChecked(); // mercury
      expect(radios[1]).not.toBeChecked(); // venus
    });

    it('allows toggling a different radio', async () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      const radios = screen.getAllByRole('radio');
      await fireEvent.click(radios[1]);
      expect(radios[0]).not.toBeChecked();
      expect(radios[1]).toBeChecked();
    });
  });

  describe('multiSelect (KCheckbox)', () => {
    const choiceCheckboxes = () => {
      const group = screen.queryByRole('group', { name: tr.$tr('answersLabel') });
      if (!group) return [];
      return Array.from(group.querySelectorAll('input[type="checkbox"]'));
    };

    it('renders a checkbox for each choice', () => {
      renderEditor({
        interaction: block(CHOICE_MULTI_SELECT_XML),
        questionType: QuestionType.MULTI_SELECT,
      });
      expect(choiceCheckboxes()).toHaveLength(3);
    });

    it('renders the correct choice labels', () => {
      renderEditor({
        interaction: block(CHOICE_MULTI_SELECT_XML),
        questionType: QuestionType.MULTI_SELECT,
      });
      expect(screen.getByText('Option A')).toBeInTheDocument();
      expect(screen.getByText('Option B')).toBeInTheDocument();
      expect(screen.getByText('Option C')).toBeInTheDocument();
    });

    it('pre-checks multiple correct choices', () => {
      renderEditor({
        interaction: blockWithDecl(CHOICE_MULTI_SELECT_XML, MULTI_DECL),
        questionType: QuestionType.MULTI_SELECT,
      });
      const checkboxes = choiceCheckboxes();
      expect(checkboxes[0]).toBeChecked(); // a
      expect(checkboxes[1]).not.toBeChecked(); // b
      expect(checkboxes[2]).toBeChecked(); // c
    });

    it('allows checking multiple checkboxes independently', async () => {
      renderEditor({
        interaction: block(CHOICE_MULTI_SELECT_XML),
        questionType: QuestionType.MULTI_SELECT,
      });
      const [checkA, checkB] = choiceCheckboxes();
      await fireEvent.click(checkA);
      await fireEvent.click(checkB);
      expect(checkA).toBeChecked();
      expect(checkB).toBeChecked();
    });

    it('allows unchecking a checked checkbox', async () => {
      renderEditor({
        interaction: blockWithDecl(CHOICE_MULTI_SELECT_XML, MULTI_DECL),
        questionType: QuestionType.MULTI_SELECT,
      });
      const [checkA] = choiceCheckboxes();
      await fireEvent.click(checkA);
      expect(checkA).not.toBeChecked();
    });
  });

  describe('edit mode controls', () => {
    it('renders an Add choice button', () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      expect(screen.getByRole('button', { name: tr.$tr('addChoiceBtn') })).toBeInTheDocument();
    });

    it('adds a new choice row when Add choice is clicked', async () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      await fireEvent.click(screen.getByRole('button', { name: tr.$tr('addChoiceBtn') }));
      // Counted by row rather than by radio: the added choice is empty, so validation —
      // no longer debounced — puts the error icon where its radio would be.
      expect(screen.getAllByRole('button', { name: tr.$tr('deleteChoiceBtn') })).toHaveLength(4);
    });

    it('gives every choice row its own delete button', () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      expect(screen.getAllByRole('button', { name: tr.$tr('deleteChoiceBtn') })).toHaveLength(3);
    });

    it('hides move-up on the first choice and move-down on the last', () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      // `v-show` hides the out-of-range control, dropping it out of the accessibility tree
      expect(screen.queryByRole('button', { name: moveUpName(1) })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: moveUpName(2) })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: moveUpName(3) })).toBeInTheDocument();

      expect(screen.getByRole('button', { name: moveDownName(1) })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: moveDownName(2) })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: moveDownName(3) })).not.toBeInTheDocument();
    });

    it('reorders the choices when a row is dragged to a new position', async () => {
      const { emitted } = renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      await dragFirstRowToLast();

      const { bodyXml } = emitted()['update:interaction'].pop()[0];
      expect(bodyXml.indexOf('identifier="mercury"')).toBeGreaterThan(
        bodyXml.indexOf('identifier="earth"'),
      );
    });

    it('drops the reorder controls once the choices are shuffled', async () => {
      const user = userEvent.setup();
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      expect(screen.getByRole('button', { name: moveDownName(1) })).toBeInTheDocument();

      await user.click(
        within(teleportContainer).getByRole('checkbox', { name: tr.$tr('shuffleAnswersLabel') }),
      );

      expect(screen.queryByRole('button', { name: moveDownName(1) })).not.toBeInTheDocument();
      const { option } = mockSortableInstances[mockSortableInstances.length - 1];
      expect(option).toHaveBeenCalledWith('sort', false);
    });

    it('binds the drag list to the rendered element after the question type changes', async () => {
      // Switching question type swaps KRadioButtonGroup for a plain div. Left bound to the
      // detached element, drag silently stops working, so assert on the element SortableJS
      // was handed rather than on anything the editor emits.
      const { updateProps } = renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      await updateProps({ questionType: QuestionType.MULTI_SELECT });

      const { el } = mockSortableInstances[mockSortableInstances.length - 1];
      expect(document.body).toContainElement(el);
    });

    it('reorders the choices when a row is moved down by keyboard', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      await user.click(screen.getByRole('button', { name: moveDownName(1) }));
      const { bodyXml } = emitted()['update:interaction'].pop()[0];
      expect(bodyXml.indexOf('identifier="venus"')).toBeLessThan(
        bodyXml.indexOf('identifier="mercury"'),
      );
    });

    it('announces the moved choice and its new position', async () => {
      const user = userEvent.setup();
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      await user.click(screen.getByRole('button', { name: moveDownName(1) }));

      expect(sendPoliteMessage).toHaveBeenCalledWith(
        dragTr.$tr('itemMovedToPosition', { item: choiceLabel(1), position: 2, total: 3 }),
      );
    });

    it('keeps focus on the move-down button of the choice that moved', async () => {
      const user = userEvent.setup();
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      await user.click(screen.getByRole('button', { name: moveDownName(1) }));

      // The moved choice is now second, so its widget is the one labelled for position 2.
      expect(screen.getByRole('button', { name: moveDownName(2) })).toHaveFocus();
    });

    it('moves focus to the move-up button when a choice lands last', async () => {
      const user = userEvent.setup();
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      await user.click(screen.getByRole('button', { name: moveDownName(2) }));

      // Last position hides move-down, so focus has to fall back to move-up.
      expect(screen.getByRole('button', { name: moveUpName(3) })).toHaveFocus();
    });

    it('disables delete when only one choice remains', async () => {
      const xml = `<qti-choice-interaction response-identifier="RESPONSE" max-choices="1">
        <qti-simple-choice identifier="a">Only</qti-simple-choice>
      </qti-choice-interaction>`;
      renderEditor({
        interaction: block(xml),
        questionType: QuestionType.SINGLE_SELECT,
      });
      expect(screen.getByRole('button', { name: tr.$tr('deleteChoiceBtn') })).toBeDisabled();
    });

    it('removes a choice row when delete is clicked', async () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      const deleteBtns = screen.getAllByRole('button', { name: tr.$tr('deleteChoiceBtn') });
      await fireEvent.click(deleteBtns[0]);
      expect(screen.getAllByRole('radio')).toHaveLength(2);
    });

    it('opens the question for editing, and focuses it, when its card opens', async () => {
      renderEditor(
        { interaction: block(CHOICE_SINGLE_SELECT_XML), questionType: QuestionType.SINGLE_SELECT },
        { focused: true },
      );
      await nextTick();
      expect(
        screen.queryByRole('button', { name: tr.$tr('editQuestionLabel') }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: tr.$tr('editAnswerOptionLabel', { number: 1 }) }),
      ).toBeInTheDocument();
      await waitFor(() => expect(document.activeElement.tagName).toBe('TEXTAREA'));
    });

    it('leaves the question closed, and focus where it was, when it only mounts', async () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      await nextTick();
      expect(screen.getByRole('button', { name: tr.$tr('editQuestionLabel') })).toBeInTheDocument();
      expect(document.body).toHaveFocus();
    });

    it('opens the prompt for editing via keyboard (Enter)', async () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      // The prompt opens on mount; move the open editor away so there is a prompt to open.
      await fireEvent.click(
        screen.getByRole('button', { name: tr.$tr('editAnswerOptionLabel', { number: 1 }) }),
      );
      const promptBtn = screen.getByRole('button', { name: tr.$tr('editQuestionLabel') });
      await fireEvent.click(promptBtn);
      expect(
        screen.queryByRole('button', { name: tr.$tr('editQuestionLabel') }),
      ).not.toBeInTheDocument();
    });

    it('opens a choice for editing via keyboard (Space)', async () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      const choiceBtn = screen.getByRole('button', {
        name: tr.$tr('editAnswerOptionLabel', { number: 2 }),
      });
      await fireEvent.click(choiceBtn);
      expect(
        screen.queryByRole('button', { name: tr.$tr('editAnswerOptionLabel', { number: 2 }) }),
      ).not.toBeInTheDocument();
    });
  });

  describe('view mode', () => {
    it('hides choices when mode=view and showAnswers=false', () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
        mode: 'view',
        showAnswers: false,
      });
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    });

    it('shows choices when mode=view and showAnswers=true', () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
        mode: 'view',
        showAnswers: true,
      });
      expect(screen.getAllByRole('radio')).toHaveLength(3);
    });

    it('makes the correct-choice radios readonly in view mode', async () => {
      renderEditor({
        interaction: blockWithDecl(CHOICE_SINGLE_SELECT_XML, SINGLE_DECL),
        questionType: QuestionType.SINGLE_SELECT,
        mode: 'view',
        showAnswers: true,
      });
      expect(screen.getByRole('radiogroup')).toHaveAttribute('aria-readonly', 'true');
      const radios = screen.getAllByRole('radio');
      radios.forEach(r => expect(r).toBeEnabled());
      const [mercury, venus] = radios;
      expect(mercury).toBeChecked();
      await fireEvent.click(venus);
      expect(mercury).toBeChecked();
      expect(venus).not.toBeChecked();
    });

    it('ignores native radio changes in view mode', async () => {
      // Arrow keys make the browser check the next radio and fire `change`, which
      // the readonly group does not cancel.
      renderEditor({
        interaction: blockWithDecl(CHOICE_SINGLE_SELECT_XML, SINGLE_DECL),
        questionType: QuestionType.SINGLE_SELECT,
        mode: 'view',
        showAnswers: true,
      });
      const radios = screen.getAllByRole('radio');
      const [mercury, venus] = radios;
      expect(mercury).toBeChecked();
      await fireEvent.change(venus);
      expect(mercury).toBeChecked();
      expect(venus).not.toBeChecked();
    });

    it('makes the correct-choice checkboxes readonly in view mode', async () => {
      renderEditor({
        interaction: blockWithDecl(CHOICE_MULTI_SELECT_XML, MULTI_DECL),
        questionType: QuestionType.MULTI_SELECT,
        mode: 'view',
        showAnswers: true,
      });
      const checkboxes = screen.getAllByRole('checkbox', { name: tr.$tr('markCorrectLabel') });
      checkboxes.forEach(c => {
        expect(c).toBeEnabled();
        expect(c).toHaveAttribute('aria-readonly', 'true');
      });
      await fireEvent.click(checkboxes[1]);
      expect(checkboxes[0]).toBeChecked(); // a
      expect(checkboxes[1]).not.toBeChecked(); // b
      expect(checkboxes[2]).toBeChecked(); // c
    });

    it('hides add/move/delete buttons in view mode', () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
        mode: 'view',
        showAnswers: true,
      });
      expect(
        screen.queryByRole('button', { name: tr.$tr('addChoiceBtn') }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: tr.$tr('deleteChoiceBtn') }),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: moveDownName(1) })).not.toBeInTheDocument();
    });
  });

  describe('single choice warning', () => {
    const SINGLE_OPTION_XML = `<qti-choice-interaction response-identifier="RESPONSE" max-choices="1">
      <qti-prompt>Check the box to confirm.</qti-prompt>
      <qti-simple-choice identifier="a">I confirm</qti-simple-choice>
    </qti-choice-interaction>`;
    const singleOptionDecl =
      cardinality => `<qti-response-declaration identifier="RESPONSE" cardinality="${cardinality}" base-type="identifier">
      <qti-correct-response><qti-value>a</qti-value></qti-correct-response>
    </qti-response-declaration>`;
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));

    it.each([
      [QuestionType.SINGLE_SELECT, 'single'],
      [QuestionType.MULTI_SELECT, 'multiple'],
    ])(
      'warns without reporting an error when a %s question has only one choice',
      async (questionType, cardinality) => {
        renderEditor({
          interaction: blockWithDecl(SINGLE_OPTION_XML, singleOptionDecl(cardinality)),
          questionType,
        });
        expect(screen.getByText(tr.$tr('warningSingleChoice'))).toBeInTheDocument();
        expect(sendPoliteMessage).toHaveBeenCalledWith(tr.$tr('warningSingleChoice'));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      },
    );

    it('warns once deleting choices leaves only one', async () => {
      renderEditor({
        interaction: blockWithDecl(CHOICE_SINGLE_SELECT_XML, SINGLE_DECL),
        questionType: QuestionType.SINGLE_SELECT,
      });
      // Delete Venus and Earth, keeping Mercury, the correct choice.
      await fireEvent.click(deleteButtons()[2]);
      const lastDeleteButton = deleteButtons()[1];
      // Browsers fire focusout when the focused Delete button's row is removed; jsdom does not.
      await fireEvent.focusOut(lastDeleteButton);
      await fireEvent.click(lastDeleteButton);
      expect(screen.getByText(tr.$tr('warningSingleChoice'))).toBeInTheDocument();
      // Drag-sort reacts to that focusout a frame later; it must not talk over the warning.
      await nextFrame();
      expect(sendPoliteMessage).toHaveBeenLastCalledWith(tr.$tr('warningSingleChoice'));
    });

    it('announces the warning when it replaces the last error', async () => {
      renderEditor({
        interaction: block(SINGLE_OPTION_XML),
        questionType: QuestionType.MULTI_SELECT,
      });
      expect(screen.getByText(tr.errorNoCorrectAnswer$())).toBeInTheDocument();
      await fireEvent.click(screen.getByRole('checkbox', { name: tr.$tr('markCorrectLabel') }));
      expect(screen.getByText(tr.$tr('warningSingleChoice'))).toBeInTheDocument();
      expect(sendPoliteMessage).toHaveBeenCalledWith(tr.$tr('warningSingleChoice'));
    });

    it('does not warn when a valid question has several choices', async () => {
      renderEditor({
        interaction: blockWithDecl(CHOICE_SINGLE_SELECT_XML, SINGLE_DECL),
        questionType: QuestionType.SINGLE_SELECT,
      });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText(tr.$tr('warningSingleChoice'))).not.toBeInTheDocument();
      expect(sendPoliteMessage).not.toHaveBeenCalledWith(tr.$tr('warningSingleChoice'));
    });

    it('does not warn while the question has validation errors', async () => {
      const xml = `<qti-choice-interaction response-identifier="RESPONSE" max-choices="1">
        <qti-simple-choice identifier="a"></qti-simple-choice>
      </qti-choice-interaction>`;
      renderEditor({
        interaction: block(xml),
        questionType: QuestionType.SINGLE_SELECT,
      });
      expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
      expect(screen.queryByText(tr.$tr('warningSingleChoice'))).not.toBeInTheDocument();
      expect(sendPoliteMessage).not.toHaveBeenCalledWith(tr.$tr('warningSingleChoice'));
    });

    it('does not warn in view mode', async () => {
      renderEditor({
        interaction: blockWithDecl(SINGLE_OPTION_XML, singleOptionDecl('single')),
        questionType: QuestionType.SINGLE_SELECT,
        mode: 'view',
        showAnswers: true,
      });
      expect(screen.queryByText(tr.$tr('warningSingleChoice'))).not.toBeInTheDocument();
      expect(sendPoliteMessage).not.toHaveBeenCalledWith(tr.$tr('warningSingleChoice'));
    });
  });

  describe('too many choices warning', () => {
    const tooManyWarning = () => tr.$tr('warningTooManyChoices', { count: 5 });
    const choicesXml =
      count => `<qti-choice-interaction response-identifier="RESPONSE" max-choices="1">
      <qti-prompt>Pick one.</qti-prompt>
      ${Array.from(
        { length: count },
        (_, i) => `<qti-simple-choice identifier="c${i}">Option ${i}</qti-simple-choice>`,
      ).join('')}
    </qti-choice-interaction>`;
    const choicesDecl =
      cardinality => `<qti-response-declaration identifier="RESPONSE" cardinality="${cardinality}" base-type="identifier">
      <qti-correct-response><qti-value>c0</qti-value></qti-correct-response>
    </qti-response-declaration>`;
    const renderWithChoices = (count, questionType, cardinality, props = {}) =>
      renderEditor({
        interaction: blockWithDecl(choicesXml(count), choicesDecl(cardinality)),
        questionType,
        ...props,
      });
    describe.each([
      [QuestionType.SINGLE_SELECT, 'single'],
      [QuestionType.MULTI_SELECT, 'multiple'],
    ])('%s', (questionType, cardinality) => {
      it('does not warn at 5 choices', () => {
        renderWithChoices(5, questionType, cardinality);
        expect(screen.queryByText(tooManyWarning())).not.toBeInTheDocument();
        expect(sendPoliteMessage).not.toHaveBeenCalledWith(tooManyWarning());
      });

      it('warns and announces at 6 choices without reporting an error', () => {
        const { emitted } = renderWithChoices(6, questionType, cardinality);
        expect(
          within(screen.getByTestId('answersSection')).getByText(tooManyWarning()),
        ).toBeInTheDocument();
        expect(sendPoliteMessage).toHaveBeenCalledWith(tooManyWarning());
        expect(emitted()['update:errors'].at(-1)[0]).toEqual([]);
      });

      it('warns and announces as soon as a blank 6th choice is added', async () => {
        renderWithChoices(5, questionType, cardinality);
        await fireEvent.click(screen.getByRole('button', { name: tr.$tr('addChoiceBtn') }));
        expect(
          within(screen.getByTestId('answersSection')).getByText(tooManyWarning()),
        ).toBeInTheDocument();
        expect(sendPoliteMessage).toHaveBeenCalledWith(tooManyWarning());
      });

      it('stops warning once a choice is deleted, leaving 5', async () => {
        renderWithChoices(6, questionType, cardinality);
        await fireEvent.click(deleteButtons()[5]);
        expect(screen.queryByText(tooManyWarning())).not.toBeInTheDocument();
      });

      it('still adds a 7th choice, without announcing the warning again', async () => {
        renderWithChoices(6, questionType, cardinality);
        await fireEvent.click(screen.getByRole('button', { name: tr.$tr('addChoiceBtn') }));
        expect(deleteButtons()).toHaveLength(7);
        expect(openTextarea()).toHaveFocus();
        expect(sendPoliteMessage.mock.calls.filter(([m]) => m === tooManyWarning())).toHaveLength(
          1,
        );
      });

      it('does not warn in view mode', () => {
        renderWithChoices(6, questionType, cardinality, { mode: 'view', showAnswers: true });
        expect(screen.queryByText(tooManyWarning())).not.toBeInTheDocument();
        expect(sendPoliteMessage).not.toHaveBeenCalledWith(tooManyWarning());
      });
    });
  });

  describe('validation', () => {
    it('reports what is missing as soon as it renders', () => {
      // Validation is not debounced, so errors describe the state on screen from the start:
      // this fixture has no declaration, so no choice is marked correct.
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });

      expect(screen.getByText(tr.errorNoCorrectAnswer$())).toBeInTheDocument();
    });

    it('shows no errors for a question that is already complete', () => {
      renderEditor({
        interaction: blockWithDecl(CHOICE_SINGLE_SELECT_XML, SINGLE_DECL),
        questionType: QuestionType.SINGLE_SELECT,
      });

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('shows global errors (no correct choice) after a structural mutation', async () => {
      // Add a choice so we have 2+ choices — then the only error is no correct choice.
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      // Clicking Add choice mutates state, which validates straight away.
      await fireEvent.click(screen.getByRole('button', { name: /add choice/i }));
      await nextTick();

      // NO_CORRECT_ANSWER (and potentially others) should be shown after validation runs.
      expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    });

    it('keeps the selection control of an invalid choice', async () => {
      const user = userEvent.setup();
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      expect(screen.getAllByRole('radio')).toHaveLength(3);
      // The added choice starts empty, so validation flags it straight away.
      await user.click(screen.getByRole('button', { name: /add choice/i }));
      await nextTick();
      // The invalid one shows the error icon beside its radio.
      expect(screen.getAllByRole('button', { name: tr.$tr('deleteChoiceBtn') })).toHaveLength(4);
      expect(screen.getAllByRole('radio')).toHaveLength(4);
    });

    it('shows the empty-choice error as soon as a choice is added', async () => {
      renderEditor({
        interaction: blockWithDecl(CHOICE_SINGLE_SELECT_XML, SINGLE_DECL),
        questionType: QuestionType.SINGLE_SELECT,
      });
      await fireEvent.click(screen.getByRole('button', { name: /add choice/i }));
      await nextTick();

      expect(screen.getByText(tr.errorEmptyChoiceContent$())).toBeInTheDocument();
    });
  });

  describe('emits', () => {
    it('emits update:interaction for an edit made as the card closes', async () => {
      const { emitted, updateProps } = renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      fireEvent.click(screen.getByRole('button', { name: /add choice/i }));
      await updateProps({ mode: 'view' });
      expect(updates(emitted)).toHaveLength(1);
    });

    it('does not emit update:interaction on mount in edit mode', () => {
      const { emitted } = renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      expect(updates(emitted)).toHaveLength(0);
    });

    it('does not emit update:interaction when the mode changes', async () => {
      const { emitted, updateProps } = renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
        mode: 'view',
      });
      await updateProps({ mode: 'edit' });
      await updateProps({ mode: 'view' });
      expect(updates(emitted)).toHaveLength(0);
    });

    it('does not emit update:interaction when the question is retyped unchanged', async () => {
      const { emitted } = renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      await fireEvent.click(screen.getByRole('button', { name: tr.$tr('editQuestionLabel') }));
      await fireEvent.update(openTextarea(), openTextarea().value);
      expect(updates(emitted)).toHaveLength(0);
    });

    it('emits update:interaction once when switching to multiple select', async () => {
      const { emitted, updateProps } = renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      await updateProps({ questionType: QuestionType.MULTI_SELECT });
      expect(updates(emitted)).toHaveLength(1);
      expect(updates(emitted)[0][0].responseDeclarations[0]).toContain('cardinality="multiple"');
    });

    it('emits update:interaction after adding a choice', async () => {
      const { emitted } = renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      await fireEvent.click(screen.getByRole('button', { name: /add choice/i }));
      const { bodyXml } = updates(emitted).at(-1)[0];
      expect(bodyXml.match(/<qti-simple-choice/g)).toHaveLength(4);
    });
  });

  describe('Answer settings', () => {
    it('renders Answer settings section in edit mode', () => {
      renderEditor({
        interaction: block(CHOICE_MULTI_SELECT_XML),
        questionType: QuestionType.MULTI_SELECT,
      });
      expect(
        within(teleportContainer).getByText(tr.$tr('answerSettingsLabel')),
      ).toBeInTheDocument();
    });

    it('renders shuffle answers checkbox', () => {
      renderEditor({
        interaction: block(CHOICE_MULTI_SELECT_XML),
        questionType: QuestionType.MULTI_SELECT,
      });
      // KIconButton also has the same aria-label — use role=checkbox specifically
      expect(
        within(teleportContainer).getByRole('checkbox', { name: tr.$tr('shuffleAnswersLabel') }),
      ).toBeInTheDocument();
    });

    it('hides show-answer-count checkbox for single choice', () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      expect(
        within(teleportContainer).queryByRole('checkbox', { name: tr.$tr('showAnswerCountLabel') }),
      ).not.toBeInTheDocument();
    });

    it('shows show-answer-count checkbox for multi choice', () => {
      renderEditor({
        interaction: block(CHOICE_MULTI_SELECT_XML),
        questionType: QuestionType.MULTI_SELECT,
      });
      expect(
        within(teleportContainer).getByRole('checkbox', { name: tr.$tr('showAnswerCountLabel') }),
      ).toBeInTheDocument();
    });

    it('toggling shuffle emits updated XML with shuffle="true"', async () => {
      const { emitted } = renderEditor({
        interaction: block(CHOICE_MULTI_SELECT_XML),
        questionType: QuestionType.MULTI_SELECT,
      });
      await fireEvent.click(
        within(teleportContainer).getByRole('checkbox', { name: tr.$tr('shuffleAnswersLabel') }),
      );
      const latest = emitted()['update:interaction'].at(-1)[0];
      expect(latest.bodyXml).toContain('shuffle="true"');
    });

    it('clicking the info button next to shuffle opens a modal', async () => {
      renderEditor({
        interaction: block(CHOICE_MULTI_SELECT_XML),
        questionType: QuestionType.MULTI_SELECT,
      });
      const infoBtn = within(teleportContainer).getByRole('button', {
        name: tr.$tr('shuffleAnswersInfoTitle'),
      });
      await fireEvent.click(infoBtn);
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByText(tr.$tr('shuffleAnswersInfoBody'))).toBeInTheDocument();
    });

    it('KModal closes when the Close button is clicked', async () => {
      renderEditor({
        interaction: block(CHOICE_MULTI_SELECT_XML),
        questionType: QuestionType.MULTI_SELECT,
      });
      const infoBtn = within(teleportContainer).getByRole('button', {
        name: tr.$tr('shuffleAnswersInfoTitle'),
      });
      await fireEvent.click(infoBtn);
      await fireEvent.click(screen.getByRole('button', { name: tr.$tr('closeBtnLabel') }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  describe('on a new question', () => {
    const renderNew = async () => {
      renderNewQuestion(ChoiceInteractionEditor, {
        props: {
          mode: 'edit',
          questionType: QuestionType.SINGLE_SELECT,
          interaction: blankInteraction(QuestionType.SINGLE_SELECT),
          teleportTargetId: 'test-settings-target',
        },
        routes: new VueRouter(),
      });
      // The card has opened once its question has focus.
      await waitFor(() => expect(document.activeElement).toHaveValue(''));
    };

    it("shows an answer's messages once the author leaves it, and no other answer's", async () => {
      const user = userEvent.setup();
      await renderNew();
      await user.click(screen.getByRole('button', { name: tr.addChoiceBtn$() }));

      // The added answer opens focused.
      await user.tab();

      const [first, added] = within(screen.getByRole('list')).getAllByRole('listitem');
      expect(within(added).getByText(tr.errorEmptyChoiceContent$())).toBeInTheDocument();
      expect(within(first).queryByText(tr.errorEmptyChoiceContent$())).not.toBeInTheDocument();
      expect(screen.getByText(tr.errorNoCorrectAnswer$())).toBeInTheDocument();
    });
  });

  describe('on a question that is not new', () => {
    it('shows the messages of an answer the author adds once it is left', async () => {
      const user = userEvent.setup();
      renderExistingQuestion(ChoiceInteractionEditor, {
        props: {
          mode: 'edit',
          questionType: QuestionType.SINGLE_SELECT,
          interaction: blockWithDecl(CHOICE_SINGLE_SELECT_XML, SINGLE_DECL),
          teleportTargetId: 'test-settings-target',
        },
        routes: new VueRouter(),
      });
      const added = () => within(screen.getByRole('list')).getAllByRole('listitem').at(-1);
      await user.click(screen.getByRole('button', { name: tr.addChoiceBtn$() }));
      expect(within(added()).queryByText(tr.errorEmptyChoiceContent$())).not.toBeInTheDocument();

      // The added answer opens focused.
      await user.tab();

      expect(within(added()).getByText(tr.errorEmptyChoiceContent$())).toBeInTheDocument();
    });

    it('keeps focus on the radio of an added answer the author tabs back onto', async () => {
      const user = userEvent.setup();
      renderExistingQuestion(ChoiceInteractionEditor, {
        props: {
          mode: 'edit',
          questionType: QuestionType.SINGLE_SELECT,
          interaction: blockWithDecl(CHOICE_SINGLE_SELECT_XML, SINGLE_DECL),
          teleportTargetId: 'test-settings-target',
        },
        routes: new VueRouter(),
      });
      const added = () => within(screen.getByRole('list')).getAllByRole('listitem').at(-1);
      await user.click(screen.getByRole('button', { name: tr.addChoiceBtn$() }));

      // The added answer opens focused, and its radio comes just before it. Leaving the answer
      // shows its error.
      await user.tab({ shift: true });
      await nextTick();

      expect(within(added()).getByText(tr.errorEmptyChoiceContent$())).toBeInTheDocument();
      expect(within(added()).getByRole('radio')).toHaveFocus();
    });
  });

  describe('accessibility', () => {
    it('all radios have an accessible label', () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      screen.getAllByRole('radio').forEach(r => expect(r).toHaveAccessibleName());
    });

    it('all checkboxes have an accessible label', () => {
      renderEditor({
        interaction: block(CHOICE_MULTI_SELECT_XML),
        questionType: QuestionType.MULTI_SELECT,
      });
      screen.getAllByRole('checkbox').forEach(c => expect(c).toHaveAccessibleName());
    });

    it('renders the options as a list', () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      const list = screen.getByRole('list');
      // Asserted as an attribute, not a role: jsdom gives a bare <ol> the implicit list role,
      // so the explicit one Safari needs would be deletable with this test still green.
      expect(list).toHaveAttribute('role', 'list');
      const items = within(list).getAllByRole('listitem');
      expect(items).toHaveLength(3);
      items.forEach(item => expect(within(item).getAllByRole('radio')).toHaveLength(1));
    });

    it('keeps the radiogroup around the list across a re-render', async () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      const radiogroup = () => screen.getByRole('radiogroup', { name: tr.$tr('answersLabel') });
      expect(radiogroup()).toContainElement(screen.getByRole('list'));

      // Binding an `undefined` role on the wrapper makes Vue strip the role
      // KRadioButtonGroup set on its own root, but only on a later patch.
      await fireEvent.click(screen.getByRole('button', { name: tr.$tr('addChoiceBtn') }));
      expect(radiogroup()).toContainElement(screen.getByRole('list'));
    });

    it('groups multi-select options under the answers header', () => {
      renderEditor({
        interaction: block(CHOICE_MULTI_SELECT_XML),
        questionType: QuestionType.MULTI_SELECT,
      });
      const group = screen.getByRole('group', { name: tr.$tr('answersLabel') });
      expect(group).toContainElement(screen.getByRole('list'));
    });

    it('icon buttons have accessible labels', () => {
      renderEditor({
        interaction: block(CHOICE_SINGLE_SELECT_XML),
        questionType: QuestionType.SINGLE_SELECT,
      });
      screen.getAllByRole('button').forEach(b => expect(b).toHaveAccessibleName());
    });
  });

  // The default state is one empty choice, which validation flags immediately now that it
  // is not debounced — so the row is counted by its delete button, its radio having been
  // replaced by the error icon.
  describe('graceful fallback', () => {
    it('renders default interaction state when bodyXml is empty', () => {
      renderEditor({ interaction: block(''), questionType: QuestionType.SINGLE_SELECT });
      expect(screen.getAllByRole('button', { name: tr.$tr('deleteChoiceBtn') })).toHaveLength(1);
    });

    it('renders default interaction state when XML is malformed', () => {
      renderEditor({ interaction: block('<unclosed'), questionType: QuestionType.SINGLE_SELECT });
      expect(screen.getAllByRole('button', { name: tr.$tr('deleteChoiceBtn') })).toHaveLength(1);
    });
  });
});
