import { Node, mergeAttributes } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import { VueNodeViewRenderer } from '@tiptap/vue-2';
import LazyMathNodeView from '../components/math/LazyMathNodeView.vue';

export function mathmlLatex(math) {
  const latex = math.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
  return latex?.trim() ? latex : null;
}

export const Math = Node.create({
  name: 'math',
  group: 'inline',
  inline: true,

  addOptions() {
    return { schemaHasParagraphs: true };
  },

  addAttributes() {
    return {
      latex: {
        default: null,
        parseHTML: element => element.getAttribute('data-latex'),
        renderHTML: attributes => {
          if (!attributes.latex) {
            return {};
          }
          return { 'data-latex': attributes.latex };
        },
      },
    };
  },

  parseHTML() {
    return [
      { tag: 'span[data-latex]' },
      // ProseMirror joins adjacent inline nodes outside a textblock into one paragraph.
      ...(this.options.schemaHasParagraphs
        ? [
            {
              tag: 'math[display="block"]',
              context: 'doc/|blockquote/|listItem/',
              node: 'paragraph',
              getAttrs: element => (mathmlLatex(element) ? null : false),
              getContent: (element, schema) =>
                Fragment.from(schema.nodes.math.create({ latex: mathmlLatex(element) })),
            },
          ]
        : []),
      {
        tag: 'math',
        getAttrs: element => {
          const latex = mathmlLatex(element);
          return latex ? { latex } : false;
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes)];
  },

  // Safari's `clipboard.write` drops the space after an empty inline element.
  renderClipboardHTML({ attrs: { latex } }, stored) {
    return latex ? [...stored, `\\(${latex}\\)`] : stored;
  },

  addNodeView() {
    return VueNodeViewRenderer(LazyMathNodeView);
  },

  addCommands() {
    return {
      setMath:
        attributes =>
        ({ commands }) => {
          return commands.insertContent({
            type: this.name,
            attrs: attributes,
          });
        },
    };
  },
});
