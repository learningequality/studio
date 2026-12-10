// Disabled because jest-dom's matchers are built for HTML elements and misbehave on the
// strict XML nodes this serialization produces - same reason as assembleItem.spec.js.
/* eslint-disable jest-dom/prefer-to-have-attribute */
import { parseItem } from '../parseItem';
import { assembleItemXml } from '../assembleItem';
import { parseHints, hintHasContent, HINT_SUPPORT } from '../hints';
import { parseXML } from '../xml';
import {
  CHOICE_ITEM_DOCUMENT_WITH_HINTS,
  VALID_CHOICE_ITEM_DOCUMENT,
} from '../../utils/testingFixtures';

const hintContents = doc => parseHints(parseXML(doc)).map(h => h.content);

describe('parseHints', () => {
  it('reads hints from a nested QTI catalog', () => {
    const doc = `<qti-assessment-item><qti-modal-feedback><qti-catalog-info><qti-catalog>
      <qti-card support="${HINT_SUPPORT}"><qti-html-content><p>Nested hint</p></qti-html-content></qti-card>
      </qti-catalog></qti-catalog-info></qti-modal-feedback></qti-assessment-item>`;
    expect(hintContents(doc)).toEqual(['<p>Nested hint</p>']);
  });

  it('ignores a hint catalog embedded in MathML', () => {
    const doc = `<qti-assessment-item><m:math xmlns:m="http://www.w3.org/1998/Math/MathML">
      <m:annotation-xml><qti-catalog-info><qti-catalog>
      <qti-card support="${HINT_SUPPORT}"><qti-html-content><p>Not a hint</p></qti-html-content></qti-card>
      </qti-catalog></qti-catalog-info></m:annotation-xml></m:math></qti-assessment-item>`;
    expect(hintContents(doc)).toEqual([]);
  });
  it.each([
    [
      `<q:qti-card support="${HINT_SUPPORT}"><q:qti-html-content><p>Divide by two first</p></q:qti-html-content></q:qti-card>`,
    ],
    [
      `<qti-card support="${HINT_SUPPORT}"><qti-card-entry xml:lang="en"><qti-html-content><p>Divide by two first</p></qti-html-content></qti-card-entry></qti-card>`,
    ],
  ])('reads hints in %s', card => {
    const ns = 'http://www.imsglobal.org/xsd/imsqtiasi_v3p0';
    const doc = `<qti-assessment-item xmlns="${ns}" xmlns:q="${ns}"><q:qti-catalog-info><q:qti-catalog>${card}</q:qti-catalog></q:qti-catalog-info></qti-assessment-item>`;
    expect(hintContents(doc)).toEqual(['<p>Divide by two first</p>']);
  });
  it('reads every hint card, in document order', () => {
    expect(hintContents(CHOICE_ITEM_DOCUMENT_WITH_HINTS)).toEqual([
      '<p>test</p>',
      '<p>test2 2</p>',
      '<p>test3 3</p>',
    ]);
  });

  it('returns nothing for an item with no catalog', () => {
    expect(hintContents(VALID_CHOICE_ITEM_DOCUMENT)).toEqual([]);
  });

  it('does not read a foreign catalog as item hints', () => {
    const item = VALID_CHOICE_ITEM_DOCUMENT.replace(
      '</qti-item-body>',
      `</qti-item-body>
      <qti-response-processing><qti-custom-operator xmlns:x="urn:example:metadata">
        <x:qti-catalog-info><x:qti-catalog><x:qti-card support="${HINT_SUPPORT}">
          <x:qti-html-content>Not a hint</x:qti-html-content>
        </x:qti-card></x:qti-catalog></x:qti-catalog-info>
      </qti-custom-operator></qti-response-processing>`,
    );
    expect(parseItem(item).hints).toEqual([]);
  });

  it('ignores cards that carry some other support value', () => {
    const doc = `<qti-assessment-item><qti-catalog-info><qti-catalog id="other">
      <qti-card support="ext:something-else"><qti-html-content><p>no</p></qti-html-content></qti-card>
      </qti-catalog></qti-catalog-info></qti-assessment-item>`;
    expect(hintContents(doc)).toEqual([]);
  });

  it('reads a hint card that carries no content as empty', () => {
    const doc = `<qti-assessment-item><qti-catalog-info><qti-catalog id="kolibri-hints">
      <qti-card support="${HINT_SUPPORT}"/></qti-catalog></qti-catalog-info></qti-assessment-item>`;
    expect(hintContents(doc)).toEqual(['']);
  });

  it('gives each hint an id so a list can key on it', () => {
    const ids = parseHints(parseXML(CHOICE_ITEM_DOCUMENT_WITH_HINTS)).map(h => h.id);
    expect(new Set(ids).size).toBe(3);
  });
});

