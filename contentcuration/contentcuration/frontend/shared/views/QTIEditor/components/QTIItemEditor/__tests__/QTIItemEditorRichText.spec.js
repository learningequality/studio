/* eslint-disable jest-dom/prefer-to-have-attribute -- XML elements are unsupported. */
/* eslint-disable jest-dom/prefer-to-have-text-content -- XML elements are unsupported. */
import fs from 'node:fs';
import path from 'node:path';
import VueRouter from 'vue-router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import QTIItemEditor from '../index.vue';
import { AssessmentItemTypes, ValidationError } from '../../../constants';
import { parseXML } from '../../../serialization/xml';
import { qtiEditorStrings as tr } from '../../../qtiEditorStrings';
import {
  CHOICE_ITEM_DOCUMENT_WITH_CATALOG_REFERENCE,
  CHOICE_ITEM_DOCUMENT_WITH_HINTS,
  CHOICE_ITEM_DOCUMENT_WITH_STIMULUS,
  FREE_RESPONSE_ITEM_DOCUMENT,
  INLINE_CHOICE_ITEM_DOCUMENT,
  NUMERIC_ITEM_DOCUMENT,
  ORDERING_ITEM_DOCUMENT_NO_PROMPT,
  VALID_ASSOCIATE_ITEM_DOCUMENT,
  VALID_CHOICE_ITEM_DOCUMENT,
  VALID_MATCH_ITEM_DOCUMENT,
} from '../../../utils/testingFixtures';
import * as validation from '../../../validateItem';
import { MATHML_NS } from 'shared/views/TipTapEditor/TipTapEditor/utils/mathml';
import { stubProseMirrorLayout } from 'shared/utils/testing';

jest.mock('shared/utils/browserInfo', () => ({ isTouchDevice: false }));
jest.mock('kolibri-design-system/lib/composables/useKResponsiveWindow', () => {
  const { ref } = require('vue');
  return {
    __esModule: true,
    default: () => ({ windowIsSmall: ref(false), windowIsLarge: ref(true) }),
  };
});

stubProseMirrorLayout();

const { validateQtiItem } = validation;

beforeAll(() => {
  Element.prototype.scrollIntoView = jest.fn();
});

afterAll(() => {
  delete Element.prototype.scrollIntoView;
});

const renderDocument = (raw_data, props = {}, listeners = {}) =>
  render(QTIItemEditor, {
    props: {
      item: { assessment_id: 'item-id', type: AssessmentItemTypes.QTI, raw_data },
      index: 0,
      total: 1,
      mode: 'edit',
      ...props,
    },
    listeners,
    routes: new VueRouter(),
  });

it('previews the prompt when the card cannot be opened for editing', async () => {
  const xml = VALID_CHOICE_ITEM_DOCUMENT.replace(
    'Pick one.',
    '<span lang="fr">Bonjour le monde.</span>',
  );
  renderDocument(xml, { mode: 'view' });
  expect(await screen.findByText('Bonjour le monde.')).toBeVisible();
});

it('does not round-trip rich text to check editability in a preview-only card', async () => {
  const xml = VALID_CHOICE_ITEM_DOCUMENT.replace('Pick one.', '<strong>Pick one.</strong>');
  const check = jest.spyOn(validation, 'isEditableItem');
  try {
    renderDocument(xml, { mode: 'view' });
    expect(await screen.findByText('Pick one.')).toBeVisible();
    expect(check).not.toHaveBeenCalled();
  } finally {
    check.mockRestore();
  }
});

it('keeps a divider-only hint in place when saving a prompt edit', async () => {
  const xml = CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace('<p>test</p>', '<hr/>');
  const { container, emitted } = renderDocument(xml);
  const prompt = await waitFor(() => {
    const editor = container.querySelector('.ProseMirror[contenteditable="true"]')?.editor;
    expect(editor).toBeDefined();
    return editor;
  });
  prompt.chain().focus('end').insertContent(' More.').run();
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));

  const [saved] = emitted()['update:rawData'].at(-1);
  const doc = parseXML(saved);
  expect(doc.querySelector('qti-prompt').textContent).toContain('More.');
  expect([...doc.querySelectorAll('qti-card')].map(card => card.textContent)).toEqual([
    '',
    'test2 2',
    'test3 3',
  ]);
  expect(doc.querySelector('qti-card:first-child hr')).not.toBeNull();
});

it.each([true, false])(
  'shows and enforces editability on the first render (kept: %s)',
  async kept => {
    const prompt = kept ? '<strong>Pick one.</strong>' : '<p class="custom">Pick one.</p>';
    const xml = VALID_CHOICE_ITEM_DOCUMENT.replace('Pick one.', prompt);
    const { container, emitted } = renderDocument(xml, { mode: 'view' }, { open: jest.fn() });
    const card = container.querySelector('.question-card');

    if (kept) {
      expect(card).toHaveClass('is-clickable');
    } else {
      expect(card).not.toHaveClass('is-clickable');
      expect(screen.getByText(tr.unsupportedItemMessage$())).toBeVisible();
    }
    await fireEvent.click(card);
    expect(emitted().open?.length ?? 0).toBe(kept ? 1 : 0);
  },
);

const readFixture = filename =>
  fs.readFileSync(
    path.join(__dirname, '../../../../../../../tests/utils/qti/fixtures', filename),
    'utf8',
  );

const readConverterFixture = filename =>
  readFixture(filename)
    .split('\n')
    .map(line => line.trim())
    .join('');

const convertedInput = readFixture('input_question.xml');

it.each(['textEntryLabel', 'singleSelectLabel'])(
  'converts the displayed numeric answer to %s without saving on open',
  async type => {
    const user = userEvent.setup();
    const { emitted, updateProps } = renderDocument(
      NUMERIC_ITEM_DOCUMENT.replace('1234.5', '1,234.5'),
      { mode: 'view', language: 'fr' },
    );
    await updateProps({ mode: 'edit', language: 'en' });
    expect(screen.getByRole('textbox', { name: tr.answerValuePlaceholder$() })).toHaveValue(
      '1234.5',
    );
    expect(emitted()['update:rawData']).toBeUndefined();

    const selector = screen.getByRole('group', { name: tr.$tr('typeLabel') });
    await user.click(within(selector).getByText(tr.$tr('responseTypeLabel')));
    await user.click(screen.getAllByText(tr.$tr(type)).at(-1));
    const confirm = screen.queryByRole('button', { name: tr.$tr('changeQuestionTypeAction') });
    if (confirm) await user.click(confirm);
    await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));

    const [saved] = emitted()['update:rawData'].at(-1);
    const doc = parseXML(saved);
    const answerSelector =
      type === 'textEntryLabel' ? 'qti-correct-response qti-value' : 'qti-simple-choice';
    expect(doc.querySelector(answerSelector).textContent).toBe('1234.5');
  },
);

