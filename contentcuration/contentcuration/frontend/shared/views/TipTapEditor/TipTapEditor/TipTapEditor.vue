<template>

  <div
    ref="editorContainer"
    class="editor-container"
    :class="{ 'view-mode': editorMode === 'view', 'is-padded': padding === 'default' }"
    :style="[
      minHeight && editorMode !== 'view' ? { minHeight } : {},
      editorMode !== 'view' ? { backgroundColor: $themePalette.white } : {},
    ]"
    :tabindex="tabindex"
    role="textbox"
    :aria-label="editorMode === 'edit' ? TipTapEditorLabel$() : TipTapViewerLabel$()"
    :aria-multiline="String(!inlineOnly)"
    @keydown="handleContainerKeydown"
    @focusin="hasFocusWithin = true"
    @focusout="handleFocusout"
  >
    <div v-if="editorMode === 'edit'">
      <EditorToolbar
        v-if="!isTouchDevice"
        v-on="sharedEventHandlers"
        @minimize="emitMinimize"
      />

      <MobileTopBar
        v-else
        v-on="sharedEventHandlers"
        @minimize="emitMinimize"
      />
    </div>

    <div
      v-if="imageHandler.modalMode.value"
      class="image-upload-popover-wrapper"
      :class="{ 'has-overlay': imageHandler.isModalCentered.value }"
      @click.self="imageHandler.closeModal"
    >
      <ImageUploadModal
        ref="imageUploadModal"
        :style="imageHandler.popoverStyle.value"
        :mode="imageHandler.modalMode.value"
        :initial-data="imageHandler.modalInitialData.value"
        @close="imageHandler.closeModal"
        @insert="imageHandler.handleInsert"
        @update="imageHandler.handleUpdate"
        @remove="imageHandler.handleRemove"
      />
    </div>

    <div
      v-if="mathHandler.isMathModalOpen.value"
      class="math-modal-popover-wrapper"
      :class="{ 'has-overlay': mathHandler.isModalCentered.value }"
      @click.self="mathHandler.closeMathModal()"
    >
      <FormulasMenu
        ref="formulasMenu"
        :style="mathHandler.popoverStyle.value"
        :mode="mathHandler.mathModalMode.value"
        :initial-latex="mathHandler.mathModalInitialLatex.value"
        @save="mathHandler.handleSaveMath"
        @close="mathHandler.closeMathModal"
      />
    </div>

    <EditorContentWrapper
      :padding="padding"
      :inert="editorMode === 'view'"
      @drop.native.prevent="handleDrop"
      @dragover.native.prevent
    />

    <!-- After the content area: the bar is pinned below it on screen, so Tab out of
      the content should reach it rather than leave the editor. -->
    <MobileFormattingBar
      v-if="isTouchDevice && editorMode === 'edit' && hasFocusWithin"
      v-on="sharedEventHandlers"
    />
  </div>

</template>


