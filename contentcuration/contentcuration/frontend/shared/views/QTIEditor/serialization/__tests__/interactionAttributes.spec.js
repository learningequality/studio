import fs from 'node:fs';
import path from 'node:path';
import { convertInteraction } from '../../conversion';
import { QuestionType } from '../../constants';
import { descriptors } from '../../interactions/descriptors';
import { assembleItemXml } from '../assembleItem';
import { parseItem } from '../parseItem';
import { parseXML, XML_NS } from '../xml';
import { isEditableItem } from '../../validateItem';
import {
  VALID_CHOICE_ITEM_DOCUMENT,
  VALID_ASSOCIATE_ITEM_DOCUMENT,
} from '../../utils/testingFixtures';

const interactions = descriptors.filter(({ type }) => type !== 'qti-inline-choice-interaction');

describe.each(interactions)('$type interaction attributes', descriptor => {
  it('preserves additional attributes and their namespaces through an item save', () => {
    const children =
      descriptor.type === 'qti-match-interaction'
        ? '<qti-simple-match-set/><qti-simple-match-set/>'
        : '';
    const interaction = `<${descriptor.type} class="labels" data-note="keep" xml:lang="fr" xmlns:x="urn:x" x:hint="note">${children}</${descriptor.type}>`;
    const body = descriptor.questionTypes.includes(QuestionType.NUMERIC)
      ? `<qti-item-body>${interaction}</qti-item-body>`
      : interaction;
    const state = descriptor.parse(body, []);
    const built = descriptor.buildXML(state, descriptor.questionTypes[0]);
    const item = parseItem(assembleItemXml({ identifier: 'item', title: 'Question', ...built }));
    const element = parseXML(item.interactions[0].bodyXml).getElementsByTagName(descriptor.type)[0];
    expect(element.getAttributeNS(null, 'class')).toBe('labels');
    expect(element.getAttributeNS(null, 'data-note')).toBe('keep');
    expect(element.getAttributeNS(XML_NS, 'lang')).toBe('fr');
    expect(element.getAttributeNS('urn:x', 'hint')).toBe('note');
  });
});

const convertedInput = fs.readFileSync(
  path.join(__dirname, '../../../../../../tests/utils/qti/fixtures/input_question.xml'),
  'utf8',
);

const choice = {
  bodyXml: `<qti-choice-interaction class="qti-labels-upper-alpha" min-choices="2" max-choices="2">
    <qti-simple-choice identifier="a">A</qti-simple-choice>
    <qti-simple-choice identifier="b">B</qti-simple-choice>
  </qti-choice-interaction>`,
  responseDeclarations: [],
};

it('removes the stored minimum when the author hides the answer count', () => {
  const descriptor = descriptors.find(d => d.questionTypes.includes(QuestionType.MULTI_SELECT));
  const state = descriptor.parse(choice.bodyXml, choice.responseDeclarations);
  const { bodyXml } = descriptor.buildXML(
    { ...state, showAnswerCount: false },
    QuestionType.MULTI_SELECT,
  );
  expect(bodyXml).not.toContain('min-choices');
  expect(bodyXml).toContain('class="qti-labels-upper-alpha"');
});

it('drops the choice class when converting to ordering', () => {
  const { interaction } = convertInteraction({
    interaction: choice,
    fromType: QuestionType.MULTI_SELECT,
    toType: QuestionType.ORDERING,
  });
  expect(interaction.bodyXml).not.toContain('class=');
});

it('drops imported attributes and avoids colliding with SCORE on a choice type change', () => {
  const xml = VALID_CHOICE_ITEM_DOCUMENT.replaceAll('"RESPONSE"', '"SCORE"')
    .replace(
      '<qti-item-body>',
      '<qti-outcome-declaration identifier="POINTS" cardinality="single" base-type="float"/><qti-item-body>',
    )
    .replace('<qti-choice-interaction ', '<qti-choice-interaction class="qti-labels-upper-alpha" ');
  const { interaction } = convertInteraction({
    interaction: parseItem(xml).interactions[0],
    fromType: QuestionType.SINGLE_SELECT,
    toType: QuestionType.MULTI_SELECT,
  });
  const saved = parseXML(
    assembleItemXml({ identifier: 'item', title: 'Question', ...interaction }),
  );
  expect(saved.querySelector('qti-choice-interaction').getAttributeNS(null, 'class')).toBeNull();
  expect(saved.querySelector('qti-response-declaration').getAttributeNS(null, 'identifier')).toBe(
    'RESPONSE',
  );
  expect(saved.querySelector('qti-outcome-declaration').getAttributeNS(null, 'identifier')).toBe(
    'SCORE',
  );
});