it('shows Incomplete when stored XML gets an invalid numeric answer in view mode', async () => {
  const { emitted, updateProps } = renderDocument(NUMERIC_ITEM_DOCUMENT, { mode: 'view' });
  expect(screen.queryByTestId('incompleteIndicator')).not.toBeInTheDocument();

  await updateProps({
    item: {
      assessment_id: 'item-id',
      type: AssessmentItemTypes.QTI,
      raw_data: NUMERIC_ITEM_DOCUMENT.replace('1234.5', 'bad'),
    },
  });

  expect(screen.getByTestId('incompleteIndicator')).toBeVisible();
  expect(emitted()['update:rawData']).toBeUndefined();
});

it('clears the publishing error when a malformed item is replaced with valid XML', async () => {
  const { emitted, updateProps } = renderDocument('<qti-assessment-item', {
    mode: 'view',
    canDelete: true,
  });
  expect(screen.getByTestId('incompleteIndicator')).toBeVisible();
  expect(screen.getByTestId('unsupportedMessage')).toHaveTextContent('Delete it');

  await updateProps({
    item: {
      assessment_id: 'item-id',
      type: AssessmentItemTypes.QTI,
      raw_data: CHOICE_ITEM_DOCUMENT_WITH_STIMULUS,
    },
  });

  expect(screen.queryByTestId('incompleteIndicator')).not.toBeInTheDocument();
  expect(screen.getByTestId('unsupportedMessage')).toHaveTextContent(tr.unsupportedItemMessage$());
  expect(emitted()['update:rawData']).toBeUndefined();
});

it('clears the numeric publishing error when a hint edit saves the canonical answer', async () => {
  const catalog = CHOICE_ITEM_DOCUMENT_WITH_HINTS.match(
    /<qti-catalog-info>[\s\S]*<\/qti-catalog-info>/,
  )[0];
  const xml = NUMERIC_ITEM_DOCUMENT.replace(
    '</qti-assessment-item>',
    `${catalog}</qti-assessment-item>`,
  );
  const { emitted, updateProps } = renderDocument(xml, { language: 'fr' });
  const item = { assessment_id: 'item-id', type: AssessmentItemTypes.QTI };
  const close = () => fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
  const answer = await screen.findByRole('textbox', { name: tr.answerValuePlaceholder$() });
  await fireEvent.update(answer, '1,234.5');
  await close();
  const [localized] = emitted()['update:rawData'].at(-1);
  expect(localized).toContain('<qti-value>1,234.5</qti-value>');
  await updateProps({ mode: 'view', item: { ...item, raw_data: localized } });
  expect(screen.getByTestId('incompleteIndicator')).toBeVisible();

  await updateProps({ language: 'en' });
  await updateProps({ mode: 'edit' });
  await fireEvent.click(await screen.findByRole('button', { name: tr.hintsLabel$() }));
  const edit = await screen.findByRole('button', { name: tr.editHintLabel$({ number: 1 }) });
  const hint = edit.closest('[data-testid="hint"]');
  await fireEvent.click(edit);
  await waitFor(() =>
    expect(hint.querySelector('.ProseMirror[contenteditable="true"]')?.editor).toBeDefined(),
  );
  hint.querySelector('.ProseMirror[contenteditable="true"]').editor.commands.insertContent('More.');
  await close();
  const [saved] = emitted()['update:rawData'].at(-1);
  expect(saved).toContain('<qti-value>1234.5</qti-value>');
  expect(saved).toContain('More.');
  expect(validateQtiItem(saved)).toEqual([]);
  await updateProps({ mode: 'view', item: { ...item, raw_data: saved } });
  expect(screen.queryByTestId('incompleteIndicator')).not.toBeInTheDocument();
});

it('reopens an imported numeric question after saving an answer', async () => {
  const original = NUMERIC_ITEM_DOCUMENT.replaceAll('RESPONSE', 'QUANTITY');
  const { emitted, unmount } = renderDocument(original);
  const answer = await screen.findByRole('textbox', { name: tr.answerValuePlaceholder$() });
  await fireEvent.update(answer, '6');
  const [saved] = emitted()['update:rawData'].at(-1);
  unmount();
  renderDocument(saved);
  expect(await screen.findByRole('textbox', { name: tr.answerValuePlaceholder$() })).toHaveValue(
    '6',
  );
});

it.each([
  ['float', 'RESPONSE', '1234.5', '1234.5'],
  ['float', 'QUANTITY', '1234.5', '1234.5'],
  ['integer', 'QUANTITY', '02', '02'],
  ['float', 'RESPONSE', '1,5', '1.5'],
])(
  'saves a hint edit with the expected %s declaration for %s and answer %s',
  async (baseType, identifier, stored, expected) => {
    const catalog = CHOICE_ITEM_DOCUMENT_WITH_HINTS.match(
      /<qti-catalog-info>[\s\S]*<\/qti-catalog-info>/,
    )[0];
    const xml = NUMERIC_ITEM_DOCUMENT.replaceAll('RESPONSE', identifier)
      .replace('1234.5', stored)
      .replace('base-type="float"', `base-type="${baseType}"`)
      .replace(
        '<qti-correct-response>',
        '<qti-correct-response interpretation="Leave out the unit">',
      )
      .replace('</qti-assessment-item>', `${catalog}</qti-assessment-item>`);
    const { emitted } = renderDocument(xml, { language: 'fr', allowFreeResponse: false });
    expect(emitted()['update:rawData']).toBeUndefined();
    await fireEvent.click(screen.getByRole('button', { name: tr.hintsLabel$() }));
    const edit = await screen.findByRole('button', { name: tr.editHintLabel$({ number: 1 }) });
    const hint = edit.closest('[data-testid=hint]');
    await fireEvent.click(edit);
    const field = await waitFor(() => {
      const editor = hint.querySelector('.ProseMirror[contenteditable="true"]')?.editor;
      expect(editor).toBeDefined();
      return editor;
    });
    field.chain().focus('end').insertContent(' More.').run();
    await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
    const [saved] = emitted()['update:rawData'].at(-1);
    const savedDoc = parseXML(saved);
    const declaration = savedDoc.querySelector('qti-response-declaration');
    expect(savedDoc.querySelector('qti-catalog-info').textContent).toContain('More.');
    expect(declaration.getAttribute('identifier')).toBe(identifier);
    expect(declaration.getAttribute('base-type')).toBe(baseType);
    expect(
      savedDoc.querySelector('qti-text-entry-interaction').getAttribute('response-identifier'),
    ).toBe(identifier);
    const correctResponse = declaration.querySelector('qti-correct-response');
    expect(correctResponse.querySelector('qti-value').textContent).toBe(expected);
    if (stored === expected) {
      expect(correctResponse.getAttribute('interpretation')).toBe('Leave out the unit');
    }
    const processing = savedDoc.querySelector('qti-response-processing');
    if (identifier === 'QUANTITY') {
      expect(processing.querySelector('qti-variable').getAttribute('identifier')).toBe(identifier);
    }
  },
);

