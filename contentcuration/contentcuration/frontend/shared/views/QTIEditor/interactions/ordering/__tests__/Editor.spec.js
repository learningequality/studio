import { render, screen, fireEvent, within, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { nextTick } from 'vue';
import VueRouter from 'vue-router';
import useKLiveRegion from 'kolibri-design-system/lib/composables/useKLiveRegion';
import OrderingEditor from '../Editor.vue';
import { renderFocused } from '../../__tests__/renderFocused';
import { renderExistingQuestion, renderNewQuestion } from '../../__tests__/renderInCard';

import {
  ORDERING_XML,
  ORDERING_DECL_XML,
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

// `useDraggableUniverse` destructures this composable too, so the automock has to return
// a usable object rather than undefined.
jest.mock('kolibri-design-system/lib/composables/useKLiveRegion');

let sendPoliteMessage;

beforeEach(() => {
  mockSortableInstances = [];
  sendPoliteMessage = jest.fn();
  useKLiveRegion.mockReturnValue({ sendPoliteMessage });
});

const itemLabel = number => tr.$tr('orderingItemLabel', { number });
const moveUpName = number => dragTr.$tr('moveItemUpLabel', { item: itemLabel(number) });
const moveDownName = number => dragTr.$tr('moveItemDownLabel', { item: itemLabel(number) });

// `focused` renders it as its card does when the card opens.
const renderEditor = (props = {}, { focused = false } = {}) =>
  (focused ? renderFocused : render)(OrderingEditor, {
    props: { mode: 'edit', ...props },
    routes: new VueRouter(),
  });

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

// The mock TipTapEditor renders a <textarea> only for the editor that is open.
const openTextarea = () => screen.queryAllByRole('textbox').find(el => el.tagName === 'TEXTAREA');

describe('OrderingEditor', () => {
  describe('edit mode rendering', () => {
    it('opens the question for editing, and focuses it, when its card opens', async () => {
      renderEditor(
        {
          interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
          questionType: QuestionType.ORDERING,
        },
        { focused: true },
      );
      await nextTick();
      expect(
        screen.queryByRole('button', { name: tr.$tr('editQuestionLabel') }),
      ).not.toBeInTheDocument();
      expect(openTextarea().value).toContain('Arrange the planets');
      await waitFor(() => expect(openTextarea()).toHaveFocus());
    });

    it('leaves the question closed, and focus where it was, when it only mounts', async () => {
      renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      await nextTick();
      expect(screen.getByRole('button', { name: tr.$tr('editQuestionLabel') })).toBeInTheDocument();
      expect(document.body).toHaveFocus();
    });

    it('renders the prompt text from the XML', () => {
      renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      // TipTapEditor mock renders `value` as-is in a <p>; use partial text match.
      expect(screen.getByText(/Arrange the planets/)).toBeInTheDocument();
    });

    it('renders a numbered position badge for each item', () => {
      renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      // Items fixture has 3 items — badges "1", "2", "3"
      expect(screen.getByText('1')).toBeInTheDocument();
      expect(screen.getByText('2')).toBeInTheDocument();
      expect(screen.getByText('3')).toBeInTheDocument();
    });

    it('renders item content text for each item', () => {
      renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      expect(screen.getByText('Mercury')).toBeInTheDocument();
      expect(screen.getByText('Venus')).toBeInTheDocument();
      expect(screen.getByText('Earth')).toBeInTheDocument();
    });

    it('renders the correct order header', () => {
      renderEditor({
        interaction: block(ORDERING_XML),
        questionType: QuestionType.ORDERING,
      });
      expect(screen.getByText(tr.$tr('correctOrderLabel'))).toBeInTheDocument();
    });

    it('renders the "Learners will see these shuffled" description', () => {
      renderEditor({
        interaction: block(ORDERING_XML),
        questionType: QuestionType.ORDERING,
      });
      expect(screen.getByText(tr.$tr('correctOrderDescription'))).toBeInTheDocument();
    });

    it('renders the Add option button', () => {
      renderEditor({
        interaction: block(ORDERING_XML),
        questionType: QuestionType.ORDERING,
      });
      expect(screen.getByRole('button', { name: tr.$tr('addItemBtn') })).toBeInTheDocument();
    });

    it('adds a new item row when Add option is clicked', async () => {
      renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      await fireEvent.click(screen.getByRole('button', { name: tr.$tr('addItemBtn') }));
      // 3 original + 1 new = position badge "4"
      expect(screen.getByText('4')).toBeInTheDocument();
    });

    it('hides move-up on the first item and move-down on the last', () => {
      renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      // `v-show` hides the out-of-range control, dropping it out of the accessibility tree
      expect(screen.queryByRole('button', { name: moveUpName(1) })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: moveUpName(2) })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: moveUpName(3) })).toBeInTheDocument();

      expect(screen.getByRole('button', { name: moveDownName(1) })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: moveDownName(2) })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: moveDownName(3) })).not.toBeInTheDocument();
    });

    it('renders the items as a list', () => {
      renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      const list = screen.getByRole('list');
      // Asserted as an attribute, not a role: jsdom gives a bare <ol> the implicit list role,
      // so the explicit one Safari needs would be deletable with this test still green.
      expect(list).toHaveAttribute('role', 'list');
      expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    });

    it('reorders the items when a row is dragged to a new position', async () => {
      const { emitted } = renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      await dragFirstRowToLast();

      const { bodyXml } = emitted()['update:interaction'].pop()[0];
      expect(bodyXml.indexOf('identifier="order_aaa11111"')).toBeGreaterThan(
        bodyXml.indexOf('identifier="order_ccc33333"'),
      );
    });

    it('reorders the items when a row is moved down by keyboard', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      await user.click(screen.getByRole('button', { name: moveDownName(1) }));
      const { bodyXml } = emitted()['update:interaction'].pop()[0];
      expect(bodyXml.indexOf('identifier="order_bbb22222"')).toBeLessThan(
        bodyXml.indexOf('identifier="order_aaa11111"'),
      );
    });

    it('announces the moved item and its new position', async () => {
      const user = userEvent.setup();
      renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      await user.click(screen.getByRole('button', { name: moveUpName(2) }));

      expect(sendPoliteMessage).toHaveBeenCalledWith(
        dragTr.$tr('itemMovedToPosition', { item: itemLabel(2), position: 1, total: 3 }),
      );
    });

    it('keeps focus on the move-up button of the item that moved', async () => {
      const user = userEvent.setup();
      renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      await user.click(screen.getByRole('button', { name: moveUpName(3) }));

      // The moved item is now second, so its widget is the one labelled for position 2.
      expect(screen.getByRole('button', { name: moveUpName(2) })).toHaveFocus();
    });

    it('moves focus to the move-down button when an item lands first', async () => {
      const user = userEvent.setup();
      renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      await user.click(screen.getByRole('button', { name: moveUpName(2) }));

      // First position hides move-up, so focus has to fall back to move-down.
      expect(screen.getByRole('button', { name: moveDownName(1) })).toHaveFocus();
    });

    it('disables delete button when only one item remains', async () => {
      const singleItemXml = `<qti-order-interaction response-identifier="RESPONSE" orientation="vertical" shuffle="true">
        <qti-simple-choice identifier="order_aaa11111">Mercury</qti-simple-choice>
      </qti-order-interaction>`;
      renderEditor({
        interaction: block(singleItemXml),
        questionType: QuestionType.ORDERING,
      });
      expect(
        screen.getByRole('button', { name: tr.$tr('deleteItemBtn', { number: 1 }) }),
      ).toBeDisabled();
    });
  });

  describe('view mode', () => {
    it('hides items when mode=view and showAnswers=false', () => {
      renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
        mode: 'view',
        showAnswers: false,
      });
      expect(screen.queryByText('Mercury')).not.toBeInTheDocument();
    });

    it('shows items in correct order when mode=view and showAnswers=true', () => {
      renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
        mode: 'view',
        showAnswers: true,
      });
      expect(screen.getByText('Mercury')).toBeInTheDocument();
      expect(screen.getByText('Venus')).toBeInTheDocument();
      expect(screen.getByText('Earth')).toBeInTheDocument();
    });

    it('hides the Add option button in view mode', () => {
      renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
        mode: 'view',
        showAnswers: true,
      });
      expect(screen.queryByRole('button', { name: tr.$tr('addItemBtn') })).not.toBeInTheDocument();
    });

    it('hides move/delete buttons in view mode', () => {
      renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
        mode: 'view',
        showAnswers: true,
      });
      expect(
        screen.queryByRole('button', { name: tr.$tr('deleteItemBtn', { number: 1 }) }),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: moveDownName(1) })).not.toBeInTheDocument();
    });
  });

  describe('emits', () => {
    it('emits update:interaction for an edit made as the card closes', async () => {
      const { emitted, updateProps } = renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      fireEvent.click(screen.getByRole('button', { name: tr.$tr('addItemBtn') }));
      await updateProps({ mode: 'view' });
      expect(updates(emitted)).toHaveLength(1);
      expect(updates(emitted)[0][0].bodyXml.match(/<qti-simple-choice/g)).toHaveLength(4);
    });

    it('does not emit update:interaction on mount in edit mode', () => {
      const { emitted } = renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      expect(updates(emitted)).toHaveLength(0);
    });

    it('does not emit update:interaction when the mode changes', async () => {
      const { emitted, updateProps } = renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
        mode: 'view',
      });
      await updateProps({ mode: 'edit' });
      await updateProps({ mode: 'view' });
      expect(updates(emitted)).toHaveLength(0);
    });

    it('does not emit update:interaction when the question is retyped unchanged', async () => {
      const { emitted } = renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      await fireEvent.click(screen.getByRole('button', { name: tr.$tr('editQuestionLabel') }));
      await fireEvent.update(openTextarea(), openTextarea().value);
      expect(updates(emitted)).toHaveLength(0);
    });

    it('emits update:interaction after adding an item', async () => {
      const { emitted } = renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      await fireEvent.click(screen.getByRole('button', { name: tr.$tr('addItemBtn') }));
      const { bodyXml } = updates(emitted).at(-1)[0];
      expect(bodyXml.match(/<qti-simple-choice/g)).toHaveLength(4);
    });

    it('does not emit update:interaction in view mode', async () => {
      const { emitted } = renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
        mode: 'view',
        showAnswers: true,
      });
      expect(updates(emitted)).toHaveLength(0);
    });
  });

  describe('validation', () => {
    it('shows no errors for a question that is already complete', () => {
      renderEditor({
        interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        questionType: QuestionType.ORDERING,
      });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('reports what is missing as soon as the state changes', async () => {
      renderEditor({
        interaction: block(''),
        questionType: QuestionType.ORDERING,
      });
      await fireEvent.click(screen.getByRole('button', { name: tr.$tr('addItemBtn') }));
      await nextTick();

      expect(screen.getByText(tr.errorPromptRequired$())).toBeInTheDocument();
    });
  });

  describe('too many items warning', () => {
    const tooManyWarning = () => tr.$tr('warningTooManyOrderItems', { count: 5 });
    const ids = count => Array.from({ length: count }, (_, i) => `item${i}`);
    const itemsXml =
      count => `<qti-order-interaction response-identifier="RESPONSE" orientation="vertical" shuffle="true">
      <qti-prompt><p>Put these in order.</p></qti-prompt>
      ${ids(count)
        .map(id => `<qti-simple-choice identifier="${id}">Item ${id}</qti-simple-choice>`)
        .join('')}
    </qti-order-interaction>`;
    const itemsDecl =
      count => `<qti-response-declaration identifier="RESPONSE" cardinality="ordered" base-type="identifier">
      <qti-correct-response>
        ${ids(count)
          .map(id => `<qti-value>${id}</qti-value>`)
          .join('')}
      </qti-correct-response>
    </qti-response-declaration>`;
    const renderWithItems = (count, props = {}) =>
      renderEditor({
        interaction: blockWithDecl(itemsXml(count), itemsDecl(count)),
        questionType: QuestionType.ORDERING,
        ...props,
      });

    it('does not warn at 5 items', () => {
      renderWithItems(5);
      expect(screen.queryByText(tooManyWarning())).not.toBeInTheDocument();
      expect(sendPoliteMessage).not.toHaveBeenCalledWith(tooManyWarning());
    });

    it('warns and announces at 6 items without reporting an error', () => {
      const { emitted } = renderWithItems(6);
      expect(
        within(screen.getByTestId('itemsSection')).getByText(tooManyWarning()),
      ).toBeInTheDocument();
      expect(sendPoliteMessage).toHaveBeenCalledWith(tooManyWarning());
      expect(emitted()['update:errors'].at(-1)[0]).toEqual([]);
    });

    it('warns and announces as soon as a blank 6th item is added', async () => {
      renderWithItems(5);
      await fireEvent.click(screen.getByRole('button', { name: tr.$tr('addItemBtn') }));
      expect(
        within(screen.getByTestId('itemsSection')).getByText(tooManyWarning()),
      ).toBeInTheDocument();
      expect(sendPoliteMessage).toHaveBeenCalledWith(tooManyWarning());
    });

    it('stops warning once an item is deleted, leaving 5', async () => {
      renderWithItems(6);
      await fireEvent.click(
        screen.getByRole('button', { name: tr.$tr('deleteItemBtn', { number: 6 }) }),
      );
      expect(screen.queryByText(tooManyWarning())).not.toBeInTheDocument();
    });

    it('still adds a 7th item, without announcing the warning again', async () => {
      renderWithItems(6);
      await fireEvent.click(screen.getByRole('button', { name: tr.$tr('addItemBtn') }));
      expect(
        screen.getByRole('button', { name: tr.$tr('deleteItemBtn', { number: 7 }) }),
      ).toBeInTheDocument();
      expect(openTextarea()).toHaveFocus();
      expect(sendPoliteMessage.mock.calls.filter(([m]) => m === tooManyWarning())).toHaveLength(1);
    });

    it('does not warn in view mode', () => {
      renderWithItems(6, { mode: 'view', showAnswers: true });
      expect(screen.queryByText(tooManyWarning())).not.toBeInTheDocument();
      expect(sendPoliteMessage).not.toHaveBeenCalledWith(tooManyWarning());
    });
  });

  describe('graceful fallback', () => {
    it('renders default state when bodyXml is empty', () => {
      renderEditor({ interaction: block(''), questionType: QuestionType.ORDERING });
      // Default state now seeds 1 item
      expect(screen.getByText('1')).toBeInTheDocument();
      // Should show the 'Add option' button
      expect(screen.getByRole('button', { name: tr.$tr('addItemBtn') })).toBeInTheDocument();
    });
  });

  describe('on a new question', () => {
    it("shows an item's messages once the author leaves it, and no other item's", async () => {
      const user = userEvent.setup();
      renderNewQuestion(OrderingEditor, {
        props: {
          mode: 'edit',
          questionType: QuestionType.ORDERING,
          interaction: blankInteraction(QuestionType.ORDERING),
        },
        routes: new VueRouter(),
      });
      await user.click(screen.getByRole('button', { name: tr.addItemBtn$() }));

      // The added item opens focused.
      await user.tab();

      const [first, added] = within(
        screen.getByRole('list', { name: tr.correctOrderLabel$() }),
      ).getAllByRole('listitem');
      expect(within(added).getByText(tr.errorEmptyItemContent$())).toBeInTheDocument();
      expect(within(first).queryByText(tr.errorEmptyItemContent$())).not.toBeInTheDocument();
    });
  });

  describe('on a question that is not new', () => {
    it('shows the messages of an item the author adds once it is left', async () => {
      const user = userEvent.setup();
      renderExistingQuestion(OrderingEditor, {
        props: {
          mode: 'edit',
          questionType: QuestionType.ORDERING,
          interaction: blockWithDecl(ORDERING_XML, ORDERING_DECL_XML),
        },
        routes: new VueRouter(),
      });
      const added = () =>
        within(screen.getByRole('list', { name: tr.correctOrderLabel$() }))
          .getAllByRole('listitem')
          .at(-1);
      await user.click(screen.getByRole('button', { name: tr.addItemBtn$() }));
      expect(within(added()).queryByText(tr.errorEmptyItemContent$())).not.toBeInTheDocument();

      // The added item opens focused.
      await user.tab();

      expect(within(added()).getByText(tr.errorEmptyItemContent$())).toBeInTheDocument();
    });
  });
});
