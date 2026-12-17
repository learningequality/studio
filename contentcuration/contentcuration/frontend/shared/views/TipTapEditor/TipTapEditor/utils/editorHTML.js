import { DOMParser as SchemaParser } from '@tiptap/pm/model';

export function stripEditorWhitespace(body) {
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const whitespace = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (/^(\n\s\s|\n)$/.test(node.data) && !node.parentElement.closest('pre')) {
      whitespace.push(node);
    }
  }
  whitespace.forEach(node => node.remove());
  return body;
}

export function editorHTMLBody(html) {
  return stripEditorWhitespace(
    new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body,
  );
}

export function contentWithCodeBlockWhitespace(html, getSchema) {
  if (typeof html !== 'string' || !/<pre[\s>]/i.test(html)) return html;
  return SchemaParser.fromSchema(getSchema()).parse(editorHTMLBody(html)).toJSON();
}