it('removes only the deleted hint catalog ID from an interaction reference', async () => {
  const xml = CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
    '<qti-choice-interaction ',
    '<qti-choice-interaction id="choice" aria-controls="kolibri-hints choice" ',
  ).replace(
    '<qti-prompt>',
    `<qti-prompt><math xmlns="${MATHML_NS}"><mrow><mi xref="kolibri-hints">x</mi><mi xref="choice">y</mi></mrow></math>`,
  );
  const { emitted } = renderDocument(xml);
  await fireEvent.click(screen.getByRole('button', { name: tr.hintsLabel$() }));
  const [firstHint, ...otherHints] = screen.getAllByTestId('hint');
  expect(otherHints).not.toHaveLength(0);
  await fireEvent.click(within(firstHint).getByRole('button', { name: tr.deleteHintBtn$() }));
  const partial = parseXML(emitted()['update:rawData'].at(-1)[0]);
  expect(partial.querySelector('qti-catalog')).not.toBeNull();
  expect(partial.querySelector('qti-choice-interaction').getAttribute('aria-controls')).toBe(
    'kolibri-hints choice',
  );
  expect(
    [...partial.getElementsByTagNameNS(MATHML_NS, 'mi')].map(el => el.getAttribute('xref')),
  ).toEqual(['kolibri-hints', 'choice']);
  for (const hint of otherHints) {
    await fireEvent.click(within(hint).getByRole('button', { name: tr.deleteHintBtn$() }));
  }
  const [saved] = emitted()['update:rawData'].at(-1);
  const item = parseXML(saved);
  expect(item.querySelector('qti-catalog')).toBeNull();
  expect(item.querySelector('qti-choice-interaction').getAttribute('aria-controls')).toBe('choice');
  expect(
    [...item.getElementsByTagNameNS(MATHML_NS, 'mi')].map(el => el.getAttribute('xref')),
  ).toEqual([null, 'choice']);
});

it('keeps an interaction ID and its reference when no hint catalog is written', async () => {
  const xml = VALID_CHOICE_ITEM_DOCUMENT.replace(
    '<qti-choice-interaction ',
    '<qti-choice-interaction id="kolibri-hints" aria-describedby="kolibri-hints" ',
  );
  const { container, emitted } = renderDocument(xml);
  const editor = await waitFor(() => {
    const editor = container.querySelector('.ProseMirror[contenteditable="true"]')?.editor;
    expect(editor).toBeDefined();
    return editor;
  });
  editor.chain().focus('end').insertContent(' More.').run();
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
  const [saved] = emitted()['update:rawData'].at(-1);
  const body = parseXML(saved);
  expect(body.querySelector('qti-catalog')).toBeNull();
  expect(body.querySelector('qti-choice-interaction').getAttribute('aria-describedby')).toBe(
    'kolibri-hints',
  );
  expect(body.querySelector('qti-choice-interaction').id).toBe('kolibri-hints');
});

it('opens MathML with a carriage-return character reference read-only', async () => {
  const xml = VALID_CHOICE_ITEM_DOCUMENT.replace(
    'Pick one.',
    `<p>Pick <math xmlns="${MATHML_NS}" xml:space="preserve"><mtext>a&#13;b</mtext></math>.</p>`,
  );
  expect(parseXML(xml).querySelector('mtext').textContent).toBe('a\rb');
  const { emitted } = renderDocument(xml);
  expect(await screen.findByTestId('unsupportedMessage')).toBeVisible();
  expect(emitted()['update:rawData']).toBeUndefined();
});

it.each([
  [
    VALID_ASSOCIATE_ITEM_DOCUMENT.replace('match-max="1">Antonio', 'match-max="12">Antonio'),
    'qti-simple-associable-choice[identifier="choice_aaa11111"]',
    'match-max',
    '12',
  ],
  [
    CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
      '<qti-choice-interaction ',
      '<qti-choice-interaction aria-controls="kolibri-hints" ',
    ),
    'qti-choice-interaction',
    'aria-controls',
    'kolibri-hints',
  ],
  [
    VALID_CHOICE_ITEM_DOCUMENT.replace(
      '<qti-choice-interaction ',
      '<qti-choice-interaction class="qti-labels-upper-alpha" ',
    ),
    'qti-choice-interaction',
    'class',
    'qti-labels-upper-alpha',
  ],
])(
  'retains imported attributes after editing the prompt (%#)',
  async (xml, selector, attr, value) => {
    const { container, emitted } = renderDocument(xml);
    const editor = await waitFor(() => {
      const editor = container.querySelector('.ProseMirror[contenteditable="true"]')?.editor;
      expect(editor).toBeDefined();
      return editor;
    });
    editor.chain().focus('end').insertContent(' More.').run();
    await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
    const [saved] = emitted()['update:rawData'].at(-1);
    const doc = parseXML(saved);
    expect(doc.querySelector('qti-prompt').textContent).toContain(' More.');
    expect(doc.querySelector(selector).getAttribute(attr)).toBe(value);
  },
);

