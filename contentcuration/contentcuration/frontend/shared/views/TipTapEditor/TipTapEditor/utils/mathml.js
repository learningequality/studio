export const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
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
  for (const element of [math, ...math.querySelectorAll('*')]) {
    const names = element.getAttributeNames();
    if (names.length < 2) continue;
    for (const name of names.sort()) {
      element.setAttributeNodeNS(element.removeAttributeNode(element.getAttributeNode(name)));
    }
  }
  return new XMLSerializer()
    .serializeToString(math)
    .replace(/[\t\n\r ]+/g, ' ')
    .replace(/> </g, '><');
}
