import { fireEvent, render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { nextTick } from 'vue';
import VueRouter from 'vue-router';
import TipTapEditor from '../TipTapEditor/TipTapEditor.vue';
import { stubProseMirrorLayout } from 'shared/utils/testing';

jest.mock('mathlive', () => ({ validateLatex: () => [] }));
jest.mock('shared/utils/browserInfo', () => ({ isTouchDevice: false }));
stubProseMirrorLayout();

const savedImage = html => {
  const container = document.createElement('div');
  container.innerHTML = html;
  return container.querySelector('img');
};

const expectImageSize = (image, width, height) => {
  for (const [axis, value] of Object.entries({ width, height })) {
    if (value === null) expect(image).not.toHaveAttribute(axis);
    else expect(image).toHaveAttribute(axis, value);
  }
};

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it.each(['loaded', 'not loaded'])(
  'sets image dimensions at insertion when the preview is %s',
  async previewState => {
    const ready = jest.fn();
    const update = jest.fn();
    const { container } = render(TipTapEditor, {
      props: {
        mode: 'edit',
        format: 'html',
        value: '<p>Question</p>',
        imageProcessor: {
          ACCEPTED_MIME_TYPES: ['image/png'],
          processFile: async file => ({ src: 'picture.png', file }),
        },
      },
      listeners: { ready, update },
      routes: new VueRouter(),
    });
    await waitFor(() => expect(ready).toHaveBeenCalled());
    const [[editor]] = ready.mock.calls;
    Object.defineProperty(container.querySelector('.editor-container'), 'offsetWidth', {
      value: 348,
    });
    Object.defineProperty(editor.view.dom, 'clientWidth', { value: 300 });
    await fireEvent.click(await screen.findByRole('button', { name: 'Insert image' }));
    const file = new File([''], 'picture.png', { type: 'image/png' });
    await userEvent.setup().upload(container.querySelector('input[type="file"]'), file);
    const preview = await screen.findByRole('img', { name: 'Image preview' });
    const dimensions = { naturalWidth: { value: 1200 }, naturalHeight: { value: 600 } };
    if (previewState === 'loaded') {
      Object.defineProperties(preview, dimensions);
    }
    await fireEvent.update(screen.getByRole('textbox', { name: 'Alt text (Optional)' }), 'Diagram');
    const dialog = screen.getByRole('dialog');
    await fireEvent.click(dialog.querySelector('.insert-button'));
    expect(dialog).not.toBeInTheDocument();
    const image = await screen.findByRole('img', { name: 'Diagram' });
    if (previewState !== 'loaded') {
      Object.defineProperties(image, dimensions);
      await new Promise(resolve => setTimeout(resolve, 600));
      await fireEvent.load(image);
      expect(screen.getByRole('slider', { name: 'Resize image' })).toHaveAttribute(
        'aria-valuenow',
        '300',
      );
    }
    await fireEvent.click(screen.getByRole('button', { name: 'Minimize Toolbar' }));
    const size = previewState === 'loaded' ? ['300', '150'] : [null, null];
    expectImageSize(savedImage(update.mock.lastCall[0]), ...size);

    expect(editor.commands.undo()).toBe(true);
    await nextTick();
    expect(screen.queryByRole('img', { name: 'Diagram' })).not.toBeInTheDocument();
    expect(editor.can().redo()).toBe(true);
  },
);

it.each(['keyboard resize', 'drag'])('cancels a pending %s on Undo', async pendingResize => {
  const ready = jest.fn();
  render(TipTapEditor, {
    props: {
      mode: 'edit',
      format: 'html',
      value: '<img src="picture.png" alt="Diagram" width="300">',
    },
    listeners: { ready },
    routes: new VueRouter(),
  });
  const resize = await screen.findByRole('slider', { name: 'Resize image' });
  const image = screen.getByRole('img', { name: 'Diagram' });
  Object.defineProperties(image, {
    naturalWidth: { value: 300 },
    naturalHeight: { value: 150 },
  });
  await fireEvent.load(image);
  const [[editor]] = ready.mock.calls;
  jest.useFakeTimers();
  try {
    await fireEvent.keyDown(resize, { key: 'ArrowRight' });
    jest.advanceTimersByTime(600);
    await nextTick();
    expect(editor.getHTML()).toContain('width="310" height="155"');

    if (pendingResize === 'drag') {
      await fireEvent.mouseDown(resize, { clientX: 300 });
      await fireEvent.mouseMove(document, { clientX: 340 });
    } else {
      await fireEvent.keyDown(resize, { key: 'ArrowRight' });
    }
    jest.advanceTimersByTime(50);
    await nextTick();
    expect(resize).toHaveAttribute('aria-valuenow', pendingResize === 'drag' ? '350' : '320');

    expect(editor.commands.undo()).toBe(true);
    await nextTick();
    if (pendingResize === 'drag') await fireEvent.mouseUp(document, { clientX: 340 });
    jest.advanceTimersByTime(700);
    await nextTick();
    expectImageSize(savedImage(editor.getHTML()), '300', null);
    expect(editor.can().redo()).toBe(true);
    expect(resize).toHaveAttribute('aria-valuenow', '300');
  } finally {
    jest.useRealTimers();
  }
});

it.each([
  ['', ['300', '150']],
  [' width="120"', ['120', '60']],
  [' height="70"', ['140', '70']],
  [' width="100%"', ['100%', null]],
  [' height="100%"', [null, '100%']],
  [' width="200" height="200"', ['200', '100']],
  [' width="200" height="3"', ['200', '1'], [1600, 2]],
  [' width="100%" height="200"', ['100%', '200']],
  ['', ['300', '1'], [1600, 2]],
  [' width="120"', ['120', '1'], [1600, 2]],
  [' height="120"', ['1', '120'], [2, 1600]],
])(
  'saves fitted dimensions when explicitly replacing an image with %j',
  async (dims, size, [naturalWidth, naturalHeight] = [1200, 600]) => {
    const ready = jest.fn();
    const update = jest.fn();
    const { container } = render(TipTapEditor, {
      props: {
        mode: 'edit',
        format: 'html',
        value: `<img src="original.png" alt="Diagram"${dims}><p>Question</p>`,
        imageProcessor: {
          ACCEPTED_MIME_TYPES: ['image/png'],
          processFile: async file => ({ src: 'replacement.png', file }),
        },
      },
      listeners: { ready, update },
      routes: new VueRouter(),
    });
    await waitFor(() => expect(ready).toHaveBeenCalled());
    const [[editor]] = ready.mock.calls;
    Object.defineProperty(editor.view.dom, 'clientWidth', { value: 300 });
    editor.commands.focus('end');
    await fireEvent.click(await screen.findByRole('button', { name: 'Edit image' }));
    const file = new File([''], 'replacement.png', { type: 'image/png' });
    await userEvent.setup().upload(container.querySelector('input[type="file"]'), file);
    const preview = await waitFor(() => {
      const image = screen.getByRole('img', { name: 'Image preview' });
      expect(image).toHaveAttribute('src', 'replacement.png');
      return image;
    });
    Object.defineProperties(preview, {
      naturalWidth: { value: naturalWidth },
      naturalHeight: { value: naturalHeight },
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const image = await screen.findByRole('img', { name: 'Diagram' });
    expect(image).toHaveAttribute('src', 'replacement.png');
    await fireEvent.click(screen.getByRole('button', { name: 'Minimize Toolbar' }));
    const replacement = savedImage(update.mock.lastCall[0]);
    expect(replacement).toHaveAttribute('src', 'replacement.png');
    expectImageSize(replacement, ...size);

    expect(editor.commands.undo()).toBe(true);
    expect(await screen.findByRole('img', { name: 'Diagram' })).toHaveAttribute(
      'src',
      'original.png',
    );
    expect(editor.can().redo()).toBe(true);
  },
);

it('does not overwrite a replaced image when saving a stale dialog', async () => {
  const ready = jest.fn();
  const update = jest.fn();
  const { updateProps } = render(TipTapEditor, {
    props: {
      mode: 'edit',
      format: 'html',
      value: '<img src="original.png" alt="Diagram">',
      imageProcessor: { ACCEPTED_MIME_TYPES: ['image/png'] },
    },
    listeners: { ready, update },
    routes: new VueRouter(),
  });
  await waitFor(() => expect(ready).toHaveBeenCalled());
  await fireEvent.click(await screen.findByRole('button', { name: 'Edit image' }));
  await updateProps({ value: '<img src="original.png" alt="Diagram" width="77">' });
  await fireEvent.update(screen.getByRole('textbox', { name: 'Alt text (Optional)' }), 'Changed');
  await fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Minimize Toolbar' }));
  expect(screen.getByRole('img', { name: 'Diagram' })).toHaveAttribute('src', 'original.png');
  expect(update).not.toHaveBeenCalled();
});

it('does not apply the image dialog to a matching image after Undo removes its target', async () => {
  const ready = jest.fn();
  render(TipTapEditor, {
    props: {
      mode: 'edit',
      format: 'html',
      value: '<img src="original.png" alt="Diagram" width="200" height="200"><p>Question</p>',
      imageProcessor: { ACCEPTED_MIME_TYPES: ['image/png'] },
    },
    listeners: { ready },
    routes: new VueRouter(),
  });
  await waitFor(() => expect(ready).toHaveBeenCalled());
  const [[editor]] = ready.mock.calls;
  editor.commands.insertContentAt(
    0,
    '<img src="original.png" alt="Diagram" width="100" height="100">',
  );
  await waitFor(() =>
    expect(screen.getAllByRole('button', { name: 'Edit image' })).toHaveLength(2),
  );
  await fireEvent.click(screen.getAllByRole('button', { name: 'Edit image' })[0]);
  await fireEvent.update(screen.getByRole('textbox', { name: 'Alt text (Optional)' }), 'Changed');
  expect(editor.commands.undo()).toBe(true);
  await fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(editor.getHTML()).toContain('alt="Diagram" width="200" height="200"');
  expect(editor.getHTML()).not.toContain('Changed');
});

it('keeps dragging when a pending keyboard resize saves', async () => {
  const ready = jest.fn();
  render(TipTapEditor, {
    props: {
      mode: 'edit',
      format: 'html',
      value: '<img src="picture.png" alt="Diagram" width="200" height="100">',
    },
    listeners: { ready },
    routes: new VueRouter(),
  });
  const slider = await screen.findByRole('slider', { name: 'Resize image' });
  const image = screen.getByRole('img', { name: 'Diagram' });
  Object.defineProperties(image, { naturalWidth: { value: 200 }, naturalHeight: { value: 100 } });
  await fireEvent.load(image);
  const [[editor]] = ready.mock.calls;
  await fireEvent.keyDown(slider, { key: 'ArrowRight' });
  await fireEvent.mouseDown(slider, { clientX: 210 });
  await waitFor(() => expect(editor.getHTML()).toContain('width="210" height="105"'));
  await fireEvent.mouseMove(document, { clientX: 250 });
  await fireEvent.mouseUp(document);
  expect(editor.getHTML()).toContain('width="250" height="125"');
});

it('saves proportional dimensions on keyboard resize before the image load event', async () => {
  const ready = jest.fn();
  render(TipTapEditor, {
    props: {
      mode: 'edit',
      format: 'html',
      value: '<img src="picture.png" alt="Diagram" width="200" height="100">',
    },
    listeners: { ready },
    routes: new VueRouter(),
  });
  const slider = await screen.findByRole('slider', { name: 'Resize image' });
  const [[editor]] = ready.mock.calls;
  const image = screen.getByRole('img', { name: 'Diagram' });
  Object.defineProperties(image, { naturalWidth: { value: 1200 }, naturalHeight: { value: 600 } });

  await fireEvent.keyDown(slider, { key: 'ArrowRight' });
  await waitFor(() => expectImageSize(savedImage(editor.getHTML()), '210', '105'));
});

it.each(['keyboard', 'drag'])(
  'resizes an image loaded while hidden from its visible width (%s)',
  async method => {
    const ready = jest.fn();
    const { container } = render(TipTapEditor, {
      props: { mode: 'edit', format: 'html', value: '<img src="picture.png" alt="Diagram">' },
      listeners: { ready },
      routes: new VueRouter(),
    });
    const slider = await screen.findByRole('slider', { name: 'Resize image' });
    const [[editor]] = ready.mock.calls;
    const image = screen.getByRole('img', { name: 'Diagram' });
    let visibleWidth = 0;
    jest.replaceProperty(window, 'innerWidth', 1024);
    Object.defineProperty(editor.view.dom, 'clientWidth', { get: () => visibleWidth });
    Object.defineProperty(container.querySelector('.image-node-view'), 'offsetWidth', {
      get: () => visibleWidth,
    });
    Object.defineProperties(image, {
      naturalWidth: { value: 1200 },
      naturalHeight: { value: 600 },
    });
    await fireEvent.load(image);
    expect(editor.getHTML()).not.toContain('width=');
    visibleWidth = 300;

    if (method === 'keyboard') {
      await fireEvent.keyDown(slider, { key: 'ArrowRight' });
    } else {
      await fireEvent.mouseDown(slider, { clientX: 300 });
      await fireEvent.mouseMove(document, { clientX: 310 });
      await fireEvent.mouseUp(document);
    }

    await waitFor(() => expectImageSize(savedImage(editor.getHTML()), '310', '155'));
  },
);

it.each(['keyboard', 'drag'])('keeps a thin image at least one pixel tall (%s)', async method => {
  const ready = jest.fn();
  render(TipTapEditor, {
    props: {
      mode: 'edit',
      format: 'html',
      value: '<img src="thin.png" alt="Diagram" width="20" height="1">',
    },
    listeners: { ready },
    routes: new VueRouter(),
  });
  const slider = await screen.findByRole('slider', { name: 'Resize image' });
  const [[editor]] = ready.mock.calls;
  const image = screen.getByRole('img', { name: 'Diagram' });
  Object.defineProperties(image, { naturalWidth: { value: 100 }, naturalHeight: { value: 1 } });
  await fireEvent.load(image);

  if (method === 'keyboard') {
    await fireEvent.keyDown(slider, { key: 'ArrowRight' });
  } else {
    await fireEvent.mouseDown(slider, { clientX: 20 });
    await fireEvent.mouseMove(document, { clientX: 30 });
    await fireEvent.mouseUp(document);
  }

  await waitFor(() => expectImageSize(savedImage(editor.getHTML()), '30', '1'));
});

it.each([
  ['ArrowLeft', 590, 295],
  ['ArrowRight', 610, 305],
])('resizes a wide image with %s', async (key, width, height) => {
  const ready = jest.fn();
  render(TipTapEditor, {
    props: {
      mode: 'edit',
      format: 'html',
      value: '<img src="picture.png" alt="Diagram" width="600" height="300">',
    },
    listeners: { ready },
    routes: new VueRouter(),
  });
  const slider = await screen.findByRole('slider', { name: 'Resize image' });
  const [[editor]] = ready.mock.calls;
  Object.defineProperty(editor.view.dom, 'clientWidth', { value: 400 });
  const image = screen.getByRole('img', { name: 'Diagram' });
  Object.defineProperties(image, { naturalWidth: { value: 600 }, naturalHeight: { value: 300 } });
  await fireEvent.load(image);
  await fireEvent.keyDown(slider, { key });
  await waitFor(() => expect(editor.getHTML()).toContain(`width="${width}" height="${height}"`));
  expect(slider).toHaveAttribute('aria-valuenow', String(width));
  expect(slider).not.toHaveAttribute('aria-valuemax');
});

it('shows the rendered width of an image sized in percent', async () => {
  jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function () {
    return this.isConnected ? 400 : 0;
  });
  render(TipTapEditor, {
    props: {
      mode: 'edit',
      format: 'html',
      value: '<img src="picture.png" alt="Diagram" width="50%" height="150">',
    },
    routes: new VueRouter(),
  });
  const slider = await screen.findByRole('slider', { name: 'Resize image' });
  await waitFor(() => expect(slider).toHaveAttribute('aria-valuenow', '400'));
});

it('keeps the stored size when a drag returns to the starting displayed width', async () => {
  const ready = jest.fn();
  const update = jest.fn();
  render(TipTapEditor, {
    props: {
      mode: 'edit',
      format: 'html',
      value: '<img src="picture.png" alt="Diagram" width="500" height="250">',
    },
    listeners: { ready, update },
    routes: new VueRouter(),
  });
  const slider = await screen.findByRole('slider', { name: 'Resize image' });
  const [[editor]] = ready.mock.calls;
  Object.defineProperty(editor.view.dom, 'clientWidth', { value: 300 });
  const image = screen.getByRole('img', { name: 'Diagram' });
  Object.defineProperties(image, { naturalWidth: { value: 500 }, naturalHeight: { value: 250 } });
  await fireEvent.load(image);
  await fireEvent.mouseDown(slider, { clientX: 300 });
  await fireEvent.mouseMove(document, { clientX: 270 });
  expect(slider).toHaveAttribute('aria-valuenow', '470');
  await fireEvent.mouseMove(document, { clientX: 300 });
  await fireEvent.mouseUp(document);
  await fireEvent.click(screen.getByRole('button', { name: 'Minimize Toolbar' }));
  expect(editor.getHTML()).toContain('width="500" height="250"');
  expect(update).not.toHaveBeenCalled();
});

it.each([false, true])(
  'commits both dimensions when a drag reverses after a keyboard resize and load (committed: %s)',
  async committed => {
    const ready = jest.fn();
    const { container } = render(TipTapEditor, {
      props: { mode: 'edit', format: 'html', value: '<img src="picture.png" alt="Diagram">' },
      listeners: { ready },
      routes: new VueRouter(),
    });
    const slider = await screen.findByRole('slider', { name: 'Resize image' });
    const image = screen.getByRole('img', { name: 'Diagram' });
    Object.defineProperty(container.querySelector('.image-node-view'), 'offsetWidth', {
      value: 200,
    });
    const [[editor]] = ready.mock.calls;
    await fireEvent.keyDown(slider, { key: 'ArrowRight' });
    if (committed) await waitFor(() => expect(editor.getHTML()).toContain('width="210"'));
    await fireEvent.mouseDown(slider, { clientX: 200 });
    await fireEvent.mouseMove(document, { clientX: 240 });
    Object.defineProperties(image, {
      naturalWidth: { value: 600 },
      naturalHeight: { value: 300 },
    });
    await fireEvent.load(image);
    await fireEvent.mouseMove(document, { clientX: 200 });
    await fireEvent.mouseUp(document);
    expect(editor.getHTML()).toContain('width="210" height="105"');
  },
);

it.each([' width="300"', ' height="150"', ' width="50%"'])(
  'saves nothing when the resize handle of an image with%s is pressed without a move',
  async dims => {
    const ready = jest.fn();
    render(TipTapEditor, {
      props: {
        mode: 'edit',
        format: 'html',
        value: `<img src="picture.png" alt="Diagram"${dims}>`,
      },
      listeners: { ready },
      routes: new VueRouter(),
    });
    const slider = await screen.findByRole('slider', { name: 'Resize image' });
    const image = screen.getByRole('img', { name: 'Diagram' });
    Object.defineProperties(image, { naturalWidth: { value: 600 }, naturalHeight: { value: 300 } });
    await fireEvent.load(image);
    const [[editor]] = ready.mock.calls;
    const loaded = editor.getHTML();
    await fireEvent.mouseDown(slider, { clientX: 300 });
    await fireEvent.mouseUp(document);
    expect(editor.getHTML()).toBe(loaded);
  },
);

it.each(['before', 'after'])(
  'undoes a resize in one step when the image loads %s Undo',
  async loads => {
    const ready = jest.fn();
    render(TipTapEditor, {
      props: {
        mode: 'edit',
        format: 'html',
        value: '<img src="picture.png" alt="Diagram" width="300"><p>Question</p>',
      },
      listeners: { ready },
      routes: new VueRouter(),
    });
    const slider = await screen.findByRole('slider', { name: 'Resize image' });
    const image = screen.getByRole('img', { name: 'Diagram' });
    const [[editor]] = ready.mock.calls;
    const loaded = editor.getHTML();
    const load = async () => {
      Object.defineProperties(image, {
        naturalWidth: { value: 600 },
        naturalHeight: { value: 300 },
      });
      await fireEvent.load(image);
    };
    await fireEvent.keyDown(slider, { key: 'ArrowRight' });
    await waitFor(() => expect(editor.getHTML()).toContain('width="310"'));
    if (loads === 'before') {
      // ProseMirror's history merges changes less than 500 ms apart into one step.
      await new Promise(resolve => setTimeout(resolve, 600));
      await load();
      expect(editor.getHTML()).toContain('width="310" height="155"');
    }
    expect(editor.commands.undo()).toBe(true);
    await nextTick();
    if (loads === 'after') await load();
    expect(editor.getHTML()).toBe(loaded);
    expect(editor.can().redo()).toBe(true);
  },
);

it.each(['Save changes', 'Remove image'])(
  'applies %s from the image dialog after a pending keyboard resize',
  async action => {
    const ready = jest.fn();
    render(TipTapEditor, {
      props: {
        mode: 'edit',
        format: 'html',
        value: '<img src="picture.png" alt="Diagram" width="200" height="100"><p>Question</p>',
        imageProcessor: { ACCEPTED_MIME_TYPES: ['image/png'] },
      },
      listeners: { ready },
      routes: new VueRouter(),
    });
    await waitFor(() => expect(ready).toHaveBeenCalled());
    const [[editor]] = ready.mock.calls;
    editor.commands.setNodeSelection(0);
    const editButton = await screen.findByRole('button', { name: 'Edit image' });
    jest.useFakeTimers();
    try {
      await fireEvent.keyDown(screen.getByRole('slider', { name: 'Resize image' }), {
        key: 'ArrowRight',
      });
      await fireEvent.click(editButton);
      jest.advanceTimersByTime(600);
      await nextTick();
      expect(editor.getHTML()).toContain('width="210"');
      if (action === 'Save changes') {
        await fireEvent.update(
          screen.getByRole('textbox', { name: 'Alt text (Optional)' }),
          'Changed',
        );
      }
      await fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: action }),
      );
      await nextTick();
      if (action === 'Save changes') {
        expect(screen.getByRole('img', { name: 'Changed' })).toHaveAttribute('src', 'picture.png');
        expect(editor.getHTML()).toContain('width="210"');
      } else {
        expect(screen.queryByRole('img', { name: 'Diagram' })).not.toBeInTheDocument();
        expect(editor.getHTML()).not.toContain('<img');
      }
    } finally {
      jest.useRealTimers();
    }
  },
);