it('keeps a choice prompt with a bare span after a line break editable', async () => {
  const xml = VALID_CHOICE_ITEM_DOCUMENT.replace(
    'Pick one.',
    '<p>First<br/><span> Second</span></p>',
  );
  const { container, emitted } = renderDocument(xml);
  const editor = await waitFor(() => {
    const editor = container.querySelector('.ProseMirror[contenteditable="true"]')?.editor;
    expect(editor).toBeDefined();
    return editor;
  });
  editor.chain().focus('end').insertContent(' More.').run();
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));

  const [saved] = emitted()['update:rawData'].at(-1);
  const lineBreak = parseXML(saved).querySelector('qti-prompt br');
  expect(lineBreak.previousSibling.textContent).toBe('First');
  expect(lineBreak.nextSibling.textContent).toBe(' Second More.');
});

it('saves an explicitly retyped numeric answer even when its canonical value is unchanged', async () => {
  const raw_data = NUMERIC_ITEM_DOCUMENT.replace('1234.5', '1,5');
  const { emitted, updateProps } = renderDocument(raw_data, { mode: 'view', language: 'fr' });
  await updateProps({ mode: 'edit' });
  const [answer] = await screen.findAllByRole('textbox', { name: tr.answerValuePlaceholder$() });
  expect(emitted()['update:rawData']).toBeUndefined();
  await fireEvent.update(answer, '1,50');
  expect(emitted()['update:rawData']).toHaveLength(1);
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
  const [saved] = emitted()['update:rawData'].at(-1);
  expect(saved).toContain('<qti-value>1.5</qti-value>');
  const item = { assessment_id: 'item-id', type: AssessmentItemTypes.QTI };
  await updateProps({ mode: 'view', item: { ...item, raw_data: saved } });
  expect(screen.queryByTestId('incompleteIndicator')).not.toBeInTheDocument();
});

it.each([
  ['en', '1.50', '1.5'],
  ['de', '0012', '12'],
  ['ar-EG', '1.50', '1.5'],
  ['en', '-0', '0'],
])(
  'saves an edited prompt and canonical numeric answer in %s (%s)',
  async (language, stored, canonical) => {
    const xml = NUMERIC_ITEM_DOCUMENT.replace('1234.5', stored);
    const { container, emitted, updateProps } = renderDocument(xml, { mode: 'view', language });
    await updateProps({ mode: 'edit' });
    const editor = await waitFor(() => {
      const editor = container.querySelector('.ProseMirror[contenteditable="true"]')?.editor;
      expect(editor).toBeDefined();
      return editor;
    });
    expect(emitted()['update:rawData']).toBeUndefined();
    editor.commands.insertContent(' New prompt.');
    await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));

    const [[saved]] = emitted()['update:rawData'];
    expect(emitted()['update:rawData']).toHaveLength(1);
    const doc = parseXML(saved);
    expect(doc.querySelector('qti-item-body').textContent).toContain('New prompt.');
    expect(doc.querySelector('qti-correct-response qti-value').textContent).toBe(canonical);
  },
);

it('does not save the canonical numeric answer on Close', async () => {
  const original = convertedInput
    .replace('<qti-value>1</qti-value>', '<qti-value>1.50</qti-value>')
    .replace('map-key="1"', 'map-key="1.50"');
  const { emitted, updateProps } = renderDocument(original, { mode: 'view', language: 'en' });
  await updateProps({ mode: 'edit' });

  const [answer] = await screen.findAllByRole('textbox', { name: tr.answerValuePlaceholder$() });
  expect(answer).toHaveValue('1.5');
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
  expect(emitted().close).toHaveLength(1);
  await updateProps({ mode: 'view' });
  expect(emitted()['update:rawData']).toBeUndefined();
});

it('updates the Incomplete indicator when the free-response policy changes', async () => {
  const { updateProps } = renderDocument(FREE_RESPONSE_ITEM_DOCUMENT, { mode: 'view' });
  expect(screen.queryByTestId('incompleteIndicator')).not.toBeInTheDocument();
  await updateProps({ allowFreeResponse: false });
  expect(screen.getByTestId('incompleteIndicator')).toBeVisible();
  await updateProps({ allowFreeResponse: true });
  expect(screen.queryByTestId('incompleteIndicator')).not.toBeInTheDocument();
});

it('does not save an image sized for display on load', async () => {
  const xml = CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
    'Pick one.',
    '<p>Pick one.</p><img src="abc.png" alt="diagram"/><p>After.</p>',
  );
  const { emitted } = renderDocument(xml);
  const image = await screen.findByRole('img', { name: 'diagram' });
  Object.defineProperties(image, {
    naturalWidth: { value: 400 },
    naturalHeight: { value: 200 },
  });
  Object.defineProperty(image.closest('.ProseMirror'), 'clientWidth', { value: 300 });
  await fireEvent.load(image);
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
  expect(emitted()['update:rawData']).toBeUndefined();
});

it('keeps the converter placeholder after editing the numeric answer', async () => {
  const { emitted } = renderDocument(convertedInput);
  const [answer] = await screen.findAllByRole('textbox', { name: tr.answerValuePlaceholder$() });
  await fireEvent.update(answer, '5');

  const [xml] = emitted()['update:rawData'].at(-1);
  expect(xml).toContain('<qti-value>5</qti-value>');
  expect(xml).toContain('placeholder-text="Enter your answer here"');
});

it('keeps the choice labels after editing a hint', async () => {
  const { emitted } = renderDocument(
    CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
      '<qti-choice-interaction ',
      '<qti-choice-interaction class="qti-labels-upper-alpha" ',
    ),
  );
  const hints = screen.getByRole('button', { name: tr.hintsLabel$() });
  await fireEvent.click(hints);
  const editHint = screen.getByRole('button', { name: tr.editHintLabel$({ number: 1 }) });
  const hintCard = editHint.closest('[data-testid=hint]');
  await fireEvent.click(editHint);
  await waitFor(() => expect(hintCard.querySelector('.ProseMirror')?.editor).toBeDefined());
  const hint = hintCard.querySelector('.ProseMirror');
  hint.editor.chain().focus().insertContent(' New hint').run();
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));

  const [xml] = emitted()['update:rawData'].at(-1);
  expect(xml).toContain('New hint');
  expect(xml).toContain('class="qti-labels-upper-alpha"');
});

