import { fireEvent, render, screen, waitFor } from '@testing-library/vue';
import VueRouter from 'vue-router';
import TipTapEditor from '../TipTapEditor/TipTapEditor.vue';
import { stubProseMirrorLayout } from 'shared/utils/testing';

jest.mock('mathlive', () => ({
  validateLatex: () => [],
}));
jest.mock('../TipTapEditor/components/math/MathNodeView.vue', () => {
  throw new Error('MathLive chunk unavailable');
});
jest.mock('shared/utils/browserInfo', () => ({ isTouchDevice: false }));
stubProseMirrorLayout();

it('opens the formula editor from a TeX fallback by click after its chunk fails', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  const ready = jest.fn();
  try {
    render(TipTapEditor, {
      props: { mode: 'edit', format: 'html', value: '<p><span data-latex="x"></span></p>' },
      listeners: { ready },
      routes: new VueRouter(),
    });
    await waitFor(() => expect(error).toHaveBeenCalled());
    await waitFor(() => expect(ready).toHaveBeenCalled());
    const [editor] = ready.mock.calls[0];
    const openEditor = jest.fn();
    editor.on('open-math-editor', openEditor);
    await fireEvent.click(screen.getByText('x'));
    expect(openEditor).toHaveBeenCalledWith({ pos: 1, latex: 'x' });
    expect(await screen.findByLabelText('Math formula editor')).toBeVisible();
  } finally {
    error.mockRestore();
  }
});
