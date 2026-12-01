import { ref, onUnmounted, watch, nextTick } from 'vue';
import { useModalPositioning } from './useModalPositioning';

/**
 * @param {Object} editor
 * @param {Object} editorMode
 * @param {Function} getModalElement returns the element of this editor's formulas menu, or a
 *   nullish value while it is not rendered.
 */
export function useMathHandling(editor, editorMode, getModalElement) {
  const mathModalMode = ref('create');
  const mathModalInitialLatex = ref('');
  let editingMathNodePos = null;
  let editingMathNode = null;

  const {
    isModalOpen: isMathModalOpen,
    popoverStyle,
    isModalCentered,
    openModal,
    closeModal: closeModalBase,
    setupClickOutside,
    cleanup,
  } = useModalPositioning(getModalElement);

  const closeMathModal = () => {
    closeModalBase();
    editor.value?.commands.focus();
  };

  setupClickOutside(closeMathModal);

  const openCreateMathModal = ({ targetElement = null } = {}) => {
    mathModalMode.value = 'create';
    mathModalInitialLatex.value = '';
    openModal({ targetElement });
  };

  const openEditMathModal = ({ pos, latex }) => {
    // Don't open modal in view mode
    if (editorMode?.value === 'view') return;

    mathModalMode.value = 'edit';
    mathModalInitialLatex.value = latex;
    editingMathNodePos = pos;
    editingMathNode = editor.value?.state.doc.nodeAt(pos);

    // Important to stop the propagation of the click event
    nextTick(() => {
      setTimeout(() => {
        openModal({ centered: true });
      }, 150);
    });
  };

  const handleSaveMath = (newLatex, equivalentLatex) => {
    if (!editor.value) return;

    if (mathModalMode.value === 'create') {
      editor.value.chain().focus().setMath({ latex: newLatex }).run();
    } else if (editingMathNode) {
      const { state, view } = editor.value;
      const pos = editingMathNodePos;
      const node = pos >= 0 && pos < state.doc.content.size ? state.doc.nodeAt(pos) : null;

      if (
        node?.type.name === 'math' &&
        node.eq(editingMathNode) &&
        node.attrs.latex !== newLatex &&
        !(node.attrs.mathml && equivalentLatex)
      ) {
        const tr = state.tr.setNodeMarkup(pos, null, { latex: newLatex });
        view.dispatch(tr);
      }
    }
    closeMathModal();
  };

  watch(
    () => editor.value,
    (newEditor, oldEditor) => {
      if (oldEditor) {
        oldEditor.off('open-math-editor', openEditMathModal);
      }
      if (newEditor) {
        newEditor.on('open-math-editor', openEditMathModal);
      }
    },
    { immediate: true },
  );

  onUnmounted(() => {
    if (editor.value) {
      editor.value.off('open-math-editor', openEditMathModal);
    }
    cleanup();
  });

  return {
    isMathModalOpen,
    mathModalMode,
    mathModalInitialLatex,
    popoverStyle,
    isModalCentered,
    openCreateMathModal,
    closeMathModal,
    handleSaveMath,
  };
}