it('can reverse a keyboard step on an image narrower than the resize minimum', async () => {
  const ready = jest.fn();
  render(TipTapEditor, {
    props: {
      mode: 'edit',
      format: 'html',
      value: '<img src="small.png" alt="Small" width="15" height="15">',
    },
    listeners: { ready },
    routes: new VueRouter(),
  });
  const slider = await screen.findByRole('slider', { name: 'Resize image' });
  const [[editor]] = ready.mock.calls;
  const image = screen.getByRole('img', { name: 'Small' });
  Object.defineProperties(image, { naturalWidth: { value: 15 }, naturalHeight: { value: 15 } });
  await fireEvent.load(image);
  expect(slider).toHaveAttribute('aria-valuenow', '15');
  await fireEvent.keyDown(slider, { key: 'ArrowRight' });
  await waitFor(() => expect(editor.getHTML()).toContain('width="25" height="25"'));
  expect(slider).toHaveAttribute('aria-valuemin', '15');
  await fireEvent.keyDown(slider, { key: 'ArrowLeft' });
  expect(slider).toHaveAttribute('aria-valuenow', '15');
  await waitFor(() => expect(editor.getHTML()).toContain('width="15" height="15"'));
});

it.each([false, true])(
  'saves a keyboard resize requested before an unsized image loads (committed: %s)',
  async committed => {
    const ready = jest.fn();
    const { container } = render(TipTapEditor, {
      props: { mode: 'edit', format: 'html', value: '<img src="picture.png" alt="Diagram">' },
      listeners: { ready },
      routes: new VueRouter(),
    });
    const image = await screen.findByRole('img', { name: 'Diagram' });
    Object.defineProperty(container.querySelector('.image-node-view'), 'offsetWidth', {
      value: 200,
    });
    await fireEvent.keyDown(screen.getByRole('slider', { name: 'Resize image' }), {
      key: 'ArrowRight',
    });
    const [[editor]] = ready.mock.calls;
    if (committed) await waitFor(() => expect(editor.getHTML()).toContain('width="210"'));
    Object.defineProperties(image, {
      naturalWidth: { value: 1200 },
      naturalHeight: { value: 600 },
    });
    await fireEvent.load(image);
    await waitFor(() => expect(editor.getHTML()).toContain('width="210" height="105"'));
    expect(editor.commands.undo()).toBe(true);
    expect(editor.getHTML()).not.toContain('width=');
    expect(editor.commands.redo()).toBe(true);
    expect(editor.getHTML()).toContain('width="210" height="105"');
  },
);

