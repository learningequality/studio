import { render, screen } from '@testing-library/vue';
import { nextTick, ref } from 'vue';
import VueRouter from 'vue-router';
import LazyMathNodeView from '../TipTapEditor/components/math/LazyMathNodeView.vue';

jest.mock('../TipTapEditor/components/math/MathNodeView.vue', () => ({
  render(createElement) {
    return createElement('span', 'Rendered formula');
  },
}));

it.each(['blur', 'view mode'])(
  'keeps focus on the formula edit trigger until %s after its renderer loads',
  async exit => {
    const editorMode = ref('edit');
    render(LazyMathNodeView, {
      routes: new VueRouter(),
      provide: {
        editorMode,
        onDragStart: jest.fn(),
        decorationClasses: ref(''),
      },
      props: {
        node: { attrs: { latex: 'x' } },
        editor: { emit: jest.fn() },
        getPos: () => 1,
      },
    });
    const fallback = screen.getByRole('button', { name: 'x' });
    fallback.focus();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(fallback).toHaveFocus();

    if (exit === 'blur') fallback.blur();
    else editorMode.value = 'view';
    await nextTick();
    expect(screen.getByText('Rendered formula')).toBeVisible();
  },
);