it.each(['fr', 'en'])('saves the displayed numeric value on a hint edit in %s', async language => {
  const catalog = CHOICE_ITEM_DOCUMENT_WITH_HINTS.match(
    /<qti-catalog-info>[\s\S]*<\/qti-catalog-info>/,
  )[0];
  const xml = NUMERIC_ITEM_DOCUMENT.replace('1234.5', '1,234').replace(
    '</qti-item-body>',
    `</qti-item-body>${catalog}`,
  );
  const { emitted, updateProps } = renderDocument(xml, { mode: 'view', language: 'fr' });
  expect(screen.getByTestId('incompleteIndicator')).toBeVisible();
  await updateProps({ language });
  await updateProps({ mode: 'edit' });
  const [answer] = await screen.findAllByRole('textbox', { name: tr.answerValuePlaceholder$() });
  expect(answer).toHaveValue(language === 'fr' ? '1,234' : '1.234');
  await fireEvent.click(screen.getByRole('button', { name: tr.hintsLabel$() }));
  const editHint = screen.getByRole('button', { name: tr.editHintLabel$({ number: 1 }) });
  const hint = editHint.closest('[data-testid=hint]');
  await fireEvent.click(editHint);
  const editor = await waitFor(() => {
    const field = hint.querySelector('.ProseMirror[contenteditable="true"]');
    expect(field?.editor).toBeDefined();
    return field.editor;
  });
  editor.chain().focus('end').insertContent(' New hint').run();
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
  const [saved] = emitted()['update:rawData'].at(-1);
  expect(saved).toContain('New hint');
  expect(saved).toContain('<qti-value>1.234</qti-value>');
  expect(validateQtiItem(saved)).toEqual([]);
});

it('shows delivered annotation hints on a read-only preview', async () => {
  const xml = CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
    /<qti-catalog-info>[\s\S]*<\/qti-catalog-info>/,
    '',
  ).replace(
    'Pick one.',
    `Pick one. <math xmlns="${MATHML_NS}"><semantics><mi>x</mi>
      <annotation-xml encoding="application/xml"><qti-catalog xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0" id="in-math">
        <qti-card support="ext:kolibri-hint"><qti-html-content>Look at x.</qti-html-content></qti-card>
      </qti-catalog></annotation-xml></semantics></math>`,
  );
  const parse = jest.spyOn(DOMParser.prototype, 'parseFromString');
  const { updateProps } = renderDocument(
    xml,
    { mode: 'view', showAnswers: false },
    { open: jest.fn() },
  );
  expect(await screen.findByText(tr.unsupportedItemMessage$())).toBeVisible();
  const itemParses = () => parse.mock.calls.filter(([source]) => source === xml).length;
  const initialParses = itemParses();
  try {
    expect(screen.queryByRole('button', { name: tr.hintsLabel$() })).not.toBeInTheDocument();
    await updateProps({ showAnswers: true });
    await fireEvent.click(screen.getByRole('button', { name: tr.hintsLabel$() }));
    expect(await screen.findByText('Look at x.')).toBeVisible();
    expect(itemParses()).toBe(initialParses);
  } finally {
    parse.mockRestore();
  }
});

it('shows MathML text in a read-only hint', async () => {
  const xml = CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
    /<qti-html-content>[\s\S]*?<\/qti-html-content>/,
    `<qti-html-content>Hint: <math xmlns="${MATHML_NS}" id="hint-math"><msup><mi>x</mi><mn>2</mn></msup></math> is the target.</qti-html-content>`,
  );
  renderDocument(xml, { mode: 'view', showAnswers: true }, { open: jest.fn() });
  expect(await screen.findByText(tr.unsupportedItemMessage$())).toBeVisible();
  await fireEvent.click(screen.getByRole('button', { name: tr.hintsLabel$() }));
  expect(await screen.findByText('x2')).toBeVisible();
});

it.each([false, true])(
  'keeps mapped answers in order and validates trimmed keys (first key case-sensitive: %s)',
  async caseSensitive => {
    const original = convertedInput.replace(
      /<qti-response-declaration[^>]*>[\s\S]*?<\/qti-response-declaration>/,
      `
      <qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="string">
        <qti-correct-response><qti-value> Paris</qti-value></qti-correct-response>
        <qti-mapping default-value="0">
          <qti-map-entry map-key=" Paris" mapped-value="1" case-sensitive="${caseSensitive}"/>
          <qti-map-entry map-key="Paris" mapped-value="1" case-sensitive="true"/>
          <qti-map-entry map-key="Paris" mapped-value="1" case-sensitive="false"/>
        </qti-mapping>
      </qti-response-declaration>
    `,
    );
    const { emitted, updateProps } = renderDocument(original, { mode: 'view', language: 'en' });
    expect(screen.queryByText(tr.unsupportedItemMessage$())).not.toBeInTheDocument();
    await screen.findByRole('heading', { name: /Text entry/i });
    expect(validateQtiItem(original).map(({ code }) => code)).toEqual([
      ValidationError.DUPLICATE_ANSWER_CONTENT,
      ValidationError.DUPLICATE_ANSWER_CONTENT,
    ]);
    expect(screen.getByTestId('incompleteIndicator')).toBeVisible();
    await updateProps({ mode: 'edit' });
    const answers = await screen.findAllByRole('textbox', { name: tr.answerTextPlaceholder$() });
    expect(answers.map(answer => answer.value)).toEqual([' Paris', 'Paris', 'Paris']);
    expect(screen.getByTestId('incompleteIndicator')).toBeVisible();
    const checkboxes = screen.getAllByRole('checkbox', { name: tr.caseSensitiveLabel$() });
    expect(checkboxes.map(checkbox => checkbox.checked)).toEqual([caseSensitive, true, false]);
    await fireEvent.click(await screen.findByRole('button', { name: tr.closeBtnLabel$() }));
    await updateProps({ mode: 'view' });

    expect(emitted()['update:rawData']).toBeUndefined();
  },
);

it.each([false, true])(
  'saves removal of leading answer whitespace (case-sensitive: %s)',
  async caseSensitive => {
    const original = convertedInput
      .replace('base-type="float"', 'base-type="string"')
      .replace('<qti-value>1</qti-value>', '<qti-value> Paris</qti-value>')
      .replace(
        'map-key="1" mapped-value="1.0" case-sensitive="true"',
        `map-key=" Paris" mapped-value="1.0" case-sensitive="${caseSensitive}"`,
      )
      .replace(/<qti-map-entry map-key="2"[^>]*\/>/, '');
    const { emitted } = renderDocument(original);
    const answer = await screen.findByRole('textbox', { name: tr.answerTextPlaceholder$() });
    expect(answer).toHaveValue(' Paris');
    await fireEvent.update(answer, 'Paris');
    await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
    expect(emitted()['update:rawData']).toHaveLength(1);
    const [[saved]] = emitted()['update:rawData'];
    const entries = [...parseXML(saved).querySelectorAll('qti-map-entry')];
    expect(entries.map(entry => entry.getAttribute('map-key'))).toEqual(['Paris']);
    expect(entries[0].getAttribute('case-sensitive') === 'true').toBe(caseSensitive);
  },
);

