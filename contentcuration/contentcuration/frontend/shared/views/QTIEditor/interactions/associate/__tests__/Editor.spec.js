import { fireEvent, render, screen, within, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { nextTick } from 'vue';
import VueRouter from 'vue-router';
import useKLiveRegion from 'kolibri-design-system/lib/composables/useKLiveRegion';
import { themeTokens } from 'kolibri-design-system/lib/styles/theme';
import AssociateEditor from '../Editor.vue';
import { renderFocused } from '../../__tests__/renderFocused';
import { renderExistingQuestion, renderNewQuestion } from '../../__tests__/renderInCard';
import { tabOutOf } from '../../__tests__/tabOutOf';

import {
  ASSOCIATE_XML,
  ASSOCIATE_DECL_XML,
  mockInteractionBlock as block,
  mockInteractionBlockWithDecl as blockWithDecl,
  updates,
} from '../../../utils/testingFixtures';
import { QuestionType } from '../../../constants';
import { parseXML } from '../../../serialization/xml';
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

const POOL_CONTENTS = ['Antonio', 'Prospero', 'Capulet', 'Montague', 'Lysander'];

// One pair whose second member has no content, so the pool carries a blank
// distractor the author still has to fill in.
const BLANK_DISTRACTOR_XML = `<qti-associate-interaction response-identifier="RESPONSE">
  <qti-prompt><p>Match each character to his adversary.</p></qti-prompt>
  <qti-simple-associable-choice identifier="choice_aaa11111" match-max="1">Antonio</qti-simple-associable-choice>
  <qti-simple-associable-choice identifier="choice_bbb22222" match-max="1">Prospero</qti-simple-associable-choice>
  <qti-simple-associable-choice identifier="choice_fff66666" match-max="1"></qti-simple-associable-choice>
</qti-associate-interaction>`;

const ONE_PAIR_DECL_XML = `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="pair">
  <qti-correct-response>
    <qti-value>choice_aaa11111 choice_bbb22222</qti-value>
  </qti-correct-response>
</qti-response-declaration>`;

// Antonio is paired twice, so its match-max is 2.
const SHARED_CHOICE_XML = `<qti-associate-interaction response-identifier="RESPONSE">
  <qti-prompt><p>Match each character to his adversary.</p></qti-prompt>
  <qti-simple-associable-choice identifier="choice_aaa11111" match-max="2">Antonio</qti-simple-associable-choice>
  <qti-simple-associable-choice identifier="choice_bbb22222" match-max="1">Prospero</qti-simple-associable-choice>
  <qti-simple-associable-choice identifier="choice_ccc33333" match-max="1">Capulet</qti-simple-associable-choice>
</qti-associate-interaction>`;

const SHARED_CHOICE_DECL_XML = `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="pair">
  <qti-correct-response>
    <qti-value>choice_aaa11111 choice_bbb22222</qti-value>
    <qti-value>choice_aaa11111 choice_ccc33333</qti-value>
  </qti-correct-response>
</qti-response-declaration>`;

const PAIRED_DISTRACTOR_XML = `<qti-associate-interaction response-identifier="RESPONSE">
  <qti-prompt><p>Match each character to his adversary.</p></qti-prompt>
  <qti-simple-associable-choice identifier="choice_aaa11111" match-max="1">Antonio</qti-simple-associable-choice>
  <qti-simple-associable-choice identifier="choice_bbb22222" match-max="1">Prospero</qti-simple-associable-choice>
  <qti-simple-associable-choice identifier="choice_ddd44444" match-max="1">Antonio</qti-simple-associable-choice>
</qti-associate-interaction>`;

const BLANK_CHOICES_XML = `<qti-associate-interaction response-identifier="RESPONSE">
  <qti-prompt><p>Match each character to his adversary.</p></qti-prompt>
  <qti-simple-associable-choice identifier="choice_aaa11111" match-max="2"></qti-simple-associable-choice>
  <qti-simple-associable-choice identifier="choice_bbb22222" match-max="1">Prospero</qti-simple-associable-choice>
  <qti-simple-associable-choice identifier="choice_ccc33333" match-max="1">Capulet</qti-simple-associable-choice>
  <qti-simple-associable-choice identifier="choice_ddd44444" match-max="1"></qti-simple-associable-choice>
</qti-associate-interaction>`;

const THRICE_SHARED_CHOICE_XML = `<qti-associate-interaction response-identifier="RESPONSE">
  <qti-prompt><p>Match each character to his adversary.</p></qti-prompt>
  <qti-simple-associable-choice identifier="choice_aaa11111" match-max="3">Antonio</qti-simple-associable-choice>
  <qti-simple-associable-choice identifier="choice_bbb22222" match-max="1">Prospero</qti-simple-associable-choice>
  <qti-simple-associable-choice identifier="choice_ccc33333" match-max="1">Capulet</qti-simple-associable-choice>
  <qti-simple-associable-choice identifier="choice_ddd44444" match-max="1">Montague</qti-simple-associable-choice>
</qti-associate-interaction>`;

const THRICE_SHARED_CHOICE_DECL_XML = `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="pair">
  <qti-correct-response>
    <qti-value>choice_aaa11111 choice_bbb22222</qti-value>
    <qti-value>choice_aaa11111 choice_ccc33333</qti-value>
    <qti-value>choice_aaa11111 choice_ddd44444</qti-value>
  </qti-correct-response>
</qti-response-declaration>`;

// The mock TipTapEditor renders a <textarea> only for the card currently open.
const openTextarea = () => screen.queryAllByRole('textbox').find(el => el.tagName === 'TEXTAREA');

const button = name => screen.getByRole('button', { name });
const queryButton = name => screen.queryByRole('button', { name });

const editPairItem = (number, position) => tr.$tr('editPairItemLabel', { number, position });

// `focused` renders it as its card does when the card opens.
const renderEditor = (props = {}, { focused = false } = {}) =>
  (focused ? renderFocused : render)(AssociateEditor, {
    props: {
      mode: 'edit',
      questionType: QuestionType.ASSOCIATE,
      interaction: blockWithDecl(ASSOCIATE_XML, ASSOCIATE_DECL_XML),
      ...props,
    },
    routes: new VueRouter(),
  });

const pairRows = () =>
  within(screen.getByRole('list', { name: tr.$tr('correctPairsLabel') })).getAllByRole('listitem');

const latestBodyXml = emitted => updates(emitted).at(-1)[0].bodyXml;

describe('AssociateEditor', () => {
  beforeEach(() => {
    mockWindowIsLarge = true;
    mockWindowIsSmall = false;
  });

  describe('edit mode rendering', () => {
    it('renders the prompt text from the XML', () => {
      renderEditor();
      expect(screen.getByText(/Match each character/)).toBeInTheDocument();
    });

    it('renders every pair member and distractor from the XML', () => {
      renderEditor();
      for (const content of POOL_CONTENTS) {
        expect(screen.getByText(content)).toBeInTheDocument();
      }
    });

    it('renders a numbered label for each pair', () => {
      renderEditor();
      expect(screen.getByText(tr.$tr('pairNumberLabel', { number: 1 }))).toBeInTheDocument();
      expect(screen.getByText(tr.$tr('pairNumberLabel', { number: 2 }))).toBeInTheDocument();
    });

    it('renders the pairs and distractors section headers', () => {
      renderEditor();
      expect(screen.getByText(tr.$tr('correctPairsLabel'))).toBeInTheDocument();
      expect(screen.getByText(tr.$tr('correctPairsDescription'))).toBeInTheDocument();
      expect(screen.getByText(tr.$tr('distractorsLabel'))).toBeInTheDocument();
      expect(screen.getByText(tr.$tr('distractorsDescription'))).toBeInTheDocument();
    });

    it('renders the add pair and add distractor buttons', () => {
      renderEditor();
      expect(button(tr.$tr('addPairBtn'))).toBeInTheDocument();
      expect(button(tr.$tr('addDistractorBtn'))).toBeInTheDocument();
    });

    it('opens the prompt for editing, and focuses it, when its card opens', async () => {
      renderEditor({}, { focused: true });
      await nextTick();
      expect(queryButton(tr.$tr('editQuestionLabel'))).not.toBeInTheDocument();
      expect(button(editPairItem(1, 1))).toBeInTheDocument();
      await waitFor(() => expect(openTextarea()).toHaveFocus());
    });

    it('opens the prompt for editing when its card opens and there is no prompt yet', async () => {
      renderEditor({ interaction: block('') }, { focused: true });
      await nextTick();
      expect(queryButton(tr.$tr('editQuestionLabel'))).not.toBeInTheDocument();
    });

    it('leaves the prompt closed, and focus where it was, when it only mounts', async () => {
      renderEditor();
      await nextTick();
      expect(button(tr.$tr('editQuestionLabel'))).toBeInTheDocument();
      expect(document.body).toHaveFocus();
    });
  });

  describe('editing content', () => {
    it('moves the open editor to the pair item that is clicked', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(editPairItem(2, 1)));
      expect(openTextarea()).toHaveValue('Capulet');
      expect(button(editPairItem(1, 1))).toBeInTheDocument();
    });

    it('writes the typed pair content into the emitted XML', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor();
      await user.click(button(editPairItem(2, 2)));
      await user.type(openTextarea(), 'Verona');
      expect(latestBodyXml(emitted)).toContain('Verona');
    });

    it('writes the typed prompt into the emitted XML', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor();
      await user.click(button(tr.$tr('editQuestionLabel')));
      await user.type(openTextarea(), 'Who rivals whom?');
      expect(latestBodyXml(emitted)).toContain('Who rivals whom?');
    });
  });

  describe('pairs', () => {
    it('appends a third pair and opens it when the add pair button is clicked', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addPairBtn')));
      expect(screen.getByText(tr.$tr('pairNumberLabel', { number: 3 }))).toBeInTheDocument();
      expect(queryButton(editPairItem(3, 1))).not.toBeInTheDocument();
    });

    it('removes the pair when its delete button is clicked', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('deletePairBtn', { number: 1 })));
      expect(screen.queryByText('Antonio')).not.toBeInTheDocument();
      expect(screen.getByText('Capulet')).toBeInTheDocument();
    });

    it('disables the delete button when a single pair remains', () => {
      renderEditor({ interaction: block('') });
      expect(button(tr.$tr('deletePairBtn', { number: 1 }))).toBeDisabled();
    });

    it('keeps the last pair when its delete button is clicked', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('deletePairBtn', { number: 1 })));
      await user.click(button(tr.$tr('deletePairBtn', { number: 1 })));
      expect(screen.getByText(tr.$tr('pairNumberLabel', { number: 1 }))).toBeInTheDocument();
      expect(screen.getByText('Capulet')).toBeInTheDocument();
    });
  });

  describe('pair layout below the large breakpoint', () => {
    it('stacks only the row whose editor is open', async () => {
      mockWindowIsLarge = false;
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(editPairItem(1, 1)));
      const [first, second] = pairRows();
      expect(first).toHaveClass('is-stacked');
      expect(second).not.toHaveClass('is-stacked');

      await user.click(button(editPairItem(2, 1)));
      expect(first).not.toHaveClass('is-stacked');
      expect(second).toHaveClass('is-stacked');
    });

    it('stacks no row on a large screen', () => {
      renderEditor();
      for (const row of pairRows()) {
        expect(row).not.toHaveClass('is-stacked');
      }
    });

    it('stacks every row on a small screen, open or not', () => {
      mockWindowIsLarge = false;
      mockWindowIsSmall = true;
      renderEditor();
      for (const row of pairRows()) {
        expect(row).toHaveClass('is-stacked');
      }
    });
  });

  describe('adding a distractor', () => {
    // The fixture pool holds one distractor, so a new one is number 2.
    const removeNewDistractor = tr.$tr('deleteDistractorBtn', { number: 2 });

    it('opens an empty editor with a remove button, without adding a chip', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      expect(openTextarea()).toHaveValue('');
      expect(button(removeNewDistractor)).toBeInTheDocument();

      const pool = screen.getByRole('list', { name: tr.$tr('distractorsLabel') });
      expect(within(pool).getAllByRole('listitem')).toHaveLength(1);
    });

    it('keeps the add button available while one is being written', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      expect(button(tr.$tr('addDistractorBtn'))).toBeInTheDocument();
    });

    it('adds the written distractor to the pool when its editor closes', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.type(openTextarea(), 'Demetrius');
      const before = updates(emitted).length;
      // Editing something else closes the editor, which is what commits it.
      await user.click(button(editPairItem(1, 1)));

      const pool = screen.getByRole('list', { name: tr.$tr('distractorsLabel') });
      expect(within(pool).getByText('Demetrius')).toBeInTheDocument();
      expect(latestBodyXml(emitted)).toContain('Demetrius');
      expect(updates(emitted).length).toBeGreaterThan(before);
    });

    it('commits the written distractor and focuses a fresh editor when add is clicked again', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.type(openTextarea(), 'Demetrius');
      await user.click(button(tr.$tr('addDistractorBtn')));

      const pool = screen.getByRole('list', { name: tr.$tr('distractorsLabel') });
      expect(within(pool).getByText('Demetrius')).toBeInTheDocument();
      expect(openTextarea()).toHaveValue('');
      expect(openTextarea()).toHaveFocus();
    });

    it('focuses the editor again when the add button is clicked with nothing written', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.click(button(tr.$tr('addDistractorBtn')));

      expect(openTextarea()).toHaveFocus();
    });

    it('drops the new distractor when its editor closes with no content', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.click(button(editPairItem(1, 1)));

      const pool = screen.getByRole('list', { name: tr.$tr('distractorsLabel') });
      expect(within(pool).getAllByRole('listitem')).toHaveLength(1);
    });

    it('discards the written distractor when its remove button is clicked', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.type(openTextarea(), 'Demetrius');
      await user.click(button(removeNewDistractor));

      expect(screen.queryByText('Demetrius')).not.toBeInTheDocument();
      expect(button(tr.$tr('addDistractorBtn'))).toBeInTheDocument();
    });
  });

  describe('existing distractors', () => {
    it('opens a distractor for editing when its chip is clicked', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('editDistractorLabel', { number: 1 })));
      expect(openTextarea()).toHaveValue('Lysander');
    });

    it('opens a distractor whose content is blank', async () => {
      const user = userEvent.setup();
      renderEditor({ interaction: blockWithDecl(BLANK_DISTRACTOR_XML, ONE_PAIR_DECL_XML) });
      await user.click(button(tr.$tr('editDistractorLabel', { number: 1 })));
      expect(queryButton(tr.$tr('editDistractorLabel', { number: 1 }))).not.toBeInTheDocument();
      expect(openTextarea()).toHaveValue('');
    });

    it('writes edited distractor content into the emitted XML', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor();
      await user.click(button(tr.$tr('editDistractorLabel', { number: 1 })));
      await user.type(openTextarea(), '!');
      expect(latestBodyXml(emitted)).toContain('Lysander!');
    });

    it('removes the distractor when its delete button is clicked', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('deleteDistractorBtn', { number: 1 })));
      expect(screen.queryByText('Lysander')).not.toBeInTheDocument();
    });

    it('closes the open editor when an earlier distractor is deleted', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.type(openTextarea(), 'Demetrius');
      await user.click(button(editPairItem(1, 1)));
      await user.click(button(tr.$tr('editDistractorLabel', { number: 2 })));
      expect(openTextarea()).toHaveValue('Demetrius');

      await user.click(button(tr.$tr('deleteDistractorBtn', { number: 1 })));
      expect(openTextarea()).toBeUndefined();
      expect(screen.getByText('Demetrius')).toBeInTheDocument();
    });

    it('drops a distractor whose content is cleared before its editor closes', async () => {
      const user = userEvent.setup();
      renderEditor({ interaction: blockWithDecl(BLANK_DISTRACTOR_XML, ONE_PAIR_DECL_XML) });
      await user.click(button(tr.$tr('editDistractorLabel', { number: 1 })));
      await user.click(button(editPairItem(1, 1)));

      const pool = screen.getByRole('list', { name: tr.$tr('distractorsLabel') });
      expect(within(pool).queryAllByRole('listitem')).toHaveLength(0);
    });
  });

  describe('too many pairs and distractors warnings', () => {
    const pairsWarning = () => tr.$tr('warningTooManyPairs', { count: 5 });
    const distractorsWarning = () => tr.$tr('warningTooManyDistractors', { count: 5 });
    const range = count => Array.from({ length: count }, (_, i) => i);
    const choice = (id, content) =>
      `<qti-simple-associable-choice identifier="${id}" match-max="1">${content}</qti-simple-associable-choice>`;
    const countedXml = (
      pairs,
      distractors,
    ) => `<qti-associate-interaction response-identifier="RESPONSE">
      <qti-prompt><p>Match each character to his adversary.</p></qti-prompt>
      ${range(pairs)
        .map(i => choice(`left${i}`, `Left ${i}`) + choice(`right${i}`, `Right ${i}`))
        .join('')}
      ${range(distractors)
        .map(i => choice(`extra${i}`, `Extra ${i}`))
        .join('')}
    </qti-associate-interaction>`;
    const countedDecl =
      pairs => `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="pair">
      <qti-correct-response>
        ${range(pairs)
          .map(i => `<qti-value>left${i} right${i}</qti-value>`)
          .join('')}
      </qti-correct-response>
    </qti-response-declaration>`;
    const renderCounted = (pairs, distractors, props = {}) =>
      renderEditor({
        interaction: blockWithDecl(countedXml(pairs, distractors), countedDecl(pairs)),
        ...props,
      });

    it('does not warn at 5 pairs and 5 distractors', () => {
      renderCounted(5, 5);
      expect(screen.queryByText(pairsWarning())).not.toBeInTheDocument();
      expect(screen.queryByText(distractorsWarning())).not.toBeInTheDocument();
      expect(sendPoliteMessage).not.toHaveBeenCalled();
    });

    it('warns only about pairs at 6 pairs, without reporting an error', () => {
      const { emitted } = renderCounted(6, 5);
      expect(
        within(screen.getByTestId('pairsSection')).getByText(pairsWarning()),
      ).toBeInTheDocument();
      expect(sendPoliteMessage).toHaveBeenCalledWith(pairsWarning());
      expect(screen.queryByText(distractorsWarning())).not.toBeInTheDocument();
      expect(emitted()['update:errors'].at(-1)[0]).toEqual([]);
    });

    it('warns only about distractors at 6 distractors, without reporting an error', () => {
      const { emitted } = renderCounted(5, 6);
      expect(
        within(screen.getByTestId('distractorsSection')).getByText(distractorsWarning()),
      ).toBeInTheDocument();
      expect(sendPoliteMessage).toHaveBeenCalledWith(distractorsWarning());
      expect(screen.queryByText(pairsWarning())).not.toBeInTheDocument();
      expect(emitted()['update:errors'].at(-1)[0]).toEqual([]);
    });

    it('warns and announces both at 6 pairs and 6 distractors', () => {
      renderCounted(6, 6);
      expect(
        within(screen.getByTestId('pairsSection')).getByText(pairsWarning()),
      ).toBeInTheDocument();
      expect(
        within(screen.getByTestId('distractorsSection')).getByText(distractorsWarning()),
      ).toBeInTheDocument();
      expect(sendPoliteMessage).toHaveBeenCalledWith(pairsWarning());
      expect(sendPoliteMessage).toHaveBeenCalledWith(distractorsWarning());
    });

    it('warns and announces as soon as a blank 6th pair is added', async () => {
      const user = userEvent.setup();
      renderCounted(5, 0);
      await user.click(button(tr.$tr('addPairBtn')));
      expect(
        within(screen.getByTestId('pairsSection')).getByText(pairsWarning()),
      ).toBeInTheDocument();
      expect(sendPoliteMessage).toHaveBeenCalledWith(pairsWarning());
    });

    it('warns and announces once a 6th distractor is saved', async () => {
      const user = userEvent.setup();
      renderCounted(1, 5);
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.type(openTextarea(), 'Demetrius');
      await user.click(button(tr.$tr('saveChipBtn')));
      expect(
        within(screen.getByTestId('distractorsSection')).getByText(distractorsWarning()),
      ).toBeInTheDocument();
      expect(sendPoliteMessage).toHaveBeenCalledWith(distractorsWarning());
    });

    it('stops warning once a pair is deleted, leaving 5', async () => {
      const user = userEvent.setup();
      renderCounted(6, 0);
      await user.click(button(tr.$tr('deletePairBtn', { number: 6 })));
      expect(screen.queryByText(pairsWarning())).not.toBeInTheDocument();
    });

    it('stops warning once a distractor is deleted, leaving 5', async () => {
      const user = userEvent.setup();
      renderCounted(1, 6);
      await user.click(button(tr.$tr('deleteDistractorBtn', { number: 6 })));
      expect(screen.queryByText(distractorsWarning())).not.toBeInTheDocument();
    });

    it('still adds a 7th pair, without announcing the warning again', async () => {
      const user = userEvent.setup();
      renderCounted(6, 0);
      await user.click(button(tr.$tr('addPairBtn')));
      expect(
        within(screen.getByTestId('pairsSection')).getByText(
          tr.$tr('pairNumberLabel', { number: 7 }),
        ),
      ).toBeInTheDocument();
      expect(openTextarea()).toHaveFocus();
      expect(sendPoliteMessage.mock.calls.filter(([m]) => m === pairsWarning())).toHaveLength(1);
    });

    it('does not warn in view mode', () => {
      renderCounted(6, 6, { mode: 'view', showAnswers: true });
      expect(screen.queryByText(pairsWarning())).not.toBeInTheDocument();
      expect(screen.queryByText(distractorsWarning())).not.toBeInTheDocument();
      expect(sendPoliteMessage).not.toHaveBeenCalled();
    });
  });

  describe('view mode', () => {
    const viewProps = { mode: 'view' };

    it('renders the shuffled response pool exactly once per option', () => {
      renderEditor(viewProps);
      expect(screen.getByText(tr.$tr('responsePoolLabel'))).toBeInTheDocument();
      for (const content of POOL_CONTENTS) {
        expect(screen.getAllByText(content)).toHaveLength(1);
      }
    });

    it('lists an option shared by several associations once in the pool', () => {
      renderEditor({
        ...viewProps,
        interaction: blockWithDecl(SHARED_CHOICE_XML, SHARED_CHOICE_DECL_XML),
      });
      const pool = screen.getByRole('list', { name: tr.$tr('responsePoolLabel') });
      expect(within(pool).getAllByText('Antonio')).toHaveLength(1);
      expect(within(pool).getAllByText('Prospero')).toHaveLength(1);
    });

    it('lists a distractor of the same content as a paired option once in the pool', () => {
      renderEditor({
        ...viewProps,
        interaction: blockWithDecl(PAIRED_DISTRACTOR_XML, ONE_PAIR_DECL_XML),
      });
      const pool = screen.getByRole('list', { name: tr.$tr('responsePoolLabel') });
      expect(within(pool).getAllByText('Antonio')).toHaveLength(1);
    });

    it('lists a blank option once per identifier in the pool', () => {
      renderEditor({
        ...viewProps,
        interaction: blockWithDecl(BLANK_CHOICES_XML, SHARED_CHOICE_DECL_XML),
      });
      const pool = screen.getByRole('list', { name: tr.$tr('responsePoolLabel') });
      expect(within(pool).getAllByRole('listitem')).toHaveLength(4);
    });

    it('lists as many pool options as the saved XML holds once shared options are cleared', async () => {
      const user = userEvent.setup();
      const { emitted, updateProps } = renderEditor({
        interaction: blockWithDecl(THRICE_SHARED_CHOICE_XML, THRICE_SHARED_CHOICE_DECL_XML),
      });
      for (const number of [2, 3]) {
        await user.click(button(editPairItem(number, 1)));
        await user.clear(openTextarea());
      }
      await updateProps({ mode: 'view' });
      const savedChoices = parseXML(latestBodyXml(emitted)).querySelectorAll(
        'qti-simple-associable-choice',
      );
      const pool = screen.getByRole('list', { name: tr.$tr('responsePoolLabel') });
      expect(within(pool).getAllByRole('listitem')).toHaveLength(savedChoices.length);
    });

    it('keeps the pool order across a round trip through edit mode', async () => {
      const { updateProps } = renderEditor(viewProps);
      const order = () =>
        within(screen.getByRole('list', { name: tr.$tr('responsePoolLabel') }))
          .getAllByRole('listitem')
          .map(el => el.textContent.trim());
      const initial = order();
      for (let i = 0; i < 3; i++) {
        await updateProps({ mode: 'edit' });
        await updateProps({ mode: 'view' });
        expect(order()).toEqual(initial);
      }
    });

    it('hides the editing controls', () => {
      renderEditor(viewProps);
      expect(queryButton(tr.$tr('addPairBtn'))).not.toBeInTheDocument();
      expect(queryButton(tr.$tr('addDistractorBtn'))).not.toBeInTheDocument();
      expect(queryButton(tr.$tr('deletePairBtn', { number: 1 }))).not.toBeInTheDocument();
    });

    it('hides the correct answers when showAnswers is false', () => {
      renderEditor(viewProps);
      expect(screen.queryByText(tr.$tr('correctAnswersLabel'))).not.toBeInTheDocument();
    });

    it('lists each correct pair when showAnswers is true', () => {
      renderEditor({ ...viewProps, showAnswers: true });
      const answers = screen.getByRole('list', { name: tr.$tr('correctAnswersLabel') });
      expect(within(answers).getByText('Antonio')).toBeInTheDocument();
      expect(within(answers).getByText('Prospero')).toBeInTheDocument();
      expect(within(answers).queryByText('Lysander')).not.toBeInTheDocument();
    });

    it('opens no editor for a pair item', async () => {
      const user = userEvent.setup();
      renderEditor({ ...viewProps, showAnswers: true });
      const answers = screen.getByRole('list', { name: tr.$tr('correctAnswersLabel') });
      expect(queryButton(editPairItem(1, 1))).not.toBeInTheDocument();
      await user.click(within(answers).getByText('Antonio'));
      expect(openTextarea()).toBeUndefined();
    });
  });

  describe('emits', () => {
    it('does not emit update:interaction on mount in edit mode', () => {
      const { emitted } = renderEditor();
      expect(updates(emitted)).toHaveLength(0);
    });

    it('emits update:interaction after adding a pair', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor();
      await user.click(button(tr.$tr('addPairBtn')));
      const payload = updates(emitted).at(-1)[0];
      expect(typeof payload.bodyXml).toBe('string');
      expect(Array.isArray(payload.responseDeclarations)).toBe(true);
    });

    it('emits update:interaction for an edit made as the card closes', async () => {
      const { emitted, updateProps } = renderEditor();
      fireEvent.click(button(tr.$tr('addPairBtn')));
      await updateProps({ mode: 'view' });
      expect(updates(emitted)).toHaveLength(1);
    });

    it('does not emit update:interaction when moving between editors changes nothing', async () => {
      const user = userEvent.setup();
      const { emitted } = renderEditor();
      // Pair 1 item 1 opens on mount; moving the open editor is not a content change.
      await user.click(button(editPairItem(1, 2)));
      await user.click(button(editPairItem(2, 1)));
      expect(updates(emitted)).toHaveLength(0);
    });

    it('does not emit update:interaction in view mode', () => {
      const { emitted } = renderEditor({ mode: 'view', showAnswers: true });
      expect(updates(emitted)).toHaveLength(0);
    });
  });

  describe('validation', () => {
    it('shows no errors for a question that is already complete', () => {
      const { container } = renderEditor();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      for (const key of ['errorEmptyChoiceContent', 'errorDuplicateDistractorContent']) {
        expect(within(container).queryByText(tr.$tr(key))).not.toBeInTheDocument();
      }
    });

    it('reports the prompt and too-few-pairs errors as soon as the state changes', async () => {
      const user = userEvent.setup();
      renderEditor({ interaction: block('') });
      await user.click(button(tr.$tr('addPairBtn')));
      await nextTick();
      expect(screen.getByText(tr.$tr('errorPromptRequired'))).toBeInTheDocument();
      expect(screen.getByText(tr.$tr('errorTooFewPairs'))).toBeInTheDocument();
    });

    it('flags a pair whose two members hold the same content', async () => {
      const user = userEvent.setup();
      renderEditor({ interaction: block('') });
      for (const position of [1, 2]) {
        await user.click(button(editPairItem(1, position)));
        await user.type(openTextarea(), 'Kenya');
      }
      await nextTick();
      expect(screen.getByText(tr.$tr('errorDuplicatePairContent'))).toBeInTheDocument();
    });

    it('flags both pairs when one repeats the other in reverse', async () => {
      const user = userEvent.setup();
      renderEditor();
      // The default fixture's pair 1 is Antonio ↔ Prospero; pair 2 is rewritten as its reverse.
      for (const [position, content] of [
        [1, 'Prospero'],
        [2, 'Antonio'],
      ]) {
        await user.click(button(editPairItem(2, position)));
        await user.clear(openTextarea());
        await user.type(openTextarea(), content);
      }
      // Opening pair 1 closes pair 2's open editor, which commits its change.
      await user.click(button(editPairItem(1, 1)));
      await nextTick();
      for (const row of pairRows()) {
        expect(within(row).getByText(tr.$tr('errorRepeatedPair'))).toBeInTheDocument();
      }
    });

    it('flags a distractor parsed with no content', async () => {
      renderEditor({ interaction: blockWithDecl(BLANK_DISTRACTOR_XML, ONE_PAIR_DECL_XML) });
      await nextTick();
      expect(screen.getByText(tr.$tr('errorEmptyChoiceContent'))).toBeInTheDocument();
    });

    it('flags a distractor repeating a paired item in both the pool and the pair row', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.type(openTextarea(), 'Antonio');
      await user.click(button(editPairItem(1, 2)));
      await nextTick();
      const pairs = screen.getByRole('list', { name: tr.$tr('correctPairsLabel') });
      expect(button(tr.$tr('editDistractorLabel', { number: 2 }))).toHaveAccessibleDescription(
        tr.$tr('errorDuplicateDistractorContent'),
      );
      expect(
        within(pairs).getByText(tr.$tr('errorDuplicateDistractorContent')),
      ).toBeInTheDocument();
    });

    it('shows the message shared by two equal distractors once, describing both', async () => {
      const user = userEvent.setup();
      const { container } = renderEditor();
      for (const content of ['Romeo', 'Romeo']) {
        await user.click(button(tr.$tr('addDistractorBtn')));
        await user.type(openTextarea(), content);
      }
      // Opening pair 1 closes the second distractor's open editor, which commits it.
      await user.click(button(editPairItem(1, 1)));
      await nextTick();
      expect(
        within(container).getAllByText(tr.$tr('errorDuplicateDistractorContent')),
      ).toHaveLength(1);
      // The default fixture's one distractor is Lysander, so the two added are 2 and 3.
      for (const number of [2, 3]) {
        expect(button(tr.$tr('editDistractorLabel', { number }))).toHaveAccessibleDescription(
          tr.$tr('errorDuplicateDistractorContent'),
        );
      }
    });

    it('stacks both faults on a pair that repeats itself and a distractor', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(editPairItem(1, 2)));
      await user.clear(openTextarea());
      await user.type(openTextarea(), 'Antonio');
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.type(openTextarea(), 'Antonio');
      await user.click(button(editPairItem(2, 1)));
      await nextTick();
      const pairs = screen.getByRole('list', { name: tr.$tr('correctPairsLabel') });
      expect(within(pairs).getByText(tr.$tr('errorDuplicatePairContent'))).toBeInTheDocument();
      expect(
        within(pairs).getByText(tr.$tr('errorDuplicateDistractorContent')),
      ).toBeInTheDocument();
    });
  });

  describe('accessibility', () => {
    it('opens a pair item from the keyboard', async () => {
      const user = userEvent.setup();
      renderEditor();
      button(editPairItem(2, 1)).focus();
      await user.keyboard('{Enter}');
      expect(queryButton(editPairItem(2, 1))).not.toBeInTheDocument();
    });

    it('adds a pair from the keyboard', async () => {
      const user = userEvent.setup();
      renderEditor();
      button(tr.$tr('addPairBtn')).focus();
      await user.keyboard('{Enter}');
      expect(screen.getByText(tr.$tr('pairNumberLabel', { number: 3 }))).toBeInTheDocument();
    });

    it('moves focus to the last row when the last pair is deleted', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addPairBtn')));
      await user.click(button(tr.$tr('deletePairBtn', { number: 3 })));
      await nextTick();
      expect(button(tr.$tr('deletePairBtn', { number: 2 }))).toHaveFocus();
    });

    it('moves focus to the add pair button when no removable pair is left', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('deletePairBtn', { number: 1 })));
      await nextTick();
      expect(button(tr.$tr('addPairBtn'))).toHaveFocus();
    });

    it('moves focus to the chip that takes a deleted distractor\u2019s place', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.type(openTextarea(), 'Demetrius');
      await user.click(button(editPairItem(1, 1)));
      await user.click(button(tr.$tr('deleteDistractorBtn', { number: 1 })));
      await nextTick();
      expect(button(tr.$tr('deleteDistractorBtn', { number: 1 }))).toHaveFocus();
    });

    it('moves focus to the add distractor button when the pool empties', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('deleteDistractorBtn', { number: 1 })));
      await nextTick();
      expect(button(tr.$tr('addDistractorBtn'))).toHaveFocus();
    });

    // Closing the editor already drops a blank distractor, so the delete press finds
    // nothing left to remove — and must still place the focus it is about to lose.
    it('moves focus on when an open blank distractor is deleted', async () => {
      const user = userEvent.setup();
      renderEditor({ interaction: blockWithDecl(BLANK_DISTRACTOR_XML, ONE_PAIR_DECL_XML) });
      await user.click(button(tr.$tr('editDistractorLabel', { number: 1 })));
      await user.click(button(tr.$tr('deleteDistractorBtn', { number: 1 })));
      await nextTick();
      expect(button(tr.$tr('addDistractorBtn'))).toHaveFocus();
    });

    it('moves focus to the add distractor button when a draft is discarded', async () => {
      const user = userEvent.setup();
      renderEditor();
      await user.click(button(tr.$tr('addDistractorBtn')));
      await user.click(button(tr.$tr('deleteDistractorBtn', { number: 2 })));
      await nextTick();
      expect(button(tr.$tr('addDistractorBtn'))).toHaveFocus();
    });
  });

  describe('graceful fallback', () => {
    it('renders the default single blank pair when bodyXml is empty', () => {
      renderEditor({ interaction: block('') });
      expect(screen.getByText(tr.$tr('pairNumberLabel', { number: 1 }))).toBeInTheDocument();
      expect(screen.queryByText(tr.$tr('pairNumberLabel', { number: 2 }))).not.toBeInTheDocument();
      expect(button(tr.$tr('addPairBtn'))).toBeInTheDocument();
    });

    it('renders the default state when the XML is malformed', () => {
      renderEditor({ interaction: block('<unclosed') });
      expect(screen.getByText(tr.$tr('pairNumberLabel', { number: 1 }))).toBeInTheDocument();
      expect(screen.queryByText(tr.$tr('pairNumberLabel', { number: 2 }))).not.toBeInTheDocument();
    });
  });

  describe('on a new question', () => {
    it("shows a blank distractor's message once the author tabs out of the distractors", async () => {
      const user = userEvent.setup();
      renderNewQuestion(AssociateEditor, {
        props: {
          mode: 'edit',
          questionType: QuestionType.ASSOCIATE,
          interaction: blockWithDecl(BLANK_DISTRACTOR_XML, ONE_PAIR_DECL_XML),
        },
        routes: new VueRouter(),
      });
      const label = tr.$tr('editDistractorLabel', { number: 1 });
      await screen.findByRole('button', { name: label });
      await user.click(button(tr.$tr('addDistractorBtn')));

      await tabOutOf(user, screen.getByRole('list', { name: tr.$tr('distractorsLabel') }));

      expect(button(label)).toHaveAccessibleDescription(tr.$tr('errorEmptyChoiceContent'));
    });

    it("shows a blank distractor's message once the author leaves the distractors", async () => {
      const user = userEvent.setup();
      renderNewQuestion(AssociateEditor, {
        props: {
          mode: 'edit',
          questionType: QuestionType.ASSOCIATE,
          interaction: blockWithDecl(BLANK_DISTRACTOR_XML, ONE_PAIR_DECL_XML),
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
      await user.click(button(editPairItem(1, 1)));

      expect(distractor()).toHaveAccessibleDescription(tr.$tr('errorEmptyChoiceContent'));
    });

    it("shows an added distractor's message once its draft is committed", async () => {
      const user = userEvent.setup();
      renderNewQuestion(AssociateEditor, {
        props: {
          mode: 'edit',
          questionType: QuestionType.ASSOCIATE,
          interaction: blockWithDecl(ASSOCIATE_XML, ASSOCIATE_DECL_XML),
        },
        routes: new VueRouter(),
      });
      await user.click(await screen.findByRole('button', { name: tr.$tr('addDistractorBtn') }));
      await user.type(openTextarea(), 'Antonio');

      // Opening another distractor commits the draft, with the distractors still open.
      await user.click(button(tr.$tr('editDistractorLabel', { number: 1 })));

      expect(button(tr.$tr('editDistractorLabel', { number: 2 }))).toHaveAccessibleDescription(
        tr.$tr('errorDuplicateDistractorContent'),
      );
    });

    const renderNew = () =>
      renderNewQuestion(AssociateEditor, {
        props: {
          mode: 'edit',
          questionType: QuestionType.ASSOCIATE,
          interaction: blankInteraction(QuestionType.ASSOCIATE),
        },
        routes: new VueRouter(),
      });

    it("shows a pair's messages once the author leaves it, and no other pair's", async () => {
      const user = userEvent.setup();
      renderNew();
      await user.click(screen.getByRole('button', { name: tr.addPairBtn$() }));

      // The added pair opens its first item, focused.
      await user.tab();

      const [first, added] = within(screen.getByTestId('pairsSection')).getAllByRole('listitem');
      expect(within(added).getByText(tr.errorEmptyChoiceContent$())).toBeInTheDocument();
      expect(within(first).queryByText(tr.errorEmptyChoiceContent$())).not.toBeInTheDocument();
      expect(screen.getByText(tr.errorTooFewPairs$())).toBeInTheDocument();
    });

    it("shows no message for a pair's second item while the author moves to it", async () => {
      const user = userEvent.setup();
      renderNew();
      await user.click(screen.getByRole('button', { name: tr.addPairBtn$() }));
      const added = () =>
        within(screen.getByTestId('pairsSection')).getAllByRole('listitem').at(-1);

      // The added pair opens its first item, focused.
      await user.keyboard('Iago');
      await user.click(within(added()).getByRole('button', { name: /item 2/ }));
      expect(within(added()).queryByText(tr.errorEmptyChoiceContent$())).not.toBeInTheDocument();

      await user.tab();
      expect(within(added()).getByText(tr.errorEmptyChoiceContent$())).toBeInTheDocument();
    });

    it('keeps showing the messages of a pair it left when a pair before it is removed', async () => {
      const user = userEvent.setup();
      renderNew();
      await user.click(screen.getByRole('button', { name: tr.addPairBtn$() }));
      await user.tab();

      await user.click(screen.getByRole('button', { name: tr.deletePairBtn$({ number: 1 }) }));

      const [left] = within(screen.getByTestId('pairsSection')).getAllByRole('listitem');
      expect(within(left).getByText(tr.errorEmptyChoiceContent$())).toBeInTheDocument();
    });
  });

  describe('on a question that is not new', () => {
    it('shows the messages of a pair the author adds once it is left', async () => {
      const user = userEvent.setup();
      renderExistingQuestion(AssociateEditor, {
        props: {
          mode: 'edit',
          questionType: QuestionType.ASSOCIATE,
          interaction: blockWithDecl(ASSOCIATE_XML, ASSOCIATE_DECL_XML),
        },
        routes: new VueRouter(),
      });
      await user.click(screen.getByRole('button', { name: tr.addPairBtn$() }));
      const added = () =>
        within(screen.getByTestId('pairsSection')).getAllByRole('listitem').at(-1);
      // The border is on the region an item's button covers.
      const item = position =>
        within(added()).getByRole('button', { name: new RegExp(`item ${position}`) }).parentElement;
      expect(within(added()).queryByText(tr.errorEmptyChoiceContent$())).not.toBeInTheDocument();
      expect(item(2)).toHaveStyle({ borderColor: themeTokens().fineLine });

      // The added pair opens its first item, focused.
      await user.tab();

      expect(within(added()).getByText(tr.errorEmptyChoiceContent$())).toBeInTheDocument();
      // Its second item, blank too but not left yet, keeps its border.
      expect(item(2)).toHaveStyle({ borderColor: themeTokens().fineLine });
      await user.click(within(added()).getByRole('button', { name: /item 2/ }));
      expect(item(1)).toHaveStyle({ borderColor: themeTokens().error });
    });
  });
});
