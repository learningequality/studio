import Vue, { nextTick } from 'vue';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import VueRouter from 'vue-router';
import QTIEditor from '../index.vue';
import { qtiEditorStrings } from '../qtiEditorStrings';
import { AssessmentItemTypes } from '../constants';
import {
  VALID_CHOICE_ITEM_DOCUMENT,
  CHOICE_ITEM_DOCUMENT_NO_CORRECT_ANSWER,
} from '../utils/testingFixtures';

jest.mock('shared/views/TipTapEditor/TipTapEditor/TipTapEditor');
jest.mock('kolibri-design-system/lib/composables/useKResponsiveWindow', () => {
  const { ref } = require('vue');
  return {
    __esModule: true,
    default: () => ({ windowIsSmall: ref(false), windowIsLarge: ref(true) }),
  };
});

const {
  toolbarLabelEdit$,
  closeBtnLabel$,
  newQuestionBtnLabel$,
  typeLabel$,
  responseTypeLabel$,
  orderingLabel$,
  matchLabel$,
  addRowBtn$,
  textEntryLabel$,
  numericLabel$,
  answerTextPlaceholder$,
  addItemBtn$,
  addChoiceBtn$,
  editAnswerOptionLabel$,
  changeQuestionTypeAction$,
  errorTooFewChoices$,
  errorEmptyItemContent$,
  errorPromptRequired$,
  errorNoCorrectAnswer$,
  errorEmptyChoiceContent$,
  errorInvalidNumericValue$,
  unsupportedItemMessage$,
  deleteUnsupportedItemMessage$,
} = qtiEditorStrings;

const QTI_ITEM = {
  assessment_id: 'qti-item',
  type: AssessmentItemTypes.QTI,
  raw_data: VALID_CHOICE_ITEM_DOCUMENT,
};

const renderComponent = assessments =>
  render(QTIEditor, {
    props: { assessments },
    routes: new VueRouter(),
  });

/** Renders the editor as AssessmentTab does, saving each list it emits back into its props. */
const renderSaving = assessments => {
  const view = render(QTIEditor, {
    props: { assessments },
    listeners: { update: list => view.updateProps({ assessments: list }) },
    routes: new VueRouter(),
  });
  return view;
};

// Every message, announced or not.
const messages = () =>
  [...document.querySelectorAll('.validation-message')].map(message => message.textContent.trim());

const editButton = () => screen.getByRole('button', { name: toolbarLabelEdit$() });

// jsdom implements no layout, so it has no scrollIntoView for an opening card to call.
beforeAll(() => {
  Element.prototype.scrollIntoView = jest.fn();
});
afterAll(() => {
  delete Element.prototype.scrollIntoView;
});

