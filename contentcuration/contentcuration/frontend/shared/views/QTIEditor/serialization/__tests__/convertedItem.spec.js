/**
 * The editor's read/write pair against what the converter actually emits.
 *
 * These read the converter's own fixtures rather than a copy, because the bug this file
 * exists to catch was a disagreement between the two: `testingFixtures.js` is hand-written
 * and carries no grading declarations, so nothing noticed that a converted item loses its
 * scoring rules on the first save.
 */
// Disabled because jest-dom's matchers are built for HTML elements and reject the strict
// XML nodes this serialization produces — same reason as assembleItem.spec.js.
/* eslint-disable jest-dom/prefer-to-have-attribute */
import fs from 'node:fs';
import path from 'node:path';
import { parseItem } from '../parseItem';
import { assembleItemXml } from '../assembleItem';
import { isEditableItem } from '../../validateItem';

const FIXTURES = path.join(__dirname, '../../../../../../tests/utils/qti/fixtures');

const read = name => fs.readFileSync(path.join(FIXTURES, `${name}.xml`), 'utf8');

const rebuild = original => {
  const item = parseItem(original);
  return assembleItemXml({
    identifier: item.identifier,
    title: item.title,
    label: item.label,
    language: item.language,
    bodyXml: item.interactions[0].bodyXml,
    responseDeclarations: item.interactions[0].responseDeclarations,
    hints: item.hints,
  });
};

const FIXTURE_NAMES = fs
  .readdirSync(FIXTURES)
  .filter(file => file.endsWith('.xml'))
  .map(file => path.basename(file, '.xml'));

describe('converted items the editor opens', () => {
  it.each(FIXTURE_NAMES)('%s', name => {
    const xml = read(name);
    expect(isEditableItem(parseItem(xml), xml)).toBe(true);
  });

  // Before c51c5e035 the converter wrote the root language as `language`.
  it('single_selection, as converted before c51c5e035', () => {
    const stored = read('single_selection').replace(' xml:lang="', ' language="');
    expect(isEditableItem(parseItem(stored), stored)).toBe(true);
  });
});

describe('a converted item with markup the converter writes', () => {
  const original = read('single_selection_with_hints');

  it.each([
    ['img', '<img src="images/abc.png" alt="diagram" />'],
    ['b', '<b>bold</b>'],
    ['i', '<i>italic</i>'],
  ])('opens with <%s> in its question, answers and hints', (tag, markup) => {
    const xml = original.replace(/<p>/g, `<p>${markup}`);
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    for (const parent of ['qti-prompt', 'qti-simple-choice', 'qti-html-content']) {
      expect(doc.querySelector(`${parent} ${tag}`)).not.toBeNull();
    }
    expect(isEditableItem(parseItem(xml), xml)).toBe(true);
  });
});

// Keyed by namespace, since jsdom writes `xsi:` back under another prefix.
const rootAttributes = xml =>
  [...new DOMParser().parseFromString(xml, 'text/xml').documentElement.attributes]
    .filter(attr => attr.prefix !== 'xmlns' && attr.name !== 'xmlns')
    .map(attr => `{${attr.namespaceURI ?? ''}}${attr.localName}=${attr.value}`);

describe('converted items, once edited', () => {
  it.each(FIXTURE_NAMES)('%s keeps every root attribute', name => {
    const xml = read(name);
    expect(rootAttributes(rebuild(xml))).toEqual(expect.arrayContaining(rootAttributes(xml)));
  });
});

describe('a converted single-selection item', () => {
  const original = read('single_selection');

  it('is read with the language the converter wrote', () => {
    expect(parseItem(original).language).toBe('en-US');
  });

  it('writes the language back as xml:lang, the attribute QTI declares', () => {
    const xml = rebuild(original);
    expect(xml).toContain('xml:lang="en-US"');
    expect(xml).not.toContain(' language="');
  });

  it('writes a root language as converted before c51c5e035 back as xml:lang', () => {
    const xml = rebuild(original.replace(' xml:lang="', ' language="'));
    expect(xml).toContain('xml:lang="en-US"');
    expect(xml).not.toContain(' language="');
  });

  it('keeps its scoring outcome and response processing', () => {
    const xml = rebuild(original);
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    expect(doc.querySelector('qti-outcome-declaration').getAttribute('identifier')).toBe('SCORE');
    expect(doc.querySelector('qti-response-processing').getAttribute('template')).toBe(
      'https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/match_correct.xml',
    );
  });

  it('puts the children in the order the schema fixes', () => {
    const xml = rebuild(original);
    const order = [...xml.matchAll(/<(qti-[a-z-]+)/g)]
      .map(m => m[1])
      .filter(tag =>
        [
          'qti-response-declaration',
          'qti-outcome-declaration',
          'qti-item-body',
          'qti-response-processing',
        ].includes(tag),
      );
    expect(order).toEqual([
      'qti-response-declaration',
      'qti-outcome-declaration',
      'qti-item-body',
      'qti-response-processing',
    ]);
  });
});

describe('a converted question with nothing to answer', () => {
  // The conversion gives an answerless legacy question an interaction with no choices to pick
  // from, so its prompt is the whole of its content. Reassembling the item has to keep that,
  // or the only edit available — a hint — writes an empty body over the question.
  const original = read('single_selection_no_answers');

  it('is read with the interaction carrying its prompt', () => {
    const item = parseItem(original);
    expect(item.interactions).toHaveLength(1);
    expect(item.interactions[0].bodyXml).toContain('What is 2+2?');
  });

  it('keeps that body when reassembled', () => {
    const item = parseItem(original);
    const xml = assembleItemXml({
      identifier: item.identifier,
      title: item.title,
      language: item.language,
      bodyXml: item.interactions[0]?.bodyXml ?? item.itemBodyXml,
      responseDeclarations: [],
      hints: item.hints,
    });
    expect(xml).toContain('What is 2+2?');
    expect(xml).not.toContain('<qti-item-body/>');
  });
});

describe('an item this editor wrote', () => {
  it('can be opened again', () => {
    const xml = rebuild(read('single_selection'));
    expect(isEditableItem(parseItem(xml), xml)).toBe(true);
  });

  it('keeps xml:lang, the spelling this editor uses', () => {
    const xml = assembleItemXml({
      identifier: 'i',
      title: 't',
      language: 'es',
      bodyXml: '<qti-choice-interaction response-identifier="RESPONSE"/>',
      responseDeclarations: ['<qti-response-declaration identifier="RESPONSE"/>'],
    });
    expect(xml).toContain('xml:lang="es"');
  });

  it('omits the language rather than inventing one', () => {
    const xml = assembleItemXml({
      identifier: 'i',
      title: 't',
      language: '',
      bodyXml: '<qti-choice-interaction response-identifier="RESPONSE"/>',
      responseDeclarations: [],
    });
    expect(xml).not.toContain('xml:lang');
    expect(xml).not.toContain('language=');
  });

  it('scores nothing when there is nothing to answer', () => {
    const xml = assembleItemXml({
      identifier: 'i',
      title: 't',
      language: 'en',
      bodyXml: '<qti-item-body><p>Just text.</p></qti-item-body>',
      responseDeclarations: [],
    });
    expect(xml).toContain('qti-outcome-declaration');
    expect(xml).not.toContain('qti-response-processing');
  });
});
