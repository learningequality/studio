import { elementFromString, getSchema } from '@tiptap/core';
import { DOMParser as SchemaParser, DOMSerializer } from '@tiptap/pm/model';
import { editorExtensions } from '../extensions';
import { editorHTMLBody, stripEditorWhitespace } from './editorHTML';
import { resolveImageSrcs } from './imageSrc';
import { toInlineHTML } from './inlineContent';

const blockSchemas = new Map();
let inlineSchema;

function fieldSchema(inlineOnly, passageNode) {
  if (inlineOnly) {
    inlineSchema ||= getSchema(editorExtensions({ inlineOnly: true }));
    return inlineSchema;
  }
  if (!blockSchemas.has(passageNode)) {
    const extensions = editorExtensions();
    if (passageNode) extensions.push(passageNode);
    blockSchemas.set(passageNode, getSchema(extensions));
  }
  return blockSchemas.get(passageNode);
}

const htmlBody = html => new DOMParser().parseFromString(html, 'text/html').body;
const MARKS = new Set(['strong', 'em', 's', 'u', 'code', 'sub', 'sup']);
const ORDERED_LIST_TYPES = new Map([
  ['upper-roman', 'I'],
  ['lower-roman', 'i'],
  ['upper-alpha', 'A'],
  ['upper-latin', 'A'],
  ['lower-alpha', 'a'],
  ['lower-latin', 'a'],
]);
const BLOCKS = new Set([
  'blockquote',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'li',
  'ol',
  'p',
  'pre',
  'ul',
]);

const isMark = element => MARKS.has(element.localName) && !element.attributes.length;
const isWrapper = element =>
  ['div', 'span'].includes(element.localName) && !element.attributes.length;

function decorationMarks(element) {
  if (element.localName !== 'span' || element.attributes.length !== 1) return [];
  const { style } = element;
  const decorationProperties = [
    'text-decoration',
    'text-decoration-line',
    'text-decoration-thickness',
    'text-decoration-style',
    'text-decoration-color',
  ];
  if (
    Array.from(style).some(
      name => !decorationProperties.includes(name) || style.getPropertyPriority(name),
    )
  )
    return [];
  const marks = { underline: 'u', 'line-through': 's' };
  const decorations = style
    .getPropertyValue('text-decoration')
    .trim()
    .split(/\s+/)
    .filter(value => value !== 'solid');
  return decorations.every(decoration => Object.hasOwn(marks, decoration))
    ? decorations.map(decoration => marks[decoration])
    : [];
}

function fieldContent(root) {
  const elements = [];
  const text = [];
  let space = null;
  let afterBreak = false;
  let textOffset = 0;
  let runHasPhrasing = false;
  let runImages = [];
  const endRun = () => {
    if (runHasPhrasing) runImages.forEach(image => (image.inlineImage = true));
    runHasPhrasing = false;
    runImages = [];
  };
  const markKey = marks => {
    const scripts = marks.filter(mark => mark === 'sub' || mark === 'sup');
    return [...new Set(marks)].sort().join(' ') + '|' + scripts.join(' ');
  };

  function visit(node, parent, marks, preformatted = false, codeWrapper = false) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (/[^\t\n\r ]/.test(node.data)) runHasPhrasing = true;
      const key = markKey(marks);
      textOffset += node.data.replace(/[\t\n\r ]/g, '').length;
      if (preformatted) {
        if (space !== null && text.length) text.push([' ', space]);
        space = null;
        text.push([node.data, key]);
        return;
      }
      const data = afterBreak ? node.data.replace(/^[\t\n\r ]+/, '') : node.data;
      for (const token of data.match(/[^\t\n\r ]+|[\t\n\r ]+/g) || []) {
        if (/^[\t\n\r ]/.test(token)) {
          space ??= key;
        } else {
          afterBreak = false;
          if (space !== null && text.length) text.push([' ', space]);
          space = null;
          text.push([token, key]);
        }
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const block = BLOCKS.has(node.localName);
    if (block) {
      endRun();
      space = '';
      afterBreak = false;
    }
    const decorations = isMark(node) ? [node.localName] : decorationMarks(node);
    if (decorations.length && !codeWrapper) {
      marks = [...marks, ...decorations];
    } else if (!codeWrapper && !isWrapper(node)) {
      afterBreak = false;
      const entry = { node, parent, marks: markKey(marks), textOffset };
      if (node.localName === 'img') runImages.push(entry);
      else if (!block) runHasPhrasing = true;
      elements.push(entry);
      parent = entry;
    }
    if (node.matches('span[data-mathml], span[data-latex]')) {
      if (space !== null && text.length) text.push([' ', space]);
      space = null;
      text.push([null, markKey(marks)]);
    }
    const soleCode =
      node.localName === 'pre' &&
      node.childElementCount === 1 &&
      node.firstElementChild.localName === 'code' &&
      isMark(node.firstElementChild) &&
      [...node.childNodes].every(
        child => child === node.firstElementChild || child.nodeType === Node.COMMENT_NODE,
      )
        ? node.firstElementChild
        : null;
    for (const child of node.childNodes) {
      visit(child, parent, marks, preformatted || node.localName === 'pre', child === soleCode);
    }
    if (node.localName === 'br') {
      space = null;
      afterBreak = true;
    }
    if (block) {
      endRun();
      space = '';
      afterBreak = false;
    }
  }

  for (const node of root.childNodes) visit(node, null, []);
  endRun();
  const runs = [];
  for (const [value, marks] of text) {
    if (value !== null && runs.at(-1)?.value != null && runs.at(-1).marks === marks)
      runs.at(-1).value += value;
    else runs.push({ value, marks });
  }
  return { elements, text: JSON.stringify(runs) };
}