it.each(['loaded', 'failed'])(
  'restores an unsized upload after undoing a %s replacement',
  async replacement => {
    const ready = jest.fn();
    const update = jest.fn();
    const { container } = render(TipTapEditor, {
      props: {
        mode: 'edit',
        format: 'html',
        value: '<p>Question</p>',
        imageProcessor: {
          ACCEPTED_MIME_TYPES: ['image/png'],
          processFile: async file => ({ src: file.name, file }),
        },
      },
      listeners: { ready, update },
      routes: new VueRouter(),
    });
    await waitFor(() => expect(ready).toHaveBeenCalled());
    Object.defineProperty(ready.mock.calls[0][0].view.dom, 'clientWidth', { value: 300 });
    const upload = async name => {
      const file = new File([''], name, { type: 'image/png' });
      await userEvent.setup().upload(container.querySelector('input[type="file"]'), file);
      await waitFor(() =>
        expect(screen.getByRole('img', { name: 'Image preview' })).toHaveAttribute('src', name),
      );
    };
    const load = async (name, width, height) => {
      const image = screen.getByRole('img', { name: 'Diagram' });
      expect(image).toHaveAttribute('src', name);
      Object.defineProperties(image, {
        naturalWidth: { value: width, configurable: true },
        naturalHeight: { value: height, configurable: true },
      });
      await fireEvent.load(image);
    };

    await fireEvent.click(await screen.findByRole('button', { name: 'Insert image' }));
    await upload('original.png');
    await fireEvent.update(screen.getByRole('textbox', { name: 'Alt text (Optional)' }), 'Diagram');
    await fireEvent.click(screen.getByRole('dialog').querySelector('.insert-button'));
    await new Promise(resolve => setTimeout(resolve, 600));
    if (replacement === 'failed') {
      await load('original.png', 90, 45);
      expect(screen.getByRole('slider', { name: 'Resize image' })).toHaveAttribute(
        'aria-valuenow',
        '90',
      );
    }
    await fireEvent.click(await screen.findByRole('button', { name: 'Edit image' }));
    await upload('replacement.png');
    await fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    if (replacement === 'failed') {
      await fireEvent.error(screen.getByRole('img', { name: 'Diagram' }));
      expect(screen.getByRole('slider', { name: 'Resize image' })).toBeInTheDocument();
    } else {
      await load('replacement.png', 1200, 600);
      expect(screen.getByRole('slider', { name: 'Resize image' })).toHaveAttribute(
        'aria-valuenow',
        '300',
      );
    }

    const [[editor]] = ready.mock.calls;
    expect(editor.commands.undo()).toBe(true);
    await nextTick();
    await load('original.png', 100, 100);
    expect(screen.getByRole('slider', { name: 'Resize image' })).toHaveAttribute(
      'aria-valuenow',
      '100',
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Minimize Toolbar' }));
    const saved = document.createElement('div');
    saved.innerHTML = update.mock.lastCall[0];
    const savedImage = saved.querySelector('img');
    expect(savedImage).toHaveAttribute('src', 'original.png');
    expect(savedImage).not.toHaveAttribute('width');
    expect(savedImage).not.toHaveAttribute('height');
  },
);

function makeEditorStub({ markdownOut, htmlOut }) {
  return {
    storage: {
      markdown: { getMarkdown: () => markdownOut },
    },
    getHTML: () => htmlOut,
  };
}

function getContent(editor, isReady, format) {
  if (!editor || !isReady) return '';
  if (format === 'html') return editor.getHTML();
  if (!editor.storage?.markdown) return '';
  return editor.storage.markdown.getMarkdown();
}

const annotatedMath =
  '<math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mi>x</mi><annotation encoding="application/x-tex">x</annotation></semantics></math>';
const formulaCarrier = `<span data-mathml='${annotatedMath}'></span>`;

it.each([false, true])('saves a trailing empty paragraph only when pasted (%s)', async paste => {
  const ready = jest.fn();
  const update = jest.fn();
  const heading = '<h2>Heading</h2>';
  render(TipTapEditor, {
    props: { mode: 'edit', format: 'html', value: heading },
    listeners: { ready, update },
    routes: new VueRouter(),
  });
  await waitFor(() => expect(ready).toHaveBeenCalled());
  const [editor] = ready.mock.calls[0];
  editor.view.dom.focus();
  await nextTick();
  editor.commands.selectAll();
  expect(editor.getHTML()).toBe(`${heading}<p></p>`);
  if (paste) {
    editor.commands.selectAll();
    const { dom } = editor.view.serializeForClipboard(editor.state.selection.content());
    expect(dom.lastElementChild.localName).toBe('p');
    editor.view.pasteHTML(dom.innerHTML, new Event('paste'));
  }
  editor.view.dom.blur();
  await nextTick();
  expect(update.mock.calls).toEqual(paste ? [[`${heading}<p></p>`]] : []);
});

it('shows the whole formula text when only a nested annotation has text', async () => {
  const math =
    '<math xmlns="http://www.w3.org/1998/Math/MathML"><mrow><semantics><pi/><annotation encoding="application/x-tex">\\pi</annotation></semantics></mrow></math>';
  render(TipTapEditor, {
    props: { format: 'html', value: `<p>A<span data-mathml='${math}'></span>B</p>` },
    routes: new VueRouter(),
  });
  const editor = screen.getByRole('textbox', { name: /^text editor/ });
  expect(await within(editor).findByText('\\pi')).toBeVisible();
});

it.each([null, '150'])('restores the fitted image width on undo (height: %s)', async height => {
  const ready = jest.fn();
  const dims = height ? ` height="${height}"` : '';
  render(TipTapEditor, {
    props: { mode: 'edit', format: 'html', value: `<img src="picture.png" alt="Diagram"${dims}>` },
    listeners: { ready },
    routes: new VueRouter(),
  });
  const image = await screen.findByRole('img', { name: 'Diagram' });
  const [[editor]] = ready.mock.calls;
  Object.defineProperty(editor.view.dom, 'clientWidth', { value: 400 });
  Object.defineProperties(image, { naturalWidth: { value: 300 }, naturalHeight: { value: 150 } });
  await fireEvent.load(image);
  const slider = screen.getByRole('slider', { name: 'Resize image' });
  expect(slider).toHaveAttribute('aria-valuenow', '300');
  expectImageSize(savedImage(editor.getHTML()), null, height);
  await fireEvent.keyDown(slider, { key: 'ArrowRight' });
  await waitFor(() => expectImageSize(savedImage(editor.getHTML()), '310', '155'));
  expect(editor.commands.undo()).toBe(true);
  await waitFor(() => expect(slider).toHaveAttribute('aria-valuenow', '300'));
  expectImageSize(savedImage(editor.getHTML()), null, height);
});

it('refits an unsized image when the source changes', async () => {
  const { updateProps } = render(TipTapEditor, {
    props: { mode: 'edit', format: 'html', value: '<img src="first.png" alt="Diagram">' },
    routes: new VueRouter(),
  });
  const image = await screen.findByRole('img', { name: 'Diagram' });
  Object.defineProperty(image.closest('.ProseMirror'), 'clientWidth', { value: 400 });
  Object.defineProperties(image, {
    naturalWidth: { value: 300, configurable: true },
    naturalHeight: { value: 150, configurable: true },
  });
  await fireEvent.load(image);
  expect(screen.getByRole('slider', { name: 'Resize image' })).toHaveAttribute(
    'aria-valuenow',
    '300',
  );
  await updateProps({ value: '<img src="second.png" alt="Diagram">' });
  const updated = screen.getByRole('img', { name: 'Diagram' });
  Object.defineProperties(updated, { naturalWidth: { value: 180 }, naturalHeight: { value: 180 } });
  await fireEvent.load(updated);
  expect(screen.getByRole('slider', { name: 'Resize image' })).toHaveAttribute(
    'aria-valuenow',
    '180',
  );
});

it('measures a percentage width again when the source changes', async () => {
  jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function () {
    return this.isConnected ? 400 : 0;
  });
  const { updateProps } = render(TipTapEditor, {
    props: { mode: 'edit', format: 'html', value: '<img src="first.png" width="50%">' },
    routes: new VueRouter(),
  });
  const slider = await screen.findByRole('slider', { name: 'Resize image' });
  await updateProps({ value: '<img src="second.png" width="50%">' });
  await nextTick();
  expect(screen.getByRole('slider', { name: 'Resize image' })).toBe(slider);
  expect(slider).toHaveAttribute('aria-valuenow', '400');
});

