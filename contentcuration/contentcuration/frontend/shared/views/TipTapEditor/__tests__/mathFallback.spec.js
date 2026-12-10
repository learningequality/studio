import { fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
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

it.each(['click', 'keyboard'])(
  'opens the formula editor from a TeX fallback by %s after its chunk fails',
  async method => {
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
      const fallback = screen.getByRole('button', { name: 'x' });
      if (method === 'click') {
        await fireEvent.click(fallback);
      } else {
        fallback.focus();
        await userEvent.setup().keyboard('{Enter}');
      }
      expect(openEditor).toHaveBeenCalledWith({ pos: 1, latex: 'x' });
      expect(await screen.findByLabelText('Math formula editor')).toBeVisible();
    } finally {
      error.mockRestore();
    }
  },
);

it('copies an editable TeX fallback as formula markup without a button', async () => {
  userEvent.setup();
  const write = jest.spyOn(navigator.clipboard, 'write').mockResolvedValue();
  const clipboardItem = Object.getOwnPropertyDescriptor(window, 'ClipboardItem');
  Object.defineProperty(window, 'ClipboardItem', {
    configurable: true,
    value: function (data) {
      return data;
    },
  });
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  const ready = jest.fn();
  try {
    render(TipTapEditor, {
      props: { mode: 'edit', format: 'html', value: '<p><span data-latex="x"></span></p>' },
      listeners: { ready },
      routes: new VueRouter(),
    });
    const fallback = await screen.findByRole('button', { name: 'x' });
    fallback.classList.remove('math-loading');
    const [editor] = ready.mock.calls[0];
    editor.commands.setNodeSelection(1);
    const range = document.createRange();
    range.selectNode(fallback);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    await fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(write).toHaveBeenCalled());
    const html = await new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(write.mock.calls[0][0][0]['text/html']);
    });
    expect(html).not.toContain('<button');
    expect(html).toContain('data-latex="x"');
  } finally {
    write.mockRestore();
    error.mockRestore();
    if (clipboardItem) Object.defineProperty(window, 'ClipboardItem', clipboardItem);
    else delete window.ClipboardItem;
  }
});
