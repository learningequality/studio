import VueRouter from 'vue-router';
import { render } from '@testing-library/vue';
import { assembleItemXml } from '../assembleItem';
import { parseItem } from '../parseItem';
import { buildXmlNode, getContentHTML, parseXML } from '../xml';
import {
  resolveImageSrcs,
  toStoredImageSrcs,
} from '../../../TipTapEditor/TipTapEditor/utils/imageSrc';
import { choiceInteractionDescriptor } from '../../interactions/choice/Descriptor';
import { orderingInteractionDescriptor } from '../../interactions/ordering/Descriptor';
import { matchInteractionDescriptor } from '../../interactions/match/Descriptor';
import { associateInteractionDescriptor } from '../../interactions/associate/Descriptor';
import { useMathHandling } from '../../../TipTapEditor/TipTapEditor/composables/useMathHandling';
import { useEditor } from '../../../TipTapEditor/TipTapEditor/composables/useEditor';
import { transformPastedHTML } from '../../../TipTapEditor/TipTapEditor/utils/pasteTransform';
import { QuestionType } from '../../constants';

const CONTENT = '<p>Solve <span data-latex="x^2"></span> for x</p>';

const INTERACTIONS = [
  {
    name: 'choice',
    descriptor: choiceInteractionDescriptor,
    questionType: QuestionType.SINGLE_SELECT,
    state: {
      prompt: CONTENT,
      choices: [
        { id: 'a', content: CONTENT, correct: true, fixed: false },
        { id: 'b', content: '<p>Other</p>', correct: false, fixed: false },
      ],
      shuffle: false,
      orientation: 'vertical',
      showAnswerCount: true,
    },
    option: state => state.choices[0].content,
  },
  {
    name: 'ordering',
    descriptor: orderingInteractionDescriptor,
    questionType: QuestionType.ORDERING,
    state: {
      prompt: CONTENT,
      items: [
        { id: 'a', content: CONTENT },
        { id: 'b', content: '<p>Other</p>' },
      ],
      orientation: 'vertical',
      shuffle: true,
    },
    option: state => state.items[0].content,
  },
  {
    name: 'match',
    descriptor: matchInteractionDescriptor,
    questionType: QuestionType.MATCH,
    state: {
      prompt: CONTENT,
      rows: [{ id: 'row_a', content: CONTENT, matches: [{ id: 'b', content: '<p>Other</p>' }] }],
      distractors: [],
    },
    option: state => state.rows[0].content,
  },
  {
    name: 'associate',
    descriptor: associateInteractionDescriptor,
    questionType: QuestionType.ASSOCIATE,
    state: {
      prompt: CONTENT,
      pairs: [
        [
          { id: 'a', content: CONTENT },
          { id: 'b', content: '<p>Other</p>' },
        ],
      ],
      distractors: [],
    },
    option: state => state.pairs[0][0].content,
  },
];

const load = (html, options) => {
  const { initializeEditor, editor } = useEditor();
  initializeEditor(html, 'edit', options);
  const loaded = editor.value.getHTML();
  editor.value.destroy();
  return loaded;
};

it.each([
  ['y', 'y'],
  ['', 'x'],
])(
  'prefers explicit TeX when rejecting a pasted carrier with an ID (data-latex=%j)',
  (latex, expected) => {
    const markup =
      '<math xmlns="http://www.w3.org/1998/Math/MathML" xml:id="formula"><semantics><mi>x</mi><annotation encoding="application/x-tex">x</annotation></semantics></math>';
    const content = load(
      transformPastedHTML(`<p><span data-mathml='${markup}' data-latex="${latex}"> </span></p>`),
    );
    const saved = buildXmlNode({ tag: 'prompt', innerHTML: content });
    expect(saved.querySelector('math')).toBeNull();
    expect(saved.querySelector('span').getAttributeNS(null, 'data-latex')).toBe(expected);
  },
);

const buildItem = (interaction, hintContent = CONTENT) => {
  const { bodyXml, responseDeclarations } = interaction.descriptor.buildXML(
    interaction.state,
    interaction.questionType,
  );
  return parseItem(
    assembleItemXml({
      identifier: 'item_1',
      title: 'Question',
      language: 'en',
      bodyXml,
      responseDeclarations,
      hints: [{ id: 'hint_1', content: hintContent }],
    }),
  );
};

describe.each(INTERACTIONS)('a $name item with text after a formula', interaction => {
  let state;

  beforeAll(() => {
    const [parsed] = buildItem(interaction).interactions;
    state = interaction.descriptor.parse(parsed.bodyXml, parsed.responseDeclarations);
  });

  it.each([
    ['prompt', () => state.prompt],
    ['option', () => interaction.option(state)],
  ])('keeps the text in its %s once loaded into the editor', (_, read) => {
    expect(load(read())).toBe(CONTENT);
  });
});