it('keeps the proportions of a new source resized before it loads', async () => {
  const ready = jest.fn();
  const { updateProps } = render(TipTapEditor, {
    props: { mode: 'edit', format: 'html', value: '<img src="first.png" alt="Diagram">' },
    listeners: { ready },
    routes: new VueRouter(),
  });
  const image = await screen.findByRole('img', { name: 'Diagram' });
  const [[editor]] = ready.mock.calls;
  let naturalSize = [300, 150];
  Object.defineProperties(image, {
    naturalWidth: { get: () => naturalSize[0] },
    naturalHeight: { get: () => naturalSize[1] },
  });
  await fireEvent.load(image);
  naturalSize = [0, 0];
  await updateProps({ value: '<img src="second.png" alt="Diagram">' });
  expect(screen.getByRole('img', { name: 'Diagram' })).toBe(image);
  await fireEvent.keyDown(screen.getByRole('slider', { name: 'Resize image' }), {
    key: 'ArrowRight',
  });
  await waitFor(() => expect(savedImage(editor.getHTML())).toHaveAttribute('width'));

  naturalSize = [180, 180];
  await fireEvent.load(image);
  const saved = savedImage(editor.getHTML());
  expect(saved).toHaveAttribute('height', saved.getAttribute('width'));
});

it.each(['text/plain', 'text/x-speech'])(
  'shows a %s annotation when MathML has no presentation text',
  async encoding => {
    const math = `<math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><pi/><annotation encoding="${encoding}">pi constant</annotation></semantics></math>`;
    render(TipTapEditor, {
      props: { format: 'html', value: `<p><span data-mathml='${math}'></span></p>` },
      routes: new VueRouter(),
    });
    const editor = screen.getByRole('textbox', { name: /^text editor/ });
    expect(await within(editor).findByText('pi constant')).toBeVisible();
  },
);

