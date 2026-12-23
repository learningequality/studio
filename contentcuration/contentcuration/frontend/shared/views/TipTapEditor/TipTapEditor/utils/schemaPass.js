import { elementFromString, getSchema } from '@tiptap/core';
import { DOMParser as SchemaParser, DOMSerializer } from '@tiptap/pm/model';
import { editorExtensions } from '../extensions';
import { editorHTMLBody } from './editorHTML';
import { resolveImageSrcs } from './imageSrc';
import { toInlineHTML } from './inlineContent';

const schemas = new Map();

function fieldSchema(inlineOnly, passageNode) {
  const key = passageNode ?? inlineOnly;
  if (!schemas.has(key)) {
    const extensions = editorExtensions({ inlineOnly });
    if (passageNode) extensions.push(passageNode);
    schemas.set(key, getSchema(extensions));
  }
  return schemas.get(key);
}

const htmlBody = html => new DOMParser().parseFromString(html, 'text/html').body;
const MARKS = new Set(['strong', 'em', 's', 'u', 'code', 'sub', 'sup']);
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
  'small',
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

const isPassageWrapper = element =>
  element.localName === 'p' &&
  !element.attributes.length &&
  element.childElementCount > 0 &&
  [...element.childNodes].every(child =>
    child.nodeType === Node.ELEMENT_NODE
      ? ['img', 'small'].includes(child.localName)
      : !/[^\t\n\r ]/.test(child.data),
  );

function fieldContent(root, isPassage) {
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
  const endBlock = () => {
    endRun();
    space = '';
    afterBreak = false;
  };
  const flushSpace = () => {
    if (space !== null && text.length) text.push([' ', space]);
    space = null;
  };
  const markKey = marks => {
    const scripts = marks.filter(mark => mark === 'sub' || mark === 'sup');
    return [...new Set(marks)].sort().join(' ') + '|' + scripts.join(' ');
  };

  function visit(node, parent, marks, preformatted = false, codeWrapper = false) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (
        node.parentNode.localName === 'qti-inline-choice-interaction' &&
        !/[^\t\n\r ]/.test(node.data)
      )
        return;
      if (/[^\t\n\r ]/.test(node.data)) runHasPhrasing = true;
      const key = markKey(marks);
      textOffset += node.data.replace(/[\t\n\r ]/g, '').length;
      if (preformatted) {
        flushSpace();
        text.push([node.data, key]);
        return;
      }
      const data = afterBreak ? node.data.replace(/^[\t\n\r ]+/, '') : node.data;
      for (const token of data.match(/[^\t\n\r ]+|[\t\n\r ]+/g) || []) {
        if (/^[\t\n\r ]/.test(token)) {
          space ??= key;
        } else {
          afterBreak = false;
          flushSpace();
          text.push([token, key]);
        }
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const block = BLOCKS.has(node.localName);
    if (block) endBlock();
    const gap = node.localName === 'qti-gap';
    if (gap) {
      flushSpace();
      afterBreak = true;
    }
    const decorations = isMark(node) ? [node.localName] : decorationMarks(node);
    if (decorations.length && !codeWrapper) {
      marks = [...marks, ...decorations];
    } else if (!codeWrapper && !isWrapper(node) && !(isPassage && isPassageWrapper(node))) {
      afterBreak = gap;
      const entry = { node, parent, marks: markKey(marks), textOffset };
      if (node.localName === 'img') runImages.push(entry);
      else if (!block) runHasPhrasing = true;
      elements.push(entry);
      parent = entry;
    }
    if (node.matches('span[data-mathml], span[data-latex]')) {
      flushSpace();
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
    if (gap) {
      space = null;
      afterBreak = false;
    }
    if (block) endBlock();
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
  if (stored.localName === 'ol' && ['type', 'start'].includes(name) && value === '1') {
    return !saved.hasAttribute(name);
  }
  if (name !== 'style' || !stored.style?.length || !saved.style) return false;
  return Array.from(stored.style).every(
    name =>
      stored.style.getPropertyValue(name) === saved.style.getPropertyValue(name) &&
      stored.style.getPropertyPriority(name) === saved.style.getPropertyPriority(name),
  );
}

function sameElement(stored, saved) {
  return (
    stored.localName === saved.localName &&
    stored.namespaceURI === saved.namespaceURI &&
    [...stored.attributes].every(attr => sameAttribute(stored, saved, attr))
  );
}

function fieldSurvivesRoundTrip({ html, inlineOnly = false, passageNode }) {
  const parser = SchemaParser.fromSchema(fieldSchema(inlineOnly, passageNode));
  const prepared = inlineOnly ? html : resolveImageSrcs(html);
  const stored = htmlBody(prepared);
  const before = fieldContent(stored, Boolean(passageNode));
  const doc = parser.parse(
    inlineOnly ? elementFromString(toInlineHTML(prepared)) : editorHTMLBody(prepared),
  );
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
  return fields.every(field => !field.html || fieldSurvivesRoundTrip(field));
}
