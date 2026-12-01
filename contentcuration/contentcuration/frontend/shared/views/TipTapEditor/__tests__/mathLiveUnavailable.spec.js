import { render, screen, waitFor } from '@testing-library/vue';
import VueRouter from 'vue-router';
import TipTapEditor from '../TipTapEditor/TipTapEditor.vue';
import { stubProseMirrorLayout } from 'shared/utils/testing';

// jest.conf.js maps `mathlive` and stylesheets to one module, so this mock is also every CSS
// import; only an awaited `import()` adopts the `then` export and rejects.
jest.mock('mathlive', () => ({
  then: (resolve, reject) => reject(new Error('MathLive unavailable')),
}));
jest.mock('shared/utils/browserInfo', () => ({ isTouchDevice: false }));
stubProseMirrorLayout();

it('shows the stored formula text when MathLive cannot load', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const math =
      '<math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mi>ℝ</mi><annotation encoding="application/x-tex">\\mathbb{R}</annotation></semantics></math>';
    render(TipTapEditor, {
      props: { format: 'html', value: `<p><span data-mathml='${math}'></span></p>` },
      routes: new VueRouter(),
    });
    await waitFor(() =>
      expect(error).toHaveBeenCalledWith(
        'Failed to load MathLive:',
        expect.objectContaining({ message: 'MathLive unavailable' }),
      ),
    );
    expect(screen.getByText('ℝ')).toBeVisible();
  } finally {
    error.mockRestore();
  }
});