it.each(['Close modal', 'Insert'])('returns focus to the editor on %s', async label => {
  const { container } = render(TipTapEditor, {
    props: { mode: 'edit', format: 'html', value: `<p>${formulaCarrier}</p>` },
    routes: new VueRouter(),
  });
  const formula = await waitFor(() => {
    const field = container.querySelector('.math-node-wrapper math-field');
    expect(field).not.toBeNull();
    return field;
  });
  await fireEvent.click(formula);
  const button = await screen.findByRole('button', { name: label });
  await waitFor(() => expect(button).toBeEnabled());
  if (label === 'Insert') {
    const field = await screen.findByLabelText('Math formula editor');
    field.getValue = () => 'x';
  }
  button.focus();
  await fireEvent.click(button);
  await waitFor(() => expect(container.querySelector('.ProseMirror')).toHaveFocus());
});

it('emits an edited imported MathML formula when focus leaves the editor after Insert', async () => {
  const { container, emitted } = render(TipTapEditor, {
    props: { mode: 'edit', format: 'html', value: `<p>A ${formulaCarrier} B</p>` },
    routes: new VueRouter(),
  });
  const user = userEvent.setup();
  const formula = await waitFor(() => {
    const field = container.querySelector('.math-node-wrapper math-field');
    expect(field).not.toBeNull();
    return field;
  });
  await fireEvent.click(formula);
  const field = await screen.findByLabelText('Math formula editor');
  const save = screen.getByRole('button', { name: 'Insert' });
  await waitFor(() => expect(save).toBeEnabled());
  field.getValue = () => 'y';
  await fireEvent.click(save);
  const editor = container.querySelector('.ProseMirror');
  await waitFor(() => expect(editor).toHaveFocus());
  await user.tab();
  await waitFor(() =>
    expect(emitted().update).toEqual([['<p>A <span data-latex="y"></span> B</p>']]),
  );
});