it('reports duplicate case-insensitive keys with trailing whitespace before editing', async () => {
  const original = convertedInput
    .replace('base-type="float"', 'base-type="string"')
    .replace('<qti-value>1</qti-value>', '<qti-value>Paris</qti-value>')
    .replaceAll('case-sensitive="true"', 'case-sensitive="false"')
    .replace('map-key="1"', 'map-key="Paris"')
    .replace('map-key="2"', 'map-key="Paris "');
  const { emitted, updateProps } = renderDocument(original, { mode: 'view' });
  expect(validateQtiItem(original).map(({ code }) => code)).toEqual([
    ValidationError.DUPLICATE_ANSWER_CONTENT,
    ValidationError.DUPLICATE_ANSWER_CONTENT,
  ]);
  expect(screen.getByTestId('incompleteIndicator')).toBeVisible();
  await updateProps({ mode: 'edit' });
  const answers = await screen.findAllByRole('textbox', { name: tr.answerTextPlaceholder$() });
  expect(answers.map(answer => answer.value)).toEqual(['Paris', 'Paris ']);
  expect(screen.getByTestId('incompleteIndicator')).toBeVisible();
  expect(emitted()['update:rawData']).toBeUndefined();
});

it.each(['<code> a  b </code>', '<pre><code>\n</code></pre>'])(
  'reopens saved prompt code %j in the real editor',
  async markup => {
    const xml = VALID_CHOICE_ITEM_DOCUMENT.replace('Pick one.', `Pick one.${markup}`);
    const { container, emitted } = renderDocument(xml);
    const code = await waitFor(() => {
      const code = container.querySelector('.ProseMirror[contenteditable="true"] code');
      expect(code).not.toBeNull();
      return code;
    });
    if (markup.startsWith('<pre>')) expect(code.textContent).toBe('\n');
    await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
    expect(emitted()['update:rawData']).toBeUndefined();
  },
);

it('shows the unsupported message for a catalog reference without its catalog', () => {
  renderDocument(CHOICE_ITEM_DOCUMENT_WITH_CATALOG_REFERENCE);

  expect(screen.getByText(tr.unsupportedItemMessage$())).toBeVisible();
});

it('leaves raw data untouched when a card with a catalog reference opens and closes', async () => {
  const { emitted, updateProps } = renderDocument(CHOICE_ITEM_DOCUMENT_WITH_CATALOG_REFERENCE, {
    mode: 'view',
  });
  await updateProps({ mode: 'edit' });
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
  await updateProps({ mode: 'view' });

  expect(emitted()['update:rawData']).toBeUndefined();
});

function expectMathPreserved(original, saved) {
  const originalMath = parseXML(original).querySelector('math');
  const savedMath = parseXML(saved).getElementsByTagNameNS(MATHML_NS, 'math')[0];
  const contents = node => [
    node.getAttribute('display'),
    node.innerHTML.replaceAll(` xmlns="${node.namespaceURI}"`, ''),
  ];
  expect(contents(savedMath)).toEqual(contents(originalMath));
}

it('saves an empty paragraph pasted from the native clipboard into a choice prompt', async () => {
  const original = VALID_CHOICE_ITEM_DOCUMENT.replace('Pick one.', '<h2>Heading</h2>');
  const { container, emitted } = renderDocument(original);
  const editor = await waitFor(() => {
    const editor = container.querySelector('.ProseMirror[contenteditable="true"]')?.editor;
    expect(editor?.isInitialized).toBe(true);
    return editor;
  });
  editor.commands.selectAll();
  expect(editor.getHTML()).toBe('<h2>Heading</h2><p></p>');
  editor.commands.selectAll();
  const { dom } = editor.view.serializeForClipboard(editor.state.selection.content());
  expect(dom.lastElementChild.localName).toBe('p');
  editor.view.pasteHTML(dom.innerHTML, new Event('paste'));
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));

  const [saved] = emitted()['update:rawData'].at(-1);
  expect(parseXML(saved).querySelector('qti-prompt > h2 + p').textContent).toBe('');
});

it('keeps a legacy MathML prompt across opening, closing, and editing', async () => {
  const original = readConverterFixture('math_content_choice_interaction.xml');
  const { emitted, updateProps, container } = renderDocument(original, {
    mode: 'view',
    language: 'en',
  });
  await updateProps({ mode: 'edit' });
  await waitFor(() => expect(container.querySelector('.ProseMirror')?.editor).toBeDefined());
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
  await updateProps({ mode: 'view' });
  expect(emitted()['update:rawData']).toBeUndefined();

  await updateProps({ mode: 'edit' });
  await waitFor(() => expect(container.querySelector('.ProseMirror')?.editor).toBeDefined());
  const prompt = container.querySelector('.ProseMirror');
  prompt.editor.chain().focus('end').insertContent(' Show your work.').run();
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
  await updateProps({ mode: 'view' });
  const [xml] = emitted()['update:rawData'].at(-1);
  expect(xml).toContain('Show your work.');
  expectMathPreserved(original, xml);
});

it('edits a prompt with prefixed MathML', async () => {
  const original = CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
    /<qti-prompt>[\s\S]*?<\/qti-prompt>/,
    '<qti-prompt><p>Solve <m:math xmlns:m="http://www.w3.org/1998/Math/MathML"><m:mi>x</m:mi><m:mo>+</m:mo><m:mn>1</m:mn></m:math>.</p></qti-prompt>',
  );
  const { emitted, container } = renderDocument(original);
  const selector = '.ProseMirror[contenteditable="true"]';
  await waitFor(() => expect(container.querySelector(selector)?.editor).toBeDefined());
  expect(container.querySelector(selector)).toHaveTextContent(/x\+1/);
  container
    .querySelector(selector)
    .editor.chain()
    .focus('end')
    .insertContent(' Show your work.')
    .run();
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));

  const [xml] = emitted()['update:rawData'].at(-1);
  expect(xml).toBe(readFixture('editor/prefixed_mathml_edited.xml').trim());
});

