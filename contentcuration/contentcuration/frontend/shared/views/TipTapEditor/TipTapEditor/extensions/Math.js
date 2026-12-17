import { Node, mergeAttributes } from '@tiptap/core';
import { VueNodeViewRenderer } from '@tiptap/vue-2';
import LazyMathNodeView from '../components/math/LazyMathNodeView.vue';
import { mathMLLatex, parseMathML } from '../utils/mathml';

export const Math = Node.create({
  name: 'math',
  priority: 101,
  group: 'inline',
  inline: true,

  addAttributes() {
    return {
      latex: {
        default: null,
        parseHTML: () => null,
        renderHTML: attributes => {
          if (!attributes.latex) {
            return {};
          }
          return { 'data-latex': attributes.latex };
        },
      },
      mathml: {
        default: null,
        parseHTML: () => null,
        renderHTML: ({ mathml }) => (mathml ? { 'data-mathml': mathml } : {}),
      },
    };
  },

  parseHTML() {
    const getAttrs = element => {
      const markup = element.getAttribute('data-mathml');
      const math = parseMathML(markup);
      if (math) return { latex: mathMLLatex(math), mathml: markup };
      const latex = element.getAttribute('data-latex');
      return latex?.trim() ? { latex } : false;
    };
    return [{ tag: 'span:is([data-latex], [data-mathml])', getAttrs }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes)];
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