function sameAttribute(stored, saved, { name, value }) {
  if (saved.getAttribute(name) === value) return true;
  if (stored.localName === 'ol' && name === 'type' && value === '1') {
    return !saved.hasAttribute(name);
  }
  if (stored.localName === 'ol' && name === 'start' && /^[+-]?\d+$/.test(value.trim())) {
    return Number(value) === Number(saved.getAttribute('start') ?? 1);
  }
  if (name !== 'style' || !stored.style?.length || !saved.style) return false;
  return Array.from(stored.style).every(
    name =>
      (stored.style.getPropertyValue(name) === saved.style.getPropertyValue(name) &&
        stored.style.getPropertyPriority(name) === saved.style.getPropertyPriority(name)) ||
      (stored.localName === 'ol' &&
        name === 'list-style-type' &&
        !stored.style.getPropertyPriority(name) &&
        ORDERED_LIST_TYPES.get(stored.style.getPropertyValue(name).toLowerCase()) ===
          saved.getAttribute('type')),
  );
}

function sameElement(stored, saved) {
  return (
    stored.localName === saved.localName &&
    stored.namespaceURI === saved.namespaceURI &&
    [...stored.attributes].every(attr => sameAttribute(stored, saved, attr))
  );
}

function schemaInput(prepared, stored, inlineOnly) {
  if (inlineOnly) return elementFromString(toInlineHTML(prepared));
  if (stored.ownerDocument.head.hasChildNodes() || /^[\t\n\f\r ]/.test(prepared)) {
    return editorHTMLBody(prepared);
  }
  return /[&\r\n]/.test(prepared) ? stripEditorWhitespace(stored) : stored;
}

function fieldSurvivesRoundTrip({ prepared, stored, inlineOnly, parser }) {
  const before = fieldContent(stored);
  const doc = parser.parse(schemaInput(prepared, stored, inlineOnly));
  const saved = DOMSerializer.fromSchema(parser.schema).serializeFragment(doc.content, {
    document: stored.ownerDocument,
  });
  const after = fieldContent(saved);
  if (before.text !== after.text) return false;

  const matched = new Map();
  const savedElements = after.elements[Symbol.iterator]();
  return before.elements.every(element => {
    for (const candidate of savedElements) {
      const parent = element.parent ? matched.get(element.parent) : null;
      const sameParent =
        parent === candidate.parent ||
        (candidate.parent?.node.localName === 'p' &&
          candidate.parent.parent === parent &&
          (!parent || ['li', 'blockquote'].includes(parent.node.localName)));
      if (
        sameParent &&
        element.inlineImage === candidate.inlineImage &&
        element.marks === candidate.marks &&
        (element.node.localName !== 'p' || element.textOffset === candidate.textOffset) &&
        sameElement(element.node, candidate.node)
      ) {
        matched.set(element, candidate);
        return true;
      }
    }
    return false;
  });
}

export function schemaKeepsAllContent(fields) {
  const preflight = new Map();
  for (const { html, inlineOnly = false, passageNode } of fields) {
    if (!html || (!/[<&\f\t\r\n]/.test(html) && !html.includes('\0'))) continue;
    const parser = SchemaParser.fromSchema(fieldSchema(inlineOnly, passageNode));
    if (!preflight.has(parser)) {
      const selectors = ['div', 'span'];
      for (const { tag, node } of parser.rules) {
        if (!tag) continue;
        selectors.push(tag);
        if (parser.schema.nodes[node]?.isLeaf) selectors.push(`:is(${tag}) *`);
      }
      preflight.set(parser, { checked: new Set(), unsupported: `:not(${selectors.join(', ')})` });
    }
    const { checked, unsupported } = preflight.get(parser);
    if (checked.has(html)) continue;
    checked.add(html);

    const prepared = inlineOnly ? html : resolveImageSrcs(html);
    const stored = htmlBody(prepared);
    if (
      stored.querySelector(`${unsupported}, span[lang], span[dir]`) ||
      !fieldSurvivesRoundTrip({ prepared, stored, inlineOnly, parser })
    ) {
      return false;
    }
  }
  return true;
}

export function schemaKeepsContent(field) {
  return schemaKeepsAllContent([field]);
}