describe('hintHasContent', () => {
  it('reads the content off the hint', () => {
    expect(hintHasContent({ content: '<p>Try halving it first</p>' })).toBe(true);
  });

  it('is false for a hint the author has not written yet', () => {
    expect(hintHasContent({ content: '<p></p>' })).toBe(false);
  });

  // A hint can be entirely an image or a formula, which hasRichTextContent covers in
  // full — see TipTapEditor/__tests__/hasRichTextContent.spec.js.
  it('is true for a hint that is nothing but an image', () => {
    expect(hintHasContent({ content: '<p><img src="abc123.png"/></p>' })).toBe(true);
  });
});

describe('parseItem', () => {
  it('returns hints beside the interactions rather than inside them', () => {
    const item = parseItem(CHOICE_ITEM_DOCUMENT_WITH_HINTS);
    expect(item.hints.map(h => h.content)).toEqual([
      '<p>test</p>',
      '<p>test2 2</p>',
      '<p>test3 3</p>',
    ]);
    expect(item.interactions[0]).not.toHaveProperty('hints');
  });

  it('returns an empty hint list for an item without any', () => {
    expect(parseItem(VALID_CHOICE_ITEM_DOCUMENT).hints).toEqual([]);
  });
});

describe('assembleItemXml with hints', () => {
  const BASE = {
    identifier: 'item-1',
    title: 'T',
    language: 'en',
    bodyXml: '<qti-choice-interaction response-identifier="RESPONSE" max-choices="1"/>',
    responseDeclarations: [],
  };

  it('writes a catalog of hint cards', () => {
    const xml = assembleItemXml({
      ...BASE,
      hints: [
        { id: 'a', content: '<p>first</p>' },
        { id: 'b', content: '<p>second</p>' },
      ],
    });
    const doc = parseXML(xml);
    expect(doc.querySelector('parsererror')).toBeNull();
    expect(doc.querySelector('qti-catalog').getAttribute('id')).toBe('kolibri-hints');
    const cards = [...doc.querySelectorAll('qti-card')];
    expect(cards.map(c => c.getAttribute('support'))).toEqual([HINT_SUPPORT, HINT_SUPPORT]);
    expect(parseHints(doc).map(h => h.content)).toEqual(['<p>first</p>', '<p>second</p>']);
  });

  it('puts the catalog after the item body, which the schema requires', () => {
    const xml = assembleItemXml({ ...BASE, hints: [{ id: 'a', content: '<p>x</p>' }] });
    expect(xml.indexOf('<qti-item-body')).toBeLessThan(xml.indexOf('<qti-catalog-info'));
  });

  it('writes no catalog when there are no hints', () => {
    expect(assembleItemXml({ ...BASE, hints: [] })).not.toContain('qti-catalog-info');
    expect(assembleItemXml(BASE)).not.toContain('qti-catalog-info');
  });

  it('keeps a hint that is only an image', () => {
    const xml = assembleItemXml({
      ...BASE,
      hints: [{ id: 'a', content: '<p><img src="abc123.png" alt=""/></p>' }],
    });
    expect(parseHints(parseXML(xml)).map(h => h.content)).toEqual([
      '<p><img src="abc123.png" alt=""></p>',
    ]);
  });

  it('leaves out a hint the author has not written yet', () => {
    const xml = assembleItemXml({
      ...BASE,
      hints: [
        { id: 'a', content: '<p>kept</p>' },
        { id: 'b', content: '' },
      ],
    });
    expect([...parseXML(xml).querySelectorAll('qti-card')]).toHaveLength(1);
  });

  it('writes no catalog at all when every hint is empty', () => {
    const xml = assembleItemXml({ ...BASE, hints: [{ id: 'a', content: '' }] });
    expect(xml).not.toContain('qti-catalog-info');
  });

  it('leaves no xhtml namespace on hint markup', () => {
    const xml = assembleItemXml({ ...BASE, hints: [{ id: 'a', content: '<p>x</p>' }] });
    expect(xml).toContain('<qti-html-content><p>x</p></qti-html-content>');
  });
});

describe('hint round trip', () => {
  it('survives parseItem -> assembleItemXml unchanged', () => {
    const item = parseItem(CHOICE_ITEM_DOCUMENT_WITH_HINTS);
    const xml = assembleItemXml({
      identifier: item.identifier,
      title: item.title,
      language: item.language,
      bodyXml: item.interactions[0].bodyXml,
      responseDeclarations: item.interactions[0].responseDeclarations,
      hints: item.hints,
    });

    expect(parseItem(xml).hints.map(h => h.content)).toEqual([
      '<p>test</p>',
      '<p>test2 2</p>',
      '<p>test3 3</p>',
    ]);
  });

  it('keeps an edited hint', () => {
    const item = parseItem(CHOICE_ITEM_DOCUMENT_WITH_HINTS);
    const hints = item.hints.map((h, i) => (i === 1 ? { ...h, content: '<p>rewritten</p>' } : h));
    const xml = assembleItemXml({
      identifier: item.identifier,
      title: item.title,
      language: item.language,
      bodyXml: item.interactions[0].bodyXml,
      responseDeclarations: item.interactions[0].responseDeclarations,
      hints,
    });

    expect(parseItem(xml).hints.map(h => h.content)).toEqual([
      '<p>test</p>',
      '<p>rewritten</p>',
      '<p>test3 3</p>',
    ]);
  });
});
