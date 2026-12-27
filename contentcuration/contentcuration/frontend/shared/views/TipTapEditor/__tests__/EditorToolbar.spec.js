import { render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { ref, nextTick } from 'vue';
import VueRouter from 'vue-router';
import { Extension } from '@tiptap/core';
import useKResponsiveWindow from 'kolibri-design-system/lib/composables/useKResponsiveWindow';
import EditorToolbar from '../TipTapEditor/components/EditorToolbar.vue';
import { getTipTapEditorStrings } from '../TipTapEditor/TipTapEditorStrings';
import { useEditor } from '../TipTapEditor/composables/useEditor';
import { stubClipboard, stubProseMirrorLayout, tabIn } from 'shared/utils/testing';

jest.mock('kolibri-design-system/lib/composables/useKResponsiveWindow', () => {
  const windowIsSmall = require('vue').ref(false);
  return {
    __esModule: true,
    default: () => ({ windowIsSmall }),
  };
});

const {
  textFormatOptionsWithCurrent$,
  currentTextFormat$,
  formatNormal$,
  alignRight$,
  bold$,
  italic$,
  underline$,
  strikethrough$,
  subscript$,
  superscript$,
  mathFormula$,
  bulletList$,
  numberedList$,
  insertImage$,
  codeBlock$,
  copy$,
  paste$,
  pasteOptionsMenu$,
  pasteWithoutFormatting$,
  formatHeader1$,
  formatHeader2$,
  moreButtonText$,
} = getTipTapEditorStrings();

const formatButtonName = format => textFormatOptionsWithCurrent$({ format });

// Every editor read the toolbar makes while rendering: undo/redo availability,
// mark state, the alignment probe in `getEffectiveAlignment`, and the
// transaction listener in `FormatDropdown`. `commands` records the chained
// commands that run.
function makeEditorStub({ canUndo = true, canRedo = false, isActive = () => false } = {}) {
  const commands = [];
  const chain = new Proxy(
    {},
    {
      get: (target, name) =>
        name === 'run'
          ? () => true
          : (...args) => {
              commands.push([name, ...args]);
              return chain;
            },
    },
  );
  return {
    commands,
    chain: () => chain,
    isActive,
    can: () => ({ undo: () => canUndo, redo: () => canRedo }),
    state: {
      selection: { from: 0, to: 0, empty: true },
      doc: { nodesBetween: () => {} },
    },
    view: { domAtPos: () => ({ node: document.createElement('div') }) },
    on: () => {},
    off: () => {},
  };
}

// In jsdom every control measures 0 wide, so KListWithOverflow restores them all
// and drops the more button — two ticks after the first render.
async function renderToolbar(editorOptions, { insertActions = [], inlineOnly = false } = {}) {
  const user = userEvent.setup();
  const editor = makeEditorStub(editorOptions);
  const insertActionsRef = ref(insertActions);
  const { container } = render(EditorToolbar, {
    provide: {
      editor: ref(editor),
      insertActions: insertActionsRef,
      inlineOnly,
      insertContext: ref({
        editor,
        selection: { empty: true, spansLines: false, hasCursor: true },
        canInsertNode: () => true,
      }),
    },
    router: new VueRouter(),
  });
  await nextTick();
  await nextTick();
  // Every button, not only the `data-toolbar-item` ones: an unmarked control
  // would be a second tab stop.
  return {
    user,
    editor,
    container,
    insertActions: insertActionsRef,
    controls: within(container).getAllByRole('button'),
  };
}

function renderWithEditor(content, { inlineOnly = false, extensions = [] } = {}) {
  const { initializeEditor, editor } = useEditor();
  initializeEditor(content, 'edit', { inlineOnly, extensions });
  const { unmount } = render(EditorToolbar, {
    provide: { editor, inlineOnly, insertActions: ref([]), insertContext: ref(null) },
    router: new VueRouter(),
  });
  // The toolbar reads the editor as it re-renders, so it goes first.
  const teardown = () => {
    unmount();
    editor.value.destroy();
  };
  return { editor: editor.value, teardown };
}

describe('EditorToolbar roving tabindex', () => {
  it('is a single tab stop, on the first control', async () => {
    const { user, container, controls } = await renderToolbar();
    expect(controls.length).toBeGreaterThan(1);

    await tabIn(user);
    expect(controls[0]).toHaveFocus();

    await user.tab({ shift: true });
    expect(container).not.toContainElement(document.activeElement);
  });

  it('moves focus to the next control on ArrowRight', async () => {
    const { user, controls } = await renderToolbar();
    controls[0].focus();

    await user.keyboard('{ArrowRight}');

    expect(controls[1]).toHaveFocus();
  });

  it('wraps from the first control to the last on ArrowLeft', async () => {
    const { user, controls } = await renderToolbar();
    controls[0].focus();

    await user.keyboard('{ArrowLeft}');

    expect(controls[controls.length - 1]).toHaveFocus();
  });

  it('arrows on and off the format dropdown trigger like any other control', async () => {
    const { user, controls } = await renderToolbar();
    const index = controls.indexOf(
      screen.getByRole('button', { name: formatButtonName(formatNormal$()) }),
    );
    controls[index - 1].focus();

    await user.keyboard('{ArrowRight}');
    expect(controls[index]).toHaveFocus();

    await user.keyboard('{ArrowRight}');
    expect(controls[index + 1]).toHaveFocus();
  });

  it.each(['{Enter}', ' '])('opens the format dropdown with %p', async key => {
    const { user } = await renderToolbar();
    screen.getByRole('button', { name: formatButtonName(formatNormal$()) }).focus();

    await user.keyboard(key);

    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('keeps the tab stop on an unavailable control', async () => {
    const { user, controls } = await renderToolbar({ canUndo: false });

    await tabIn(user);

    expect(controls[0]).toHaveAttribute('aria-disabled', 'true');
    expect(controls[0]).toHaveFocus();
  });
});

describe('EditorToolbar contributed insert actions', () => {
  const inline = { name: 'inline', title: 'Insert inline', icon: 'add', handler: jest.fn() };

  it('stays a single tab stop with a contributed control', async () => {
    const { user, container, controls } = await renderToolbar({}, { insertActions: [inline] });
    expect(controls).toContain(screen.getByRole('button', { name: 'Insert inline' }));

    await tabIn(user);
    expect(controls[0]).toHaveFocus();

    await user.tab();
    expect(container).not.toContainElement(document.activeElement);
  });

  const prominent = {
    ...inline,
    name: 'prominent',
    title: 'Insert prominent',
    prominent: true,
    handler: jest.fn(),
  };

  it.each([inline, prominent])('arrows onto and off a contributed control: $name', async action => {
    const { user, controls } = await renderToolbar({}, { insertActions: [inline, prominent] });
    const index = controls.indexOf(screen.getByRole('button', { name: action.title }));
    controls[index - 1].focus();

    await user.keyboard('{ArrowRight}');
    expect(controls[index]).toHaveFocus();

    await user.keyboard('{ArrowRight}');
    expect(controls[index + 1]).toHaveFocus();
  });

  it('keeps the tab stop on an unavailable contributed control', async () => {
    const { user, controls } = await renderToolbar(
      {},
      { insertActions: [{ ...inline, isAvailable: () => false }] },
    );
    const button = screen.getByRole('button', { name: 'Insert inline' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    controls[controls.indexOf(button) - 1].focus();
    await user.keyboard('{ArrowRight}');
    expect(button).toHaveFocus();

    await user.tab({ shift: true });
    await tabIn(user);

    expect(button).toHaveFocus();
  });

  it('shows a prominent action labelled, immediately before minimize', async () => {
    const { controls } = await renderToolbar({}, { insertActions: [inline, prominent] });
    const prominentButton = screen.getByRole('button', { name: 'Insert prominent' });

    expect(prominentButton).toHaveTextContent('Insert prominent');
    expect(screen.getByRole('button', { name: 'Insert inline' })).not.toHaveTextContent(
      'Insert inline',
    );
    expect(controls.at(-2)).toBe(prominentButton);
    expect(controls.at(-1)).toBe(screen.getByRole('button', { name: 'Minimize Toolbar' }));
  });

  describe('in a small window', () => {
    const { windowIsSmall } = useKResponsiveWindow();
    beforeEach(() => {
      windowIsSmall.value = true;
    });
    afterEach(() => {
      windowIsSmall.value = false;
    });

    it('shows a prominent action as an icon button, still named', async () => {
      const action = { ...prominent, handler: jest.fn() };
      const { user } = await renderToolbar({}, { insertActions: [action] });
      const prominentButton = screen.getByRole('button', { name: 'Insert prominent' });

      expect(prominentButton).not.toHaveTextContent('Insert prominent');
      expect(prominentButton.querySelector('svg')).toBeInTheDocument();

      await user.click(prominentButton);
      expect(action.handler).toHaveBeenCalledTimes(1);
    });
  });

  it.each([inline, prominent])("shows a contributed action's KDS icon: $name", async action => {
    await renderToolbar({}, { insertActions: [action] });

    const button = screen.getByRole('button', { name: action.title });
    expect(button.querySelector('svg')).not.toBeNull();
    expect(button.querySelector('img')).toBeNull();
  });

  it.each([false, null])(
    'agrees across controls when isAvailable returns %p',
    async availability => {
      const plain = { ...inline, handler: jest.fn(), isAvailable: () => availability };
      const loud = { ...prominent, handler: jest.fn(), isAvailable: () => availability };
      const { user } = await renderToolbar({}, { insertActions: [plain, loud] });

      for (const action of [plain, loud]) {
        const button = screen.getByRole('button', { name: action.title });
        expect(button).toHaveAttribute('aria-disabled', 'true');
        await user.click(button);
        expect(action.handler).not.toHaveBeenCalled();
      }
    },
  );

  it('keeps an unavailable prominent action focusable, and does not run it', async () => {
    const blocked = { ...prominent, handler: jest.fn(), isAvailable: () => false };
    const { user, controls } = await renderToolbar({}, { insertActions: [blocked] });
    const button = screen.getByRole('button', { name: blocked.title });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toBeEnabled();
    controls[controls.indexOf(button) - 1].focus();

    await user.keyboard('{ArrowRight}');
    expect(button).toHaveFocus();

    await user.keyboard('{Enter}');
    await user.click(button);
    expect(blocked.handler).not.toHaveBeenCalled();
  });

  it("runs the prominent action's handler", async () => {
    const { user } = await renderToolbar({}, { insertActions: [prominent] });

    await user.click(screen.getByRole('button', { name: 'Insert prominent' }));

    expect(prominent.handler).toHaveBeenCalledTimes(1);
    expect(prominent.handler.mock.calls[0][0].selection).toEqual({
      empty: true,
      spansLines: false,
      hasCursor: true,
    });
  });
});

describe('EditorToolbar alignment control', () => {
  // The action itself was always defined; what changed is that the toolbar no longer
  // hides it, so the assertion has to be on what renders.
  it('renders the alignment control', async () => {
    await renderToolbar();

    expect(screen.getByRole('button', { name: alignRight$() })).toBeInTheDocument();
  });
});

describe('EditorToolbar in an inline-only editor', () => {
  const INLINE_TOOLS = [
    bold$(),
    italic$(),
    underline$(),
    strikethrough$(),
    subscript$(),
    superscript$(),
    mathFormula$(),
  ];
  const BLOCK_TOOLS = [
    formatButtonName(formatNormal$()),
    bulletList$(),
    numberedList$(),
    alignRight$(),
    insertImage$(),
    codeBlock$(),
  ];

  it('offers the inline tools', async () => {
    await renderToolbar({}, { inlineOnly: true });

    for (const name of INLINE_TOOLS) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
  });

  it('leaves out every block tool', async () => {
    await renderToolbar({}, { inlineOnly: true });

    for (const name of BLOCK_TOOLS) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('renders no empty group', async () => {
    const { container } = await renderToolbar({}, { inlineOnly: true });

    for (const group of within(container).getAllByRole('group')) {
      expect(within(group).queryAllByRole('button')).not.toEqual([]);
    }
  });

  it('keeps the block tools in an editor that is not inline-only', async () => {
    await renderToolbar();

    for (const name of BLOCK_TOOLS) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
  });
});

describe('EditorToolbar paste', () => {
  stubProseMirrorLayout();
  stubClipboard();

  // After `userEvent.setup()`, which installs its own clipboard; jsdom's Blob has no `text()`.
  const setClipboard = (type, data) => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        read: async () => [{ types: [type], getType: async () => ({ text: async () => data }) }],
        readText: async () => data,
      },
    });
  };

  const renderWithClipboard = (type, data, { inlineOnly = true, extensions = [] } = {}) => {
    const user = userEvent.setup();
    setClipboard(type, data);
    const rendered = renderWithEditor('', { inlineOnly, extensions });
    teardown = rendered.teardown;
    return { user, editor: rendered.editor };
  };

  let teardown;
  afterEach(() => teardown());

  const pasteFromToolbar = async (type, data, editorOptions) => {
    const { user, editor } = renderWithClipboard(type, data, editorOptions);
    await user.click(await screen.findByRole('button', { name: paste$() }));
    return editor;
  };

  const pasteWithoutFormattingFromToolbar = async (text, editorOptions) => {
    const { user, editor } = renderWithClipboard('text/plain', text, editorOptions);
    await user.click(await screen.findByRole('button', { name: pasteOptionsMenu$() }));
    await user.click(within(screen.getByRole('menu')).getByText(pasteWithoutFormatting$()));
    return editor;
  };

  describe('in an editor that is not inline-only', () => {
    const fullEditor = { inlineOnly: false };

    it('applies extensions’ paste transforms to pasted HTML', async () => {
      const ReplacePastedHTML = Extension.create({
        name: 'replacePastedHTML',
        transformPastedHTML: () => '<p>replaced</p>',
      });
      const editor = await pasteFromToolbar('text/html', '<p>a</p>', {
        ...fullEditor,
        extensions: [ReplacePastedHTML],
      });

      await waitFor(() => expect(editor.getHTML()).toBe('<p>replaced</p>'));
    });

    it('pastes each line of plain text as a paragraph', async () => {
      const editor = await pasteFromToolbar('text/plain', 'a\nb', fullEditor);

      await waitFor(() => expect(editor.getHTML()).toBe('<p>a</p><p>b</p>'));
    });

    it('keeps markup in text pasted without formatting as text', async () => {
      const editor = await pasteWithoutFormattingFromToolbar('<b>a</b>', fullEditor);

      await waitFor(() => expect(editor.getHTML()).toBe('<p>&lt;b&gt;a&lt;/b&gt;</p>'));
    });
  });

  it('inserts pasted blocks as one inline run', async () => {
    const editor = await pasteFromToolbar('text/html', '<h1>a</h1><ul><li>b</li></ul>');

    await waitFor(() => expect(editor.getHTML()).toBe('a b'));
  });

  it('inserts a pasted phrase as text', async () => {
    const editor = await pasteFromToolbar('text/html', '<span>a</span> b');

    await waitFor(() => expect(editor.getHTML()).toBe('a b'));
  });

  it('joins the lines of pasted plain text with a space', async () => {
    const editor = await pasteFromToolbar('text/plain', 'a\nb');

    await waitFor(() => expect(editor.getHTML()).toBe('a b'));
  });

  it('joins the lines of text pasted without formatting with a space', async () => {
    const editor = await pasteWithoutFormattingFromToolbar('a\r\nb');

    await waitFor(() => expect(editor.getHTML()).toBe('a b'));
  });
});

describe('EditorToolbar copy', () => {
  stubProseMirrorLayout();
  const clipboard = stubClipboard();
  const formula = '<span data-latex="x^2"></span>';

  let editor;
  let teardown;
  const renderAndCopy = async (content, select) => {
    ({ editor, teardown } = renderWithEditor(content));
    select(editor.commands);
    await userEvent.click(await screen.findByRole('button', { name: copy$() }));
  };

  afterEach(() => teardown());

  it('puts the HTML on the clipboard that Ctrl+C does', async () => {
    await renderAndCopy(`<p>a ${formula} b</p><p>second</p>`, commands => commands.selectAll());
    await waitFor(async () => expect(await clipboard.read()).not.toBeNull());
    const { 'text/html': html } = await clipboard.read();

    // user-event copies from the focused element, and a detached one takes no focus.
    document.body.appendChild(editor.view.dom);
    editor.view.focus();
    const keyboardCopy = await userEvent.copy();
    expect(html).toBe(keyboardCopy.getData('text/html'));
  });

  it('puts each block and line break of the selection on its own line of plain text', async () => {
    await renderAndCopy(
      '<ul><li><p>one</p></li><li><p>two</p></li></ul><p>three<br>four</p>',
      commands => commands.selectAll(),
    );

    await waitFor(async () =>
      expect((await clipboard.read())?.['text/plain']).toBe('one\ntwo\nthree\nfour'),
    );
  });

  it('copies a formula that pastes as a formula', async () => {
    await renderAndCopy(`<p>a ${formula} b</p>`, commands =>
      commands.setTextSelection({ from: 3, to: 4 }),
    );
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    await userEvent.click(screen.getByRole('button', { name: paste$() }));

    await waitFor(() => expect(editor.getHTML()).toBe(`<p>a ${formula} b${formula}</p>`));
  });
});

describe('EditorToolbar dropdown menus', () => {
  // A menu rendered inside the toolbar is clipped by any ancestor that hides its overflow.
  it.each([
    ['format', () => formatButtonName(formatNormal$())],
    ['paste', pasteOptionsMenu$],
  ])('opens the %s menu outside the toolbar', async (name, label) => {
    const { user, container } = await renderToolbar();

    await user.click(screen.getByRole('button', { name: label() }));

    expect(screen.getByRole('menu')).toBeVisible();
    expect(container).not.toContainElement(screen.getByRole('menu'));
  });

  describe('when the toolbar narrows', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    // jsdom measures every control 0 wide, so nothing collapses until they have a width.
    // It has no ResizeObserver either: a change to the toolbar's items stands in for the
    // resize that makes KListWithOverflow measure them again.
    function narrowToolbar(insertActions) {
      jest.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        bottom: 32,
        right: 100,
        width: 100,
        height: 32,
      });
      insertActions.value = [
        { name: 'widget', title: 'Insert widget', icon: 'add', handler: jest.fn() },
      ];
    }

    async function openPasteMenu(user) {
      const trigger = screen.getByRole('button', { name: pasteOptionsMenu$() });
      await user.click(trigger);
      expect(screen.getByRole('menu')).toBeVisible();
      return trigger;
    }

    // KListWithOverflow keeps the collapsed paste button in the DOM, hidden, while the menu
    // is rendered outside the toolbar.
    it('closes the paste menu when the paste button collapses into More', async () => {
      const { user, insertActions } = await renderToolbar();
      const trigger = await openPasteMenu(user);

      narrowToolbar(insertActions);

      await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
    });

    it('hands the focus to More when the open paste menu collapses into it', async () => {
      const { user, insertActions } = await renderToolbar();
      await openPasteMenu(user);

      narrowToolbar(insertActions);

      await waitFor(() =>
        expect(screen.getByRole('button', { name: moreButtonText$() })).toHaveFocus(),
      );
    });

    // The menu is rendered outside More, so focus in it has left the button.
    it.each([
      ['More', (user, more) => more.focus()],
      [
        'its open menu',
        async (user, more) => {
          await user.click(more);
          expect(screen.getByRole('menu')).toContainElement(document.activeElement);
        },
      ],
    ])('hands the focus from %s to the first restored control when it widens', async (_, focus) => {
      const { user, insertActions } = await renderToolbar();
      const bold = screen.getByRole('button', { name: bold$() });
      narrowToolbar(insertActions);
      await waitFor(() => expect(bold).not.toBeVisible());
      await focus(user, screen.getByRole('button', { name: moreButtonText$() }));

      jest.restoreAllMocks();
      insertActions.value = [];

      await waitFor(() =>
        expect(screen.queryByRole('button', { name: moreButtonText$() })).not.toBeInTheDocument(),
      );
      expect(bold).toHaveFocus();
    });
  });

  it('shows the format at the cursor on its trigger', async () => {
    await renderToolbar({
      isActive: (name, attrs) => name === 'heading' && attrs?.level === 2,
    });

    expect(
      screen.getByRole('button', { name: formatButtonName(formatHeader2$()) }),
    ).toHaveTextContent(formatHeader2$());
  });

  describe('as the cursor moves between formats', () => {
    stubProseMirrorLayout();

    let editor;
    let teardown;
    beforeEach(() => {
      ({ editor, teardown } = renderWithEditor('<p>a</p><h2>b</h2>'));
    });
    afterEach(() => teardown());

    const IN_PARAGRAPH = 1;
    const IN_HEADING = 4;

    it('names the format at the cursor on its trigger', async () => {
      editor.commands.setTextSelection(IN_PARAGRAPH);
      const button = await screen.findByRole('button', {
        name: formatButtonName(formatNormal$()),
      });

      editor.commands.setTextSelection(IN_HEADING);
      await waitFor(() => expect(button).toHaveAccessibleName(formatButtonName(formatHeader2$())));
    });

    it('tells screen readers which menu option is the format at the cursor', async () => {
      const user = userEvent.setup();
      editor.commands.setTextSelection(IN_HEADING);

      await user.click(
        await screen.findByRole('button', { name: formatButtonName(formatHeader2$()) }),
      );

      const menu = within(screen.getByRole('menu'));
      expect(menu.getByText(currentTextFormat$({ format: formatHeader2$() }))).toBeInTheDocument();
      expect(
        menu.queryByText(currentTextFormat$({ format: formatNormal$() })),
      ).not.toBeInTheDocument();
      expect(menu.getByText(formatHeader2$())).toHaveAttribute('aria-hidden', 'true');
      expect(menu.getByText(formatNormal$())).not.toHaveAttribute('aria-hidden');
    });
  });

  it('applies the chosen format', async () => {
    const { user, editor } = await renderToolbar();
    await user.click(screen.getByRole('button', { name: formatButtonName(formatNormal$()) }));

    await user.click(within(screen.getByRole('menu')).getByText(formatHeader1$()));

    expect(editor.commands).toContainEqual(['toggleHeading', { level: 1 }]);
  });
});
