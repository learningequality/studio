import { render, screen, waitFor, fireEvent, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import VueRouter from 'vue-router';
import QTIEditor from '../index.vue';
import { qtiEditorStrings } from '../qtiEditorStrings';
import { AssessmentItemTypes } from '../constants';
import { VALID_CHOICE_ITEM_DOCUMENT } from '../utils/testingFixtures';
import { stubProseMirrorLayout } from 'shared/utils/testing';

jest.mock('shared/utils/browserInfo', () => ({ isTouchDevice: false }));

stubProseMirrorLayout();

jest.setTimeout(30000);

it('saves the last prompt edit when the author clicks Close', async () => {
  const user = userEvent.setup();
  const item = {
    assessment_id: 'question',
    type: AssessmentItemTypes.QTI,
    raw_data: VALID_CHOICE_ITEM_DOCUMENT,
  };
  const { container, emitted, updateProps } = render(QTIEditor, {
    props: { assessments: [item] },
    routes: new VueRouter(),
  });
  await user.click(screen.getByRole('button', { name: qtiEditorStrings.toolbarLabelEdit$() }));
  const prompt = await waitFor(() => {
    const editor = Array.from(container.querySelectorAll('.ProseMirror')).find(element =>
      element.textContent.includes('Pick one.'),
    );
    expect(editor).toBeDefined();
    return editor;
  });
  await updateProps({ assessments: [{ ...item, type: 'single_selection', raw_data: '' }] });
  prompt.focus();
  await user.keyboard('Updated prompt');
  expect(emitted().update).toBeUndefined();
  await user.click(screen.getByRole('button', { name: qtiEditorStrings.closeBtnLabel$() }));

  const [[updated]] = emitted().update.slice(-1);
  expect(updated[0].raw_data).toContain('Updated prompt');
  expect(updated[0].type).toBe(AssessmentItemTypes.QTI);
});

it('shows a remote prompt when the author closes without editing', async () => {
  const user = userEvent.setup();
  const item = {
    assessment_id: 'question',
    type: AssessmentItemTypes.QTI,
    raw_data: VALID_CHOICE_ITEM_DOCUMENT,
  };
  const { emitted, updateProps } = render(QTIEditor, {
    props: { assessments: [item] },
    routes: new VueRouter(),
  });
  await user.click(screen.getByRole('button', { name: qtiEditorStrings.toolbarLabelEdit$() }));
  const prompt = await screen.findByText('Pick one.');
  prompt.closest('.ProseMirror').focus();
  await updateProps({
    assessments: [{ ...item, raw_data: item.raw_data.replace('Pick one.', 'Remote prompt') }],
  });
  await user.click(screen.getByRole('button', { name: qtiEditorStrings.closeBtnLabel$() }));

  const remotePrompt = await screen.findByText('Remote prompt');
  expect(remotePrompt.closest('[data-assessment-id="question"]')).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: qtiEditorStrings.closeBtnLabel$() }),
  ).not.toBeInTheDocument();
  expect(emitted().update).toBeUndefined();
});

it('recovers focus when the question owning the image upload error is removed', async () => {
  const overlay = document.getElementById('k-overlay') ?? document.createElement('div');
  const createdOverlay = !overlay.isConnected;
  if (createdOverlay) {
    overlay.id = 'k-overlay';
    document.body.appendChild(overlay);
  }
  const assessments = ['a', 'b'].map(assessment_id => ({
    assessment_id,
    type: AssessmentItemTypes.QTI,
    raw_data: VALID_CHOICE_ITEM_DOCUMENT,
  }));
  const user = userEvent.setup();
  const other = render(QTIEditor, {
    props: {
      assessments: assessments.map(item => ({
        ...item,
        assessment_id: 'other-' + item.assessment_id,
      })),
    },
    routes: new VueRouter(),
  });
  const { container, updateProps, unmount } = render(QTIEditor, {
    props: { assessments },
    routes: new VueRouter(),
  });
  try {
    other.container.querySelector('[data-assessment-id="other-a"]').focus();
    await user.click(
      within(container).getAllByRole('button', { name: qtiEditorStrings.toolbarLabelEdit$() })[0],
    );
    await waitFor(() => expect(container.querySelector('.ProseMirror')).not.toBeNull());
    const insert = within(container).getAllByRole('button', { name: /insert image/i })[0];
    insert.focus();
    await user.click(insert);
    const input = await waitFor(() => {
      const field = container.querySelector('.image-upload-modal input[type=file]');
      expect(field).not.toBeNull();
      return field;
    });
    const file = new File(['x'], 'note.txt', { type: 'text/plain' });
    await fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(overlay).toContainElement(document.activeElement));

    await Promise.all([
      other.updateProps({ assessments: [{ ...assessments[1], assessment_id: 'other-b' }] }),
      updateProps({ assessments: [assessments[1]] }),
    ]);

    await waitFor(() => expect(container.querySelector('[data-assessment-id="b"]')).toHaveFocus());
  } finally {
    other.unmount();
    unmount();
    if (createdOverlay) overlay.remove();
  }
});
