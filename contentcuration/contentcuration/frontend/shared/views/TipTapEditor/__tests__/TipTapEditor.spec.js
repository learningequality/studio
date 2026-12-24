import { fireEvent, render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { nextTick } from 'vue';
import VueRouter from 'vue-router';
import TipTapEditor from '../TipTapEditor/TipTapEditor.vue';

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

  it('emits blur, after the content written before: minimizing leaves it', async () => {
    const user = userEvent.setup();
    const update = jest.fn();
    const blur = jest.fn();
    const editor = await renderEditor({ update, blur });
    editor.commands.setContent('<p>after</p>');

    await minimize(user);

    expect(blur).toHaveBeenCalledTimes(1);
    expect(update.mock.invocationCallOrder.at(-1)).toBeLessThan(blur.mock.invocationCallOrder[0]);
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

describe('TipTapEditor — reporting that the author left it', () => {
  const renderBeside = async listeners => {
    const ready = jest.fn();
    render(
      {
        components: { TipTapEditor },
        template: `<div>
          <TipTapEditor value="<p>before</p>" mode="edit" format="html" v-on="$listeners" />
          <button>Outside</button>
        </div>`,
      },
      { listeners: { ...listeners, ready }, routes: new VueRouter() },
    );
    await waitFor(() => expect(ready).toHaveBeenCalled());
    await nextTick();
    const editor = ready.mock.calls[0][0];
    editor.view.dom.focus();
    await nextTick();
    // Settles the DOM selection focus left, whose late selectionchange would otherwise
    // measure it with layout APIs jsdom lacks.
    editor.commands.setContent('<p>before</p>');
    return editor;
  };

  const outsideButton = () => screen.getByRole('button', { name: 'Outside' });

  it('emits blur when focus leaves it, after the content written before', async () => {
    const update = jest.fn();
    const blur = jest.fn();
    const editor = await renderBeside({ update, blur });
    editor.commands.setContent('<p>after</p>');

    outsideButton().focus();
    await nextTick();

    expect(blur).toHaveBeenCalledTimes(1);
    expect(update.mock.invocationCallOrder[0]).toBeLessThan(blur.mock.invocationCallOrder[0]);
  });

  it('does not emit blur when focus moves to its toolbar', async () => {
    const blur = jest.fn();
    const editor = await renderBeside({ blur });
    const toolbarButton = within(editor.view.dom.closest('.editor-container')).getAllByRole(
      'button',
    )[0];

    toolbarButton.focus();
    await nextTick();

    expect(blur).not.toHaveBeenCalled();
  });

  it('emits blur once when a click outside both moves focus out and minimizes it', async () => {
    const user = userEvent.setup();
    const blur = jest.fn();
    const minimize = jest.fn();
    await renderBeside({ blur, minimize });

    await user.click(outsideButton());

    expect(minimize).toHaveBeenCalledTimes(1);
    expect(blur).toHaveBeenCalledTimes(1);
  });

  it('emits blur again once focus has come back into it', async () => {
    const blur = jest.fn();
    const editor = await renderBeside({ blur });
    outsideButton().focus();
    await nextTick();

    editor.view.dom.focus();
    await nextTick();
    outsideButton().focus();
    await nextTick();

    expect(blur).toHaveBeenCalledTimes(2);
  });

  it('holds back blur during a press until the press is released', async () => {
    // Emitted at mousedown, a parent's re-render can move the pressed target out from
    // under the pointer before the click lands.
    const user = userEvent.setup();
    const blur = jest.fn();
    await renderBeside({ blur });

    await user.pointer({ keys: '[MouseLeft>]', target: outsideButton() });
    await nextTick();
    expect(outsideButton()).toHaveFocus();
    expect(blur).not.toHaveBeenCalled();

    await user.pointer({ keys: '[/MouseLeft]', target: outsideButton() });

    expect(blur).toHaveBeenCalledTimes(1);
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
    return { container, update, updateProps };
  };

  const minimize = () =>
    userEvent.setup().click(screen.getByRole('button', { name: 'Minimize Toolbar' }));

  it('saves stored blocks back as one inline run', async () => {
    const { update } = await renderEditor({ inlineOnly: true });

    await minimize();

    expect(update).toHaveBeenLastCalledWith('a b');
  });

  it('reads and writes HTML whatever the format', async () => {
    const value = '<p>a <strong>b</strong></p><p>c</p>';
    const { update } = await renderEditor({ inlineOnly: true, value, format: 'markdown' });

    await minimize();

    expect(update).toHaveBeenLastCalledWith('a <strong>b</strong> c');
  });

  it('flattens blocks set after it loads', async () => {
    const { update, updateProps } = await renderEditor({ inlineOnly: true, value: 'x' });
    await updateProps({ value: BLOCKS });

    await minimize();

    expect(update).toHaveBeenLastCalledWith('a b');
  });

  it('keeps blocks without it', async () => {
    const { update } = await renderEditor({ inlineOnly: false });

    await minimize();

    const saved = update.mock.calls.at(-1)[0];
    expect(saved).toContain('<ul><li><p>b</p></li></ul>');
    expect(saved).toContain('<img');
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
  // Focusing scrolls the caret into view, which reads layout that jsdom doesn't have.
  const rect = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
  beforeAll(() => {
    Range.prototype.getClientRects = () => [rect];
    Range.prototype.getBoundingClientRect = () => rect;
    Element.prototype.getClientRects = () => [rect];
  });
  afterAll(() => {
    delete Range.prototype.getClientRects;
    delete Range.prototype.getBoundingClientRect;
    delete Element.prototype.getClientRects;
  });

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