it.each(['p', 'button'])('returns focus to the editor after clicking an outside %s', async tag => {
  const { container } = render(TipTapEditor, {
    props: { mode: 'edit', format: 'html', value: `<p>${formulaCarrier}</p>` },
    routes: new VueRouter(),
  });
  render({ template: `<${tag}>Outside math dialog</${tag}>` }, { routes: new VueRouter() });
  const outside = screen.getByText('Outside math dialog');
  const formula = await waitFor(() => {
    const field = container.querySelector('.math-node-wrapper math-field');
    expect(field).not.toBeNull();
    return field;
  });
  await fireEvent.click(formula);
  await screen.findByLabelText('Math formula editor');
  await userEvent.setup().click(outside);
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await waitFor(() => expect(container.querySelector('.ProseMirror')).toHaveFocus());
});

it.each(['MathML-Presentation', 'application/mathml-presentation+xml', 'application/mathml+xml'])(
  'shows the %s alternative for an empty textual fallback',
  async encoding => {
    const math = `<math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><pi/><annotation-xml encoding="${encoding}"><mi>π</mi></annotation-xml></semantics></math>`;
    render(TipTapEditor, {
      props: { format: 'html', value: `<p><span data-mathml='${math}'></span></p>` },
      routes: new VueRouter(),
    });
    const editor = screen.getByRole('textbox', { name: /^text editor/ });
    expect(await within(editor).findByText('π')).toBeVisible();
  },
);

it.each([
  ['<p>gone</p>', '<p>gone</p>'],
  [`<p>Before ${formulaCarrier} later</p>`, '<p>Before <span data-latex="y"></span> later</p>'],
])('saves safely after refreshing the value to %s', async (value, expected) => {
  const ready = jest.fn();
  const { container, updateProps } = render(TipTapEditor, {
    props: { format: 'html', value: `<p>Before ${formulaCarrier} after</p>` },
    listeners: { ready },
    routes: new VueRouter(),
  });
  const formula = await waitFor(() => {
    const field = container.querySelector('.math-node-wrapper math-field');
    expect(field).not.toBeNull();
    return field;
  });
  await fireEvent.click(formula);
  const field = await screen.findByLabelText('Math formula editor');
  const save = screen.getByRole('button', { name: 'Insert' });
  await waitFor(() => expect(save).toBeEnabled());
  await updateProps({ value });
  field.getValue = () => 'y';
  await fireEvent.click(save);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(ready.mock.calls[0][0].getHTML()).toBe(expected);
});

it('preserves a code-block newline when the loaded value changes', async () => {
  const ready = jest.fn();
  const { updateProps } = render(TipTapEditor, {
    props: { format: 'html', value: '<p>Question</p>' },
    listeners: { ready },
    routes: new VueRouter(),
  });
  await waitFor(() => expect(ready).toHaveBeenCalled());
  await updateProps({ value: '<pre><code>\n</code></pre>' });
  const [[editor]] = ready.mock.calls;
  expect(editor.getHTML()).toContain('<code>\n</code>');
});

it('keeps imported MathML when MathLive normalizes the TeX without changing the formula', async () => {
  const markup =
    '<math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><mi>x</mi><mo>+</mo><mn>1</mn></mrow><annotation encoding="application/x-tex">x + 1</annotation></semantics></math>';
  const ready = jest.fn();
  const { container } = render(TipTapEditor, {
    props: { format: 'html', mode: 'edit', value: `<p><span data-mathml='${markup}'></span></p>` },
    listeners: { ready },
    routes: new VueRouter(),
  });
  HTMLElement.prototype.getValue = function (format) {
    return format === 'latex-expanded' ? this.value.replaceAll(' ', '') : this.value;
  };
  try {
    const formula = await waitFor(() => {
      const field = container.querySelector('.math-node-wrapper math-field');
      expect(field).not.toBeNull();
      return field;
    });
    await fireEvent.click(formula);
    const field = await screen.findByLabelText('Math formula editor');
    const save = screen.getByRole('button', { name: 'Insert' });
    await waitFor(() => expect(save).toBeEnabled());
    field.value = 'x+1';
    await fireEvent.click(save);
    const saved = new DOMParser().parseFromString(ready.mock.calls[0][0].getHTML(), 'text/html');
    const savedMarkup = saved.querySelector('span')?.getAttribute('data-mathml');
    expect(savedMarkup).toBe(markup);
  } finally {
    delete HTMLElement.prototype.getValue;
  }
});

it('does not overwrite a replacement formula when saving a stale dialog', async () => {
  const markup =
    '<math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mi>x</mi><annotation encoding="application/x-tex">x</annotation></semantics></math>';
  const ready = jest.fn();
  const { container } = render(TipTapEditor, {
    props: {
      format: 'html',
      mode: 'edit',
      value: `<p>abc<span data-mathml='${markup}'></span>def<span data-latex="w"></span></p>`,
    },
    listeners: { ready },
    routes: new VueRouter(),
  });
  const formula = await waitFor(() => {
    const field = container.querySelector('.math-node-wrapper math-field');
    expect(field).not.toBeNull();
    return field;
  });
  await fireEvent.click(formula);
  const field = await screen.findByLabelText('Math formula editor');
  const save = screen.getByRole('button', { name: 'Insert' });
  await waitFor(() => expect(save).toBeEnabled());

  const editor = ready.mock.calls[0][0];
  editor.commands.setContent('<p>abc<span data-latex="x"></span></p>');
  field.getValue = () => 'y';
  await fireEvent.click(save);

  expect(editor.getHTML()).toBe('<p>abc<span data-latex="x"></span></p>');
});

it('displays the annotation instead of conflicting carrier LaTeX', async () => {
  const { container } = render(TipTapEditor, {
    props: {
      format: 'html',
      value: `<p>${formulaCarrier.replace('<span ', '<span data-latex="y" ')}</p>`,
    },
    routes: new VueRouter(),
  });
  await waitFor(() => {
    const preview = container.querySelector('.math-node-wrapper math-field');
    const displayedLatex = preview?.getAttribute('value');
    expect(displayedLatex).toBe('x');
  });
});

it('keeps stored MathML even when it cannot be edited and its fallback conflicts', async () => {
  const math = annotatedMath.replace('<mi>', '<mi id="here">');
  const ready = jest.fn();
  const { container } = render(TipTapEditor, {
    props: {
      format: 'html',
      value: `<p><span data-latex="y" data-mathml='${math}'></span></p>`,
    },
    listeners: { ready },
    routes: new VueRouter(),
  });
  await waitFor(() => {
    const displayedLatex = container.querySelector('math-field')?.getAttribute('value');
    expect(displayedLatex).toBe('x');
  });
  const [[editor]] = ready.mock.calls;
  const saved = new DOMParser().parseFromString(editor.getHTML(), 'text/html');
  expect(saved.querySelector('span')?.getAttribute('data-mathml')).toBe(math);
});

describe('TipTapEditor — format prop declaration', () => {
  const { format: formatProp } = TipTapEditor.props;

  it('exists on the component', () => {
    expect(formatProp).toBeDefined();
  });

  it('defaults to markdown', () => {
    expect(formatProp.default).toBe('markdown');
  });

  it('validator accepts markdown', () => {
    expect(formatProp.validator('markdown')).toBe(true);
  });

  it('validator accepts html', () => {
    expect(formatProp.validator('html')).toBe(true);
  });

  it('validator rejects anything else', () => {
    expect(formatProp.validator('xml')).toBe(false);
    expect(formatProp.validator('')).toBe(false);
    expect(formatProp.validator('JSON')).toBe(false);
  });
});

