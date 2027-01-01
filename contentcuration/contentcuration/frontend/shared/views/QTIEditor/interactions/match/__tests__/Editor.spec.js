import { fireEvent, render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { nextTick } from 'vue';
import VueRouter from 'vue-router';
import useKLiveRegion from 'kolibri-design-system/lib/composables/useKLiveRegion';
import { themePalette, themeTokens } from 'kolibri-design-system/lib/styles/theme';
import MatchEditor from '../Editor.vue';
import { renderFocused } from '../../__tests__/renderFocused';
import { renderExistingQuestion, renderNewQuestion } from '../../__tests__/renderInCard';
import { tabOutOf } from '../../__tests__/tabOutOf';

import {
  MATCH_XML,
  MATCH_DECL_XML,
  mockInteractionBlock as block,
  mockInteractionBlockWithDecl as blockWithDecl,
  updates,
} from '../../../utils/testingFixtures';
import { QuestionType, ValidationError } from '../../../constants';
import { qtiEditorStrings as tr } from '../../../qtiEditorStrings';
import { blankInteraction } from '../../../conversion/__tests__/questions';

jest.mock('shared/views/TipTapEditor/TipTapEditor/TipTapEditor');

jest.mock('kolibri-design-system/lib/composables/useKLiveRegion');

let sendPoliteMessage;

beforeEach(() => {
  sendPoliteMessage = jest.fn();
  useKLiveRegion.mockReturnValue({ sendPoliteMessage });
});

let mockWindowIsLarge = true;
let mockWindowIsSmall = false;
jest.mock('kolibri-design-system/lib/composables/useKResponsiveWindow', () => {
  const { ref } = require('vue');
  return {
    __esModule: true,
    default: () => ({
      windowIsLarge: ref(mockWindowIsLarge),
      windowIsSmall: ref(mockWindowIsSmall),
    }),
  };
});

const ONE_ROW_DECL_XML = `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="directedPair">
  <qti-correct-response>
    <qti-value>row_dog choice_mammal</qti-value>
  </qti-correct-response>
</qti-response-declaration>`;

// The second response is named by no value, so it is a blank distractor.
const BLANK_DISTRACTOR_XML = `<qti-match-interaction response-identifier="RESPONSE">
  <qti-prompt><p>Match each animal to its class.</p></qti-prompt>
  <qti-simple-match-set>
    <qti-simple-associable-choice identifier="row_dog" match-max="1">Dog</qti-simple-associable-choice>
  </qti-simple-match-set>
  <qti-simple-match-set>
    <qti-simple-associable-choice identifier="choice_mammal" match-max="1">Mammal</qti-simple-associable-choice>
    <qti-simple-associable-choice identifier="choice_blank" match-max="1"></qti-simple-associable-choice>
  </qti-simple-match-set>
</qti-match-interaction>`;

const IMAGE_ANSWER_XML = `<qti-match-interaction response-identifier="RESPONSE">
  <qti-prompt><p>Match each animal to its class.</p></qti-prompt>
  <qti-simple-match-set>
    <qti-simple-associable-choice identifier="row_dog" match-max="1">Dog</qti-simple-associable-choice>
  </qti-simple-match-set>
  <qti-simple-match-set>
    <qti-simple-associable-choice identifier="choice_mammal" match-max="1"><img src="mammal.png" alt="A mammal"/></qti-simple-associable-choice>
  </qti-simple-match-set>
</qti-match-interaction>`;

// Mammal serves both rows; Reptile serves none.
const SHARED_ANSWER_XML = `<qti-match-interaction response-identifier="RESPONSE">
  <qti-prompt><p>Match each animal to its class.</p></qti-prompt>
  <qti-simple-match-set>
    <qti-simple-associable-choice identifier="row_dog" match-max="1">Dog</qti-simple-associable-choice>
    <qti-simple-associable-choice identifier="row_cat" match-max="1">Cat</qti-simple-associable-choice>
  </qti-simple-match-set>
  <qti-simple-match-set>
    <qti-simple-associable-choice identifier="choice_mammal" match-max="2">Mammal</qti-simple-associable-choice>
    <qti-simple-associable-choice identifier="choice_reptile" match-max="1">Reptile</qti-simple-associable-choice>
  </qti-simple-match-set>
</qti-match-interaction>`;

const SHARED_ANSWER_DECL_XML = `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="directedPair">
  <qti-correct-response>
    <qti-value>row_dog choice_mammal</qti-value>
    <qti-value>row_cat choice_mammal</qti-value>
  </qti-correct-response>
</qti-response-declaration>`;

const ANSWER_AS_DISTRACTOR_XML = `<qti-match-interaction response-identifier="RESPONSE">
  <qti-prompt><p>Match each animal to its class.</p></qti-prompt>
  <qti-simple-match-set>
    <qti-simple-associable-choice identifier="row_dog" match-max="1">Dog</qti-simple-associable-choice>
  </qti-simple-match-set>
  <qti-simple-match-set>
    <qti-simple-associable-choice identifier="choice_mammal" match-max="1">Mammal</qti-simple-associable-choice>
    <qti-simple-associable-choice identifier="choice_mammal_2" match-max="1">Mammal</qti-simple-associable-choice>
  </qti-simple-match-set>
</qti-match-interaction>`;

const BLANK_ANSWER_XML = `<qti-match-interaction response-identifier="RESPONSE">
  <qti-prompt><p>Match each animal to its class.</p></qti-prompt>
  <qti-simple-match-set>
    <qti-simple-associable-choice identifier="row_dog" match-max="1">Dog</qti-simple-associable-choice>
  </qti-simple-match-set>
  <qti-simple-match-set>
    <qti-simple-associable-choice identifier="choice_mammal" match-max="1"></qti-simple-associable-choice>
  </qti-simple-match-set>
</qti-match-interaction>`;

const TWO_BLANK_ANSWERS_XML = `<qti-match-interaction response-identifier="RESPONSE">
  <qti-prompt><p>Match each animal to its class.</p></qti-prompt>
  <qti-simple-match-set>
    <qti-simple-associable-choice identifier="row_dog" match-max="1">Dog</qti-simple-associable-choice>
    <qti-simple-associable-choice identifier="row_cat" match-max="1">Cat</qti-simple-associable-choice>
  </qti-simple-match-set>
  <qti-simple-match-set>
    <qti-simple-associable-choice identifier="choice_dog" match-max="1"></qti-simple-associable-choice>
    <qti-simple-associable-choice identifier="choice_cat" match-max="1"></qti-simple-associable-choice>
  </qti-simple-match-set>
</qti-match-interaction>`;

const TWO_BLANK_ANSWERS_DECL_XML = `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="directedPair">
  <qti-correct-response>
    <qti-value>row_dog choice_dog</qti-value>
    <qti-value>row_cat choice_cat</qti-value>
  </qti-correct-response>
</qti-response-declaration>`;

// The mock TipTapEditor renders a <textarea> only for the card currently open.
const openTextareas = () =>
  screen.queryAllByRole('textbox').filter(el => el.tagName === 'TEXTAREA');
const openTextarea = () => openTextareas()[0];

const button = name => screen.getByRole('button', { name });
const queryButton = name => screen.queryByRole('button', { name });

const editRow = number => tr.$tr('editRowLabel', { number });
const deleteRow = number => tr.$tr('deleteRowBtn', { number });
const editMatch = (number, position) => tr.$tr('editMatchLabel', { number, position });
const deleteMatch = (number, position) => tr.$tr('deleteMatchBtn', { number, position });
const addMatch = number => tr.$tr('addMatchLabel', { number });

const rowsList = () => screen.getByRole('list', { name: tr.$tr('matchingRowsLabel') });
// Each row holds its own answer list, so only the outer list's direct items are rows.
const rows = () => {
  const list = rowsList();
  return within(list)
    .getAllByRole('listitem')
    .filter(el => el.parentElement === list);
};
const rowAnswers = number =>
  screen.getByRole('list', { name: tr.$tr('rowAnswersLabel', { number }) });
const answerItems = number => within(rowAnswers(number)).queryAllByRole('listitem');
const distractorList = () => screen.getByRole('list', { name: tr.$tr('distractorsLabel') });
const chipMessages = element =>
  [
    'errorEmptyChoiceContent',
    'errorDuplicateMatchContent',
    'errorDuplicateDistractorContent',
  ].flatMap(key => within(element).queryAllByText(tr.$tr(key)));

// `focused` renders it as its card does when the card opens.
const renderEditor = (props = {}, { focused = false } = {}) =>
  (focused ? renderFocused : render)(MatchEditor, {
    props: {
      mode: 'edit',
      questionType: QuestionType.MATCH,
      interaction: blockWithDecl(MATCH_XML, MATCH_DECL_XML),
      ...props,
    },
    routes: new VueRouter(),
  });

// Writes a new answer into a row, committing it by opening the question prompt.
const writeAnswer = async (user, rowNumber, text) => {
  await user.click(rowAnswers(rowNumber));
  await user.type(openTextarea(), text);
  await user.click(button(tr.$tr('editQuestionLabel')));
};

const latestBodyXml = emitted => updates(emitted).at(-1)[0].bodyXml;
const latestErrorCodes = emitted =>
  emitted()
    ['update:errors'].at(-1)[0]
    .map(e => e.code);

describe('MatchEditor', () => {
  beforeEach(() => {
    mockWindowIsLarge = true;
    mockWindowIsSmall = false;
  });

  describe('edit mode rendering', () => {
    it('renders the prompt text from the XML', () => {
      renderEditor();
      expect(screen.getByText(/Match each animal/)).toBeInTheDocument();
    });

    it('renders every row prompt from the XML', () => {
      renderEditor();
      for (const content of ['Dog', 'Eagle', 'Frog']) {
        expect(within(rowsList()).getByText(content)).toBeInTheDocument();
      }
      expect(rows()).toHaveLength(3);
    });

    it('numbers no row as a pair', () => {
      renderEditor();
      expect(screen.queryByText(tr.$tr('pairNumberLabel', { number: 1 }))).not.toBeInTheDocument();
    });

    it('opens the question prompt for editing, and focuses it, when its card opens', async () => {
      renderEditor({}, { focused: true });
      await nextTick();
      expect(queryButton(tr.$tr('editQuestionLabel'))).not.toBeInTheDocument();
      expect(button(editRow(1))).toBeInTheDocument();
      await waitFor(() => expect(openTextarea()).toHaveFocus());
    });

    it('leaves the question prompt closed, and focus where it was, when it only mounts', async () => {
      renderEditor();
      await nextTick();
      expect(button(tr.$tr('editQuestionLabel'))).toBeInTheDocument();
      expect(document.body).toHaveFocus();
    });

    it('shows a placeholder in a blank row prompt until it opens', async () => {
      const user = userEvent.setup();
      renderEditor({ interaction: block('') });
      const placeholder = tr.$tr('rowPromptPlaceholder');
      expect(within(rows()[0]).getByText(placeholder)).toBeInTheDocument();
      await user.click(button(editRow(1)));
      expect(within(rows()[0]).queryByText(placeholder)).not.toBeInTheDocument();
    });

    it('opens the question prompt for editing when its card opens and it is blank', async () => {
      renderEditor({ interaction: block('') }, { focused: true });
      await nextTick();
      expect(queryButton(tr.$tr('editQuestionLabel'))).not.toBeInTheDocument();
      expect(button(editRow(1))).toBeInTheDocument();
    });
  });

  describe('editing content', () => {
    it('moves the open editor to the row prompt that is clicked', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(editRow(2)));
      expect(openTextarea()).toHaveValue('Eagle');
      expect(button(editRow(1))).toBeInTheDocument();
    });

    it('writes the typed row prompt into the emitted XML', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor();
      await user.click(button(editRow(3)));
      await user.type(openTextarea(), 'let');
      expect(latestBodyXml(emitted)).toContain('Froglet');
    });

    it('writes the typed question prompt into the emitted XML', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor();
      await user.click(button(tr.$tr('editQuestionLabel')));
      await user.type(openTextarea(), 'Which class?');
      expect(latestBodyXml(emitted)).toContain('Which class?');
    });
  });

  describe('rows', () => {
    it('appends a row and opens its prompt when add row is clicked', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addRowBtn')));
      expect(rows()).toHaveLength(4);
      expect(queryButton(editRow(4))).not.toBeInTheDocument();
      expect(openTextarea()).toHaveValue('');
    });

    it('removes the row when its delete button is clicked', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(deleteRow(1)));
      expect(screen.queryByText('Dog')).not.toBeInTheDocument();
      expect(rows()).toHaveLength(2);
    });

    it('disables the delete button when a single row remains', () => {
      renderEditor({ interaction: block('') });
      expect(button(deleteRow(1))).toBeDisabled();
    });

    it('keeps the last row when its delete button is clicked', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(deleteRow(1)));
      await user.click(button(deleteRow(1)));
      await user.click(button(deleteRow(1)));
      expect(rows()).toHaveLength(1);
      expect(screen.getByText('Frog')).toBeInTheDocument();
    });
  });

  describe('row layout below the large breakpoint', () => {
    // A stacked row labels its own prompt.
    const isStacked = row => within(row).queryByText(tr.$tr('promptColumnLabel')) !== null;

    it('stacks only the row whose editor is open', async () => {
      mockWindowIsLarge = false;
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(editRow(1)));
      const [first, second] = rows();
      expect(isStacked(first)).toBe(true);
      expect(isStacked(second)).toBe(false);

      await user.click(button(editRow(2)));
      expect(isStacked(first)).toBe(false);
      expect(isStacked(second)).toBe(true);
    });

    it('stacks no row on a large screen', () => {
      renderEditor();
      for (const row of rows()) {
        expect(isStacked(row)).toBe(false);
      }
    });

    it('stacks every row on a small screen, open or not', () => {
      mockWindowIsLarge = false;
      mockWindowIsSmall = true;
      renderEditor();
      for (const row of rows()) {
        expect(isStacked(row)).toBe(true);
      }
    });

    it('heads the two columns once above the rows while they sit side by side', () => {
      renderEditor();
      expect(screen.getAllByText(tr.$tr('promptColumnLabel'))).toHaveLength(1);
      expect(screen.getAllByText(tr.$tr('answersColumnLabel'))).toHaveLength(1);
      expect(within(rowsList()).queryByText(tr.$tr('promptColumnLabel'))).not.toBeInTheDocument();
    });

    it('labels the prompt and answers within each stacked row instead', () => {
      mockWindowIsLarge = false;
      mockWindowIsSmall = true;
      renderEditor();
      for (const row of rows()) {
        expect(within(row).getByText(tr.$tr('promptColumnLabel'))).toBeInTheDocument();
        expect(within(row).getByText(tr.$tr('answersColumnLabel'))).toBeInTheDocument();
      }
      expect(screen.getAllByText(tr.$tr('promptColumnLabel'))).toHaveLength(rows().length);
    });
  });

  describe('row answers', () => {
    it("lists each row's answers under that row", () => {
      renderEditor();
      expect(answerItems(1)).toHaveLength(1);
      expect(within(rowAnswers(1)).getByText('Mammal')).toBeInTheDocument();
      expect(within(rowAnswers(2)).getByText('Bird')).toBeInTheDocument();
      expect(within(rowAnswers(3)).getByText('Amphibian')).toBeInTheDocument();
    });

    it('opens an answer when its chip is clicked and writes the typing into the XML', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor();
      await user.click(button(editMatch(2, 1)));
      expect(openTextarea()).toHaveValue('Bird');
      await user.type(openTextarea(), 's');
      expect(latestBodyXml(emitted)).toContain('Birds');
    });

    it('removes the answer when its delete button is clicked', async () => {
      const user = userEvent.setup();
      renderEditor();
      await writeAnswer(user, 1, 'Canine');
      await user.click(button(deleteMatch(1, 1)));
      expect(screen.queryByText('Mammal')).not.toBeInTheDocument();
      expect(answerItems(1)).toHaveLength(1);
    });

    it("disables the delete button of a row's only answer", () => {
      renderEditor();
      expect(button(deleteMatch(1, 1))).toBeDisabled();
    });

    it('shows a placeholder in a blank answer', () => {
      renderEditor({ interaction: blockWithDecl(BLANK_ANSWER_XML, ONE_ROW_DECL_XML) });
      expect(within(rowAnswers(1)).getByText(tr.$tr('answerPlaceholder'))).toBeInTheDocument();
    });

    it("opens an empty draft, without adding a chip, when the row's answer area is clicked", async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(rowAnswers(2));
      expect(openTextarea()).toHaveValue('');
      expect(answerItems(2)).toHaveLength(1);
    });

    it('adds the written draft to its row when Save is pressed', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor();
      await user.click(rowAnswers(2));
      await user.type(openTextarea(), 'Aves');
      expect(answerItems(2)).toHaveLength(1);
      await user.click(button(tr.$tr('saveChipBtn')));

      expect(openTextarea()).toBeUndefined();
      expect(within(rowAnswers(2)).getByText('Aves')).toBeInTheDocument();
      expect(latestBodyXml(emitted)).toContain('Aves');
    });

    it('adds the written draft to its row when another editor opens', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor();
      await user.click(rowAnswers(2));
      await user.type(openTextarea(), 'Aves');
      await user.click(button(editRow(1)));

      expect(within(rowAnswers(2)).getByText('Aves')).toBeInTheDocument();
      expect(answerItems(2)).toHaveLength(2);
      expect(latestBodyXml(emitted)).toContain('Aves');
    });

    it('drops an empty draft when another editor opens', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(rowAnswers(2));
      await user.click(button(editRow(1)));
      expect(answerItems(2)).toHaveLength(1);
    });

    it('opens a draft from the keyboard', async () => {
      const user = userEvent.setup();
      renderEditor();
      button(addMatch(2)).focus();
      await user.keyboard('{Enter}');
      expect(openTextarea()).toHaveValue('');
      expect(button(deleteMatch(2, 2))).toBeInTheDocument();
    });

    it('keeps an answer open, and opens no draft, when its editor is clicked', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(editMatch(1, 1)));
      await user.click(openTextarea());
      expect(openTextareas()).toHaveLength(1);
      expect(openTextarea()).toHaveValue('Mammal');
    });

    it('drops an answer left blank when its editor closes', async () => {
      const user = userEvent.setup();
      renderEditor();
      await writeAnswer(user, 1, 'Canine');
      await user.click(button(editMatch(1, 1)));
      await user.clear(openTextarea());
      await user.click(button(editRow(2)));
      expect(answerItems(1)).toHaveLength(1);
      expect(within(rowAnswers(1)).getByText('Canine')).toBeInTheDocument();
    });

    it("keeps a row's only answer when its editor closes blank", async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addRowBtn')));
      // The row's answer area is named after its blank answer too.
      await user.click(within(rowAnswers(4)).getByRole('button', { name: editMatch(4, 1) }));
      await user.click(button(editRow(1)));
      expect(answerItems(4)).toHaveLength(1);
    });

    it('keeps an image-only answer when its editor closes', async () => {
      const user = userEvent.setup();
      renderEditor({ interaction: blockWithDecl(IMAGE_ANSWER_XML, ONE_ROW_DECL_XML) });
      await user.click(button(editMatch(1, 1)));
      await user.click(button(editRow(1)));
      expect(answerItems(1)).toHaveLength(1);
    });
  });

  describe('adding a distractor', () => {
    // The fixture holds one distractor, so a new one is number 2.
    const removeNewDistractor = tr.$tr('deleteDistractorBtn', { number: 2 });

    it('opens an empty editor with a remove button, without adding a chip', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      expect(openTextarea()).toHaveValue('');
      expect(button(removeNewDistractor)).toBeInTheDocument();
      expect(within(distractorList()).getAllByRole('listitem')).toHaveLength(1);
    });

    it('adds the written distractor to the pool when its editor closes', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.type(openTextarea(), 'Fish');
      await user.click(button(editRow(1)));

      expect(within(distractorList()).getByText('Fish')).toBeInTheDocument();
      expect(latestBodyXml(emitted)).toContain('Fish');
    });

    it('drops the new distractor when its editor closes with no content', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.click(button(editRow(1)));
      expect(within(distractorList()).getAllByRole('listitem')).toHaveLength(1);
    });
  });

  describe('existing distractors', () => {
    it('opens a distractor for editing when its chip is clicked', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('editDistractorLabel', { number: 1 })));
      expect(openTextarea()).toHaveValue('Reptile');
    });

    it('opens a distractor whose content is blank', async () => {
      const user = userEvent.setup();
      renderEditor({ interaction: blockWithDecl(BLANK_DISTRACTOR_XML, ONE_ROW_DECL_XML) });
      await user.click(button(tr.$tr('editDistractorLabel', { number: 1 })));
      expect(queryButton(tr.$tr('editDistractorLabel', { number: 1 }))).not.toBeInTheDocument();
      expect(openTextarea()).toHaveValue('');
    });

    it('writes edited distractor content into the emitted XML', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor();
      await user.click(button(tr.$tr('editDistractorLabel', { number: 1 })));
      await user.type(openTextarea(), 's');
      expect(latestBodyXml(emitted)).toContain('Reptiles');
    });

    it('removes the distractor when its delete button is clicked', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('deleteDistractorBtn', { number: 1 })));
      expect(screen.queryByText('Reptile')).not.toBeInTheDocument();
    });

    it('closes the open editor when an earlier distractor is deleted', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.type(openTextarea(), 'Fish');
      await user.click(button(editRow(1)));
      await user.click(button(tr.$tr('editDistractorLabel', { number: 2 })));
      expect(openTextarea()).toHaveValue('Fish');

      await user.click(button(tr.$tr('deleteDistractorBtn', { number: 1 })));
      expect(openTextarea()).toBeUndefined();
      expect(screen.getByText('Fish')).toBeInTheDocument();
    });

    it('drops a distractor whose content is cleared before its editor closes', async () => {
      const user = userEvent.setup();
      renderEditor({ interaction: blockWithDecl(BLANK_DISTRACTOR_XML, ONE_ROW_DECL_XML) });
      await user.click(button(tr.$tr('editDistractorLabel', { number: 1 })));
      await user.click(button(editRow(1)));
      expect(within(distractorList()).queryAllByRole('listitem')).toHaveLength(0);
    });
  });

  describe('removing while another editor is open', () => {
    it('commits a draft to the row it was written in when an earlier row is deleted', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(rowAnswers(2));
      await user.type(openTextarea(), 'Aves');
      await user.click(button(deleteRow(1)));

      expect(within(rows()[0]).getByText('Eagle')).toBeInTheDocument();
      expect(within(rowAnswers(1)).getByText('Aves')).toBeInTheDocument();
    });

    it('closes an open answer, keeping its content, when an earlier answer is deleted', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(rowAnswers(1));
      await user.type(openTextarea(), 'Canine');
      await user.click(button(editRow(2)));
      await user.click(button(editMatch(1, 2)));
      expect(openTextarea()).toHaveValue('Canine');

      await user.click(button(deleteMatch(1, 1)));
      expect(openTextarea()).toBeUndefined();
      expect(within(rowAnswers(1)).getByText('Canine')).toBeInTheDocument();
      expect(screen.queryByText('Mammal')).not.toBeInTheDocument();
    });

    it('closes an open row prompt when a distractor is deleted', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(editRow(1)));
      expect(openTextarea()).toHaveValue('Dog');
      await user.click(button(tr.$tr('deleteDistractorBtn', { number: 1 })));
      expect(openTextarea()).toBeUndefined();
    });

    it('closes the question prompt when an answer is deleted', async () => {
      const user = userEvent.setup();
      renderEditor();
      await writeAnswer(user, 1, 'Canine');
      expect(queryButton(tr.$tr('editQuestionLabel'))).not.toBeInTheDocument();
      await user.click(button(deleteMatch(1, 1)));
      expect(openTextarea()).toBeUndefined();
    });

    it("commits another row's draft when an answer is deleted", async () => {
      const user = userEvent.setup();
      renderEditor();
      await writeAnswer(user, 1, 'Canine');
      await user.click(rowAnswers(2));
      await user.type(openTextarea(), 'Aves');
      await user.click(button(deleteMatch(1, 1)));

      expect(openTextarea()).toBeUndefined();
      expect(within(rowAnswers(2)).getByText('Aves')).toBeInTheDocument();
      expect(within(rowAnswers(1)).queryByText('Mammal')).not.toBeInTheDocument();
    });

    it('deletes the pressed answer, not an open blank one, when only one can go', async () => {
      const user = userEvent.setup();
      renderEditor();
      await writeAnswer(user, 1, 'Canine');
      await user.click(button(editMatch(1, 1)));
      await user.clear(openTextarea());

      await user.click(button(deleteMatch(1, 2)));
      expect(answerItems(1)).toHaveLength(1);
      expect(within(rowAnswers(1)).queryByText('Canine')).not.toBeInTheDocument();
    });

    it("commits a draft and opens a fresh one when another row's answer area is clicked", async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(rowAnswers(1));
      await user.type(openTextarea(), 'Canine');
      await user.click(rowAnswers(2));

      expect(within(rowAnswers(1)).getByText('Canine')).toBeInTheDocument();
      expect(openTextareas()).toHaveLength(1);
      expect(openTextarea()).toHaveValue('');
      expect(button(deleteMatch(2, 2))).toBeInTheDocument();
    });
  });

  describe('leaving edit mode', () => {
    it('discards a written draft rather than committing it', async () => {
      const user = userEvent.setup();
      const { emitted, updateProps } = renderEditor();
      await user.click(rowAnswers(1));
      await user.type(openTextarea(), 'Canine');
      await updateProps({ mode: 'view' });
      await updateProps({ mode: 'edit' });

      expect(screen.queryByText('Canine')).not.toBeInTheDocument();
      expect(updates(emitted).some(([payload]) => payload.bodyXml.includes('Canine'))).toBe(false);
    });

    it('discards a written distractor draft and reopens with no distractor editor', async () => {
      const user = userEvent.setup();
      const { emitted, updateProps } = renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.type(openTextarea(), 'Fish');
      await updateProps({ mode: 'view' });
      expect(openTextareas()).toHaveLength(0);
      await updateProps({ mode: 'edit' });

      expect(screen.queryByText('Fish')).not.toBeInTheDocument();
      expect(within(distractorList()).getAllByRole('listitem')).toHaveLength(1);
      expect(button(tr.$tr('addDistractorBtn'))).toBeInTheDocument();
      expect(updates(emitted).some(([payload]) => payload.bodyXml.includes('Fish'))).toBe(false);
    });
  });

  describe('validation', () => {
    it('shows no errors for a question that is already complete', () => {
      const { container } = renderEditor();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(chipMessages(container)).toHaveLength(0);
    });

    it('reports the prompt and too-few-rows errors as soon as the state changes', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor({ interaction: block('') });
      await user.click(button(tr.$tr('addRowBtn')));
      await nextTick();
      expect(screen.getByText(tr.$tr('errorPromptRequired'))).toBeInTheDocument();
      expect(screen.getByText(tr.$tr('errorTooFewRows'))).toBeInTheDocument();

      expect(latestErrorCodes(emitted)).toEqual(
        expect.arrayContaining([ValidationError.PROMPT_REQUIRED, ValidationError.TOO_FEW_ROWS]),
      );
    });

    it('flags a row whose prompt is blank in that row', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addRowBtn')));
      await nextTick();
      expect(within(rows()[3]).getByText(tr.$tr('errorEmptyRowContent'))).toBeInTheDocument();
      expect(within(rows()[0]).queryByRole('alert')).not.toBeInTheDocument();
    });

    it('flags a row left without an answer in that row', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(editMatch(2, 1)));
      await user.clear(openTextarea());
      await user.click(button(editRow(1)));
      await nextTick();
      expect(within(rows()[1]).getByText(tr.$tr('errorRowWithoutMatch'))).toBeInTheDocument();
      expect(within(rows()[0]).queryByRole('alert')).not.toBeInTheDocument();
    });

    it('flags both rows that repeat a prompt', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(editRow(2)));
      await user.clear(openTextarea());
      await user.type(openTextarea(), 'Dog');
      await nextTick();
      for (const row of rows().slice(0, 2)) {
        expect(within(row).getByText(tr.$tr('errorDuplicateRowContent'))).toBeInTheDocument();
      }
      expect(within(rows()[2]).queryByRole('alert')).not.toBeInTheDocument();
    });

    it('flags each answer a row repeats', async () => {
      const user = userEvent.setup();
      const { container } = renderEditor();
      await writeAnswer(user, 1, 'Mammal');
      expect(within(container).getAllByText(tr.$tr('errorDuplicateMatchContent'))).toHaveLength(1);
      for (const position of [1, 2]) {
        expect(button(editMatch(1, position))).toHaveAccessibleDescription(
          tr.$tr('errorDuplicateMatchContent'),
        );
      }
    });

    it('flags an answer parsed with no content', () => {
      renderEditor({ interaction: blockWithDecl(BLANK_ANSWER_XML, ONE_ROW_DECL_XML) });
      expect(button(editMatch(1, 1))).toHaveAccessibleDescription(
        tr.$tr('errorEmptyChoiceContent'),
      );
    });

    it('flags a distractor repeating an answer on both the distractor and the answer', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.type(openTextarea(), 'Mammal');
      await user.click(button(editRow(1)));
      await nextTick();
      for (const chip of [tr.$tr('editDistractorLabel', { number: 2 }), editMatch(1, 1)]) {
        expect(button(chip)).toHaveAccessibleDescription(tr.$tr('errorDuplicateDistractorContent'));
      }
      expect(chipMessages(rows()[1])).toHaveLength(0);
    });

    it('accepts the same answer in two rows', async () => {
      const user = userEvent.setup();
      const { container } = renderEditor();
      await writeAnswer(user, 2, 'Mammal');
      expect(within(rowAnswers(2)).getByText('Mammal')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(chipMessages(container)).toHaveLength(0);
    });
  });

  describe('too many rows and distractors warnings', () => {
    const rowsWarning = () => tr.$tr('warningTooManyRows', { count: 5 });
    const distractorsWarning = () => tr.$tr('warningTooManyDistractors', { count: 5 });
    const range = count => Array.from({ length: count }, (_, i) => i);
    const choice = (id, content) =>
      `<qti-simple-associable-choice identifier="${id}" match-max="1">${content}</qti-simple-associable-choice>`;
    const countedXml = (
      rowCount,
      distractors,
    ) => `<qti-match-interaction response-identifier="RESPONSE">
      <qti-prompt><p>Match each animal to its class.</p></qti-prompt>
      <qti-simple-match-set>
        ${range(rowCount)
          .map(i => choice(`row${i}`, `Row ${i}`))
          .join('')}
      </qti-simple-match-set>
      <qti-simple-match-set>
        ${range(rowCount)
          .map(i => choice(`answer${i}`, `Answer ${i}`))
          .join('')}
        ${range(distractors)
          .map(i => choice(`extra${i}`, `Extra ${i}`))
          .join('')}
      </qti-simple-match-set>
    </qti-match-interaction>`;
    const countedDecl =
      rowCount => `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="directedPair">
      <qti-correct-response>
        ${range(rowCount)
          .map(i => `<qti-value>row${i} answer${i}</qti-value>`)
          .join('')}
      </qti-correct-response>
    </qti-response-declaration>`;
    const renderCounted = (rowCount, distractors, props = {}) =>
      renderEditor({
        interaction: blockWithDecl(countedXml(rowCount, distractors), countedDecl(rowCount)),
        ...props,
      });

    it('does not warn at 5 rows and 5 distractors', () => {
      renderCounted(5, 5);
      expect(screen.queryByText(rowsWarning())).not.toBeInTheDocument();
      expect(screen.queryByText(distractorsWarning())).not.toBeInTheDocument();
      expect(sendPoliteMessage).not.toHaveBeenCalled();
    });

    it('warns only about rows at 6 rows, without reporting an error', () => {
      const { emitted } = renderCounted(6, 5);
      expect(
        within(screen.getByTestId('rowsSection')).getByText(rowsWarning()),
      ).toBeInTheDocument();
      expect(sendPoliteMessage).toHaveBeenCalledWith(rowsWarning());
      expect(screen.queryByText(distractorsWarning())).not.toBeInTheDocument();
      expect(emitted()['update:errors'].at(-1)[0]).toEqual([]);
    });

    it('warns only about distractors at 6 distractors, without reporting an error', () => {
      const { emitted } = renderCounted(5, 6);
      expect(
        within(screen.getByTestId('distractorsSection')).getByText(distractorsWarning()),
      ).toBeInTheDocument();
      expect(sendPoliteMessage).toHaveBeenCalledWith(distractorsWarning());
      expect(screen.queryByText(rowsWarning())).not.toBeInTheDocument();
      expect(emitted()['update:errors'].at(-1)[0]).toEqual([]);
    });

    it('warns and announces both at 6 rows and 6 distractors', () => {
      renderCounted(6, 6);
      expect(
        within(screen.getByTestId('rowsSection')).getByText(rowsWarning()),
      ).toBeInTheDocument();
      expect(
        within(screen.getByTestId('distractorsSection')).getByText(distractorsWarning()),
      ).toBeInTheDocument();
      expect(sendPoliteMessage).toHaveBeenCalledWith(rowsWarning());
      expect(sendPoliteMessage).toHaveBeenCalledWith(distractorsWarning());
    });

    it('warns and announces as soon as a blank 6th row is added', async () => {
      const user = userEvent.setup();
      renderCounted(5, 0);
      await user.click(button(tr.$tr('addRowBtn')));
      expect(
        within(screen.getByTestId('rowsSection')).getByText(rowsWarning()),
      ).toBeInTheDocument();
      expect(sendPoliteMessage).toHaveBeenCalledWith(rowsWarning());
    });

    it('warns and announces once a 6th distractor is saved', async () => {
      const user = userEvent.setup();
      renderCounted(1, 5);
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.type(openTextarea(), 'Fish');
      await user.click(button(tr.$tr('saveChipBtn')));
      expect(
        within(screen.getByTestId('distractorsSection')).getByText(distractorsWarning()),
      ).toBeInTheDocument();
      expect(sendPoliteMessage).toHaveBeenCalledWith(distractorsWarning());
    });

    it('stops warning once a row is deleted, leaving 5', async () => {
      const user = userEvent.setup();
      renderCounted(6, 0);
      await user.click(button(deleteRow(6)));
      expect(screen.queryByText(rowsWarning())).not.toBeInTheDocument();
    });

    it('stops warning once a distractor is deleted, leaving 5', async () => {
      const user = userEvent.setup();
      renderCounted(1, 6);
      await user.click(button(tr.$tr('deleteDistractorBtn', { number: 6 })));
      expect(screen.queryByText(distractorsWarning())).not.toBeInTheDocument();
    });

    it('still adds a 7th row, without announcing the warning again', async () => {
      const user = userEvent.setup();
      renderCounted(6, 0);
      await user.click(button(tr.$tr('addRowBtn')));
      expect(rows()).toHaveLength(7);
      expect(openTextarea()).toHaveFocus();
      expect(sendPoliteMessage.mock.calls.filter(([m]) => m === rowsWarning())).toHaveLength(1);
    });

    it('does not warn in view mode', () => {
      renderCounted(6, 6, { mode: 'view', showAnswers: true });
      expect(screen.queryByText(rowsWarning())).not.toBeInTheDocument();
      expect(screen.queryByText(distractorsWarning())).not.toBeInTheDocument();
      expect(sendPoliteMessage).not.toHaveBeenCalled();
    });
  });

  describe('view mode', () => {
    const renderView = (props = {}) => renderEditor({ mode: 'view', ...props });
    const pool = () => screen.getByRole('list', { name: tr.$tr('responsePoolLabel') });

    it('lists an answer shared by several rows once in the pool, and each distractor once', () => {
      renderView({
        interaction: blockWithDecl(SHARED_ANSWER_XML, SHARED_ANSWER_DECL_XML),
      });
      expect(within(pool()).getAllByText('Mammal')).toHaveLength(1);
      expect(within(pool()).getAllByText('Reptile')).toHaveLength(1);
    });

    it('lists a distractor apart from an answer of the same content', () => {
      renderView({
        interaction: blockWithDecl(ANSWER_AS_DISTRACTOR_XML, ONE_ROW_DECL_XML),
      });
      expect(within(pool()).getAllByText('Mammal')).toHaveLength(2);
    });

    it('paints the one pool chip of an answer shared by several rows green', () => {
      const palette = themePalette();
      renderView({
        interaction: blockWithDecl(SHARED_ANSWER_XML, SHARED_ANSWER_DECL_XML),
        showAnswers: true,
      });
      const chips = within(pool()).getAllByText('Mammal');
      expect(chips).toHaveLength(1);
      expect(chips[0].closest('li')).toHaveStyle({ borderColor: palette.green.v_600 });
    });

    it('lists each blank answer as its own pool chip', () => {
      renderView({
        interaction: blockWithDecl(TWO_BLANK_ANSWERS_XML, TWO_BLANK_ANSWERS_DECL_XML),
      });
      expect(within(pool()).getAllByRole('listitem')).toHaveLength(2);
    });

    it('lists every row prompt and no answer when answers are hidden', () => {
      renderView();
      for (const content of ['Dog', 'Eagle', 'Frog']) {
        expect(within(rowsList()).getByText(content)).toBeInTheDocument();
      }
      expect(screen.getAllByText('Mammal')).toHaveLength(1);
      expect(within(pool()).getByText('Mammal')).toBeInTheDocument();
    });

    it('lists each row’s answers beside its prompt when answers are shown', () => {
      renderView({ showAnswers: true });
      expect(within(rowAnswers(1)).getByText('Mammal')).toBeInTheDocument();
      expect(within(rowAnswers(2)).getByText('Bird')).toBeInTheDocument();
      expect(within(rowsList()).queryByText('Reptile')).not.toBeInTheDocument();
    });

    it('paints the pool chip of an answer green, and not a distractor’s, when answers are shown', () => {
      const palette = themePalette();
      renderView({ showAnswers: true });
      const chip = text => within(pool()).getByText(text).closest('li');
      expect(chip('Mammal')).toHaveStyle({ borderColor: palette.green.v_600 });
      expect(chip('Reptile')).not.toHaveStyle({ borderColor: palette.green.v_600 });
    });

    it('leaves the answers listed beside their prompts unpainted', () => {
      renderView({ showAnswers: true });
      const chip = within(rowAnswers(1)).getByText('Mammal').closest('li');
      expect(chip).toHaveStyle({ borderColor: themeTokens().fineLine });
    });

    it('keeps the pool order across a round trip through edit mode', async () => {
      const { updateProps } = renderView();
      const order = () =>
        within(pool())
          .getAllByRole('listitem')
          .map(el => el.textContent.trim());
      const initial = order();
      for (let i = 0; i < 3; i++) {
        await updateProps({ mode: 'edit' });
        await updateProps({ mode: 'view' });
        expect(order()).toEqual(initial);
      }
    });

    it('shows messages about answers only when answers are shown', async () => {
      const { updateProps } = renderView({
        interaction: blockWithDecl(BLANK_ANSWER_XML, ONE_ROW_DECL_XML),
      });
      expect(screen.queryByText(tr.$tr('errorRowWithoutMatch'))).not.toBeInTheDocument();
      expect(screen.queryByText(tr.$tr('errorTooFewRows'))).not.toBeInTheDocument();
      await updateProps({ showAnswers: true });
      expect(screen.getByText(tr.$tr('errorRowWithoutMatch'))).toBeInTheDocument();
      expect(screen.getByText(tr.$tr('errorTooFewRows'))).toBeInTheDocument();
    });

    it('heads the answers column only when answers are shown', async () => {
      const { updateProps } = renderView();
      expect(screen.getByText(tr.$tr('promptColumnLabel'))).toBeInTheDocument();
      expect(screen.queryByText(tr.$tr('answersColumnLabel'))).not.toBeInTheDocument();
      await updateProps({ showAnswers: true });
      expect(screen.getByText(tr.$tr('answersColumnLabel'))).toBeInTheDocument();
    });

    it('hides the editing controls', () => {
      renderView();
      expect(queryButton(tr.$tr('addRowBtn'))).not.toBeInTheDocument();
      expect(queryButton(tr.$tr('addDistractorBtn'))).not.toBeInTheDocument();
      expect(queryButton(deleteRow(1))).not.toBeInTheDocument();
      expect(queryButton(editRow(1))).not.toBeInTheDocument();
    });

    it('opens no editor when a row prompt is clicked', async () => {
      const user = userEvent.setup();
      renderView({ showAnswers: true });
      await user.click(within(rowsList()).getByText('Dog'));
      expect(openTextarea()).toBeUndefined();
    });
  });

  describe('emits', () => {
    it('does not emit update:interaction on mount in edit mode', () => {
      const { emitted } = renderEditor();
      expect(updates(emitted)).toHaveLength(0);
    });

    it('emits update:interaction for an edit made as the card closes', async () => {
      const { emitted, updateProps } = renderEditor();
      fireEvent.click(button(tr.$tr('addRowBtn')));
      await updateProps({ mode: 'view' });
      expect(updates(emitted)).toHaveLength(1);
    });

    it('does not emit update:interaction when moving between editors changes nothing', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor();
      await user.click(button(editRow(2)));
      await user.click(button(tr.$tr('editQuestionLabel')));
      expect(updates(emitted)).toHaveLength(0);
    });

    it('does not emit update:interaction in view mode', () => {
      const { emitted } = renderEditor({ mode: 'view', showAnswers: true });
      expect(updates(emitted)).toHaveLength(0);
    });

    it('emits update:interaction after adding a row', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor();
      await user.click(button(tr.$tr('addRowBtn')));
      const payload = updates(emitted).at(-1)[0];
      expect(payload.bodyXml.match(/<qti-simple-associable-choice/g)).toHaveLength(9);
      expect(payload.responseDeclarations).toHaveLength(1);
    });
  });

  describe('accessibility', () => {
    it('opens a row prompt from the keyboard', async () => {
      const user = userEvent.setup();
      renderEditor();
      button(editRow(2)).focus();
      await user.keyboard('{Enter}');
      expect(queryButton(editRow(2))).not.toBeInTheDocument();
    });

    it('adds a row from the keyboard', async () => {
      const user = userEvent.setup();
      renderEditor();
      button(tr.$tr('addRowBtn')).focus();
      await user.keyboard('{Enter}');
      expect(rows()).toHaveLength(4);
    });

    it('moves focus to the previous row when the last row is deleted', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(deleteRow(3)));
      await nextTick();
      expect(button(deleteRow(2))).toHaveFocus();
    });

    it('moves focus to the row taking an open deleted row’s place below the large breakpoint', async () => {
      mockWindowIsLarge = false;
      const user = userEvent.setup();
      // Row 2's blank prompt shows a message; row 1 is open on mount.
      renderEditor({
        interaction: blockWithDecl(MATCH_XML.replace('Eagle', ''), MATCH_DECL_XML),
      });
      await user.click(button(deleteRow(1)));
      await nextTick();
      expect(button(deleteRow(1))).toHaveFocus();
    });

    it('moves focus to the add row button when no removable row is left', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(deleteRow(1)));
      await user.click(button(deleteRow(1)));
      await nextTick();
      expect(button(tr.$tr('addRowBtn'))).toHaveFocus();
    });

    it('moves focus to the answer that takes a deleted answer’s place', async () => {
      const user = userEvent.setup();
      renderEditor();
      await writeAnswer(user, 1, 'Canine');
      await writeAnswer(user, 1, 'Vertebrate');
      await user.click(button(deleteMatch(1, 1)));
      await nextTick();
      expect(button(deleteMatch(1, 1))).toHaveFocus();
    });

    it("moves focus to the row's add answer control when one answer is left", async () => {
      const user = userEvent.setup();
      renderEditor();
      await writeAnswer(user, 2, 'Aves');
      await user.click(button(deleteMatch(2, 1)));
      await nextTick();
      expect(button(addMatch(2))).toHaveFocus();
    });

    it('moves focus to the distractor that takes a deleted one’s place', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.type(openTextarea(), 'Fish');
      await user.click(button(editRow(1)));
      await user.click(button(tr.$tr('deleteDistractorBtn', { number: 1 })));
      await nextTick();
      expect(button(tr.$tr('deleteDistractorBtn', { number: 1 }))).toHaveFocus();
    });
  });

  describe('graceful fallback', () => {
    it('renders one blank row when bodyXml is empty', () => {
      renderEditor({ interaction: block('') });
      expect(rows()).toHaveLength(1);
      expect(button(tr.$tr('addRowBtn'))).toBeInTheDocument();
    });

    it('renders one row when the XML is malformed', () => {
      renderEditor({ interaction: block('<unclosed') });
      expect(rows()).toHaveLength(1);
    });
  });

  describe('on a new question', () => {
    it("shows a blank distractor's message once the author tabs out of the distractors", async () => {
      const user = userEvent.setup();
      renderNewQuestion(MatchEditor, {
        props: {
          mode: 'edit',
          questionType: QuestionType.MATCH,
          interaction: blockWithDecl(BLANK_DISTRACTOR_XML, ONE_ROW_DECL_XML),
        },
        routes: new VueRouter(),
      });
      const label = tr.$tr('editDistractorLabel', { number: 1 });
      await screen.findByRole('button', { name: label });
      await user.click(button(tr.$tr('addDistractorBtn')));

      await tabOutOf(user, distractorList());

      expect(button(label)).toHaveAccessibleDescription(tr.$tr('errorEmptyChoiceContent'));
    });

    it("shows a blank distractor's message once the author leaves the distractors", async () => {
      const user = userEvent.setup();
      renderNewQuestion(MatchEditor, {
        props: {
          mode: 'edit',
          questionType: QuestionType.MATCH,
          interaction: blockWithDecl(BLANK_DISTRACTOR_XML, ONE_ROW_DECL_XML),
        },
        routes: new VueRouter(),
      });
      const label = tr.$tr('editDistractorLabel', { number: 1 });
      const distractor = () => button(label);
      await screen.findByRole('button', { name: label });
      expect(distractor()).not.toHaveAccessibleDescription(tr.$tr('errorEmptyChoiceContent'));
      // Opening a blank one and closing it would discard it.
      await user.click(button(tr.$tr('addDistractorBtn')));

      // Editing something else closes the distractors.
      await user.click(button(editRow(1)));

      expect(distractor()).toHaveAccessibleDescription(tr.$tr('errorEmptyChoiceContent'));
    });

    it("shows an added distractor's message once its draft is committed", async () => {
      const user = userEvent.setup();
      renderNewQuestion(MatchEditor, {
        props: {
          mode: 'edit',
          questionType: QuestionType.MATCH,
          interaction: blockWithDecl(MATCH_XML, MATCH_DECL_XML),
        },
        routes: new VueRouter(),
      });
      await user.click(await screen.findByRole('button', { name: tr.$tr('addDistractorBtn') }));
      // Reptile is already the only distractor.
      await user.type(openTextarea(), 'Reptile');

      // Opening another distractor commits the draft, with the distractors still open.
      await user.click(button(tr.$tr('editDistractorLabel', { number: 1 })));

      expect(button(tr.$tr('editDistractorLabel', { number: 2 }))).toHaveAccessibleDescription(
        tr.$tr('errorDuplicateDistractorContent'),
      );
    });

    const renderNew = () => {
      renderNewQuestion(MatchEditor, {
        props: {
          mode: 'edit',
          questionType: QuestionType.MATCH,
          interaction: blankInteraction(QuestionType.MATCH),
        },
        routes: new VueRouter(),
      });
    };

    it("shows a row's messages once the author leaves it, and no other row's", async () => {
      const user = userEvent.setup();
      renderNew();
      await user.click(button(tr.$tr('addRowBtn')));

      // The added row opens its prompt, focused.
      await user.tab();

      const [first, added] = rowsList().children;
      expect(within(added).getByText(tr.errorEmptyRowContent$())).toBeInTheDocument();
      expect(within(first).queryByText(tr.errorEmptyRowContent$())).not.toBeInTheDocument();
    });

    it("shows a row's answer messages once the author leaves its answers, not its prompt", async () => {
      const user = userEvent.setup();
      renderNew();
      await user.click(button(tr.$tr('addRowBtn')));
      const added = () => rows().at(-1);

      // The added row opens its prompt, focused.
      await user.keyboard('Cat');
      await user.click(rowAnswers(2));
      expect(within(added()).queryByText(tr.errorRowWithoutMatch$())).not.toBeInTheDocument();

      // Editing something else closes the row's answers.
      await user.click(button(tr.$tr('editQuestionLabel')));

      expect(within(added()).getByText(tr.errorRowWithoutMatch$())).toBeInTheDocument();
    });

    it("shows a row's answer messages once the author tabs out of its answers", async () => {
      const user = userEvent.setup();
      renderNew();
      await user.click(rowAnswers(1));
      expect(within(rows()[0]).queryByText(tr.errorRowWithoutMatch$())).not.toBeInTheDocument();

      await tabOutOf(user, rowAnswers(1));

      expect(within(rows()[0]).getByText(tr.errorRowWithoutMatch$())).toBeInTheDocument();
    });

    it("shows a row's prompt messages once its prompt is left, not its answers", async () => {
      const user = userEvent.setup();
      renderNew();
      await user.click(rowAnswers(1));

      await user.click(button(tr.$tr('editQuestionLabel')));

      expect(within(rows()[0]).queryByText(tr.errorEmptyRowContent$())).not.toBeInTheDocument();
    });

    it('keeps showing the messages of a row it left when a row before it is removed', async () => {
      const user = userEvent.setup();
      renderNew();
      await user.click(button(tr.$tr('addRowBtn')));
      await user.tab();

      await user.click(button(tr.$tr('deleteRowBtn', { number: 1 })));

      const [left] = rowsList().children;
      expect(within(left).getByText(tr.errorEmptyRowContent$())).toBeInTheDocument();
    });
  });

  describe('on a question that is not new', () => {
    it('shows the messages of a row the author adds once it is left', async () => {
      const user = userEvent.setup();
      renderExistingQuestion(MatchEditor, {
        props: {
          mode: 'edit',
          questionType: QuestionType.MATCH,
          interaction: blockWithDecl(MATCH_XML, MATCH_DECL_XML),
        },
        routes: new VueRouter(),
      });
      await user.click(button(tr.$tr('addRowBtn')));
      const added = () => [...rowsList().children].at(-1);
      expect(within(added()).queryByText(tr.errorEmptyRowContent$())).not.toBeInTheDocument();

      // The added row opens its prompt, focused.
      await user.tab();

      expect(within(added()).getByText(tr.errorEmptyRowContent$())).toBeInTheDocument();
    });
  });
});
