import { Editor } from '@tiptap/core';
import { DOMParser as SchemaParser, DOMSerializer } from '@tiptap/pm/model';
import { editorExtensions } from '../TipTapEditor/extensions';
import { schemaKeepsAllContent, schemaKeepsContent } from '../TipTapEditor/utils/schemaPass';

const math = `<span data-mathml='<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>x</mi></math>'></span>`;

it.each([false, true])('does not parse ordinary plain text (inlineOnly: %s)', inlineOnly => {
  const parse = jest.spyOn(DOMParser.prototype, 'parseFromString');
  try {
    expect(schemaKeepsContent({ html: 'A plain choice > all others', inlineOnly })).toBe(true);
    expect(parse).not.toHaveBeenCalled();
  } finally {
    parse.mockRestore();
  }
});

it('rejects unsupported span metadata before serializing a passage', () => {
  const serialize = jest.spyOn(DOMSerializer.prototype, 'serializeFragment');
  try {
    expect(schemaKeepsContent({ html: '<p><span lang="fr">Bonjour</span></p>' })).toBe(false);
    expect(serialize).not.toHaveBeenCalled();
  } finally {
    serialize.mockRestore();
  }
});

it('uses one HTML parse for a preflighted block field', () => {
  const parse = jest.spyOn(DOMParser.prototype, 'parseFromString');
  try {
    expect(schemaKeepsContent({ html: '<p>Pick <strong>one</strong>.</p>' })).toBe(true);
    expect(parse.mock.calls.filter(([, type]) => type === 'text/html')).toHaveLength(1);
  } finally {
    parse.mockRestore();
  }
});

it.each(['\n', '\n  ', '\n    ', '&#10;', '\r\n'])(
  'parses a newline-only text node like setContent (%j)',
  whitespace => {
    const editor = new Editor({ extensions: editorExtensions(), content: '<p></p>' });
    const parse = jest.spyOn(SchemaParser.prototype, 'parse');
    const html = `<p><strong>Pick</strong>${whitespace}<em>one</em>.</p>`;
    try {
      schemaKeepsContent({ html });
      const checked = parse.mock.results[0].value.toJSON();
      editor.commands.setContent(html);
      expect(checked).toEqual(editor.getJSON());
    } finally {
      parse.mockRestore();
      editor.destroy();
    }
  },
);

it('does not parse later fields after the first field loses content', () => {
  const parse = jest.spyOn(DOMParser.prototype, 'parseFromString');
  try {
    expect(
      schemaKeepsAllContent([
        { html: '<p class="custom">First</p>' },
        { html: '<img src="picture.png" alt="Picture">' },
      ]),
    ).toBe(false);
    expect(parse.mock.calls.map(([html]) => html)).toEqual(['<p class="custom">First</p>']);
  } finally {
    parse.mockRestore();
  }
});

it.each([
  'Text without a wrapper',
  '<div>Converted text entry</div>',
  '<div><p>Image in its own block</p><img src="image.png" alt="Figure"></div>',
  '<p>Pick <strong>one</strong>.</p>',
  '<p style="text-align: center">Centered</p>',
  '<p>First</p>\n<p>Second</p>',
  '<p><em><strong>Read me</strong></em></p>',
  '<p><strong>bold</strong><strong>again</strong></p>',
  '<p>Pick<br/>\none.</p>',
  '<pre>alpha    beta</pre>',
  '<pre><code>Output: answer.</code></pre>',
  '<p>Run <code> a  b </code>.</p>',
  '<pre><code>\n</code></pre>',
  `<p>${math} ${math}</p>`,
  '<p><span style="text-decoration: underline"><strong>Word</strong></span></p>',
  '<p><span style="text-decoration: underline">a</span><span style="text-decoration: underline">b</span></p>',
  '<ul><li>first<br/>second</li></ul>',
  '<blockquote>first<br/>second</blockquote>',
  'One<hr/>Two',
  '<blockquote>One<hr/>Two</blockquote>',
  '<ul><li>One<hr/>Two</li></ul>',
  '<ol type="1"><li>First</li><li>Second</li></ol>',
  '<ol style="list-style-type: lower-roman" start="02"><li>First</li></ol>',
  '<span style="text-decoration: underline solid">Pick</span>',
  'Prelude<p>Pick<br/>one.</p>',
  '<blockquote>Prelude<p>Pick<br/>one.</p></blockquote>',
  '<ul><li>Prelude<p>Pick<br/>one.</p></li></ul>',
  '<p><span style="text-decoration: underline line-through">Pick</span></p>',
  '<p><span>Pick</span></p>',
  `<ul><li><span data-mathml='<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>x</mi></math>'></span></li></ul>`,
])('allows the block schema to add wrappers to %s', html => {
  expect(schemaKeepsContent({ html })).toBe(true);
});

it.each([
  '<b>Bold stored under a different element</b>',
  '<div lang="fr">A wrapper with metadata</div>',
  '<p><span lang="fr" dir="rtl">a</span><span>b</span></p>',
  '<p><audio src="audio.mp3"></audio></p>',
  '<span style="text-decoration: underline dotted">Pick</span>',
  '<span style="text-decoration: underline red">Pick</span>',
  '<span style="text-decoration: underline !important">Pick</span>',
  '<ol style="list-style-type: square"><li>First</li></ol>',
  '<p><strong>Pick</strong>\n<em>one</em>.</p>',
  `<p>${math}\n${math}</p>`,
  '<pre>Output: <code>answer</code>.</pre>',
  '<p><span lang="fr" style="text-decoration: underline">Word</span></p>',
  '<p><sub><sup>x</sup></sub></p>',
  '<table><tr><td>A</td><td>B</td></tr></table>',
  '<p>Before <img src="0123456789abcdef0123456789abcdef.png" alt="a"> after.</p>',
  '<div>Follow this arrow: <img src="image.png" alt="Figure"></div>',
  '<div><span><img src="image.png" alt="Figure"></span> Follow this arrow.</div>',
])('detects markup lost by the block schema: %s', html => {
  expect(schemaKeepsContent({ html })).toBe(false);
});

it('checks inline fields against the inline schema rather than the block schema', () => {
  const html = '<img src="picture.png" alt="Picture">';
  expect(schemaKeepsContent({ html })).toBe(true);
  expect(schemaKeepsContent({ html, inlineOnly: true })).toBe(false);
  expect(schemaKeepsContent({ html: '<strong>Answer</strong>', inlineOnly: true })).toBe(true);
});
