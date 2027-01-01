import Vue, { nextTick } from 'vue';
import { render, screen, fireEvent, within } from '@testing-library/vue';
import VueRouter from 'vue-router';
import QTIEditor from '../index.vue';
import { qtiEditorStrings } from '../qtiEditorStrings';
import { AssessmentItemTypes } from '../constants';
import { VALID_CHOICE_ITEM_DOCUMENT } from '../utils/testingFixtures';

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

const editButton = () => screen.getByRole('button', { name: toolbarLabelEdit$() });

// jsdom implements no layout, so it has no scrollIntoView for an opening card to call.
beforeAll(() => {
  Element.prototype.scrollIntoView = jest.fn();
});
afterAll(() => {
  delete Element.prototype.scrollIntoView;
});

describe('QTIEditor', () => {
  it('identifies the edited question in an update', async () => {
    const { emitted } = renderComponent([QTI_ITEM]);
    await fireEvent.click(editButton());
    await fireEvent.click(screen.getByRole('button', { name: /add choice/i }));

    expect(emitted().update).toEqual([
      [[{ ...QTI_ITEM, raw_data: expect.any(String) }], QTI_ITEM.assessment_id],
    ]);
  });

  it('emits only the remaining list on delete', async () => {
    const { emitted } = renderComponent([QTI_ITEM]);
    await nextTick();
    await fireEvent.click(screen.getByRole('button', { name: /options/i }));
    await fireEvent.click(await screen.findByText(qtiEditorStrings.toolbarLabelDelete$()));

    expect(emitted().update).toEqual([[[]]]);
  });

  describe('opening a question', () => {
    it('opens a question from its Edit action', async () => {
      renderComponent([QTI_ITEM]);
      await fireEvent.click(editButton());
      expect(screen.getByRole('button', { name: closeBtnLabel$() })).toBeInTheDocument();
    });

    it('keeps a removed question closed when it returns', async () => {
      const otherItem = { ...QTI_ITEM, assessment_id: 'other-item' };
      const { updateProps } = renderComponent([QTI_ITEM, otherItem]);
      const closeButton = () => screen.queryByRole('button', { name: closeBtnLabel$() });

      await fireEvent.click(screen.getAllByRole('button', { name: toolbarLabelEdit$() })[0]);
      await updateProps({ assessments: [otherItem] });
      expect(closeButton()).not.toBeInTheDocument();

      await updateProps({ assessments: [QTI_ITEM, otherItem] });
      expect(closeButton()).not.toBeInTheDocument();

      await updateProps({ assessments: [otherItem] });
      await fireEvent.click(editButton());
      expect(closeButton()).toBeInTheDocument();
    });

    it('closes the active question when the assessment list becomes null', async () => {
      const { updateProps } = renderComponent([QTI_ITEM]);
      await fireEvent.click(editButton());
      screen.getByRole('button', { name: closeBtnLabel$() }).focus();
      await updateProps({ assessments: null });
      expect(screen.getByRole('button', { name: newQuestionBtnLabel$() })).toHaveFocus();
      await updateProps({ assessments: [QTI_ITEM] });

      expect(editButton()).toBeEnabled();
    });

    it('moves focus away from Edit when a replacement disables it', async () => {
      const { updateProps } = renderComponent([QTI_ITEM]);
      const edit = editButton();
      edit.focus();

      await updateProps({ assessments: [{ ...QTI_ITEM, raw_data: '<broken>' }] });

      expect(edit).toBeDisabled();
      expect(screen.getByTestId('item')).toHaveFocus();
    });

    it('announces that the last question was removed', async () => {
      const { updateProps } = renderComponent([QTI_ITEM]);
      const status = screen.getByRole('status');
      expect(status).toBeEmptyDOMElement();

      await updateProps({ assessments: [] });

      expect(screen.getByRole('status')).toBe(status);
      expect(status).toHaveTextContent(qtiEditorStrings.noQuestionsPlaceholder$());
    });

    it('recovers focus from Show answers and adds a question to a null list', async () => {
      const { updateProps, emitted } = renderComponent([QTI_ITEM]);
      screen.getByRole('checkbox', { name: qtiEditorStrings.showAnswers$() }).focus();
      await updateProps({ assessments: null });
      const addButton = screen.getByRole('button', { name: newQuestionBtnLabel$() });
      expect(addButton).toHaveFocus();
      await fireEvent.click(addButton);
      expect(emitted().update[0][0]).toHaveLength(1);
    });

    it('focuses Options when Close reveals an unreadable question', async () => {
      const { updateProps } = renderComponent([QTI_ITEM]);
      await fireEvent.click(editButton());
      await updateProps({ assessments: [{ ...QTI_ITEM, raw_data: '<broken>' }] });
      const close = screen.getByRole('button', { name: closeBtnLabel$() });
      close.focus();
      await fireEvent.click(close);
      expect(screen.getByRole('button', { name: /options/i })).toHaveFocus();
    });

    it('recovers focus only in the list owning the removed question', async () => {
      const first = renderComponent([QTI_ITEM]);
      const second = renderComponent([QTI_ITEM]);
      within(second.container).getByRole('button', { name: toolbarLabelEdit$() }).focus();

      await Promise.all([
        first.updateProps({ assessments: [] }),
        second.updateProps({ assessments: [] }),
      ]);

      expect(
        within(second.container).getByRole('button', { name: newQuestionBtnLabel$() }),
      ).toHaveFocus();
    });

    it('recovers focus from the removed question’s Options menu', async () => {
      const { updateProps } = renderComponent([QTI_ITEM]);
      await nextTick();
      await fireEvent.click(screen.getByRole('button', { name: /options/i }));
      const option = await screen.findByText(qtiEditorStrings.toolbarLabelDelete$());
      option.closest('[tabindex]').focus();
      expect(document.activeElement).toContainElement(option);
      await updateProps({ assessments: [] });
      expect(screen.getByRole('button', { name: newQuestionBtnLabel$() })).toHaveFocus();
    });

    it('opens a new question after an intervening list update', async () => {
      const otherItem = { ...QTI_ITEM, assessment_id: 'other-item' };
      const { updateProps, emitted } = renderComponent([QTI_ITEM, otherItem]);
      await fireEvent.click(screen.getByRole('button', { name: newQuestionBtnLabel$() }));
      const [[updatedItems]] = emitted().update;

      await updateProps({ assessments: [otherItem, QTI_ITEM] });
      await updateProps({ assessments: updatedItems });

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
});