it.each(['', '1'])('rebuilds choice bounds from the answer key (imported max: %s)', max => {
  const xml = VALID_CHOICE_ITEM_DOCUMENT.replace('cardinality="single"', 'cardinality="multiple"')
    .replace('max-choices="1"', `max-choices="${max}"`)
    .replace(
      '<qti-value>choice-a</qti-value>',
      '<qti-value>choice-a</qti-value><qti-value>choice-b</qti-value>',
    );
  const [interaction] = parseItem(xml).interactions;
  const descriptor = descriptors.find(d => d.questionTypes.includes(QuestionType.MULTI_SELECT));
  const state = descriptor.parse(interaction.bodyXml, interaction.responseDeclarations);
  const { bodyXml } = descriptor.buildXML(state, QuestionType.MULTI_SELECT);
  const choice = parseXML(bodyXml).documentElement;
  expect(choice.getAttributeNS(null, 'min-choices')).toBe('2');
  expect(choice.getAttributeNS(null, 'max-choices')).toBe('2');
});

it('keeps choices editable when metadata is on the QTI wrappers, not the rich text', () => {
  const xml = VALID_CHOICE_ITEM_DOCUMENT.replace(
    '<qti-prompt>',
    '<qti-prompt xml:lang="fr" dir="rtl">',
  ).replace('<qti-simple-choice ', '<qti-simple-choice xml:lang="ar" ');
  expect(isEditableItem(parseItem(xml), xml)).toBe(true);
});

it.each([
  ['aria-labelledby', '<qti-prompt', ' id="&#9;label &#10;"'],
  ['aria-describedby', '<p', ' id=" label "'],
])('opens read-only when %s references a padded ID the editor drops', (attr, tag, id) => {
  const xml = VALID_CHOICE_ITEM_DOCUMENT.replace('Pick one.', '<p>Pick one.</p>')
    .replace('<qti-choice-interaction ', `<qti-choice-interaction ${attr}="label" `)
    .replace(`${tag}>`, `${tag}${id}>`);
  expect(xml).toContain(id);
  expect(isEditableItem(parseItem(xml), xml)).toBe(false);
});

it.each([
  ['qti-associate-interaction', VALID_ASSOCIATE_ITEM_DOCUMENT, QuestionType.ASSOCIATE],
  ['qti-choice-interaction', VALID_CHOICE_ITEM_DOCUMENT, QuestionType.SINGLE_SELECT],
])('opens %s read-only if rebuilding drops its label target', (tag, original) => {
  const xml = original
    .replace(`<${tag} `, `<${tag} aria-labelledby="prompt-label" `)
    .replace('<qti-prompt>', '<qti-prompt id="prompt-label">');
  expect(isEditableItem(parseItem(xml), xml)).toBe(false);
});

it.each([
  [
    'an inline label',
    xml =>
      xml
        .replace(
          '<qti-text-entry-interaction ',
          '<qti-text-entry-interaction aria-labelledby="prompt-label" ',
        )
        .replace('<p>', '<p><span id="prompt-label">Label</span>'),
  ],
  [
    'a secondary response declaration',
    xml =>
      xml
        .replace(
          '<qti-text-entry-interaction ',
          '<qti-text-entry-interaction string-identifier="RAW" ',
        )
        .replace(
          '<qti-item-body>',
          '<qti-response-declaration identifier="RAW" cardinality="single" base-type="string"/><qti-item-body>',
        ),
  ],
])('opens text entry read-only when it relies on %s', (_, change) => {
  const xml = change(convertedInput);
  expect(isEditableItem(parseItem(xml), xml)).toBe(false);
});
