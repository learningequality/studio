import { computed, inject } from 'vue';
import { getTipTapEditorStrings } from '../TipTapEditorStrings';

/**
 * Evaluates a contributed insert action against the editor's insert context.
 * `isActive` and `isAvailable` may be booleans or predicates of the context.
 * Its `icon` names a KDS icon, so it becomes `kIcon`: built-in `icon`s are image URLs.
 * Its `handler` does nothing while the action is unavailable.
 * `contributed` tells it apart from the built-in insert tools.
 */
export function resolveInsertAction({ icon, ...action }, insertContext) {
  const evaluate = value => (typeof value === 'function' ? value(insertContext.value) : value);
  const isAvailable = action.isAvailable === undefined || Boolean(evaluate(action.isAvailable));
  return {
    ...action,
    kIcon: icon,
    contributed: true,
    isActive: evaluate(action.isActive),
    isAvailable,
    handler: () => {
      if (isAvailable) action.handler(insertContext.value);
    },
  };
}

export function useToolbarActions(emit) {
  const editor = inject('editor', null);
  const insertContext = inject('insertContext', null);
  const contributedInsertActions = inject('insertActions', null);
  const inlineOnly = inject('inlineOnly', false);

  /**
   * Drop the actions marked `hide`, and in an inline-only editor those marked `blockOnly`.
   * Every toolbar honours this — the desktop one and the mobile bars alike. A `hide` action
   * stays defined, with the reason it is not offered, so restoring it is a matter of
   * deleting one flag.
   */
  const visible = actions =>
    actions.filter(action => !action.hide && !(inlineOnly && action.blockOnly));

  // helper
  const getEffectiveAlignment = editorInstance => {
    if (!editorInstance) return 'left';

    const isLeftAligned = editorInstance.isActive({ textAlign: 'left' });
    const isRightAligned = editorInstance.isActive({ textAlign: 'right' });

    if (isLeftAligned) return 'left';
    if (isRightAligned) return 'right';

    const { from } = editorInstance.state.selection;
    const dom = editorInstance.view.domAtPos(from).node;
    const el = dom.nodeType === 1 ? dom : dom.parentElement;

    return el ? window.getComputedStyle(el).textAlign : 'left';
  };

  const {
    undo$,
    redo$,
    bold$,
    italic$,
    underline$,
    strikethrough$,
    bulletList$,
    numberedList$,
    subscript$,
    superscript$,
    insertImage$,
    insertLink$,
    mathFormula$,
    codeBlock$,
    clipboardAccessFailed$,
    paste$,
    pasteWithoutFormatting$,
    alignLeft$,
    alignRight$,
  } = getTipTapEditorStrings();

  // Action handlers
  const handleUndo = () => {
    if (editor?.value) {
      editor.value.chain().focus().undo().run();
    }
  };

  const handleRedo = () => {
    if (editor?.value) {
      editor.value.chain().focus().redo().run();
    }
  };

  const handleBold = () => {
    if (editor?.value) {
      editor.value.chain().focus().toggleBold().run();
    }
  };

  const handleItalic = () => {
    if (editor?.value) {
      editor.value.chain().focus().toggleItalic().run();
    }
  };

  const handleUnderline = () => {
    if (editor?.value) {
      editor.value.chain().focus().toggleUnderline().run();
    }
  };

  const handleStrikethrough = () => {
    if (editor?.value) {
      editor.value.chain().focus().toggleStrike().run();
    }
  };

  // Copy with formatting
  const handleCopy = async () => {
    if (!editor.value) return;

    const { state } = editor.value;
    const { from, to } = state.selection;

    if (from === to) return; // No selection

    // Get selected text for plain text fallback
    const selectedText = state.doc.textBetween(from, to, '\n');

    try {
      // Get HTML directly from the current selection
      const selection = window.getSelection();
      if (selection.rangeCount > 0) {
        const range = selection.getRangeAt(0);
        const container = document.createElement('div');
        container.appendChild(range.cloneContents());

        // Process math elements specifically
        const mathFields = container.querySelectorAll('math-field, [data-latex]');
        mathFields.forEach(mathField => {
          const latex =
            mathField.getAttribute('data-latex') ?? mathField.getAttribute('value') ?? '';
          const span = document.createElement('span');
          span.className = 'math-inline';
          span.setAttribute('data-latex', latex);
          span.textContent = `\\(${latex}\\)`;
          mathField.parentNode.replaceChild(span, mathField);
        });

        // Remove elements marked with data-copy-ignore
        const copyIgnoreElements = container.querySelectorAll('[data-copy-ignore]');
        copyIgnoreElements.forEach(el => el.remove());

        // Remove Vue-specific attributes and wrapper divs
        const allElements = container.querySelectorAll('*');
        allElements.forEach(el => {
          // Remove Vue data attributes
          Array.from(el.attributes).forEach(attr => {
            if (
              attr.name.startsWith('data-v-') ||
              attr.name === 'data-node-view-wrapper' ||
              attr.name === 'contenteditable' ||
              attr.name === 'tabindex' ||
              attr.name === 'data-copy-ignore'
            ) {
              el.removeAttribute(attr.name);
            }
          });

          // Remove wrapper divs
          if (el.classList.contains('math-node-wrapper')) {
            while (el.firstChild) {
              el.parentNode.insertBefore(el.firstChild, el);
            }
            el.remove();
          }
        });

        const cleanHtml = container.innerHTML;

        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([cleanHtml], { type: 'text/html' }),
            'text/plain': new Blob([selectedText], { type: 'text/plain' }),
          }),
        ]);
      }
    } catch (err) {
      // Fallback to plain text
      await navigator.clipboard.writeText(selectedText);
    }
  };

  // Paste through ProseMirror, as a native paste does, so the editor's and its
  // extensions' paste props apply. `insertContent` skips them and parses text as HTML.
  const pasteText = text => {
    editor.value.commands.focus();
    editor.value.view.pasteText(text);
  };

  const pasteHTML = html => {
    editor.value.commands.focus();
    editor.value.view.pasteHTML(html);
  };

  const handlePaste = async () => {
    if (!editor.value) return;

    try {
      if (navigator.clipboard?.read) {
        const items = await navigator.clipboard.read();

        for (const item of items) {
          if (item.types.includes('text/html')) {
            const htmlBlob = await item.getType('text/html');
            const html = await htmlBlob.text();
            pasteHTML(html);
            return;
          }
          if (item.types.includes('text/plain')) {
            const textBlob = await item.getType('text/plain');
            const text = await textBlob.text();
            pasteText(text);
            return;
          }
        }
      }
    } catch (err) {
      editor.value.chain().focus().insertContent(clipboardAccessFailed$()).run();
    }
  };

  const handlePasteNoFormat = async () => {
    if (!editor.value) return;

    try {
      const text = await navigator.clipboard.readText();
      if (!text) return;

      // Note: Genereted this regex with the help of LLM.
      const normalized = text.replace(/\r\n/g, '\n');
      pasteText(normalized);
    } catch (err) {
      editor.value.chain().focus().insertContent(clipboardAccessFailed$()).run();
    }
  };

  const handleToggleAlign = () => {
    if (!editor?.value) return;

    const align = getEffectiveAlignment(editor.value);

    editor.value
      .chain()
      .focus()
      .setTextAlign(align === 'right' ? 'left' : 'right')
      .run();
  };

  const handleBulletList = () => {
    if (editor?.value) {
      editor.value.chain().focus().toggleBulletList().run();
    }
  };

  const handleNumberList = () => {
    if (editor?.value) {
      editor.value.chain().focus().toggleOrderedList().run();
    }
  };

  const handleSubscript = () => {
    if (editor?.value) {
      editor.value.chain().focus().toggleSubscript().run();
    }
  };

  const handleSuperscript = () => {
    if (editor?.value) {
      editor.value.chain().focus().toggleSuperscript().run();
    }
  };

  const handleInsertImage = target => {
    emit('insert-image', target);
  };

  const handleInsertLink = () => {
    emit('insert-link');
  };

  const handleMath = () => {
    emit('insert-math', event.currentTarget);
  };

  const handleCodeBlock = () => {
    if (editor?.value) {
      editor.value.chain().focus().toggleCodeBlock().run();
    }
  };

  const handleFormatChange = format => {
    if (!editor?.value) return;

    switch (format) {
      case 'normal':
        // Clear any existing formatting and set to paragraph
        editor.value.chain().focus().clearNodes().setParagraph().run();
        break;
      case 'h1':
        editor.value.chain().focus().toggleHeading({ level: 1 }).run();
        break;
      case 'h2':
        editor.value.chain().focus().toggleHeading({ level: 2 }).run();
        break;
      case 'h3':
        editor.value.chain().focus().toggleHeading({ level: 3 }).run();
        break;
      case 'small':
        // Convert to paragraph first, then apply small mark
        editor.value.chain().focus().setSmall().run();
        break;
      default:
        break;
    }
  };

  const handleClearFormat = () => {
    if (editor?.value) {
      editor.value.chain().focus().unsetAllMarks().run();
    }
  };

  const handleMinimize = () => {
    emit('minimize');
  };

  // Helper function to check if a mark is active
  const isMarkActive = markName => {
    return editor?.value?.isActive(markName) || false;
  };

  // Helper function to check if any of the main marks are active
  const hasClearableMark = () => {
    if (!editor?.value) return false;
    const { from, to, empty } = editor.value.state.selection;
    if (empty) {
      return false;
    }

    let hasMarks = false;
    editor.value.state.doc.nodesBetween(from, to, node => {
      if (node.marks.length > 0) {
        hasMarks = true;
      }
    });
    return hasMarks;
  };

  const isButtonAvailable = action => {
    if (!editor?.value) return false;

    switch (action) {
      case 'undo':
        return editor.value.can().undo();
      case 'redo':
        return editor.value.can().redo();
      case 'removeFormat':
        return hasClearableMark();
      default:
        return true;
    }
  };

  // Computed arrays for toolbar actions
  const historyActions = computed(() => [
    {
      name: 'undo',
      title: undo$(),
      icon: require('../../assets/icon-undo.svg'),
      handler: handleUndo,
      isAvailable: isButtonAvailable('undo'),
    },
    {
      name: 'redo',
      title: redo$(),
      icon: require('../../assets/icon-redo.svg'),
      handler: handleRedo,
      isAvailable: isButtonAvailable('redo'),
    },
  ]);

  const textActions = computed(() => [
    {
      name: 'bold',
      title: bold$(),
      icon: require('../../assets/icon-bold.svg'),
      handler: handleBold,
      isActive: isMarkActive('bold'),
    },
    {
      name: 'italic',
      title: italic$(),
      icon: require('../../assets/icon-italic.svg'),
      handler: handleItalic,
      isActive: isMarkActive('italic'),
    },
    {
      name: 'underline',
      title: underline$(),
      icon: require('../../assets/icon-underline.svg'),
      handler: handleUnderline,
      isActive: isMarkActive('underline'),
    },
    {
      name: 'strikethrough',
      title: strikethrough$(),
      icon: require('../../assets/icon-strikethrough.svg'),
      handler: handleStrikethrough,
      isActive: isMarkActive('strike'),
    },
  ]);

  const pasteActions = computed(() => [
    {
      name: 'paste',
      title: paste$(),
      icon: require('../../assets/icon-paste.svg'),
      handler: handlePaste,
    },
    {
      name: 'pasteNoFormat',
      title: pasteWithoutFormatting$(),
      icon: require('../../assets/icon-pasteNoFormat.svg'),
      handler: handlePasteNoFormat,
    },
  ]);

  const listActions = computed(() =>
    visible([
      {
        name: 'bulletList',
        title: bulletList$(),
        icon: require('../../assets/icon-bulletList.svg'),
        handler: handleBulletList,
        isActive: isMarkActive('bulletList'),
        shouldFlipInRtl: true,
        blockOnly: true,
      },
      {
        name: 'numberList',
        title: numberedList$(),
        icon: require('../../assets/icon-numberList.svg'),
        rtlIcon: require('../../assets/icon-numberListRTL.svg'),
        handler: handleNumberList,
        isActive: isMarkActive('orderedList'),
        blockOnly: true,
      },
    ]),
  );

  const scriptActions = computed(() => [
    {
      name: 'subscript',
      title: subscript$(),
      icon: require('../../assets/icon-subscript.svg'),
      rtlIcon: require('../../assets/icon-subscriptRTL.svg'),
      handler: handleSubscript,
      isActive: isMarkActive('subscript'),
    },
    {
      name: 'superscript',
      title: superscript$(),
      icon: require('../../assets/icon-superscript.svg'),
      rtlIcon: require('../../assets/icon-superscriptRTL.svg'),
      handler: handleSuperscript,
      isActive: isMarkActive('superscript'),
    },
  ]);

  const builtInInsertTools = computed(() =>
    visible([
      {
        name: 'image',
        title: insertImage$(),
        icon: require('../../assets/icon-insertImage.svg'),
        handler: handleInsertImage,
        blockOnly: true,
      },
      {
        name: 'link',
        title: insertLink$(),
        icon: require('../../assets/icon-link.svg'),
        isActive: isMarkActive('link'),
        handler: handleInsertLink,
        // Legacy conversion unwraps anchors, since one has nothing to navigate to on a
        // device with no internet access (utils/assessment/qti/convert.py). Hidden so the
        // editor does not offer what a converted question cannot keep.
        hide: true,
      },
      {
        name: 'math',
        title: mathFormula$(),
        icon: require('../../assets/icon-formula.svg'),
        handler: handleMath,
      },
      {
        name: 'code',
        title: codeBlock$(),
        icon: require('../../assets/icon-codeblock.svg'),
        handler: handleCodeBlock,
        isActive: isMarkActive('codeBlock'),
        blockOnly: true,
      },
    ]),
  );

  // Kept apart from the built-ins: a predicate reads the insert context, which
  // changes on every transaction.
  const resolvedInsertActions = computed(() =>
    visible(
      (contributedInsertActions?.value ?? []).map(action =>
        resolveInsertAction(action, insertContext),
      ),
    ),
  );

  const insertTools = computed(() => [...builtInInsertTools.value, ...resolvedInsertActions.value]);

  const minimizeAction = {
    name: 'minimize',
    title: 'Minimize Toolbar',
    icon: require('../../assets/icon-unfold.svg'),
    handler: handleMinimize,
  };

  const alignActions = computed(() => {
    // Reading the effective alignment computes the selection's style on every
    // transaction, for a button an inline-only editor never shows.
    if (inlineOnly) return [];
    const editorInstance = editor?.value;
    const effectiveAlign = getEffectiveAlignment(editorInstance);
    const effectiveRight = effectiveAlign === 'right';

    return [
      {
        name: 'toggleAlign',
        title: effectiveRight ? alignLeft$() : alignRight$(),
        icon: effectiveRight
          ? require('../../assets/icon-alignLeft.svg')
          : require('../../assets/icon-alignRight.svg'),
        handler: handleToggleAlign,
        isActive: false,
        isAvailable: !isMarkActive('codeBlock'),
      },
    ];
  });

  return {
    // Individual handlers
    handleUndo,
    handleRedo,
    handleBold,
    handleItalic,
    handleUnderline,
    handleStrikethrough,
    handleCopy,
    handlePaste,
    handlePasteNoFormat,
    handleToggleAlign,
    handleBulletList,
    handleNumberList,
    handleSubscript,
    handleSuperscript,
    handleInsertImage,
    handleInsertLink,
    handleMath,
    handleCodeBlock,
    handleFormatChange,
    handleClearFormat,
    canClearFormat: computed(() => isButtonAvailable('removeFormat')),

    // Action arrays
    historyActions,
    textActions,
    alignActions,
    pasteActions,
    listActions,
    scriptActions,
    insertTools,
    minimizeAction,
  };
}