<script>

  import {
    defineComponent,
    provide,
    watch,
    computed,
    ref,
    toRef,
    nextTick,
    onBeforeUnmount,
  } from 'vue';
  import EditorToolbar from './components/EditorToolbar.vue';
  import EditorContentWrapper from './components/EditorContentWrapper.vue';
  import { useEditor } from './composables/useEditor';
  import { useClickOutside } from './composables/useClickOutside';
  import { injectEditorBoundary } from './composables/useEditorBoundary';
  import ImageUploadModal from './components/image/ImageUploadModal.vue';
  import { useImageHandling } from './composables/useImageHandling';
  import '../assets/styles/code-theme-dark.css';
  import { useMathHandling } from './composables/useMathHandling';
  import FormulasMenu from './components/math/FormulasMenu.vue';
  import { preprocessMarkdown } from './utils/markdown';
  import { resolveImageSrcs, storedHTML } from './utils/imageSrc';
  import { toInlineHTML } from './utils/inlineContent';
  import { contentWithCodeBlockWhitespace } from './utils/editorHTML';
  import MobileTopBar from './components/toolbar/MobileTopBar.vue';
  import MobileFormattingBar from './components/toolbar/MobileFormattingBar.vue';
  import { getTipTapEditorStrings } from './TipTapEditorStrings';
  import { isTouchDevice } from 'shared/utils/browserInfo.js';

  export default defineComponent({
    name: 'RichTextEditor',
    components: {
      EditorToolbar,
      EditorContentWrapper,
      ImageUploadModal,
      FormulasMenu,
      MobileTopBar,
      MobileFormattingBar,
    },
    setup(props, { emit }) {
      const editorContainer = ref(null);
      const { editor, isReady, isFocused, insertContext, initializeEditor } = useEditor();
      provide('editor', editor);
      provide('isReady', isReady);
      provide('insertContext', insertContext);
      provide('insertActions', toRef(props, 'insertActions'));
      // Read once: the schema is fixed when the editor is created.
      const { inlineOnly } = props;
      provide('inlineOnly', inlineOnly);
      // The markdown serializer writes each inline child of an inline-only doc as a block.
      const isHTML = computed(() => props.format === 'html' || inlineOnly);

      // The anchored modals are measured and hit-tested through these refs, so that several
      // editors mounted at once each work with their own modal.
      const imageUploadModal = ref(null);
      const formulasMenu = ref(null);
      const editorMode = computed(() => props.mode);
      provide('editorMode', editorMode);

      const mathHandler = useMathHandling(editor, editorMode, () => formulasMenu.value?.$el);
      provide('mathHandler', mathHandler);

      const imageHandler = useImageHandling(editor, () => imageUploadModal.value?.$el);
      provide('imageProcessor', props.imageProcessor);

      const sharedEventHandlers = computed(() => ({
        'insert-image': target => imageHandler.openCreateModal({ targetElement: target }),
        'insert-math': target => mathHandler.openCreateMathModal({ targetElement: target }),
      }));

      // Tracked on the container rather than on the editor content: tabbing out of
      // the content blurs it, and the re-render that blur schedules would unmount
      // the mobile formatting bar before focus could land on it. `focusout` is the
      // only signal that names where focus is going, so it alone clears this.
      const hasFocusWithin = ref(false);
      const handleFocusout = event => {
        hasFocusWithin.value = editorContainer.value.contains(event.relatedTarget);
      };

      const handleDrop = event => {
        const file = event.dataTransfer.files[0];
        // An inline-only schema has no image node to insert.
        if (file && !inlineOnly) {
          imageHandler.openCreateModal({ file });
        }
      };

      const getContent = () => {
        if (!editor.value || !isReady.value) return '';
        // Image srcs are resolved for display on the way in, so they are reduced
        // back to their stored form here — leaving this the one place that reads
        // content out, whichever form the editor happens to be holding.
        if (isHTML.value) return storedHTML(editor.value);
        if (!editor.value.storage?.markdown) return '';
        return editor.value.storage.markdown.getMarkdown();
      };

      // Cache of the latest markdown value emitted by this component. Used to
      // detect when an incoming prop.value is just our own emitted value echoed
      // back, so we can skip unnecessary re-rendering of the editor content.
      let lastEmittedMarkdown = null;
      let loadedValue = props.value;
      let loadedContent = null;
      let loadedDoc = null;
      const autoTrailingParagraphs = new WeakSet();

      const addsOnlyTrailingParagraph = (before, after) => {
        const paragraph = after.type.schema.nodes.paragraph;
        return Boolean(
          paragraph &&
            before.lastChild?.type !== paragraph &&
            after.childCount === before.childCount + 1 &&
            after.lastChild.eq(paragraph.create()) &&
            after.content.cutByIndex(0, before.childCount).eq(before.content),
        );
      };

      const recordAutoTrailingParagraphs = ({ appendedTransactions }) => {
        for (const { before, doc } of appendedTransactions) {
          if (addsOnlyTrailingParagraph(before, doc)) autoTrailingParagraphs.add(doc.lastChild);
        }
      };

      const rememberLoadedContent = value => {
        const { doc } = editor.value.state;
        loadedValue = value;
        loadedContent = getContent();
        loadedDoc = autoTrailingParagraphs.has(doc.lastChild)
          ? doc.copy(doc.content.cutByIndex(0, doc.childCount - 1))
          : doc;
      };

      /**
       * Focus the content once it is in the page. TipTap puts it there only when the editor is
       * ready, in a timeout after it is created, and focusing it any earlier focuses nothing:
       * so an editor switched into edit mode as soon as it mounts waits for that.
       */
      let stopWaitingForReady = () => {};

      const focusWhenReady = () => {
        stopWaitingForReady();
        if (isReady.value) {
          nextTick(() => editor.value?.commands.focus('end'));
          return;
        }
        stopWaitingForReady = watch(isReady, ready => {
          if (!ready) return;
          stopWaitingForReady();
          // After the re-render that puts the content into the page.
          nextTick(() => {
            if (props.mode === 'edit') editor.value?.commands.focus('end');
          });
        });
      };

      // Created outside setup, so the component's unmount doesn't stop it by itself.
      onBeforeUnmount(() => stopWaitingForReady());

      watch(
        () => props.mode,
        newMode => {
          if (editor.value && editor.value.isEditable !== (newMode === 'edit')) {
            editor.value.setEditable(newMode === 'edit');
          }
          if (newMode === 'edit' && editor.value && props.autofocus) {
            focusWhenReady();
          }
        },
      );

      // sync changes from the parent component to the editor
      watch(
        () => props.value,
        newValue => {
          // If the incoming value matches what we last emitted, the editor
          // already reflects this content, so skip re-rendering to avoid
          // unnecessary work and resetting the editor state.
          if (newValue === lastEmittedMarkdown) {
            return;
          }

          let processedContent;
          if (inlineOnly) processedContent = toInlineHTML(newValue);
          else if (isHTML.value) processedContent = resolveImageSrcs(newValue);
          else processedContent = preprocessMarkdown(newValue);

          if (!editor.value) {
            initializeEditor(processedContent, props.mode, {
              autofocus: props.autofocus,
              extensions: props.extensions,
              inlineOnly,
            });
            editor.value.on('transaction', recordAutoTrailingParagraphs);
            return;
          }

          if (getContent() !== newValue) {
            imageHandler.invalidateEditingImage();
            editor.value.commands.setContent(
              contentWithCodeBlockWhitespace(processedContent, () => editor.value.schema),
              false,
            );
          }
          rememberLoadedContent(newValue);
        },
        { immediate: true },
      );

      // sync changes from the editor to the parent component
      const emitContentUpdate = () => {
        if (!editor.value || !isReady.value) {
          return;
        }

        const current = getContent();
        const { doc } = editor.value.state;
        const unchanged =
          loadedDoc && addsOnlyTrailingParagraph(loadedDoc, doc)
            ? autoTrailingParagraphs.has(doc.lastChild)
            : current === loadedContent;
        const content = unchanged ? loadedValue : current;
        if (content !== props.value) {
          lastEmittedMarkdown = content;
          emit('update', content);
        }
      };

      /**
       * `ready`: emitted once, with the tiptap `Editor`, when commands can be issued.
       */
      watch(isReady, ready => {
        if (ready) {
          rememberLoadedContent(props.value);
          emit('ready', editor.value);
        }
      });

      const minimize = () => {
        // Toolbar buttons suppress blur to keep the caret, so content written since
        // the last blur is still unsynced. Flush it first: a parent acting on the
        // close would otherwise read the content as it stood before that edit.
        emitContentUpdate();
        emit('minimize');
      };

      // The content is emitted only when the editor loses focus (blur) or closes.
      useClickOutside({
        container: editorContainer,
        isFocused,
        isEditing: () => props.mode === 'edit',
        isInsideBoundary: injectEditorBoundary(),
        syncContent: emitContentUpdate,
        close: minimize,
      });

      const handleContainerKeydown = event => {
        if (event.key === 'Enter') {
          emit('open-editor');
        }
      };

      const { TipTapEditorLabel$, TipTapViewerLabel$ } = getTipTapEditorStrings();

      return {
        editorContainer,
        imageUploadModal,
        formulasMenu,
        hasFocusWithin,
        handleFocusout,
        handleDrop,
        mathHandler,
        isTouchDevice,
        imageHandler,
        sharedEventHandlers,
        editorMode,
        emitMinimize: minimize,
        handleContainerKeydown,
        TipTapEditorLabel$,
        TipTapViewerLabel$,
      };
    },
    props: {
      value: {
        type: String,
        default: '',
      },
      mode: {
        type: String,
        default: 'edit', // 'edit' or 'view'
      },
      autofocus: {
        type: Boolean,
        default: false,
      },
      tabindex: {
        type: [String, Number],
        default: 0,
      },
      imageProcessor: {
        type: Object,
        default: () => ({}),
      },
      /**
       * tiptap extensions (`Node`, `Mark` or `Extension`), registered after the
       * built-in ones. Read once, when the editor is created.
       * @type {import('@tiptap/core').AnyExtension[]}
       */
      extensions: {
        type: Array,
        default: () => [],
      },
      /**
       * Holds one line of inline content; blocks and line breaks in the value become
       * spaces. Read once, when the editor is created. Reads and writes HTML, whatever
       * `format` says.
       */
      inlineOnly: {
        type: Boolean,
        default: false,
      },
      /**
       * Actions appended to the insert tools of every toolbar. Each is
       * `{ name, title, icon, handler, isActive?, isAvailable?, prominent? }`:
       * - `name` {string}: unique among the insert tools.
       * - `title` {string}: translated label and accessible name.
       * - `icon` {string}: a KDS icon name, rendered with `KIcon`.
       * - `handler` {(context) => void}: runs on click; not called while unavailable.
       * - `isActive`, `isAvailable` {boolean | (context) => boolean}: re-evaluated on
       *   every transaction.
       * - `prominent` {boolean}: on desktop, a labelled button before minimize that
       *   never moves into More.
       * `context` is `{ editor, selection: { empty, spansLines, hasCursor },
       * canInsertNode(typeName) }`; see docs/rich_text_editor.md.
       * @type {Object[]}
       */
      insertActions: {
        type: Array,
        default: () => [],
      },
      minHeight: {
        type: String,
        default: null,
      },
      format: {
        type: String,
        default: 'markdown',
        validator: v => ['markdown', 'html'].includes(v),
      },
      /**
       * Space around the content: 'default', 'small' (8px) or 'none', for cards
       * and chips. Below default, view mode also drops paragraph margins.
       */
      padding: {
        type: String,
        default: 'default',
        validator: v => ['default', 'small', 'none'].includes(v),
      },
    },
    emits: ['update', 'minimize', 'open-editor', 'ready'],
  });