describe('QTIEditor', () => {
  describe('opening a question', () => {
    it('opens a question from its Edit action', async () => {
      renderComponent([QTI_ITEM]);
      await fireEvent.click(editButton());
      expect(screen.getByRole('button', { name: closeBtnLabel$() })).toBeInTheDocument();
    });

    it('opens a question when its card is clicked', async () => {
      renderComponent([QTI_ITEM]);
      await fireEvent.click(screen.getByTestId('item'));
      expect(screen.getByRole('button', { name: closeBtnLabel$() })).toBeInTheDocument();
    });

    it('keeps a question closed after its Close button is clicked', async () => {
      renderComponent([QTI_ITEM]);
      await fireEvent.click(editButton());
      // A real click lets Vue re-render between listeners as it bubbles, so the card already
      // sees itself closed when the click reaches it. Flushing synchronously reproduces that.
      Vue.config.async = false;
      try {
        await fireEvent.click(screen.getByRole('button', { name: closeBtnLabel$() }));
      } finally {
        Vue.config.async = true;
      }
      expect(screen.queryByRole('button', { name: closeBtnLabel$() })).not.toBeInTheDocument();
    });

    it('moves focus to the Edit action when a question is closed', async () => {
      // The Close button goes with the card, taking focus with it.
      renderComponent([QTI_ITEM]);
      await fireEvent.click(editButton());
      await fireEvent.click(screen.getByRole('button', { name: closeBtnLabel$() }));
      await nextTick();
      expect(editButton()).toHaveFocus();
    });

    it('offers no Edit action on a question that is already open', async () => {
      renderComponent([QTI_ITEM]);
      await fireEvent.click(editButton());
      expect(editButton()).toBeDisabled();
    });

    it('offers no Edit action on an item authored elsewhere', () => {
      renderComponent([
        { assessment_id: 'perseus-item', type: 'perseus_question', raw_data: '{}' },
      ]);
      expect(editButton()).toBeDisabled();
    });

    it('offers no Edit action on a question whose XML cannot be read', () => {
      renderComponent([
        {
          assessment_id: 'broken-item',
          type: AssessmentItemTypes.QTI,
          raw_data: '<qti-assessment-item><oops>',
        },
      ]);
      const message = screen.getByTestId('unsupportedMessage');
      expect(message).toHaveTextContent(deleteUnsupportedItemMessage$());
      expect(message).not.toHaveTextContent(unsupportedItemMessage$());
      expect(editButton()).toBeDisabled();
    });
  });

  describe('validation messages', () => {
    // The new question opens with its question focused.
    const addQuestion = async () => {
      await fireEvent.click(screen.getByRole('button', { name: newQuestionBtnLabel$() }));
      await waitFor(() => expect(document.activeElement).toHaveValue(''));
    };

    it('shows none on a question it creates, which it still counts as incomplete', async () => {
      renderSaving([]);

      await addQuestion();

      expect(messages()).toEqual([]);
      expect(screen.getByTestId('incompleteIndicator')).toBeInTheDocument();
    });

    it("shows a created question's messages once the author leaves its question", async () => {
      const user = userEvent.setup();
      renderSaving([]);
      await addQuestion();

      await user.tab();

      expect(messages()).toEqual([errorPromptRequired$()]);
    });

    it("shows a created question's messages once it is closed", async () => {
      renderSaving([]);
      await addQuestion();

      await fireEvent.click(screen.getByRole('button', { name: closeBtnLabel$() }));
      // A closed card shows only its question; open it again to see the rest.
      expect(messages()).toEqual([errorPromptRequired$()]);
      await fireEvent.click(editButton());

      expect(messages()).toEqual([
        errorPromptRequired$(),
        errorNoCorrectAnswer$(),
        errorEmptyChoiceContent$(),
      ]);
    });

    it('shows the messages of a question it did not create from the start', async () => {
      renderSaving([
        {
          assessment_id: 'incomplete-item',
          type: AssessmentItemTypes.QTI,
          raw_data: CHOICE_ITEM_DOCUMENT_NO_CORRECT_ANSWER,
        },
      ]);

      await fireEvent.click(editButton());

      expect(messages()).toContain(errorNoCorrectAnswer$());
    });

    describe('after a type change', () => {
      async function changeType(user, label) {
        const selector = screen.getByRole('group', { name: typeLabel$() });
        await user.click(within(selector).getByText(responseTypeLabel$()));
        // The open list's option; the selector shows only the type picked.
        await user.click(screen.getByText(label));
      }

      async function changeTypeToOrdering(user) {
        await changeType(user, orderingLabel$());
        // Nothing an ordering question cannot hold is lost, so nothing asks to confirm.
        expect(
          screen.queryByRole('button', { name: changeQuestionTypeAction$() }),
        ).not.toBeInTheDocument();
        await screen.findByRole('button', { name: addItemBtn$() });
      }

      it('keeps the parts of a blank new question quiet', async () => {
        const user = userEvent.setup();
        renderSaving([]);
        await addQuestion();

        await changeTypeToOrdering(user);

        // Picking the type left the question, which shows that it is required.
        expect(messages()).toEqual([errorPromptRequired$()]);
      });

      it('keeps the new parts quiet though the author left parts of the old type', async () => {
        const user = userEvent.setup();
        renderSaving([]);
        await addQuestion();
        await user.click(
          screen.getByRole('button', { name: editAnswerOptionLabel$({ number: 1 }) }),
        );
        // Opens a new choice, which leaves the first.
        await user.click(screen.getByRole('button', { name: addChoiceBtn$() }));
        expect(messages()).toContain(errorEmptyChoiceContent$());

        // A match question's rows answer to the same part as the choices did.
        await changeType(user, matchLabel$());
        await screen.findByRole('button', { name: addRowBtn$() });

        expect(messages()).toEqual([errorPromptRequired$()]);
      });

      it('keeps the parts quiet when a later change leaves the question blank', async () => {
        const user = userEvent.setup();
        renderSaving([]);
        await addQuestion();
        await user.click(
          screen.getByRole('button', { name: editAnswerOptionLabel$({ number: 1 }) }),
        );
        await user.keyboard('Cat');
        await changeTypeToOrdering(user);

        // Match drops the items, the question's only content, once the author confirms.
        await changeType(user, matchLabel$());
        await user.click(screen.getByRole('button', { name: changeQuestionTypeAction$() }));
        await screen.findByRole('button', { name: addRowBtn$() });

        expect(messages()).toEqual([errorPromptRequired$()]);
      });

      it('shows what to fix in the parts it carried over', async () => {
        const user = userEvent.setup();
        renderSaving([]);
        await addQuestion();
        await user.keyboard('Q');

        await changeTypeToOrdering(user);

        expect(messages()).toEqual(
          expect.arrayContaining([errorTooFewChoices$(), errorEmptyItemContent$()]),
        );
      });

      it('shows what to fix in a typed answer it carried over', async () => {
        const user = userEvent.setup();
        renderSaving([]);
        await addQuestion();
        await changeType(user, textEntryLabel$());
        await user.type(await screen.findByLabelText(answerTextPlaceholder$()), 'cat');

        await changeType(user, numericLabel$());

        const examples = { integer: '12', decimal: '0.5', negative: '-3.14' };
        await waitFor(() => expect(messages()).toContain(errorInvalidNumericValue$(examples)));
      });
    });
  });
});
