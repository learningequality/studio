import { render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { nextTick } from 'vue';
import VueRouter from 'vue-router';
import TipTapEditor from '../TipTapEditor/TipTapEditor.vue';
import { stubProseMirrorLayout } from 'shared/utils/testing';

// jsdom defines `ontouchstart`, which would give the editor its touch toolbar.
jest.mock('shared/utils/browserInfo', () => ({ isTouchDevice: false }));

const nextFrame = () => new Promise(requestAnimationFrame);

/**
 * Chromium reports focus leaving an element that is removed while it has it, with nowhere
 * for focus to go; jsdom does not.
 */
function blurOnRemoval(element) {
  const dialog = element.closest('[role="dialog"]');
  new MutationObserver((_, observer) => {
    if (element.isConnected) return;
    observer.disconnect();
    dialog.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
  }).observe(dialog, { childList: true, subtree: true });
}

describe('TipTapEditor — uploading an image', () => {
  stubProseMirrorLayout();

  // jsdom lays nothing out, so every element would read as hidden to the dialog's focus trap.
  let offsetParent;
  beforeAll(() => {
    offsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent');
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
      configurable: true,
      get() {
        return this.style.display === 'none' ? null : this.parentNode;
      },
    });
  });
  afterAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', offsetParent);
  });

  /** Opens the image dialog from the toolbar; `upload` settles the upload it starts. */
  async function openImageDialog(blur) {
    const user = userEvent.setup();
    const ready = jest.fn();
    const upload = {};
    render(TipTapEditor, {
      props: {
        value: '<p>before</p>',
        mode: 'edit',
        format: 'html',
        imageProcessor: {
          ACCEPTED_MIME_TYPES: ['image/png'],
          processFile: () =>
            new Promise((resolve, reject) => Object.assign(upload, { resolve, reject })),
        },
      },
      listeners: { blur, ready },
      routes: new VueRouter(),
    });
    await waitFor(() => expect(ready).toHaveBeenCalled());
    await nextTick();
    ready.mock.calls[0][0].view.dom.focus();
    await user.click(screen.getByRole('button', { name: 'Insert image' }));
    return { user, upload };
  }

  /** Chooses a file with "Select file", which the spinner replaces while it uploads. */
  async function chooseFile() {
    const selectFile = await screen.findByRole('button', { name: 'Select file to upload' });
    selectFile.focus();
    blurOnRemoval(selectFile);
    // The system file picker leaves focus on the button; `user.upload` would move it.
    const input = document.querySelector('.image-upload-modal input[type="file"]');
    const file = new File(['x'], 'photo.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change'));
    await nextFrame();
  }

  it('does not emit blur while a chosen file uploads', async () => {
    const blur = jest.fn();
    const { upload } = await openImageDialog(blur);

    await chooseFile();
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement);
    upload.resolve({ src: 'data:image/png;base64,x', file: null });
    await screen.findByRole('img', { name: 'Image preview' });
    await nextFrame();

    expect(blur).not.toHaveBeenCalled();
  });

  it('keeps focus in the dialog on Shift+Tab while a chosen file uploads', async () => {
    const { user } = await openImageDialog(jest.fn());

    await chooseFile();
    await user.tab({ shift: true });

    expect(screen.getByRole('dialog')).toContainElement(document.activeElement);
  });

  it('puts focus back in the dialog when the upload error closes', async () => {
    const { user, upload } = await openImageDialog(jest.fn());

    await chooseFile();
    const cancel = screen.getByRole('button', { name: 'Cancel loading' });
    cancel.focus();
    upload.reject(new Error('Too large'));
    (await screen.findByRole('button', { name: 'Close' })).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByText('Too large')).not.toBeInTheDocument());

    expect(screen.getByRole('dialog')).toContainElement(document.activeElement);
  });

  it('does not emit blur when the upload fails and the author moves to its error', async () => {
    const blur = jest.fn();
    const { upload } = await openImageDialog(blur);

    await chooseFile();
    upload.reject(new Error('Too large'));
    // The error renders outside the editor.
    (await screen.findByRole('button', { name: 'Close' })).focus();
    await nextFrame();

    expect(blur).not.toHaveBeenCalled();
  });
});
