import { render, screen, waitFor } from '@testing-library/vue';
import VueRouter from 'vue-router';
import MathNodeView from '../TipTapEditor/components/math/MathNodeView.vue';

jest.mock('mathlive', () => {
  throw new Error('MathLive unavailable');
});
jest.mock('@tiptap/vue-2', () => ({
  NodeViewWrapper: {
    render(createElement) {
      return createElement('span', this.$slots.default);
    },
  },
}));

it('exposes TeX for Copy when the rendered formula falls back after a load failure', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    render(MathNodeView, {
      props: {
        node: { attrs: { latex: 'x^2' } },
        editor: { emit: jest.fn() },
        getPos: () => 1,
        fallbackText: 'x2',
      },
      routes: new VueRouter(),
    });
    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(screen.getByText('x2')).toHaveAttribute('data-latex', 'x^2');
  } finally {
    error.mockRestore();
  }
});
