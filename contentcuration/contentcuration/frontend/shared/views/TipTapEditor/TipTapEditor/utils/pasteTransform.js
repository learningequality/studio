import { flattenBlocks } from './inlineContent';
import { mathMLLatex, mathMLText, parseMathML } from './mathml';

function stripMsoConditionalComments(html) {
  return html.replace(/<!--\[if.*?endif\]-->/gis, '');
}

function stripOfficeNamespacedTags(html) {
  return html.replace(/<\/?(w|m|o|v):[^>]*>/gis, '');
}

function filterMsoStyleDeclarations(doc) {
  doc.querySelectorAll('[style]').forEach(el => {
    const filtered = el
      .getAttribute('style')
      .split(';')
      .map(s => s.trim())
      .filter(s => s && !s.toLowerCase().startsWith('mso-'))
      .join('; ');
    if (filtered) {
      el.setAttribute('style', filtered);
    } else {
      el.removeAttribute('style');
    }
  });
}

function filterMsoClasses(doc) {
  doc.querySelectorAll('[class]').forEach(el => {
    const cls = el
      .getAttribute('class')
      .split(/\s+/)
      .filter(c => c && !/^Mso/i.test(c))
      .join(' ');
    if (cls) {
      el.setAttribute('class', cls);
    } else {
      el.removeAttribute('class');
    }
  });
}

function hoistListsOutOfStrike(doc) {
  doc.querySelectorAll('s, strike, del').forEach(el => {
    el.querySelectorAll('ul, ol').forEach(list => {
      el.parentNode.insertBefore(list, el.nextSibling);
    });
  });
}

function reparentNestedListsInLi(doc) {
  doc.querySelectorAll('ul, ol').forEach(list => {
    list.querySelectorAll(':scope > li').forEach(item => {
      Array.from(item.children)
        .filter(child => child.tagName === 'UL' || child.tagName === 'OL')
        .forEach(nestedList => item.appendChild(nestedList));
    });
  });
}

function stripImages(doc) {
  doc.querySelectorAll('img').forEach(el => el.remove());
}

function stripMathMLCarriers(doc) {
  const fallbacks = new Map();
  for (const span of doc.querySelectorAll('span[data-mathml]')) {
    const markup = span.getAttribute('data-mathml');
    span.removeAttribute('data-mathml');
    if (span.getAttribute('data-latex')?.trim() || span.textContent.trim()) continue;
    if (!fallbacks.has(markup)) {
      const math = parseMathML(markup);
      const latex = math && mathMLLatex(math);
      fallbacks.set(markup, { latex, text: math && !latex ? mathMLText(math) : '' });
    }
    const { latex, text } = fallbacks.get(markup);
    if (latex) span.setAttribute('data-latex', latex);
    else if (text) span.textContent = text;
  }
}

const STRING_TRANSFORMS = [stripMsoConditionalComments, stripOfficeNamespacedTags];

const DOM_TRANSFORMS = [
  filterMsoStyleDeclarations,
  filterMsoClasses,
  hoistListsOutOfStrike,
  reparentNestedListsInLi,
  stripMathMLCarriers,
  stripImages,
];

export function transformPastedHTML(html, { inlineOnly = false } = {}) {
  if (!html) return '';
  let cleaned = html;
  for (const transform of STRING_TRANSFORMS) {
    cleaned = transform(cleaned);
  }
  const doc = new DOMParser().parseFromString(cleaned, 'text/html');
  for (const transform of DOM_TRANSFORMS) {
    transform(doc);
  }
  if (inlineOnly) flattenBlocks(doc);
  return doc.body.innerHTML;
}