describe('TipTapEditor — getContent() logic', () => {
  const MARKDOWN = '**bold**';
  const HTML = '<p><strong>bold</strong></p>';

  describe('when editor is not ready', () => {
    it('returns empty string when editor is null', () => {
      expect(getContent(null, true, 'markdown')).toBe('');
    });

    it('returns empty string when isReady is false', () => {
      const editor = makeEditorStub({ markdownOut: MARKDOWN, htmlOut: HTML });
      expect(getContent(editor, false, 'markdown')).toBe('');
    });
  });

  describe('format="markdown" (default)', () => {
    it('returns markdown from storage', () => {
      const editor = makeEditorStub({ markdownOut: MARKDOWN, htmlOut: HTML });
      expect(getContent(editor, true, 'markdown')).toBe(MARKDOWN);
    });

    it('returns empty string when markdown storage is absent', () => {
      const editor = { storage: {}, getHTML: () => HTML };
      expect(getContent(editor, true, 'markdown')).toBe('');
    });
  });

  describe('format="html"', () => {
    it('returns HTML from editor.getHTML()', () => {
      const editor = makeEditorStub({ markdownOut: MARKDOWN, htmlOut: HTML });
      expect(getContent(editor, true, 'html')).toBe(HTML);
    });

    it('does not call getMarkdown() in html mode', () => {
      const getMarkdown = jest.fn(() => MARKDOWN);
      const editor = { storage: { markdown: { getMarkdown } }, getHTML: () => HTML };
      getContent(editor, true, 'html');
      expect(getMarkdown).not.toHaveBeenCalled();
    });

    it('works even when markdown storage is absent', () => {
      const editor = { storage: {}, getHTML: () => HTML };
      expect(getContent(editor, true, 'html')).toBe(HTML);
    });
  });
});

describe('TipTapEditor — minimizing from the toolbar', () => {
  const renderEditor = async listeners => {
    const ready = jest.fn();
    render(
      {
        components: { TipTapEditor },
        template:
          '<TipTapEditor value="<p>before</p>" mode="edit" format="html" v-on="$listeners" />',
      },
      { listeners: { ...listeners, ready }, routes: new VueRouter() },
    );
    // The toolbar treats its buttons as unavailable until the editor reports ready.
    await waitFor(() => expect(ready).toHaveBeenCalled());
    await nextTick();
    return ready.mock.calls[0][0];
  };

  const minimize = user => user.click(screen.getByRole('button', { name: 'Minimize Toolbar' }));

  it('emits the content written since the last blur, before it emits minimize', async () => {
    const user = userEvent.setup();
    const update = jest.fn();
    const onMinimize = jest.fn();
    const editor = await renderEditor({ update, minimize: onMinimize });
    editor.commands.setContent('<p>after</p>');

    await minimize(user);

    expect(update).toHaveBeenCalledWith('<p>after</p>');
    expect(update.mock.invocationCallOrder.at(-1)).toBeLessThan(
      onMinimize.mock.invocationCallOrder[0],
    );
  });
});

describe('TipTapEditor — closing on a click outside', () => {
  const renderBeside = async (outside, listeners) => {
    const ready = jest.fn();
    render(
      {
        components: { TipTapEditor },
        template: `<div>
          <TipTapEditor value="<p>before</p>" mode="edit" format="html" v-on="$listeners" />
          ${outside}
        </div>`,
      },
      { listeners: { ...listeners, ready }, routes: new VueRouter() },
    );
    await waitFor(() => expect(ready).toHaveBeenCalled());
    await nextTick();
    return ready.mock.calls[0][0];
  };

  const outsideButton = () => screen.getByRole('button', { name: 'Outside' });

  it('minimizes on a click that is stopped before it reaches the document', async () => {
    // As a Vuetify dialog stops every click inside it.
    const user = userEvent.setup();
    const minimize = jest.fn();
    await renderBeside('<div @click.stop><button>Outside</button></div>', { minimize });

    await user.click(outsideButton());

    expect(minimize).toHaveBeenCalledTimes(1);
  });

  it('emits the content written since the last blur, before it emits minimize', async () => {
    const user = userEvent.setup();
    const update = jest.fn();
    const minimize = jest.fn();
    const editor = await renderBeside('<button>Outside</button>', { update, minimize });
    editor.view.dom.focus();
    await nextTick();
    editor.commands.setContent('<p>after</p>');

    await user.click(outsideButton());

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('<p>after</p>');
    expect(update.mock.invocationCallOrder[0]).toBeLessThan(minimize.mock.invocationCallOrder[0]);
  });

  it('holds back the content a press blurs out of it until the press is released', async () => {
    // Emitted at mousedown, the content can re-render what is around the editor and
    // move the pressed target out from under the pointer before the click lands.
    const user = userEvent.setup();
    const update = jest.fn();
    const editor = await renderBeside('<button>Outside</button>', { update });
    editor.view.dom.focus();
    await nextTick();
    editor.commands.setContent('<p>after</p>');

    await user.pointer({ keys: '[MouseLeft>]', target: outsideButton() });
    await nextTick();

    expect(outsideButton()).toHaveFocus();
    expect(update).not.toHaveBeenCalled();

    await user.pointer({ keys: '[/MouseLeft]', target: outsideButton() });

    expect(update).toHaveBeenCalledWith('<p>after</p>');
  });

  it('emits the content it holds back when it unmounts before the press is released', async () => {
    // Only the editor unmounts. When its parent unmounts too, Vue has already stopped
    // the parent's watchers, so one relaying this update misses it.
    const user = userEvent.setup();
    const update = jest.fn();
    const ready = jest.fn();
    const { updateProps } = render(
      {
        components: { TipTapEditor },
        props: { shown: { type: Boolean, default: true } },
        template: `<div>
          <TipTapEditor v-if="shown" value="<p>before</p>" mode="edit" format="html" v-on="$listeners" />
          <button>Outside</button>
        </div>`,
      },
      { listeners: { update, ready }, routes: new VueRouter() },
    );
    await waitFor(() => expect(ready).toHaveBeenCalled());
    const editor = ready.mock.calls[0][0];
    editor.view.dom.focus();
    await nextTick();
    editor.commands.setContent('<p>after</p>');

    await user.pointer({ keys: '[MouseLeft>]', target: outsideButton() });
    await nextTick();
    expect(update).not.toHaveBeenCalled();

    await updateProps({ shown: false });

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('<p>after</p>');
  });

  it('emits the content on a blur without a press, after a press has been released', async () => {
    const user = userEvent.setup();
    const update = jest.fn();
    const editor = await renderBeside('<button>Outside</button>', { update });
    await user.click(outsideButton());

    editor.view.dom.focus();
    await nextTick();
    editor.commands.setContent('<p>after</p>');
    outsideButton().focus();
    await nextTick();

    expect(update).toHaveBeenCalledWith('<p>after</p>');
  });

  describe('when it leaves edit mode before the press is released', () => {
    const renderWithMode = async update => {
      const ready = jest.fn();
      const view = render(
        {
          components: { TipTapEditor },
          props: { mode: { type: String, default: 'edit' } },
          template: `<div>
            <TipTapEditor value="<p>before</p>" :mode="mode" format="html" v-on="$listeners" />
            <button>Outside</button>
          </div>`,
        },
        { listeners: { update, ready }, routes: new VueRouter() },
      );
      await waitFor(() => expect(ready).toHaveBeenCalled());
      return { ...view, editor: ready.mock.calls[0][0] };
    };

    const editThenPressOutside = async (user, editor, content) => {
      editor.view.dom.focus();
      await nextTick();
      editor.commands.setContent(content);
      await user.pointer({ keys: '[MouseLeft>]', target: outsideButton() });
      await nextTick();
    };

    it('emits the content it holds back', async () => {
      const user = userEvent.setup();
      const update = jest.fn();
      const { editor, updateProps } = await renderWithMode(update);
      await editThenPressOutside(user, editor, '<p>after</p>');
      expect(update).not.toHaveBeenCalled();

      await updateProps({ mode: 'view' });

      expect(update).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledWith('<p>after</p>');
    });

    it('emits the content on its next blur without a press', async () => {
      const user = userEvent.setup();
      const update = jest.fn();
      const { editor, updateProps } = await renderWithMode(update);
      await editThenPressOutside(user, editor, '<p>after</p>');
      await updateProps({ mode: 'view' });
      await user.pointer({ keys: '[/MouseLeft]', target: outsideButton() });
      await updateProps({ mode: 'edit' });
      update.mockClear();

      editor.view.dom.focus();
      await nextTick();
      editor.commands.setContent('<p>later</p>');
      outsideButton().focus();
      await nextTick();

      expect(update).toHaveBeenCalledWith('<p>later</p>');
    });
  });

  it('emits the content on a blur without a press', async () => {
    const update = jest.fn();
    const editor = await renderBeside('<button>Outside</button>', { update });
    editor.view.dom.focus();
    await nextTick();
    editor.commands.setContent('<p>after</p>');

    outsideButton().focus();
    await nextTick();

    expect(update).toHaveBeenCalledWith('<p>after</p>');
  });

  it('does not minimize an editor that the click itself opens', async () => {
    const user = userEvent.setup();
    const minimize = jest.fn();
    const ready = jest.fn();
    render(
      {
        components: { TipTapEditor },
        data: () => ({ mode: 'view' }),
        template: `<div>
          <TipTapEditor value="<p>before</p>" :mode="mode" format="html" v-on="$listeners" />
          <div @click.stop><button @click="mode = 'edit'">Open</button></div>
        </div>`,
      },
      { listeners: { minimize, ready }, routes: new VueRouter() },
    );
    await waitFor(() => expect(ready).toHaveBeenCalled());

    await user.click(screen.getByRole('button', { name: 'Open' }));

    expect(minimize).not.toHaveBeenCalled();
  });
});

