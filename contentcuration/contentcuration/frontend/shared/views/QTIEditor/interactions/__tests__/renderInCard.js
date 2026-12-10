import { ref } from 'vue';
import { provideErrorReveal } from '../../composables/useErrorReveal';
import { renderFocused } from './renderFocused';

/** Stands in for closing the card, which reveals every error. */
export const CLOSE_CARD = 'Close card';

function renderInCard(Editor, options, { isNew }) {
  const Card = {
    setup(props) {
      const isOpen = ref(true);
      provideErrorReveal({
        isNew,
        isOpen: () => isOpen.value,
        questionType: () => props.questionType,
        bodyXml: () => props.interaction?.bodyXml,
        responseDeclarations: () => props.interaction?.responseDeclarations,
      });
      return { close: () => (isOpen.value = false) };
    },
    methods: {
      focus() {
        return this.$refs.editor.focus();
      },
    },
    props: Object.keys(Editor.props),
    render(h) {
      return h('div', [
        h(Editor, { ref: 'editor', props: this.$props, on: this.$listeners }),
        h('button', { on: { click: this.close } }, CLOSE_CARD),
      ]);
    },
  };
  return renderFocused(Card, options);
}

/**
 * Renders an editor, focused, in the card of a question created in this session: every message
 * waits until its part is left or `CLOSE_CARD` is pressed.
 *
 * @param {object} Editor - The editor component
 * @param {object} options - As for `render`, with the editor's props in `props`
 */
export function renderNewQuestion(Editor, options) {
  return renderInCard(Editor, options, { isNew: true });
}

/**
 * Renders an editor, focused, in the card of an existing question: only the messages of parts the
 * author adds wait.
 *
 * @param {object} Editor - The editor component
 * @param {object} options - As for `render`, with the editor's props in `props`
 */
export function renderExistingQuestion(Editor, options) {
  return renderInCard(Editor, options, { isNew: false });
}