</script>


<style scoped>

  .editor-container {
    position: relative;

    /* Laid out as a flex item, this would otherwise refuse to shrink below the
       widest thing typed into it, pushing the row it sits in past its bounds. */
    min-width: 0;
    min-height: 200px;
    margin: auto;
    font-family:
      'Noto Sans',
      -apple-system,
      BlinkMacSystemFont,
      'Segoe UI',
      'Helvetica Neue',
      Arial,
      sans-serif;
    border: 1px solid #e1e5e9;
  }

  .editor-container.view-mode {
    min-height: 0;
    pointer-events: none;
    border: 0;
  }

  .editor-container:focus-visible {
    outline-color: #007bff;
  }

  .image-upload-popover-wrapper,
  .math-modal-popover-wrapper {
    position: fixed;
    top: 0;
    left: 0;

    /* KDS uses the Material elevation dp values as default z-indexes, and menus and popovers
       sit at 8dp: https://design-system.learningequality.org/styling/#z-indexes */
    z-index: 8;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }

  .image-upload-popover-wrapper > *,
  .math-modal-popover-wrapper > * {
    pointer-events: auto;
  }

  /* Overlay for edit mode to allow clicking outside to close */
  .has-overlay {
    z-index: 10;
    pointer-events: auto;
    background: rgba(0, 0, 0, 0.5);
  }

  .image-upload-modal-content {
    position: relative;
    padding: 2rem;
    background: white;
    border-radius: 8px;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  }

  .close-modal {
    position: absolute;
    top: 10px;
    right: 10px;
    font-size: 1.5rem;
    cursor: pointer;
    background: transparent;
    border: 0;
  }

</style>


<!-- Non-scoped styles for typography that apply to editor content, and to the format
  menu's options, which preview it but render outside the editor -->
<style>

  .editor-container h1,
  .tiptap-format-option h1 {
    margin: 24px 0 16px;
    font-size: 32px;
    font-weight: 600;
  }

  .editor-container h2,
  .tiptap-format-option h2 {
    margin: 8px 0;
    font-size: 24px;
    font-weight: 600;
  }

  .editor-container h3,
  .tiptap-format-option h3 {
    margin: 8px 0;
    font-size: 18px;
    font-weight: 600;
  }

  .editor-container p,
  .tiptap-format-option p {
    margin: 8px 0;
    font-size: 16px;
  }

  .editor-container small,
  .tiptap-format-option small {
    display: block;
    margin: 4px 0;
    font-size: 12px;
  }

  .editor-container ul,
  .editor-container ol {
    padding-left: 20px;
    margin: 10px 0;
    margin-inline-start: 20px;
  }

  .editor-container li {
    margin: 4px 0;
  }

  /* A card or chip with reduced padding shows its content as one line, which
     paragraph margins would push past that padding. */
  .editor-container.view-mode:not(.is-padded) p {
    margin: 0;
  }

</style>
