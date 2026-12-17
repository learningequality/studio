import { ref, onMounted, onUnmounted } from 'vue';
import { useModalPositioning } from './useModalPositioning';

/**
 * @param {Object} editor
 * @param {Function} getModalElement returns the element of this editor's image upload modal,
 *   or a nullish value while it is not rendered.
 */
export function useImageHandling(editor, getModalElement) {
  const modalMode = ref(null);
  const modalInitialData = ref({});
  const editingNodePos = ref(null);
  let flushResize;

  const {
    isModalOpen,
    popoverStyle,
    isModalCentered,
    openModal,
    closeModal: closeModalBase,
    setupClickOutside,
    cleanup,
  } = useModalPositioning(getModalElement);

  const invalidateEditingImage = () => {
    editingNodePos.value = null;
    flushResize = null;
  };

  const closeModal = () => {
    modalMode.value = null;
    modalInitialData.value = {};
    invalidateEditingImage();
    closeModalBase();
    editor.value?.commands.focus();
  };

  setupClickOutside(closeModal);

  const openCreateModal = ({ file = null, targetElement = null } = {}) => {
    modalInitialData.value = { file };
    modalMode.value = 'create';
    openModal({ targetElement });
  };

  const followEditingImage = ({ transaction }) => {
    const pos = editingNodePos.value;
    if (pos === null || !transaction.docChanged) return;
    const from = transaction.mapping.map(pos, 1);
    const to = transaction.mapping.map(pos + 1, -1);
    if (to - from === 1) editingNodePos.value = from;
    else invalidateEditingImage();
  };

  const openEditModal = ({ pos, attrs, flushPendingResize }) => {
    editingNodePos.value = pos;
    flushResize = flushPendingResize;
    modalInitialData.value = { ...attrs };
    modalMode.value = 'edit';
    openModal({ centered: true }); // Edit mode is always centered
  };

  const scaledAxis = (length, from, to) => Math.max(1, Math.round((length * to) / from));

  const fittedSize = previewImage => {
    const { naturalWidth, naturalHeight } = previewImage || {};
    if (!naturalWidth || !naturalHeight) return {};
    const width = Math.min(naturalWidth, editor.value.view.dom.clientWidth);
    return width > 0 ? { width, height: scaledAxis(width, naturalWidth, naturalHeight) } : {};
  };

  const handleInsert = (data, previewImage) => {
    if (!data.src || !editor?.value) return;
    editor.value
      .chain()
      .focus()
      .setImage({ ...data, ...fittedSize(previewImage) })
      .run();
    closeModal();
  };

  const getEditingImage = () => {
    const pos = editingNodePos.value;
    const doc = editor.value?.state.doc;
    const image =
      doc && pos >= 0 && pos !== null && pos < doc.content.size ? doc.nodeAt(pos) : null;
    return image?.type.name === 'image' &&
      ['src', 'permanentSrc', 'alt'].every(key => image.attrs[key] === modalInitialData.value[key])
      ? image
      : null;
  };

  const handleUpdate = (newAttrs, previewImage) => {
    if (getEditingImage()) {
      flushResize?.();
      const pos = editingNodePos.value;
      const image = getEditingImage();
      if (!image) return closeModal();
      const { src, width, height } = image.attrs;
      if (newAttrs.src !== src && (!width || !height)) {
        const { naturalWidth, naturalHeight } = previewImage || {};
        if (naturalWidth && naturalHeight) {
          if (width && Number.isFinite(Number(width))) {
            newAttrs = { ...newAttrs, height: scaledAxis(width, naturalWidth, naturalHeight) };
          } else if (height && Number.isFinite(Number(height))) {
            newAttrs = { ...newAttrs, width: scaledAxis(height, naturalHeight, naturalWidth) };
          } else if (!width && !height) {
            newAttrs = { ...newAttrs, ...fittedSize(previewImage) };
          }
        }
      }
      editor.value.chain().focus().setNodeSelection(pos).updateAttributes('image', newAttrs).run();
    }
    closeModal();
  };

  const handleRemove = () => {
    const pos = editingNodePos.value;
    const node = getEditingImage();
    if (node) {
      editor.value
        .chain()
        .focus()
        .deleteRange({ from: pos, to: pos + node.nodeSize })
        .run();
    }
    closeModal();
  };

  onMounted(() => {
    if (editor?.value) {
      editor.value.on('open-image-editor', openEditModal);
      editor.value.on('transaction', followEditingImage);
    }
  });

  onUnmounted(() => {
    if (editor?.value) {
      editor.value.off('open-image-editor', openEditModal);
      editor.value.off('transaction', followEditingImage);
    }
    cleanup();
  });

  return {
    modalMode,
    modalInitialData,
    popoverStyle,
    isModalCentered,
    isModalOpen,
    openCreateModal,
    closeModal,
    invalidateEditingImage,
    handleInsert,
    handleUpdate,
    handleRemove,
  };
}
