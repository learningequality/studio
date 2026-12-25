import { render, screen, waitFor } from '@testing-library/vue';
import VueRouter from 'vue-router';
import TipTapEditor from '../TipTapEditor/TipTapEditor.vue';
import { stubProseMirrorLayout } from 'shared/utils/testing';

const mockMathLiveImported = jest.fn();
jest.mock('../TipTapEditor/components/math/MathNodeView.vue', () => {
  mockMathLiveImported();
  return { render: h => h('span', 'rendered formula') };
});
jest.mock('mathlive', () => ({ validateLatex: () => [] }));
jest.mock('shared/utils/browserInfo', () => ({ isTouchDevice: false }));
stubProseMirrorLayout();

it('loads MathLive only once a formula has TeX', async () => {
  const ready = jest.fn();
  const math =
    '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>x</mi><mo>+</mo><mn>1</mn></math>';
  render(TipTapEditor, {
    props: { mode: 'edit', format: 'html', value: `<p><span data-mathml='${math}'></span></p>` },
    listeners: { ready },
    routes: new VueRouter(),
  });
  expect(await screen.findByText('x+1')).toBeVisible();
  await waitFor(() => expect(ready).toHaveBeenCalled());
  expect(mockMathLiveImported).not.toHaveBeenCalled();

  const [[editor]] = ready.mock.calls;
  editor.view.dispatch(editor.state.tr.setNodeMarkup(1, null, { latex: 'y' }));
  expect(await screen.findByText('rendered formula')).toBeVisible();
  expect(mockMathLiveImported).toHaveBeenCalledTimes(1);
});
