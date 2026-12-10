export const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
const OPENMATH_NS = 'http://www.openmath.org/OpenMath';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const PRESENTATION_TOKEN = new Set(['mi', 'mn', 'mo', 'ms', 'mtext']);
const trimXMLWhitespace = text => text.replace(/^[\t\n\r ]+|[\t\n\r ]+$/g, '');

export function parseMathML(markup) {
  if (!markup) return null;
  const { documentElement } = new DOMParser().parseFromString(markup, 'text/xml');
  return documentElement.localName === 'math' &&
    documentElement.namespaceURI === MATHML_NS &&
    !documentElement.querySelector('parsererror')
    ? documentElement
    : null;
}

export function mathMLLatex(math) {
  if (math.childElementCount !== 1) return null;
  const semantics = math.firstElementChild;
  if (semantics.namespaceURI !== MATHML_NS || semantics.localName !== 'semantics') return null;
  const latex = [...semantics.children].find(
    child =>
      child.namespaceURI === MATHML_NS &&
      child.localName === 'annotation' &&
      child.getAttribute('encoding') === 'application/x-tex',
  )?.textContent;
  return latex?.trim() ? latex : null;
}

export function mathMLText(math) {
  if (!math) return '';
  const alt = trimXMLWhitespace(math.getAttribute('alttext') ?? '');
  if (alt.trim()) return alt;
  const visible = math.cloneNode(true);
  for (const tag of ['annotation', 'annotation-xml']) {
    for (const node of [...visible.getElementsByTagNameNS(MATHML_NS, tag)]) node.remove();
  }
  return trimXMLWhitespace(visible.textContent) || trimXMLWhitespace(math.textContent);
}

function normalizeMathMLWhitespace(node, preserveSpace = false) {
  const space = node.getAttributeNS(XML_NS, 'space');
  preserveSpace = space === 'preserve' || (space !== 'default' && preserveSpace);
  if (node.namespaceURI === OPENMATH_NS) {
    normalizeChildWhitespace(node, preserveSpace);
    return;
  }
  if (node.namespaceURI !== MATHML_NS) return;
  if (node.hasAttribute('class')) node.setAttribute('class', [...node.classList].join(' '));
  if (node.hasAttribute('notation')) {
    node.setAttribute(
      'notation',
      node
        .getAttribute('notation')
        .replace(/[\t\n\r ]+/g, ' ')
        .replace(/^ | $/g, ''),
    );
  }
  const style = node.getAttribute('style');
  if (style && !/[()'"\\/*]/.test(style)) {
    node.setAttribute(
      'style',
      style.replace(/(^|;)([\t\n\r ]*)([a-z][\w-]*)[\t\n\r ]*:[\t\n\r ]*/gi, '$1$2$3: '),
    );
  }
  if (preserveSpace) {
    normalizeChildWhitespace(node, true);
    return;
  }
  if (node.localName === 'annotation') {
    if (node.getAttribute('encoding') === 'application/x-tex') {
      node.textContent = node.textContent.replace(/[\t\n\r ]+/g, ' ').trim();
    }
    return;
  }
  if (PRESENTATION_TOKEN.has(node.localName)) {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        let text = child.data.replace(/[\t\n\r ]+/g, ' ');
        if (!child.previousSibling) text = text.replace(/^ /, '');
        if (!child.nextSibling) text = text.replace(/ $/, '');
        child.data = text;
      }
    }
    return;
  }
  if (
    node.localName === 'annotation-xml' &&
    [...node.querySelectorAll('*')].some(
      child => ![MATHML_NS, OPENMATH_NS].includes(child.namespaceURI),
    )
  )
    return;
  normalizeChildWhitespace(node, false);
}

function normalizeChildWhitespace(node, preserveSpace) {
  if (!node.childElementCount) return;
  for (const child of [...node.childNodes]) {
    if (
      !preserveSpace &&
      child.nodeType === Node.TEXT_NODE &&
      /^[\t\n\r ]*$/.test(child.nodeValue)
    ) {
      child.remove();
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      normalizeMathMLWhitespace(child, preserveSpace);
    }
  }
}

export function mathMLComparisonKey(math) {
  const doc = math.ownerDocument;
  const walker = doc.createTreeWalker(
    math,
    NodeFilter.SHOW_CDATA_SECTION |
      NodeFilter.SHOW_COMMENT |
      NodeFilter.SHOW_PROCESSING_INSTRUCTION,
  );
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    if (node.nodeType === Node.CDATA_SECTION_NODE) node.replaceWith(doc.createTextNode(node.data));
    else node.remove();
  }
  if (nodes.length) math.normalize();
  normalizeMathMLWhitespace(math);
  for (const element of [math, ...math.querySelectorAll('*')]) {
    const names = element.getAttributeNames();
    if (names.length < 2) continue;
    for (const name of names.sort()) {
      element.setAttributeNodeNS(element.removeAttributeNode(element.getAttributeNode(name)));
    }
  }
  return new XMLSerializer().serializeToString(math);
}
