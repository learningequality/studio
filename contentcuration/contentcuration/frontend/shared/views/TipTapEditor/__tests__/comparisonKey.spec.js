import { useEditor } from '../TipTapEditor/composables/useEditor';
import { richTextComparisonKey } from '../TipTapEditor/utils/comparisonKey';

describe('richTextComparisonKey', () => {
  it('parses each malformed MathML carrier only once', () => {
    expect(richTextComparisonKey('<span data-mathml="&lt;math"></span>')).toBe('');
    const parse = jest.spyOn(DOMParser.prototype, 'parseFromString');
    try {
      const withFallback = richTextComparisonKey(
        'A<span data-mathml="&lt;math" data-latex="x"></span>B',
      );
      expect(withFallback).toBe(richTextComparisonKey('A<span data-latex="x"></span>B'));
      expect(withFallback).not.toBe(richTextComparisonKey('AB'));
      expect(withFallback).not.toBe(richTextComparisonKey('<span data-latex="x"></span>'));
      expect(parse.mock.calls.filter(([, type]) => type === 'text/xml')).toHaveLength(1);
    } finally {
      parse.mockRestore();
    }
  });

  const carrier = content =>
    `<span data-mathml='<math xmlns="http://www.w3.org/1998/Math/MathML">${content}</math>'></span>`;

  it('compares stored MathML independently of attribute order', () => {
    expect(richTextComparisonKey(carrier('<mi class="coef" mathvariant="bold">x</mi>'))).toBe(
      richTextComparisonKey(carrier('<mi mathvariant="bold" class="coef">x</mi>')),
    );
  });

  it('distinguishes stored presentation from matching fallback LaTeX', () => {
    const formula = presentation =>
      carrier(
        `<semantics>${presentation}<annotation encoding="application/x-tex">x</annotation></semantics>`,
      ).replace('<span ', '<span data-latex="x" ');
    expect(richTextComparisonKey(formula('<mi id="first">x</mi>'))).not.toBe(
      richTextComparisonKey(formula('<mi id="second" mathvariant="bold">x</mi>')),
    );
  });

  it('compares class tokens without their separating whitespace', () => {
    expect(richTextComparisonKey(carrier('<mi class="coef variable">x</mi>'))).toBe(
      richTextComparisonKey(carrier('<mi class="coef  variable">x</mi>')),
    );
  });

  it.each([
    [
      '<menclose notation="box circle"><mi>x</mi></menclose>',
      '<menclose notation="box  circle"><mi>x</mi></menclose>',
    ],
    ['<mi style="color: red">x</mi>', '<mi style="color:    red">x</mi>'],
    [
      '<semantics><mi>x</mi><annotation-xml encoding="OpenMath"><OMOBJ xmlns="http://www.openmath.org/OpenMath"><OMV name="x"/></OMOBJ></annotation-xml></semantics>',
      '<semantics><mi>x</mi><annotation-xml encoding="OpenMath"><OMOBJ xmlns="http://www.openmath.org/OpenMath">\n  <OMV name="x"/>\n</OMOBJ></annotation-xml></semantics>',
    ],
  ])('ignores formatting differences within stored MathML (%#)', (first, second) => {
    expect(richTextComparisonKey(carrier(first))).toBe(richTextComparisonKey(carrier(second)));
  });

  it('compares inert MathML even when it cannot be edited', () => {
    const first = richTextComparisonKey(carrier('<mi id="formula-x">x</mi>'));
    expect(first).not.toBe('[]');
    expect(first).not.toBe(richTextComparisonKey(carrier('<mi id="formula-y">y</mi>')));
  });

  it('ignores runs of whitespace in TeX annotations', () => {
    const formula = latex =>
      carrier(
        `<semantics><mi>x</mi><annotation encoding="application/x-tex">${latex}</annotation></semantics>`,
      );
    expect(richTextComparisonKey(formula('x + y'))).toBe(
      richTextComparisonKey(formula('x    + y')),
    );
  });
  it('ignores MathML comments and processing instructions', () => {
    const carrier = content =>
      `<span data-mathml='<math xmlns="http://www.w3.org/1998/Math/MathML"><mtext>${content}</mtext></math>'></span>`;
    expect(richTextComparisonKey(carrier('x<!-- note --><?note keep?>y'))).toBe(
      richTextComparisonKey(carrier('xy')),
    );
  });
  it('compares MathML carriers independently of inter-element indentation', () => {
    const carrier = content =>
      `<span data-mathml='<math xmlns="http://www.w3.org/1998/Math/MathML">${content}</math>'></span>`;
    expect(richTextComparisonKey(carrier('<mrow><mi>x</mi><mo>+</mo><mn>1</mn></mrow>'))).toBe(
      richTextComparisonKey(carrier('<mrow>\n  <mi>x</mi>\n  <mo>+</mo>\n  <mn>1</mn>\n</mrow>')),
    );
  });
  it.each(['', null, '<p></p>', '<p>&nbsp;</p>', '<p><span></span></p>'])(
    'is empty for %s, which holds no rich text content',
    blank => {
      expect(richTextComparisonKey(blank)).toBe('');
    },
  );

  it.each([
    ['bold', '<p>x<strong>2</strong></p>'],
    ['italic', '<p>x<em>2</em></p>'],
    ['underline', '<p>x<span style="text-decoration: underline">2</span></p>'],
    ['strikethrough', '<p>x<span style="text-decoration: line-through">2</span></p>'],
  ])('reads %s as the same text', (_, marked) => {
    expect(richTextComparisonKey(marked)).toBe(richTextComparisonKey('<p>x2</p>'));
  });

  it('keeps superscript, subscript and plain text apart', () => {
    const keys = ['<p>x<sup>2</sup></p>', '<p>x<sub>2</sub></p>', '<p>x2</p>'].map(
      richTextComparisonKey,
    );
    expect(new Set(keys).size).toBe(3);
  });

  it.each([
    ['formula', '<span data-latex="x^2"></span>', '<span data-latex="y^2"></span>'],
    ['SVG', '<svg><circle r="1"/></svg>', '<svg><rect width="2"/></svg>'],
    ['MathML', '<math><mi>x</mi></math>', '<math><mi>y</mi></math>'],
  ])('keeps two different %s apart', (_, first, second) => {
    expect(richTextComparisonKey(`<p>${first}</p>`)).not.toBe(
      richTextComparisonKey(`<p>${second}</p>`),
    );
    expect(richTextComparisonKey(`<p>a ${first}</p>`)).not.toBe(
      richTextComparisonKey(`<p>a ${second}</p>`),
    );
  });

  it('reads the same SVG laid out differently as one', () => {
    expect(richTextComparisonKey('<p><svg><circle r="1"/></svg></p>')).toBe(
      richTextComparisonKey('<p>\n  <svg>\n    <circle r="1"/>\n  </svg>\n</p>'),
    );
  });

  it.each([
    ['formula', '<span data-latex="x^2"></span>'],
    ['MathML', '<math><mn>5</mn></math>'],
    ['SVG', '<svg><circle r="1"/></svg>'],
  ])('keeps the same text and %s apart when it moves', (_, media) => {
    expect(richTextComparisonKey(`<p>${media} cm</p>`)).not.toBe(
      richTextComparisonKey(`<p>cm ${media}</p>`),
    );
    expect(richTextComparisonKey(`<p>a${media}b</p>`)).not.toBe(
      richTextComparisonKey(`<p>ab${media}</p>`),
    );
  });

  it('keeps a formula apart from its LaTeX typed as text', () => {
    expect(richTextComparisonKey('<p>a <span data-latex="x^2"></span></p>')).not.toBe(
      richTextComparisonKey('<p>a x^2</p>'),
    );
  });

  it('keeps a formula apart from its key typed as text', () => {
    const key = richTextComparisonKey('<p>a <span data-latex="x^2"></span></p>');
    expect(richTextComparisonKey(`<p>${key}</p>`)).not.toBe(key);
  });

  describe.each([
    ['beside text', 'see '],
    ['alone', ''],
  ])('an image %s', (_, text) => {
    const key = image => richTextComparisonKey(`<p>${text}${image}</p>`);

    it.each([
      ['source', '<img src="a.png"/>', '<img src="b.png"/>'],
      ['alt text', '<img src="a.png" alt="a cat"/>', '<img src="a.png" alt="a dog"/>'],
    ])('is kept apart when its %s differs', (_, first, second) => {
      expect(key(first)).not.toBe(key(second));
    });

    it('reads attribute order as the same image', () => {
      expect(key('<img alt="a cat" src="a.png">')).toBe(key('<img src="a.png" alt="a cat">'));
    });

    it('reads the same image at another size as the same image', () => {
      expect(key('<img src="a.png" width="100" height="50"/>')).toBe(key('<img src="a.png"/>'));
    });

    it.each([
      ['title', '<img src="a.png" title="t"/>'],
      ['alignment', '<img src="a.png" data-text-align="center"/>'],
      ['alignment style', '<img src="a.png" style="text-align: center"/>'],
      ['class', '<img src="a.png" class="wide"/>'],
      ['size style', '<img src="a.png" style="width: 50%"/>'],
      ['saved upload', '<img src="a.png" permanentsrc="https://storage/a.png"/>'],
    ])('with a %s it does not show reads as the same image', (_, other) => {
      expect(key(other)).toBe(key('<img src="a.png"/>'));
    });
  });

  it.each([
    ['formula', '<span data-latex="a"></span>', '<span data-latex="b"></span>'],
    ['image', '<img src="a.png"/>', '<img src="b.png"/>'],
    ['MathML', '<math><mi>a</mi></math>', '<math><mi>b</mi></math>'],
  ])('keeps the same code apart when its %s differs', (_, first, second) => {
    expect(richTextComparisonKey(`<pre><code>x ${first}</code></pre>`)).not.toBe(
      richTextComparisonKey(`<pre><code>x ${second}</code></pre>`),
    );
  });

  it('keeps the indentation of a code block', () => {
    expect(richTextComparisonKey('<pre><code>if x:\n    return 1</code></pre>')).not.toBe(
      richTextComparisonKey('<pre><code>if x:\n  return 1</code></pre>'),
    );
  });

  it.each([
    ['a line break', '<p>a<br>b</p>'],
    ['list items', '<ul><li>a</li><li>b</li></ul>'],
    ['empty paragraphs between', '<p>a</p><p></p><p>&nbsp;</p><p>b</p>'],
  ])('reads text split over %s as the same as over paragraphs', (_, split) => {
    expect(richTextComparisonKey(split)).toBe(richTextComparisonKey('<p>a</p><p>b</p>'));
  });

  it.each([
    ['on one line', '<p>123</p>'],
    ['split elsewhere', '<p>1</p><p>23</p>'],
    ['split elsewhere by a line break', '<p>1<br>23</p>'],
  ])('keeps text split over lines apart from the same text %s', (_, other) => {
    expect(richTextComparisonKey('<p>12</p><p>3</p>')).not.toBe(richTextComparisonKey(other));
  });

  it('reads text in a code block as the same text in a paragraph', () => {
    expect(richTextComparisonKey('<pre><code>ab</code></pre>')).toBe(
      richTextComparisonKey('<p>ab</p>'),
    );
  });

  it.each([
    ['a trailing', '<p>Paris&nbsp;</p>'],
    ['a leading', '<p>&nbsp;Paris</p>'],
    ['an empty paragraph of', '<p>Paris</p><p>&nbsp;</p>'],
    ['a line-break-ended', '<p>Paris&nbsp;<br>&nbsp;</p>'],
  ])('drops %s non-breaking space', (_, padded) => {
    expect(richTextComparisonKey(padded)).toBe(richTextComparisonKey('<p>Paris</p>'));
  });

  it.each([
    ['<p>a</p><img src="x.png">', '<p>a</p><p></p><img src="x.png">'],
    ['<p>a <img src="x.png"></p>', '<p>a</p><img src="x.png">'],
  ])('reads an image after text the same however the line ends in %j', (first, second) => {
    expect(richTextComparisonKey(first)).toBe(richTextComparisonKey(second));
  });

  it.each([
    ['<p>Paris&nbsp;</p><p><img src="a.png"/></p>', '<p>Paris</p><p><img src="a.png"/></p>'],
    [
      '<p><span data-latex="x"></span>&nbsp;</p><p>a</p>',
      '<p><span data-latex="x"></span></p><p>a</p>',
    ],
  ])('drops a non-breaking space at the end of a line in %j', (padded, plain) => {
    expect(richTextComparisonKey(padded)).toBe(richTextComparisonKey(plain));
  });

  it('keeps a non-breaking space inside text apart from a space', () => {
    expect(richTextComparisonKey('<p>a&nbsp;b</p>')).not.toBe(richTextComparisonKey('<p>a b</p>'));
  });

  it('reads an entity in plain text as the character it stands for', () => {
    expect(richTextComparisonKey('Salt &amp; pepper')).toBe(
      richTextComparisonKey('<p>Salt &amp; pepper</p>'),
    );
  });

  describe('after TipTap rewraps it', () => {
    let editors = [];

    const rewrap = (html, edit = () => {}) => {
      const { initializeEditor, editor } = useEditor();
      initializeEditor(html);
      editors.push(editor.value);
      edit(editor.value);
      return editor.value.getHTML();
    };

    afterEach(() => {
      editors.forEach(editor => editor.destroy());
      editors = [];
    });

    it.each([
      '<p>see <img src="a.png"/> here</p>',
      '<p>\n  <img src="a.png"/>\n  caption\n</p>',
      '<p>see <img alt="a cat" src="H.png" /></p>',
      '<p>Solve\n  <span data-latex="x^2"></span>\n  for x</p>',
      '<p>a</p>\n<p><span data-latex="x"></span></p>',
      '<p>a</p>\n<p>\n  <span data-latex="x"></span>\n</p>',
      '<p>see <img src="a.png" title="t"/></p>',
      '<img src="a.png"/>',
      '<p><img alt="a cat" src="a.png"/></p>',
      '<p><img src="a.png" title="t"/></p>',
      '<pre><code>if x:\n    return 1</code></pre>',
      '<p>a<br>b</p>',
      '<p>a <br>\n  b</p>',
    ])('%j keys the same', stored => {
      expect(richTextComparisonKey(rewrap(stored))).toBe(richTextComparisonKey(stored));
    });

    it('keys an image sized when it loads the same as unsized', () => {
      const stored = '<p>see <img src="a.png"/></p>';
      // As ImageNodeView does once the image loads.
      const resizeImages = editor =>
        editor.state.doc.descendants((node, pos) => {
          if (node.type.name === 'image') {
            editor.view.dispatch(
              editor.state.tr.setNodeMarkup(pos, null, { ...node.attrs, width: 300, height: 200 }),
            );
          }
        });
      expect(richTextComparisonKey(rewrap(stored, resizeImages))).toBe(
        richTextComparisonKey(stored),
      );
    });
  });

  it('keeps the spaces around a formula', () => {
    expect(richTextComparisonKey('<p>a <span data-latex="x"></span> b</p>')).not.toBe(
      richTextComparisonKey('<p>a<span data-latex="x"></span>b</p>'),
    );
  });

  it('keys MathML text and CDATA with the same content alike', () => {
    const formula = text =>
      `<span data-mathml='<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>${text}</mi></math>'></span>`;
    expect(richTextComparisonKey(formula('<![CDATA[x]]>'))).toBe(
      richTextComparisonKey(formula('x')),
    );
  });

  it('normalizes XML whitespace in MathML presentation tokens but not nonbreaking spaces', () => {
    const key = text =>
      richTextComparisonKey(
        `<span data-mathml='<math xmlns="http://www.w3.org/1998/Math/MathML"><mtext>${text}</mtext></math>'></span>`,
      );
    expect(key('Theorem  1')).toBe(key('Theorem 1'));
    expect(key('Theorem\u00a01')).not.toBe(key('Theorem 1'));
  });

  it('ignores formatting indentation in a MathML annotation payload', () => {
    const key = indent =>
      richTextComparisonKey(
        `<span data-mathml='<math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mi>x</mi><annotation-xml encoding="application/mathml-presentation+xml">${indent}<mrow>${indent}<mi>x</mi>${indent}</mrow>${indent}</annotation-xml></semantics></math>'></span>`,
      );
    expect(key('\n  ')).toBe(key(''));
  });

  it.each([
    ['in text', '<p>a  b</p>', '<p>a b</p>'],
    [
      'beside a formula',
      '<p>a  <span data-latex="x"></span></p>',
      '<p>a <span data-latex="x"></span></p>',
    ],
  ])('collapses runs of whitespace %s', (_, run, single) => {
    expect(richTextComparisonKey(run)).toBe(richTextComparisonKey(single));
  });
});

it('distinguishes stored MathML formulas without LaTeX', () => {
  const key = value =>
    richTextComparisonKey(
      `<span data-mathml='&lt;math xmlns="http://www.w3.org/1998/Math/MathML">&lt;mi>${value}&lt;/mi>&lt;/math>'></span>`,
    );
  expect(key('x')).not.toBe(key('y'));
});