/**
 * Content stored before a field went inline-only can hold blocks, which ProseMirror
 * would weld together on load.
 */
describe('TipTapEditor — inline-only mode', () => {
  const BLOCKS = '<p>a</p><ul><li>b</li></ul><img src="x">';

  const renderEditor = async ({ inlineOnly, value = BLOCKS, format = 'html' }) => {
    const ready = jest.fn();
    const update = jest.fn();
    const { container, updateProps } = render(TipTapEditor, {
      props: {
        value,
        mode: 'edit',
        format,
        inlineOnly,
        imageProcessor: { ACCEPTED_MIME_TYPES: ['image/png'] },
      },
      listeners: { ready, update },
      routes: new VueRouter(),
    });
    await waitFor(() => expect(ready).toHaveBeenCalled());
    await nextTick();
    return { container, update, updateProps, editor: ready.mock.calls[0][0] };
  };

  const minimize = () =>
    userEvent.setup().click(screen.getByRole('button', { name: 'Minimize Toolbar' }));

  it('shows stored blocks as one inline run without saving on minimize', async () => {
    const { update, editor } = await renderEditor({ inlineOnly: true });

    await minimize();

    expect(editor.getHTML()).toBe('a b');
    expect(update).not.toHaveBeenCalled();
  });

  it('reads and writes HTML whatever the format', async () => {
    const value = '<p>a <strong>b</strong></p><p>c</p>';
    const { update, editor } = await renderEditor({ inlineOnly: true, value, format: 'markdown' });

    editor.commands.insertContentAt(editor.state.doc.content.size, ' d');
    await minimize();

    expect(update).toHaveBeenLastCalledWith('a <strong>b</strong> c d');
  });

  it('flattens blocks set after it loads', async () => {
    const { update, updateProps, editor } = await renderEditor({ inlineOnly: true, value: 'x' });
    await updateProps({ value: BLOCKS });

    await minimize();

    expect(editor.getHTML()).toBe('a b');
    expect(update).not.toHaveBeenCalled();
  });

  it('reports the original value when the author undoes a saved edit', async () => {
    const { update, updateProps, editor } = await renderEditor({
      inlineOnly: false,
      value: 'before',
    });
    editor.commands.insertContentAt(7, ' after');
    await minimize();
    expect(update).toHaveBeenLastCalledWith('<p>before after</p>');
    await updateProps({ value: '<p>before after</p>' });

    editor.commands.undo();
    await minimize();
    expect(update).toHaveBeenLastCalledWith('before');
  });

  it('keeps blocks without it', async () => {
    const { update, editor } = await renderEditor({ inlineOnly: false });

    await minimize();

    expect(editor.getHTML()).toContain('<ul><li><p>b</p></li></ul>');
    expect(editor.getHTML()).toContain('<img');
    expect(update).not.toHaveBeenCalled();
  });

  it('marks the editor single-line', async () => {
    const { container } = await renderEditor({ inlineOnly: true });

    expect(screen.getByRole('textbox', { name: /text editor/ })).toHaveAttribute(
      'aria-multiline',
      'false',
    );
    expect(container.querySelector('[contenteditable]')).toHaveAttribute('aria-multiline', 'false');
  });

  it('leaves a full editor multi-line', async () => {
    const { container } = await renderEditor({ inlineOnly: false });

    expect(screen.getByRole('textbox', { name: /text editor/ })).toHaveAttribute(
      'aria-multiline',
      'true',
    );
    expect(container.querySelector('[contenteditable]')).not.toHaveAttribute('aria-multiline');
  });

  it('ignores a dropped file', async () => {
    const { container } = await renderEditor({ inlineOnly: true });
    const file = new File([''], 'image.png', { type: 'image/png' });

    await fireEvent.drop(container.querySelector('.editor-content'), {
      dataTransfer: { files: [file] },
    });

    expect(screen.queryAllByRole('dialog')).toEqual([]);
  });
});

describe('TipTapEditor — focusing when it switches into edit mode', () => {
  // Switched to edit mode, with autofocus, as soon as it mounts: before the editor is ready.
  const renderOpenedAtOnce = () => {
    const ready = jest.fn();
    render(
      {
        components: { TipTapEditor },
        data: () => ({ mode: 'view', autofocus: false }),
        mounted() {
          this.mode = 'edit';
          this.autofocus = true;
        },
        template: `<TipTapEditor
          value="<p>question</p>"
          format="html"
          :mode="mode"
          :autofocus="autofocus"
          @ready="$listeners.ready"
        />`,
      },
      { listeners: { ready }, routes: new VueRouter() },
    );
    return ready;
  };

  it('takes focus once it is ready when it was switched before then', async () => {
    // A browser can paint, and run TipTap's focus, before the timeout in which TipTap puts its
    // content into the page; jsdom always runs the timeout first.
    const requestAnimationFrame = jest
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation(callback => callback());
    try {
      const ready = renderOpenedAtOnce();
      await waitFor(() => expect(ready).toHaveBeenCalled());
      await waitFor(() => expect(document.activeElement.closest('.ProseMirror')).not.toBeNull());
    } finally {
      requestAnimationFrame.mockRestore();
    }
  });
});