it('keeps a block formula and the placeholder on an edit, but does not save an untouched Close', async () => {
  const original = readConverterFixture('free_response_with_maths.xml');
  const { emitted, container, updateProps } = renderDocument(original);
  await waitFor(() => expect(container.querySelector('.ProseMirror')?.editor).toBeDefined());
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
  await updateProps({ mode: 'view' });
  expect(emitted()['update:rawData']).toBeUndefined();

  await updateProps({ mode: 'edit' });
  await fireEvent.click(screen.getByRole('button', { name: tr.editQuestionLabel$() }));
  await waitFor(() =>
    expect(container.querySelector('.ProseMirror[contenteditable="true"]')?.editor).toBeDefined(),
  );
  container
    .querySelector('.ProseMirror[contenteditable="true"]')
    .editor.chain()
    .focus('end')
    .insertContent(' Show your work.')
    .run();
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));

  const [xml] = emitted()['update:rawData'].at(-1);
  expect(xml).toContain('Show your work.');
  expectMathPreserved(original, xml);
  expect(xml).toContain('placeholder-text="Enter your answer here"');
  expect(parseXML(xml).querySelector('math').parentNode.localName).toBe('p');
});

const gapMatch = CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
  /<qti-choice-interaction[\s\S]*?<\/qti-choice-interaction>/,
  `<qti-gap-match-interaction response-identifier="RESPONSE">
    <qti-prompt>Fill in the blank.</qti-prompt>
    <qti-gap-text identifier="choice-a" match-max="1">winter</qti-gap-text>
    <p>It is <qti-gap identifier="gap-a"/>.</p>
  </qti-gap-match-interaction>`,
)
  .replace(
    'cardinality="single" base-type="identifier"',
    'cardinality="multiple" base-type="directedPair"',
  )
  .replace('<qti-value>choice-a</qti-value>', '<qti-value>choice-a gap-a</qti-value>');

it('keeps a locally declared MathML formula when editing a gap match passage', async () => {
  const xml = gapMatch.replace(
    '<p>It is ',
    '<p xmlns:m="http://www.w3.org/1998/Math/MathML"><m:math><m:mi>x</m:mi></m:math> It is ',
  );
  const user = userEvent.setup();
  const { emitted } = renderDocument(xml);
  const button = await screen.findByRole('button', { name: tr.editPassageLabel$() });
  const region = button.parentElement;
  await user.click(button);
  const passage = await waitFor(() => {
    const field = region.querySelector('.ProseMirror');
    expect(field).toHaveAttribute('contenteditable', 'true');
    return field.editor;
  });
  passage.chain().focus('end').insertContent(' Today.').run();
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
  const [saved] = emitted()['update:rawData'].at(-1);
  expect(saved).toContain('Today.');
  const [formula] = parseXML(saved).getElementsByTagNameNS(MATHML_NS, 'math');
  expect(formula.getElementsByTagNameNS(MATHML_NS, 'mi')[0].textContent).toBe('x');
});

it('opens a gap match read-only when a distractor has a line break', () => {
  const { container, emitted } = renderDocument(
    gapMatch.replace(
      '</qti-gap-text>',
      '</qti-gap-text><qti-gap-text identifier="choice-b" match-max="1">First<br/>second</qti-gap-text>',
    ),
  );
  expect(screen.getByTestId('unsupportedMessage')).toHaveTextContent(tr.unsupportedItemMessage$());
  expect(container.querySelector('[contenteditable="true"]')).not.toBeInTheDocument();
  expect(emitted()['update:rawData']).toBeUndefined();
});

it('reopens an incomplete Gap Match draft generated by the editor', async () => {
  const draft = gapMatch
    .replace(/<qti-correct-response>[\s\S]*?<\/qti-correct-response>/, '')
    .replace(/<qti-gap-text[^>]*>winter<\/qti-gap-text>/, '');
  const first = renderDocument(draft);
  const prompt = await waitFor(() => {
    const field = first.container.querySelector('.ProseMirror[contenteditable="true"]');
    expect(field?.editor).toBeDefined();
    return field.editor;
  });
  prompt.chain().focus('end').insertContent(' Show your work.').run();
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
  const [saved] = first.emitted()['update:rawData'].at(-1);
  first.unmount();
  expect(saved).toContain('data-studio-sentinel');
  const { container } = renderDocument(saved);
  await waitFor(() =>
    expect(container.querySelector('.ProseMirror[contenteditable="true"]')).toBeVisible(),
  );
  expect(screen.getByTestId('incompleteIndicator')).toBeVisible();
});

it.each([
  [
    'single selection',
    CHOICE_ITEM_DOCUMENT_WITH_HINTS,
    [tr.editAnswerOptionLabel$({ number: 1 }), tr.editHintLabel$({ number: 1 })],
  ],
  [
    'single selection with a trailing image',
    CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
      'Pick one.',
      '<p>Pick one.</p><img src="abc.png" alt="diagram" width="200" height="100"/>',
    ),
  ],
  ['multiple selection', readConverterFixture('multiple_selection.xml')],
  ['true or false', readConverterFixture('true_false.xml')],
  ['text entry', convertedInput.replace('base-type="float"', 'base-type="string"')],
  [
    'free response',
    readConverterFixture('free_response_with_maths.xml')
      .replace(/<qti-correct-response>[\s\S]*?<\/qti-correct-response>/, '')
      .replace(/<qti-response-processing[^>]*\/>/, ''),
  ],
  ['ordering', ORDERING_ITEM_DOCUMENT_NO_PROMPT],
  [
    'associate',
    VALID_ASSOCIATE_ITEM_DOCUMENT,
    [tr.editPairItemLabel$({ number: 1, position: 1 }), tr.editDistractorLabel$({ number: 1 })],
  ],
  ['match', VALID_MATCH_ITEM_DOCUMENT, [tr.editRowLabel$({ number: 1 })]],
  ['inline choice', INLINE_CHOICE_ITEM_DOCUMENT],
  ['gap match', gapMatch],
])(
  'saves a %s card only after editing, not on an untouched Close',
  async (name, xml, nested = []) => {
    const { emitted, container, updateProps } = renderDocument(xml, { mode: 'view' });
    await updateProps({ mode: 'edit' });
    if (name === 'free response') {
      expect(container.querySelector('.select-value-text')).toHaveTextContent(
        tr.freeResponseLabel$(),
      );
    }
    await waitFor(() => expect(container.querySelector('.ProseMirror')?.editor).toBeDefined());
    for (const field of container.querySelectorAll('.ProseMirror')) {
      field.focus();
      await fireEvent.blur(field);
    }
    await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
    await updateProps({ mode: 'view' });

    expect(emitted()['update:rawData']).toBeUndefined();

    for (const name of nested) {
      await updateProps({ mode: 'edit' });
      if (name === tr.editHintLabel$({ number: 1 })) {
        const hintsButton = screen.getByRole('button', { name: tr.hintsLabel$() });
        if (hintsButton.getAttribute('aria-expanded') === 'false')
          await fireEvent.click(hintsButton);
      }
      const editable = '.ProseMirror[contenteditable="true"]';
      const promptFields = new Set(container.querySelectorAll(editable));
      await fireEvent.click(screen.getByRole('button', { name }));
      await waitFor(() => {
        expect(
          [...container.querySelectorAll(editable)].some(
            field => field.editor && !promptFields.has(field),
          ),
        ).toBe(true);
      });
      await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
      await updateProps({ mode: 'view' });
      expect(emitted()['update:rawData']).toBeUndefined();
    }

    await updateProps({ mode: 'edit' });
    const prompt = await waitFor(() => {
      const field = container.querySelector('.ProseMirror[contenteditable="true"]');
      expect(field?.editor).toBeDefined();
      return field.editor;
    });
    prompt.chain().focus('end').insertContent(' Show your work.').run();
    await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
    expect(emitted()['update:rawData'].at(-1)[0]).toContain('Show your work.');
  },
);

