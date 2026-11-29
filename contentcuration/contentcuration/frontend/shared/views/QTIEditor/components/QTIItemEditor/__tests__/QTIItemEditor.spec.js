import { render, screen, fireEvent, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import VueRouter from 'vue-router';
import QTIItemEditor from '../index.vue';
import { qtiEditorStrings } from '../../../qtiEditorStrings';
import { AssessmentItemTypes } from '../../../constants';
import {
  VALID_CHOICE_ITEM_DOCUMENT,
  CHOICE_ITEM_DOCUMENT_NO_CORRECT_ANSWER,
  CHOICE_ITEM_DOCUMENT_NO_CORRECT_ANSWER_WITH_STIMULUS,
  ORDERING_ITEM_DOCUMENT_NO_PROMPT,
  CHOICE_ITEM_DOCUMENT_WITH_HINTS_AND_STIMULUS,
  CHOICE_ITEM_DOCUMENT_WITH_STIMULUS,
  FREE_RESPONSE_ITEM_DOCUMENT,
  NUMERIC_ITEM_DOCUMENT,
  NO_INTERACTION_ITEM_DOCUMENT,
  CHOICE_ITEM_DOCUMENT_WITH_HINTS,
  CHOICE_ITEM_DOCUMENT_WITH_HINTS_AND_GLOSSARY,
  CHOICE_ITEM_DOCUMENT_WITH_MODAL_FEEDBACK,
  CHOICE_ITEM_DOCUMENT_WITH_SCHEMA_LOCATION,
  CHOICE_ITEM_DOCUMENT_WITH_STYLESHEET,
  STYLESHEET_ITEM_DOCUMENT_NO_PROMPT,
  VALID_ASSOCIATE_ITEM_DOCUMENT,
  VALID_MATCH_ITEM_DOCUMENT,
  MATCH_THREE_SETS_XML,
  MATCH_XML,
  MULTI_TEXT_ENTRY_ITEM_DOCUMENT,
  TEXT_ENTRY_ITEM_DOCUMENT_SHARED_PARAGRAPH,
  TEXT_ENTRY_ITEM_DOCUMENT_TRAILING_CONTENT,
  MULTI_INTERACTION_ITEM_DOCUMENT,
  UNRECOGNIZED_INTERACTION_ITEM_DOCUMENT,
  INLINE_CHOICE_ITEM_DOCUMENT,
} from '../../../utils/testingFixtures';
import { QTI_SCHEMA_LOCATION, XSI_NS } from '../../../serialization/xml';

jest.mock('shared/views/TipTapEditor/TipTapEditor/TipTapEditor');
jest.mock('kolibri-design-system/lib/composables/useKResponsiveWindow', () => {
  const { ref } = require('vue');
  return {
    __esModule: true,
    default: () => ({ windowIsSmall: ref(false), windowIsLarge: ref(true) }),
  };
});

const {
  closeBtnLabel$,
  questionContentPlaceholder$,
  unsupportedItemMessage$,
  deleteUnsupportedItemMessage$,
  incompleteItemIndicatorLabel$,
  hintsLabel$,
  associateLabel$,
  matchLabel$,
  singleSelectLabel$,
  inlineChoiceLabel$,
  passageEditorLabel$,
  questionNumberAndTypeLabel$,
  unknownTypeLabel$,
  responsePoolLabel$,
  answerValuePlaceholder$,
  deleteHintBtn$,
} = qtiEditorStrings;

const defaultProps = {
  item: {
    assessment_id: 'test-item-id',
    type: AssessmentItemTypes.QTI,
  },
  index: 0,
  total: 5,
  mode: 'view',
  showAnswers: false,
};

const renderComponent = (props = {}, slots = {}, listeners = { open: () => {} }) => {
  return render(QTIItemEditor, {
    props: { ...defaultProps, ...props },
    slots,
    listeners,
    routes: new VueRouter(),
  });
};

const renderDocument = (raw_data, props = {}) =>
  renderComponent({
    item: { assessment_id: 'item-id', type: AssessmentItemTypes.QTI, raw_data },
    ...props,
  });

// jsdom implements no layout, so it has no scrollIntoView for an opening card to call.
const scrollIntoView = jest.fn();
beforeAll(() => {
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterAll(() => {
  delete Element.prototype.scrollIntoView;
});

// jest_config/setup.js adds a hidden csrf input to the document.
const isAuthorInput = el => el.name !== 'csrfmiddlewaretoken';

// The mock rich text editor renders a <textarea> only for the field that is open.
const openField = () => screen.queryAllByRole('textbox').find(el => el.tagName === 'TEXTAREA');

describe('QTIItemEditor', () => {
  beforeEach(() => scrollIntoView.mockReset());
  afterEach(() => jest.restoreAllMocks());

  describe('view mode', () => {
    it('shows the card body (placeholder) even in view mode', () => {
      renderComponent({ mode: 'view' });
      expect(screen.getByText(questionContentPlaceholder$())).toBeInTheDocument();
    });

    it('does not show the close button', () => {
      renderComponent({ mode: 'view' });
      expect(screen.queryByRole('button', { name: closeBtnLabel$() })).not.toBeInTheDocument();
    });
  });

  describe('opening the card by clicking it', () => {
    it('asks to open a closed card when it is clicked', async () => {
      const { emitted } = renderComponent({ mode: 'view' });
      await fireEvent.click(screen.getByText(questionContentPlaceholder$()));
      expect(emitted().open).toHaveLength(1);
    });

    it('does not ask to open a card that is already open', async () => {
      const { emitted } = renderComponent({ mode: 'edit' });
      await fireEvent.click(screen.getByText(questionContentPlaceholder$()));
      expect(emitted().open).toBeUndefined();
    });

    it('does not ask to open an item this editor cannot edit', async () => {
      const { emitted } = renderComponent({
        item: { assessment_id: 'perseus-item', type: 'perseus_question', raw_data: '{}' },
      });
      await fireEvent.click(screen.getByText(unsupportedItemMessage$()));
      expect(emitted().open).toBeUndefined();
    });

    it('leaves clicks on the toolbar actions to the actions themselves', async () => {
      const { emitted } = renderComponent(
        { mode: 'view' },
        { toolbarActions: '<button type="button">Move up</button>' },
      );
      await fireEvent.click(screen.getByRole('button', { name: 'Move up' }));
      expect(emitted().open).toBeUndefined();
    });

    it('asks to open a closed card when its incomplete indicator is clicked', async () => {
      const { emitted } = renderComponent({
        item: { ...defaultProps.item, raw_data: CHOICE_ITEM_DOCUMENT_NO_CORRECT_ANSWER },
        mode: 'view',
      });
      await fireEvent.click(await screen.findByTestId('incompleteIndicator'));
      expect(emitted().open).toHaveLength(1);
    });

    it('leaves clicks on buttons inside the card body to the buttons themselves', async () => {
      const { emitted } = renderComponent({
        item: { ...defaultProps.item, raw_data: CHOICE_ITEM_DOCUMENT_WITH_HINTS },
        mode: 'view',
        showAnswers: true,
      });
      await fireEvent.click(screen.getByRole('button', { name: hintsLabel$() }));
      expect(emitted().open).toBeUndefined();
    });

    it('offers no way to open a card whose consumer does not listen for it', async () => {
      const { container, emitted } = renderComponent({ mode: 'view' }, {}, {});
      expect(container.firstChild).not.toHaveClass('is-clickable');
      await fireEvent.click(screen.getByText(questionContentPlaceholder$()));
      expect(emitted().open).toBeUndefined();
    });

    it('keeps the click that opens a card from carrying on to the document', async () => {
      // The editor's click-outside handler lives there, and minimizes the question.
      const onDocumentClick = jest.fn();
      document.addEventListener('click', onDocumentClick);
      try {
        const { emitted } = renderComponent({ mode: 'view' });
        await fireEvent.click(screen.getByText(questionContentPlaceholder$()));
        expect(emitted().open).toHaveLength(1);
        expect(onDocumentClick).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener('click', onDocumentClick);
      }
    });
  });

  describe('bringing an opened card into view', () => {
    it('scrolls the start of the card into view when it opens', async () => {
      const { container, updateProps } = renderComponent({ mode: 'view' });
      await updateProps({ mode: 'edit' });
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' }));
      expect(scrollIntoView.mock.instances[0]).toBe(container.firstChild);
    });

    it('scrolls the start of a card into view when it is created open', async () => {
      const { container } = renderComponent({ mode: 'edit' });
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' }));
      expect(scrollIntoView.mock.instances[0]).toBe(container.firstChild);
    });

    // Opening the question makes the card taller, so a card near the end of the list scrolled
    // before that would leave the question below the screen.
    it.each([
      ['a choice', VALID_CHOICE_ITEM_DOCUMENT],
      ['an associate', VALID_ASSOCIATE_ITEM_DOCUMENT],
      ['a match', VALID_MATCH_ITEM_DOCUMENT],
    ])('scrolls %s card into view once its question is open', async (_, document) => {
      const questionOpenOnScroll = [];
      scrollIntoView.mockImplementation(() => questionOpenOnScroll.push(Boolean(openField())));
      const { updateProps } = renderDocument(document, { mode: 'view' });
      await updateProps({ mode: 'edit' });
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
      expect(questionOpenOnScroll).toEqual([true]);
    });

    it('leaves the scroll position alone for a closed card', () => {
      renderComponent({ mode: 'view' });
      expect(scrollIntoView).not.toHaveBeenCalled();
    });

    it('leaves the scroll position alone when a card closes', async () => {
      const { updateProps } = renderComponent({ mode: 'edit' });
      scrollIntoView.mockClear();
      await updateProps({ mode: 'view' });
      expect(scrollIntoView).not.toHaveBeenCalled();
    });
  });

  describe('focusing an opened card', () => {
    it('opens and focuses the question when the card opens', async () => {
      const { updateProps } = renderDocument(VALID_CHOICE_ITEM_DOCUMENT, { mode: 'view' });
      await updateProps({ mode: 'edit' });
      await waitFor(() => expect(openField()).toHaveFocus());
      expect(openField().value).toContain('Pick one.');
    });

    it('opens and focuses the question of a card created open', async () => {
      renderDocument(VALID_CHOICE_ITEM_DOCUMENT, { mode: 'edit' });
      await waitFor(() => expect(openField()).toHaveFocus());
    });

    // Associate and match open their question only once their own mode is edit, which they
    // hear about a render after the card does.
    it.each([
      ['an associate', VALID_ASSOCIATE_ITEM_DOCUMENT],
      ['a match', VALID_MATCH_ITEM_DOCUMENT],
    ])('opens and focuses the question of %s card when it opens', async (_, document) => {
      const { updateProps } = renderDocument(document, { mode: 'view' });
      await updateProps({ mode: 'edit' });
      await waitFor(() => expect(openField()).toHaveFocus());
    });
  });

  describe('edit mode', () => {
    it('shows the card body', () => {
      renderComponent({ mode: 'edit' });
      expect(screen.getByText(questionContentPlaceholder$())).toBeInTheDocument();
    });

    it('shows the close button', () => {
      renderComponent({ mode: 'edit' });
      expect(screen.getByRole('button', { name: closeBtnLabel$() })).toBeInTheDocument();
    });

    it('emits a close event when the close button is clicked', async () => {
      const { emitted } = renderComponent({ mode: 'edit' });
      await fireEvent.click(screen.getByRole('button', { name: closeBtnLabel$() }));
      expect(emitted().close).toHaveLength(1);
    });
  });

  describe('showAnswers', () => {
    it('shows the card body in view mode when showAnswers is true', () => {
      renderComponent({ mode: 'view', showAnswers: true });
      expect(screen.getByText(questionContentPlaceholder$())).toBeInTheDocument();
    });

    it('does not show the close button even when showAnswers is true', () => {
      renderComponent({ mode: 'view', showAnswers: true });
      expect(screen.queryByRole('button', { name: closeBtnLabel$() })).not.toBeInTheDocument();
    });
  });

  it('shows a numeric answer in the language it is given', async () => {
    renderComponent({
      item: { ...defaultProps.item, raw_data: NUMERIC_ITEM_DOCUMENT },
      showAnswers: true,
      language: 'fr',
    });
    expect(await screen.findByRole('textbox', { name: answerValuePlaceholder$() })).toHaveValue(
      '1234,5',
    );
  });

  it('reads a numeric answer in the language it is given after a change', async () => {
    const { emitted, updateProps } = renderComponent({
      item: { ...defaultProps.item, raw_data: NUMERIC_ITEM_DOCUMENT },
      mode: 'edit',
      language: 'fr',
    });
    const answerInput = () => screen.findByRole('textbox', { name: answerValuePlaceholder$() });
    expect(await answerInput()).toHaveValue('1234,5');
    await updateProps({ language: 'en' });
    const input = await answerInput();
    expect(input).toHaveValue('1234.5');
    await fireEvent.input(input, { target: { value: '1,234' } });

    expect(emitted()['update:rawData'].at(-1)[0]).toContain('<qti-value>1234</qti-value>');
  });

  it('keeps the open question in place when the language changes', async () => {
    const { updateProps } = renderComponent({
      item: { ...defaultProps.item, raw_data: NUMERIC_ITEM_DOCUMENT },
      mode: 'edit',
      language: 'fr',
    });
    const input = await screen.findByRole('textbox', { name: answerValuePlaceholder$() });
    // A card created open focuses its question; the author moves on from there.
    await waitFor(() => expect(document.activeElement.tagName).toBe('TEXTAREA'));
    input.focus();
    await updateProps({ language: 'en' });

    expect(input).toBeInTheDocument();
    expect(input).toHaveFocus();
    expect(input).toHaveValue('1234.5');
  });

  it.each([
    ['fr', '1234.5'],
    ['fr', '1E3'],
    ['fr', '0.0000001'],
    ['ar-EG', '-0.000000123'],
  ])(
    'does not save a numeric answer stored as canonical xsd:double on opening in %s (%s)',
    async (language, stored) => {
      const { emitted, updateProps } = renderComponent({
        item: { ...defaultProps.item, raw_data: NUMERIC_ITEM_DOCUMENT.replace('1234.5', stored) },
        language,
      });
      await updateProps({ mode: 'edit' });
      await nextTick();

      expect(emitted()['update:rawData']).toBeUndefined();
    },
  );

  it.each([
    ['en', '1.50', '1.5'],
    ['de', '0012', '12'],
    ['ar-EG', '1.50', '1.5'],
    ['en', '-0', '0'],
  ])(
    'saves a numeric answer stored as other xsd:double once, canonical, on opening in %s (%s)',
    async (language, stored, canonical) => {
      const { emitted, updateProps } = renderComponent({
        item: { ...defaultProps.item, raw_data: NUMERIC_ITEM_DOCUMENT.replace('1234.5', stored) },
        language,
      });
      await updateProps({ mode: 'edit' });
      await nextTick();

      expect(emitted()['update:rawData']).toHaveLength(1);
      expect(emitted()['update:rawData'][0][0]).toContain(`<qti-value>${canonical}</qti-value>`);
    },
  );

  describe('items this editor cannot edit', () => {
    it('shows a read-only message for an item authored elsewhere', () => {
      renderComponent({
        item: { assessment_id: 'perseus-item', type: 'perseus_question', raw_data: '{}' },
        canDelete: true,
      });
      expect(screen.getByTestId('unsupportedMessage')).toHaveTextContent(unsupportedItemMessage$());
      expect(screen.queryByText(deleteUnsupportedItemMessage$())).not.toBeInTheDocument();
    });

    describe.each([
      ['no tool-name', ''],
      ['another tool-name', 'tool-name="other"'],
    ])('a question with %s', (_, toolName) => {
      const item = {
        assessment_id: 'item-id',
        type: AssessmentItemTypes.QTI,
        raw_data: VALID_CHOICE_ITEM_DOCUMENT.replace('tool-name="kolibri"', toolName),
      };

      it('is read-only where cards can be opened', async () => {
        const { emitted } = renderComponent({ item });
        await fireEvent.click(screen.getByText(unsupportedItemMessage$()));
        expect(emitted().open).toBeUndefined();
      });

      it('shows its content and type where cards cannot be opened', async () => {
        renderComponent({ item }, {}, {});
        expect(await screen.findByText('Pick one.')).toBeInTheDocument();
        expect(
          screen.getByRole('heading', {
            name: questionNumberAndTypeLabel$({
              number: 1,
              total: 5,
              type: singleSelectLabel$(),
            }),
          }),
        ).toBeInTheDocument();
        expect(screen.queryByTestId('unsupportedMessage')).not.toBeInTheDocument();
      });
    });

    describe('items the editor cannot rebuild', () => {
      const publishableDocuments = {
        'two interactions': MULTI_INTERACTION_ITEM_DOCUMENT,
        'an interaction with no descriptor': UNRECOGNIZED_INTERACTION_ITEM_DOCUMENT,
        'several blanks in one text entry': MULTI_TEXT_ENTRY_ITEM_DOCUMENT,
        'a stimulus beside a block interaction': CHOICE_ITEM_DOCUMENT_WITH_STIMULUS,
        'a stimulus beside a hinted block interaction':
          CHOICE_ITEM_DOCUMENT_WITH_HINTS_AND_STIMULUS,
        'text sharing the text entry paragraph': TEXT_ENTRY_ITEM_DOCUMENT_SHARED_PARAGRAPH,
        'content after the text entry paragraph': TEXT_ENTRY_ITEM_DOCUMENT_TRAILING_CONTENT,
        'a stylesheet': CHOICE_ITEM_DOCUMENT_WITH_STYLESHEET,
        'modal feedback': CHOICE_ITEM_DOCUMENT_WITH_MODAL_FEEDBACK,
        'a catalog beside the hints': CHOICE_ITEM_DOCUMENT_WITH_HINTS_AND_GLOSSARY,
      };
      const documents = {
        ...publishableDocuments,
        'no interaction': NO_INTERACTION_ITEM_DOCUMENT,
        'a stylesheet and no prompt': STYLESHEET_ITEM_DOCUMENT_NO_PROMPT,
      };

      it.each(Object.entries(publishableDocuments))(
        'with %s shows the unsupported message and no delete prompt',
        (_, raw_data) => {
          renderDocument(raw_data, { mode: 'view', canDelete: true });
          expect(screen.getByTestId('unsupportedMessage')).toHaveTextContent(
            unsupportedItemMessage$(),
          );
          expect(screen.queryByText(deleteUnsupportedItemMessage$())).not.toBeInTheDocument();
        },
      );

      describe.each(Object.entries(documents))('with %s', (_, raw_data) => {
        it('offers no editable controls or hints in edit mode', () => {
          renderDocument(raw_data, { mode: 'edit' });
          expect(screen.queryByText(hintsLabel$())).not.toBeInTheDocument();
          const buttons = screen.getAllByRole('button');
          expect(buttons).toHaveLength(1);
          expect(buttons[0]).toHaveAccessibleName(closeBtnLabel$());
          expect(screen.queryByRole('radio')).not.toBeInTheDocument();
          expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
          expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
          expect(screen.queryAllByRole('textbox').filter(isAuthorInput)).toHaveLength(0);
        });

        it('leaves raw_data untouched after the card is opened and closed', async () => {
          const { emitted, updateProps } = renderDocument(raw_data, { mode: 'edit' });

          await fireEvent.click(screen.getByRole('button', { name: closeBtnLabel$() }));
          await updateProps({ mode: 'view' });
          await nextTick();

          expect(emitted()['update:rawData']).toBeUndefined();
        });
      });

      it('shows the hints of an unsupported item when answers are shown', () => {
        renderDocument(MULTI_INTERACTION_ITEM_DOCUMENT, { mode: 'view', showAnswers: true });
        expect(screen.getByRole('button', { name: hintsLabel$() })).toBeInTheDocument();
      });
    });
  });

  describe('delete prompt', () => {
    it.each([
      ['XML that cannot be parsed', '<not-xml'],
      ['no interaction', NO_INTERACTION_ITEM_DOCUMENT],
      [
        'a match interaction that cannot be read',
        VALID_MATCH_ITEM_DOCUMENT.replace(MATCH_XML, MATCH_THREE_SETS_XML),
      ],
      ['a stylesheet and no prompt', STYLESHEET_ITEM_DOCUMENT_NO_PROMPT],
    ])(
      'asks the author to delete a question with %s instead of only saying it cannot be edited',
      (_, raw_data) => {
        renderDocument(raw_data, { canDelete: true });
        const message = screen.getByTestId('unsupportedMessage');
        expect(message).toHaveTextContent(deleteUnsupportedItemMessage$());
        expect(message).not.toHaveTextContent(unsupportedItemMessage$());
      },
    );

    it('only says the question cannot be edited where the card offers no Delete', () => {
      // Rendered without canDelete, as ResourcePanel's preview does.
      renderDocument('<not-xml');
      expect(screen.getByTestId('unsupportedMessage')).toHaveTextContent(unsupportedItemMessage$());
      expect(screen.queryByText(deleteUnsupportedItemMessage$())).not.toBeInTheDocument();
    });
  });

  describe('incomplete indicator', () => {
    const renderAndValidate = async raw_data => {
      renderComponent({
        item: { assessment_id: 'item-id', type: AssessmentItemTypes.QTI, raw_data },
      });
      await nextTick();
    };

    it('is shown for a question missing something the author has to supply', async () => {
      await renderAndValidate(CHOICE_ITEM_DOCUMENT_NO_CORRECT_ANSWER);
      expect(screen.getByText(incompleteItemIndicatorLabel$())).toBeInTheDocument();
    });

    it('is not shown for a complete question', async () => {
      await renderAndValidate(VALID_CHOICE_ITEM_DOCUMENT);
      expect(screen.queryByText(incompleteItemIndicatorLabel$())).not.toBeInTheDocument();
    });

    // The card reads the item's XML rather than errors an interaction editor reports, so an
    // interaction that reports nothing is covered like any other.
    it('is shown for an incomplete question of any interaction type', async () => {
      await renderAndValidate(ORDERING_ITEM_DOCUMENT_NO_PROMPT);
      expect(screen.getByText(incompleteItemIndicatorLabel$())).toBeInTheDocument();
    });

    // Publishing reads the stored XML, where these are not xsd:double.
    it.each([
      ['fr', '1,5', '1.5'],
      ['fr', '1 234,5', '1234.5'],
      ['de', '1.234,5', '1234.5'],
      ['en', '1,234', '1234'],
    ])(
      'is shown in %s for a stored numeric answer %s until opening stores %s',
      async (language, stored, canonical) => {
        const item = {
          ...defaultProps.item,
          raw_data: NUMERIC_ITEM_DOCUMENT.replace('1234.5', stored),
        };
        const { emitted, updateProps } = renderComponent({ item, language });
        await nextTick();
        expect(screen.getByTestId('incompleteIndicator')).toBeInTheDocument();

        await updateProps({ mode: 'edit' });
        const [rawData] = emitted()['update:rawData'].at(-1);
        expect(rawData).toContain(`<qti-value>${canonical}</qti-value>`);

        await updateProps({ item: { ...item, raw_data: rawData } });
        expect(screen.queryByTestId('incompleteIndicator')).not.toBeInTheDocument();
      },
    );

    it('is shown for an unsupported item with no interaction, which blocks publishing', async () => {
      await renderAndValidate(NO_INTERACTION_ITEM_DOCUMENT);
      expect(screen.getByText(incompleteItemIndicatorLabel$())).toBeInTheDocument();
    });

    it('is shown for an item whose XML cannot be parsed', async () => {
      await renderAndValidate('<not-xml');
      expect(screen.getByText(incompleteItemIndicatorLabel$())).toBeInTheDocument();
    });

    it('is shown for a match interaction that cannot be read', async () => {
      await renderAndValidate(VALID_MATCH_ITEM_DOCUMENT.replace(MATCH_XML, MATCH_THREE_SETS_XML));
      expect(screen.getByText(incompleteItemIndicatorLabel$())).toBeInTheDocument();
    });

    it('is not shown for an item whose body the editor cannot reproduce', async () => {
      await renderAndValidate(CHOICE_ITEM_DOCUMENT_NO_CORRECT_ANSWER_WITH_STIMULUS);
      expect(screen.queryByTestId('incompleteIndicator')).not.toBeInTheDocument();
    });

    it('is not shown for a valid item with unsupported interactions', async () => {
      await renderAndValidate(MULTI_INTERACTION_ITEM_DOCUMENT);
      expect(screen.queryByText(incompleteItemIndicatorLabel$())).not.toBeInTheDocument();
    });

    it('is shown for a free-response question where those are not accepted', async () => {
      renderComponent({
        allowFreeResponse: false,
        item: {
          assessment_id: 'item-id',
          type: AssessmentItemTypes.QTI,
          raw_data: FREE_RESPONSE_ITEM_DOCUMENT,
        },
      });
      await nextTick();

      expect(screen.getByText(incompleteItemIndicatorLabel$())).toBeInTheDocument();
    });

    it('is not shown for a free-response question where those are accepted', async () => {
      await renderAndValidate(FREE_RESPONSE_ITEM_DOCUMENT);
      expect(screen.queryByText(incompleteItemIndicatorLabel$())).not.toBeInTheDocument();
    });
    it('is not shown for a question this editor cannot read', async () => {
      renderComponent({
        item: {
          assessment_id: 'item-id',
          type: AssessmentItemTypes.PERSEUS_QUESTION,
          raw_data: '{"not":"qti"}',
        },
      });
      await nextTick();

      expect(screen.queryByText(incompleteItemIndicatorLabel$())).not.toBeInTheDocument();
    });
  });

  describe('reporting content changes', () => {
    const renderWithContent = mode =>
      renderComponent({
        mode,
        item: {
          assessment_id: 'item-id',
          type: AssessmentItemTypes.QTI,
          raw_data: VALID_CHOICE_ITEM_DOCUMENT,
        },
      });

    const refreshedItem = {
      ...defaultProps.item,
      assessment_id: 'item-id',
      raw_data: NUMERIC_ITEM_DOCUMENT,
    };

    it('reloads a changed prompt without reporting an edit', async () => {
      const { emitted, updateProps } = renderWithContent('view');
      await updateProps({
        item: {
          ...refreshedItem,
          raw_data: VALID_CHOICE_ITEM_DOCUMENT.replace('Pick one.', 'Pick a letter.'),
        },
      });
      expect(screen.getByText('Pick a letter.')).toBeInTheDocument();
      expect(emitted()['update:rawData']).toBeUndefined();
    });

    it('keeps the rendered prompt mounted when only the item title changes', async () => {
      const { updateProps } = renderWithContent('view');
      const prompt = screen.getByText('Pick one.');
      await updateProps({
        item: {
          ...refreshedItem,
          raw_data: VALID_CHOICE_ITEM_DOCUMENT.replace(/ title="[^"]*"/, ' title="New title"'),
        },
      });
      expect(screen.getByText('Pick one.')).toBe(prompt);
    });

    it('opens a converted legacy question with its prompt', async () => {
      const { emitted, updateProps } = renderComponent({
        item: { ...refreshedItem, type: 'single_selection', raw_data: '' },
      });
      await updateProps({ item: { ...refreshedItem, raw_data: VALID_CHOICE_ITEM_DOCUMENT } });
      await fireEvent.click(screen.getByText('Pick one.'));
      expect(emitted().open).toHaveLength(1);
    });

    it('clears an incomplete indicator when the replacement is valid', async () => {
      const item = { ...refreshedItem, raw_data: CHOICE_ITEM_DOCUMENT_NO_CORRECT_ANSWER };
      const { updateProps } = renderComponent({ item });
      expect(await screen.findByTestId('incompleteIndicator')).toBeInTheDocument();
      await updateProps({ item: { ...item, raw_data: VALID_CHOICE_ITEM_DOCUMENT } });
      expect(screen.queryByTestId('incompleteIndicator')).not.toBeInTheDocument();
    });

    it('shows and hides hints as the stored item gains and loses them', async () => {
      const item = { ...refreshedItem, raw_data: VALID_CHOICE_ITEM_DOCUMENT };
      const { updateProps } = renderComponent({ item, showAnswers: true });
      await updateProps({ item: { ...item, raw_data: CHOICE_ITEM_DOCUMENT_WITH_HINTS } });
      const hintsButton = screen.getByRole('button', { name: hintsLabel$() });
      hintsButton.focus();
      await updateProps({ item });
      expect(screen.getByRole('heading', { level: 3 }).closest('.question-card')).toHaveFocus();
      expect(screen.queryByText(hintsLabel$())).not.toBeInTheDocument();
    });

    it('clears the question type when an adaptive item disables editing', async () => {
      const { updateProps } = renderWithContent('view');
      await updateProps({
        item: {
          ...refreshedItem,
          raw_data: VALID_CHOICE_ITEM_DOCUMENT.replace('adaptive="false"', 'adaptive="true"'),
        },
      });
      expect(screen.getByText(unsupportedItemMessage$())).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent(unknownTypeLabel$());
    });

    it('clears the prompt and type when replacement XML is unreadable', async () => {
      const { updateProps } = renderWithContent('view');
      await updateProps({ item: { ...refreshedItem, raw_data: '<broken>' } });
      expect(screen.queryByText('Pick one.')).not.toBeInTheDocument();
      expect(screen.getByText(unsupportedItemMessage$())).toBeInTheDocument();
      expect(
        screen.getByText(
          questionNumberAndTypeLabel$({
            number: 1,
            total: 5,
            type: unknownTypeLabel$(),
          }),
        ),
      ).toBeInTheDocument();
    });

    it('shows an editable placeholder when stored XML is cleared', async () => {
      const { emitted, updateProps } = renderWithContent('view');
      await updateProps({ item: { ...refreshedItem, raw_data: '' } });
      expect(screen.queryByText('Pick one.')).not.toBeInTheDocument();
      await fireEvent.click(screen.getByText(questionContentPlaceholder$()));
      expect(emitted().open).toHaveLength(1);
      expect(emitted()['update:rawData']).toBeUndefined();
    });

    it.each(['view', 'edit'])('shows refreshed content when viewed from %s mode', async mode => {
      const { emitted, updateProps } = renderWithContent(mode);
      await updateProps({ item: refreshedItem });

      if (mode === 'edit') {
        expect(screen.getByRole('button', { name: /add choice/i })).toBeInTheDocument();
        await updateProps({ mode: 'view' });
      }

      expect(
        screen.getByText(
          questionNumberAndTypeLabel$({
            number: 1,
            total: 5,
            type: qtiEditorStrings.numericLabel$(),
          }),
        ),
      ).toBeInTheDocument();
      expect(emitted()['update:rawData']).toBeUndefined();
    });

    it('a card that is only being viewed reports nothing', async () => {
      // A closed card re-assembles its XML too; reporting that would rewrite every
      // question in the list just for being on screen.
      const { emitted } = renderWithContent('view');
      await nextTick();

      expect(emitted()['update:rawData']).toBeUndefined();
    });

    it('a card that is only being viewed does not warn about scoring it will not write', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      renderComponent({
        item: {
          assessment_id: 'item-id',
          type: AssessmentItemTypes.QTI,
          raw_data: MULTI_TEXT_ENTRY_ITEM_DOCUMENT.replace(
            /<qti-correct-response>\s*<qti-value>Moon<\/qti-value>\s*<\/qti-correct-response>/,
            '',
          ),
        },
      });
      await nextTick();

      expect(warn).not.toHaveBeenCalled();
    });

    it('a card reopened for editing reports nothing until the author changes something', async () => {
      const { emitted, updateProps } = renderWithContent('view');
      await updateProps({ mode: 'edit' });
      await nextTick();

      expect(emitted()['update:rawData']).toBeUndefined();
    });

    it('a change made while editing is still reported once the card closes', async () => {
      const { emitted, updateProps } = renderWithContent('edit');
      // Deliberately not awaited: the change and the close land in the same flush, which is
      // what happens when a click closes the card the author was just typing in.
      fireEvent.click(screen.getByRole('button', { name: /add choice/i }));
      await updateProps({ mode: 'view' });
      await nextTick();

      expect(emitted()['update:rawData']).toBeDefined();
    });

    it('the card being edited reports the new XML when the author changes it', async () => {
      const { emitted } = renderWithContent('edit');
      // The fixture starts with two choices.
      await fireEvent.click(screen.getByRole('button', { name: /add choice/i }));
      await nextTick();

      const reported = emitted()['update:rawData'].pop()[0];
      expect(reported.match(/<qti-simple-choice/g)).toHaveLength(3);
    });
  });

  describe('hints', () => {
    // Adaptation of the hints previously used in Studio. New hints are not
    // supported, only the display of existing ones.
    it('offers no hints section on a question that arrived without any', () => {
      renderComponent({
        item: { ...defaultProps.item, raw_data: VALID_CHOICE_ITEM_DOCUMENT },
        mode: 'edit',
      });
      expect(screen.queryByText(hintsLabel$())).not.toBeInTheDocument();
    });

    it('offers no hints section on a newly created question', () => {
      renderComponent({ mode: 'edit' });
      expect(screen.queryByText(hintsLabel$())).not.toBeInTheDocument();
    });

    it('shows the hints section on a question that arrived with hints', () => {
      renderComponent({
        item: { ...defaultProps.item, raw_data: CHOICE_ITEM_DOCUMENT_WITH_HINTS },
        mode: 'edit',
      });
      expect(screen.getByText(hintsLabel$())).toBeInTheDocument();
    });

    it('keeps the hints of a closed question out of the way until answers are shown', () => {
      renderComponent({
        item: { ...defaultProps.item, raw_data: CHOICE_ITEM_DOCUMENT_WITH_HINTS },
        mode: 'view',
        showAnswers: false,
      });
      expect(screen.queryByText(hintsLabel$())).not.toBeInTheDocument();
    });

    it('shows the hints of a closed question when answers are shown', () => {
      renderComponent({
        item: { ...defaultProps.item, raw_data: CHOICE_ITEM_DOCUMENT_WITH_HINTS },
        mode: 'view',
        showAnswers: true,
      });
      expect(screen.getByText(hintsLabel$())).toBeInTheDocument();
    });

    it('keeps mounted hints when only the item title changes', async () => {
      const item = { ...defaultProps.item, raw_data: CHOICE_ITEM_DOCUMENT_WITH_HINTS };
      const { updateProps } = renderComponent({ item, mode: 'view', showAnswers: true });
      await fireEvent.click(screen.getByRole('button', { name: hintsLabel$() }));
      const hint = screen.getByText('<p>test2 2</p>');
      const raw_data = item.raw_data.replace(/ title="[^"]*"/, ' title="Updated"');
      await updateProps({ item: { ...item, raw_data } });
      expect(screen.getByText('<p>test2 2</p>')).toBe(hint);
    });

    it.each([false, true])(
      'keeps hint editing after deletions with an intermediate echo of %s',
      async intermediateEcho => {
        const item = { ...defaultProps.item, raw_data: CHOICE_ITEM_DOCUMENT_WITH_HINTS };
        const { emitted, updateProps } = renderComponent({ item, mode: 'edit', showAnswers: true });
        await fireEvent.click(screen.getByRole('button', { name: hintsLabel$() }));
        for (const button of screen.getAllByRole('button', { name: 'Delete hint' })) {
          await fireEvent.click(button);
        }
        const [raw_data] = emitted()['update:rawData'].at(-1);
        const [earlierXml] = emitted()['update:rawData'][0];
        await updateProps({
          item: { ...item, raw_data: intermediateEcho ? earlierXml : raw_data },
        });
        expect(screen.getByRole('button', { name: hintsLabel$() })).toBeInTheDocument();
        await updateProps({ mode: 'view' });
        await updateProps({ item: { ...item, raw_data } });
        expect(screen.queryByRole('button', { name: hintsLabel$() })).not.toBeInTheDocument();

        await updateProps({ mode: 'edit' });
        await fireEvent.click(screen.getByRole('button', { name: hintsLabel$() }));
        expect(screen.getByTestId('addHintBtn')).toBeInTheDocument();
      },
    );

    it('shows only saved hints in view mode and keeps the empty draft on reopen', async () => {
      const item = { ...defaultProps.item, raw_data: CHOICE_ITEM_DOCUMENT_WITH_HINTS };
      const { emitted, updateProps } = renderComponent({ item, mode: 'edit', showAnswers: true });
      await fireEvent.click(screen.getByRole('button', { name: hintsLabel$() }));
      const savedCount = screen.getAllByTestId('hint').length;
      await fireEvent.click(screen.getByTestId('addHintBtn'));
      const [raw_data] = emitted()['update:rawData'].at(-1);
      await updateProps({ item: { ...item, raw_data } });

      await updateProps({ mode: 'view' });
      expect(screen.getAllByTestId('hint')).toHaveLength(savedCount);

      await updateProps({ mode: 'edit' });
      expect(screen.getAllByTestId('hint')).toHaveLength(savedCount + 1);
    });

    it('reports the item XML when a hint changes', async () => {
      const { emitted } = renderComponent({
        item: { ...defaultProps.item, raw_data: CHOICE_ITEM_DOCUMENT_WITH_HINTS },
        mode: 'edit',
      });
      await fireEvent.click(screen.getByRole('button', { name: hintsLabel$() }));
      await fireEvent.click(screen.getAllByRole('button', { name: 'Delete hint' })[0]);
      await nextTick();

      const [xml] = emitted()['update:rawData'].at(-1);
      expect(xml).toContain('<p>test2 2</p>');
      expect(xml).not.toContain('<p>test</p>');
    });
  });

  it('keeps xsi:schemaLocation through an edit', async () => {
    const { emitted } = renderComponent({
      item: { ...defaultProps.item, raw_data: CHOICE_ITEM_DOCUMENT_WITH_SCHEMA_LOCATION },
      mode: 'edit',
    });
    await fireEvent.click(screen.getByRole('button', { name: hintsLabel$() }));
    await fireEvent.click(screen.getAllByRole('button', { name: deleteHintBtn$() })[0]);
    await nextTick();
    const [xml] = emitted()['update:rawData'].at(-1);
    const root = new DOMParser().parseFromString(xml, 'text/xml').documentElement;
    expect(root.getAttributeNS(XSI_NS, 'schemaLocation')).toBe(QTI_SCHEMA_LOCATION);
  });

  it('keeps the label through an edit', async () => {
    const { emitted } = renderComponent({
      item: {
        ...defaultProps.item,
        raw_data: CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
          'xml:lang="en"',
          'xml:lang="en" label="L"',
        ),
      },
      mode: 'edit',
    });
    await fireEvent.click(screen.getByRole('button', { name: hintsLabel$() }));
    await fireEvent.click(screen.getAllByRole('button', { name: deleteHintBtn$() })[0]);
    await nextTick();
    const [xml] = emitted()['update:rawData'].at(-1);
    expect(xml).toContain(' label="L"');
  });

  describe('associate interaction', () => {
    const renderAssociateItem = () =>
      renderComponent({
        item: {
          assessment_id: 'test-item-id',
          type: AssessmentItemTypes.QTI,
          raw_data: VALID_ASSOCIATE_ITEM_DOCUMENT,
        },
      });

    it('names the associate question type rather than falling back to unknown', async () => {
      renderAssociateItem();
      expect(await screen.findByText(associateLabel$(), { exact: false })).toBeInTheDocument();
      expect(screen.queryByText(unknownTypeLabel$(), { exact: false })).not.toBeInTheDocument();
    });

    it('renders the associate editor for the parsed interaction', async () => {
      renderAssociateItem();
      expect(await screen.findByText(responsePoolLabel$())).toBeInTheDocument();
      expect(screen.getByText('Antonio')).toBeInTheDocument();
    });
  });

  describe('match interaction', () => {
    const renderMatchItem = () =>
      renderComponent({
        item: {
          assessment_id: 'test-item-id',
          type: AssessmentItemTypes.QTI,
          raw_data: VALID_MATCH_ITEM_DOCUMENT,
        },
      });

    it('names the match question type rather than falling back to unknown', async () => {
      renderMatchItem();
      const heading = questionNumberAndTypeLabel$({ number: 1, total: 5, type: matchLabel$() });
      expect(await screen.findByText(heading)).toBeInTheDocument();
    });

    it('renders the match editor for the parsed interaction', async () => {
      renderMatchItem();
      expect(await screen.findByText(responsePoolLabel$())).toBeInTheDocument();
      expect(screen.getByText('Dog')).toBeInTheDocument();
    });
  });

  describe('inline choice interaction', () => {
    const renderInlineChoiceItem = (props = {}) =>
      renderComponent({
        item: {
          assessment_id: 'test-item-id',
          type: AssessmentItemTypes.QTI,
          raw_data: INLINE_CHOICE_ITEM_DOCUMENT,
        },
        ...props,
      });

    it('names the inline choice question type', async () => {
      renderInlineChoiceItem();
      const heading = questionNumberAndTypeLabel$({
        number: 1,
        total: 5,
        type: inlineChoiceLabel$(),
      });
      expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
    });

    it('opens in the inline choice editor', async () => {
      renderInlineChoiceItem({ mode: 'edit' });
      expect(
        await screen.findByRole('heading', { name: passageEditorLabel$() }),
      ).toBeInTheDocument();
      expect(screen.queryByTestId('unsupportedMessage')).not.toBeInTheDocument();
    });

    it('marks a dropdown without a correct answer as incomplete', async () => {
      renderInlineChoiceItem();
      expect(await screen.findByTestId('incompleteIndicator')).toBeInTheDocument();
    });
  });

  describe('toolbarActions slot', () => {
    it('renders content injected into the toolbarActions slot', () => {
      renderComponent({}, { toolbarActions: '<button>Edit</button>' });
      expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    });
  });
});