it('keeps the text after a formula in a hint once loaded into the editor', () => {
  const item = buildItem(INTERACTIONS[0]);
  expect(load(item.hints[0].content)).toBe(CONTENT);
});

it.each([
  '<mi>x</mi>',
  '<semantics><mi>x</mi><annotation encoding="application/x-tex">x</annotation></semantics>',
])('round-trips stored MathML through the editor (%s)', children => {
  const body = parseXML(`<prompt><p><math>${children}</math></p></prompt>`).documentElement;
  const html = getContentHTML(body);
  expect(load(html)).toBe(html);
  expect(
    buildXmlNode({ tag: 'prompt', innerHTML: load(html) }).querySelector('math').innerHTML,
  ).toBe(
    parseXML(`<math xmlns="http://www.w3.org/1998/Math/MathML">${children}</math>`).documentElement
      .innerHTML,
  );
});

it('keeps images in stored MathML inert', () => {
  const src = '0123456789abcdef0123456789abcdef.png';
  const body = parseXML(
    `<prompt><p><math><mtext>Formula<img xmlns="http://www.w3.org/1999/xhtml" src="${src}" onerror="throw 1"/></mtext></math></p></prompt>`,
  ).documentElement;
  const html = getContentHTML(body);
  expect(resolveImageSrcs(html)).toBe(html);
  expect(toStoredImageSrcs(html)).toBe(html);
  const { initializeEditor, editor } = useEditor();
  initializeEditor(html);
  const editable = editor.value.view.dom;
  document.body.appendChild(editable);
  let loaded;
  try {
    expect(editable.querySelector('img:not(.ProseMirror-separator)')).toBeNull();
    loaded = editor.value.getHTML();
  } finally {
    editor.value.destroy();
    editable.remove();
  }
  expect(parseXML(loaded, 'text/html').querySelector('img')).toBeNull();
});

it.each([
  ['x', false, true, 'x'],
  ['y', false, false, 'y'],
  ['y', true, false, 'w'],
])('handles saving %s (target replaced: %s)', (latex, replaced, keepsMathML, savedLatex) => {
  const markup =
    '<math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mi>x</mi><annotation encoding="application/x-tex">x</annotation></semantics></math>';
  const prompt = parseXML(`<prompt><p>Solve ${markup} for x</p></prompt>`).documentElement;
  jest.useFakeTimers();
  try {
    let mathEditor;
    let saveMath;
    render(
      {
        render: h => h('div'),
        setup() {
          const { initializeEditor, editor } = useEditor();
          initializeEditor(getContentHTML(prompt), 'edit');
          mathEditor = editor.value;
          ({ handleSaveMath: saveMath } = useMathHandling(editor, undefined, () => null));
          return {};
        },
      },
      { routes: new VueRouter() },
    );
    let pos;
    mathEditor.state.doc.descendants((node, position) => {
      if (node.type.name === 'math') pos = position;
    });
    mathEditor.emit('open-math-editor', { pos, latex: 'x' });
    if (replaced) {
      mathEditor.commands.setContent('<p>Solve <span data-latex="w"></span> for x</p>');
    }
    saveMath(latex);

    const saved = buildXmlNode({ tag: 'prompt', innerHTML: mathEditor.getHTML() });
    if (keepsMathML) {
      expect(saved.querySelector('math').isEqualNode(prompt.querySelector('math'))).toBe(true);
    } else {
      expect(saved.querySelector('math')).toBeNull();
      const placeholder = buildXmlNode({ tag: 'span', attrs: { 'data-latex': savedLatex } });
      expect(saved.querySelector('span').isEqualNode(placeholder)).toBe(true);
    }
    mathEditor.destroy();
  } finally {
    jest.useRealTimers();
  }
});

it('keeps stored MathML in an inline-only editor', () => {
  const body = parseXML(`<answer>A ${storedMath}</answer>`).documentElement;
  expectSavedMath(load(getContentHTML(body), { inlineOnly: true }), body.querySelector('math'));
});

const storedMath = '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>x</mi></math>';

function expectSavedMath(html, expected) {
  const saved = buildXmlNode({ tag: 'content', innerHTML: html }).querySelector('math');
  expect(saved).not.toBeNull();
  expect(saved.isEqualNode(expected)).toBe(true);
}

it('keeps stored MathML in a choice and a hint', () => {
  const choice = INTERACTIONS[0];
  const body = parseXML(`<root><p>${storedMath}</p></root>`).documentElement;
  const html = getContentHTML(body);
  const item = buildItem(
    {
      ...choice,
      state: { ...choice.state, choices: [{ ...choice.state.choices[0], content: html }] },
    },
    html,
  );
  const [parsed] = item.interactions;
  const state = choice.descriptor.parse(parsed.bodyXml, parsed.responseDeclarations);
  expectSavedMath(load(state.choices[0].content), body.querySelector('math'));
  expectSavedMath(load(item.hints[0].content), body.querySelector('math'));
});