describe.each([
  ['catalog reference', CHOICE_ITEM_DOCUMENT_WITH_CATALOG_REFERENCE],
  [
    'audio prompt',
    CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace('Pick one.', 'Pick one. <audio src="audio.mp3"/>'),
  ],
  [
    'video choice',
    CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
      '>A</qti-simple-choice>',
      '>A <video src="video.mp4"/></qti-simple-choice>',
    ),
  ],
  [
    'printed variable',
    INLINE_CHOICE_ITEM_DOCUMENT.replace(
      'identifier="RESPONSE_2" cardinality="single" base-type="identifier" />',
      'identifier="RESPONSE_2" cardinality="single" base-type="identifier"><qti-correct-response><qti-value>green</qti-value></qti-correct-response></qti-response-declaration>',
    ).replace('<p>The sky is', '<p><qti-printed-variable identifier="SCORE"/> The sky is'),
  ],
  [
    'table prompt',
    CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
      'Pick one.',
      '<table><tr><td>a</td><td>b</td></tr></table>',
    ),
  ],
  [
    'language hint',
    CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
      '<p>test</p>',
      '<p><span lang="fr" dir="rtl">test</span></p>',
    ),
  ],
  [
    'newline between inline formulas',
    VALID_CHOICE_ITEM_DOCUMENT.replace(
      'Pick one.',
      `<p><math xmlns="${MATHML_NS}"><mi>x</mi></math>\n<math xmlns="${MATHML_NS}"><mi>y</mi></math></p>`,
    ),
  ],
  [
    'inline code in preformatted text',
    VALID_CHOICE_ITEM_DOCUMENT.replace('Pick one.', '<pre>Output: <code>answer</code>.</pre>'),
  ],
  [
    'div with an inline image',
    VALID_CHOICE_ITEM_DOCUMENT.replace(
      'Pick one.',
      '<p>Pick one.</p><div>Follow this arrow: <img src="0123456789abcdef0123456789abcdef.png" alt="Figure"/></div>',
    ),
  ],
])('read-only %s', (_name, original) => {
  it.each([false, true])(
    'agrees with stored validation (incomplete: %s) and never saves',
    async incomplete => {
      const xml = incomplete
        ? original.replace(/<qti-correct-response>[\s\S]*?<\/qti-correct-response>/, '')
        : original;
      const { container, emitted, updateProps } = renderDocument(xml, { mode: 'view' });
      await updateProps({ mode: 'edit' });

      expect(screen.getByText(tr.unsupportedItemMessage$())).toBeVisible();
      expect(container.querySelector('.ProseMirror[contenteditable="true"]')).toBeNull();
      expect(Boolean(validateQtiItem(xml).length)).toBe(incomplete);
      expect(Boolean(screen.queryByTestId('incompleteIndicator'))).toBe(incomplete);
      await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
      await updateProps({ mode: 'view' });
      expect(emitted()['update:rawData']).toBeUndefined();
    },
  );
});

it.each([
  [
    'rich inline option',
    INLINE_CHOICE_ITEM_DOCUMENT.replace(
      '>blue</qti-inline-choice>',
      '><span lang="fr">bleu</span></qti-inline-choice>',
    ),
  ],
  [
    'inline option with MathML',
    INLINE_CHOICE_ITEM_DOCUMENT.replace(
      '>blue</qti-inline-choice>',
      '><math xmlns="http://www.w3.org/1998/Math/MathML"><mfrac><mi>x</mi><mi>y</mi></mfrac></math></qti-inline-choice>',
    ),
  ],
  [
    'attributed empty gap passage',
    gapMatch.replace('<p>It is <qti-gap identifier="gap-a"/>.</p>', '<p lang="fr"/>'),
  ],
])('opens %s read-only without saving', async (_name, xml) => {
  const { emitted } = renderDocument(xml);
  expect(screen.getByText(tr.unsupportedItemMessage$())).toBeVisible();
  await fireEvent.click(screen.getByRole('button', { name: tr.closeBtnLabel$() }));
  expect(emitted()['update:rawData']).toBeUndefined();
});

it('previews a published hint in read-only imported processing', async () => {
  const xml = CHOICE_ITEM_DOCUMENT_WITH_HINTS.replace(
    '</qti-assessment-item>',
    '<qti-response-processing><qti-set-outcome-value identifier="SCORE"><qti-custom-operator><qti-catalog xmlns="urn:legacy:hint"><qti-card support="ext:kolibri-hint"><qti-html-content>Custom note</qti-html-content></qti-card></qti-catalog></qti-custom-operator></qti-set-outcome-value></qti-response-processing></qti-assessment-item>',
  );
  renderDocument(xml, { mode: 'view', showAnswers: true }, { open: jest.fn() });
  expect(await screen.findByText(tr.unsupportedItemMessage$())).toBeVisible();
  await fireEvent.click(screen.getByRole('button', { name: tr.hintsLabel$() }));
  expect(await screen.findByText('Custom note')).toBeVisible();
});
