<template>

  <NodeViewWrapper :style="wrapperStyle">
    <div
      ref="containerRef"
      class="image-node-view"
      :class="{ 'is-selected': selected && editor.isEditable }"
      :style="{ width: styleWidth }"
    >
      <img
        ref="imageRef"
        :src="node.attrs.src"
        :alt="node.attrs.alt || 'Image content'"
        class="content"
        @load="onImageLoad"
      >

      <div
        v-if="editor.isEditable"
        class="image-actions"
        :class="{ 'is-compact': isCompact }"
        aria-label="Image actions"
        data-copy-ignore
      >
        <button
          title="Edit Image"
          aria-label="Edit image"
          tabindex="0"
          @click="editImage"
        >
          <img
            src="../../../assets/icon-edit.svg"
            alt="Edit"
          >
        </button>
        <button
          title="Remove Image"
          aria-label="Remove image"
          tabindex="0"
          @click="removeImage"
        >
          <img
            src="../../../assets/icon-trash.svg"
            alt="Remove"
          >
        </button>
      </div>

      <div
        v-if="editor.isEditable"
        ref="resizeHandleRef"
        class="resize-handle"
        tabindex="0"
        role="slider"
        aria-label="Resize image"
        :aria-valuemin="resizeMinWidth"
        :aria-valuenow="resizeWidth"
        data-copy-ignore
        @mousedown.prevent="onResizeStart"
        @keydown.prevent="onResizeKeyDown"
      ></div>
    </div>
  </NodeViewWrapper>

</template>


<script>

  import { defineComponent, ref, computed, onUnmounted, onMounted, watch } from 'vue';
  import { NodeViewWrapper } from '@tiptap/vue-2';
  import debounce from 'lodash/debounce';

  export default defineComponent({
    name: 'ImageNodeView',
    components: {
      NodeViewWrapper,
    },

    setup(props) {
      const width = ref(props.node.attrs.width || null);
      const height = ref(props.node.attrs.height || null);
      const imageRef = ref(null);
      const containerRef = ref(null);
      const resizeHandleRef = ref(null);
      const naturalWidth = ref(0);
      const naturalAspectRatio = ref(null);
      const minWidth = 50;
      const compactThreshold = 200;
      let resizeListeners = null;
      let committedSize = null;
      let awaitingResizeHeight = false;
      let pendingKeyboardResize = false;
      const resizeWidthFloor = ref(minWidth);
      const renderedWidth = ref(0);

      // Compute wrapper style based on textAlign attribute
      const wrapperStyle = computed(() => {
        const align = props.node.attrs.textAlign || 'left';
        const alignmentMap = {
          left: 'flex-start',
          center: 'center',
          right: 'flex-end',
          justify: 'flex-start',
        };
        return {
          display: 'flex',
          justifyContent: alignmentMap[align] || 'flex-start',
        };
      });

      const debouncedSaveSize = debounce(saveSize, 500);

      const stopDragging = () => {
        if (!resizeListeners) return;
        document.removeEventListener('mousemove', resizeListeners.move);
        document.removeEventListener('mouseup', resizeListeners.up);
        resizeListeners = null;
      };

      const cancelResize = () => {
        debouncedSaveSize.cancel();
        pendingKeyboardResize = false;
        stopDragging();
        awaitingResizeHeight = false;
      };

      watch(
        [() => props.node.attrs.width, () => props.node.attrs.height, () => props.node.attrs.src],
        ([storedWidth, storedHeight, src], [, , previousSrc]) => {
          if (src !== previousSrc) {
            naturalWidth.value = 0;
            naturalAspectRatio.value = null;
            renderedWidth.value = 0;
          }
          const ownResize =
            committedSize?.width === storedWidth && committedSize?.height === storedHeight;
          committedSize = null;
          if (ownResize) return;
          cancelResize();
          resizeWidthFloor.value = minWidth;
          width.value = storedWidth;
          height.value = storedHeight;
          if (src === previousSrc) {
            onImageLoad();
          }
        },
      );

      const completeResizeHeight = () => {
        if (!awaitingResizeHeight || !props.editor.isEditable) return;
        height.value ||= calculateProportionalHeight(width.value);
        if (!height.value) return;
        const { state, view } = props.editor;
        const pos = props.getPos();
        const image = typeof pos === 'number' ? state.doc.nodeAt(pos) : null;
        if (
          image?.type.name !== 'image' ||
          image.attrs.src !== props.node.attrs.src ||
          image.attrs.width !== width.value ||
          image.attrs.height !== null
        )
          return;
        awaitingResizeHeight = false;
        view.dispatch(
          state.tr.setNodeAttribute(pos, 'height', height.value).setMeta('addToHistory', false),
        );
      };

      const onImageLoad = () => {
        const image = imageRef.value;
        if (!image?.naturalWidth || !image.naturalHeight) return;
        naturalWidth.value = image.naturalWidth;
        naturalAspectRatio.value = image.naturalWidth / image.naturalHeight;

        if (!width.value && !height.value) {
          renderedWidth.value = fittedWidth();
        } else if (Number(width.value) > 0 && !height.value) {
          height.value = calculateProportionalHeight(width.value);
          if (resizeListeners) return;
          if (pendingKeyboardResize) debouncedSaveSize.flush();
          else completeResizeHeight();
        } else if (!width.value && Number(height.value) > 0) {
          width.value = Math.max(1, Math.round(height.value * naturalAspectRatio.value));
        }
      };

      const isRtl = computed(() => {
        // Cache the RTL check result to avoid repeated DOM traversal
        return props.editor.view.dom.closest('[dir="rtl"]') !== null;
      });

      const styleWidth = computed(() => {
        const displayWidth = width.value || naturalWidth.value;
        return displayWidth ? (Number(displayWidth) ? `${displayWidth}px` : displayWidth) : 'auto';
      });
      const resizeWidth = computed(() => Number(width.value) || renderedWidth.value || minWidth);
      const isCompact = computed(() => resizeWidth.value < compactThreshold);
      const resizeMinWidth = computed(() => Math.min(resizeWidthFloor.value, resizeWidth.value));
      const fittedWidth = () =>
        Math.min(naturalWidth.value, props.editor.view.dom.clientWidth || naturalWidth.value);
      const measureWidth = () => {
        renderedWidth.value = containerRef.value?.offsetWidth || fittedWidth();
      };
      const prepareResize = () => {
        if (!Number(width.value)) measureWidth();
        resizeWidthFloor.value = resizeMinWidth.value;
        return resizeWidth.value;
      };
      const clampWidth = candidate =>
        Math.max(1, Math.round(Math.max(resizeMinWidth.value, candidate)));

      function saveSize() {
        pendingKeyboardResize = false;
        if (width.value && height.value === null) {
          height.value = calculateProportionalHeight(width.value);
        }
        const size = { width: width.value, height: height.value };
        if (size.width === props.node.attrs.width && size.height === props.node.attrs.height)
          return;
        awaitingResizeHeight = size.height === null;
        committedSize = size;
        props.updateAttributes(size);
      }

      const calculateProportionalHeight = newWidth => {
        const image = imageRef.value;
        const ratio =
          naturalAspectRatio.value ||
          (image?.naturalWidth && image.naturalHeight
            ? image.naturalWidth / image.naturalHeight
            : null);
        return ratio ? Math.max(1, Math.round(newWidth / ratio)) : null;
      };

      const onResizeStart = startEvent => {
        const startX = startEvent.clientX;
        const startWidth = prepareResize();
        const startingSize = { width: width.value, height: height.value };
        let moved = false;
        let dragWidth = startWidth;
        stopDragging();

        const onMouseMove = moveEvent => {
          const deltaX = moveEvent.clientX - startX;

          const newWidth = isRtl.value
            ? startWidth - deltaX // In RTL, moving right should decrease width
            : startWidth + deltaX; // In LTR, moving right should increase width

          const clampedWidth = clampWidth(newWidth);

          if (clampedWidth === dragWidth) return;
          moved = true;
          dragWidth = clampedWidth;
          debouncedSaveSize.cancel();
          width.value = dragWidth === startWidth ? startingSize.width : dragWidth;
          height.value =
            dragWidth === startWidth ? startingSize.height : calculateProportionalHeight(dragWidth);
        };

        const onMouseUp = () => {
          stopDragging();
          if (dragWidth !== startWidth || (moved && pendingKeyboardResize)) saveSize();
          else completeResizeHeight();
        };

        // Store listeners for proper cleanup
        resizeListeners = {
          move: onMouseMove,
          up: onMouseUp,
        };

        // Use passive listeners where possible
        document.addEventListener('mousemove', onMouseMove, { passive: true });
        document.addEventListener('mouseup', onMouseUp, { passive: true });
      };

      const onResizeKeyDown = event => {
        if (event.key === 'Escape' || event.key === 'Enter') {
          resizeHandleRef.value?.blur();
          const endPosition = props.getPos() + props.node.nodeSize;
          props.editor.chain().focus().insertContentAt(endPosition, { type: 'paragraph' }).run();
          return;
        }
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;

        const startWidth = prepareResize();
        const grows = (event.key === 'ArrowRight') !== isRtl.value;
        const clampedWidth = clampWidth(startWidth + (grows ? 10 : -10));
        if (clampedWidth === startWidth) return;

        width.value = clampedWidth;
        height.value = calculateProportionalHeight(clampedWidth);

        pendingKeyboardResize = true;
        debouncedSaveSize();
      };

      const removeImage = () => {
        const position = props.getPos();
        const nodeSize = props.node.nodeSize;
        const from = position;
        const to = position + nodeSize;
        props.editor.chain().focus().deleteRange({ from, to }).run();
      };

      const editImage = () => {
        props.editor.emit('open-image-editor', {
          pos: props.getPos(),
          attrs: { ...props.node.attrs },
          flushPendingResize: () => debouncedSaveSize.flush(),
        });
      };

      onMounted(() => {
        measureWidth();
        if (imageRef.value && imageRef.value.complete) {
          onImageLoad();
        }
      });

      onUnmounted(cancelResize);

      return {
        resizeWidth,
        resizeMinWidth,
        imageRef,
        containerRef,
        resizeHandleRef,
        styleWidth,
        wrapperStyle,
        onResizeStart,
        removeImage,
        editImage,
        isCompact,
        onResizeKeyDown,
        onImageLoad,
      };
    },
    props: {
      node: { type: Object, required: true },
      updateAttributes: { type: Function, required: true },
      editor: { type: Object, required: true },
      selected: { type: Boolean, default: false },
      getPos: { type: Function, required: true },
    },
  });

</script>


<style scoped>

  .image-node-view {
    position: relative;
    display: inline-block;
    max-width: 100%;
    margin: 1rem 0;
    clear: both;
    line-height: 0;
  }

  .image-node-view.is-selected,
  .image-node-view:focus-within {
    outline: 3px solid #666666;
  }

  .content {
    width: 100%;
    height: auto;
  }

  .resize-handle {
    position: absolute;
    inset-inline-end: -6px;
    bottom: -6px;
    width: 24px;
    height: 24px;
    cursor: nwse-resize;
    background: white;
    border: 2px solid #666666;
    border-radius: 50%;
    opacity: 0;
    transition: opacity 0.2s;
  }

  [dir='rtl'] .resize-handle {
    cursor: nesw-resize;
  }

  .image-node-view.is-selected .resize-handle,
  .resize-handle:focus {
    opacity: 1;
  }

  .image-actions {
    position: absolute;
    inset-inline-end: 6px;
    top: 6px;
    z-index: 1.5;
    display: flex;
    gap: 10px;
    padding: 9px;
    pointer-events: none;
    background-color: white;
    border-radius: 3px;
    opacity: 0;
    transition:
      opacity 0.2s,
      transform 0.2s ease-in-out;
    transform-origin: top right;
  }

  [dir='rtl'] .image-actions {
    transform-origin: top left;
  }

  .image-actions.is-compact {
    transform: scale(0.75);
  }

  .image-node-view.is-selected .image-actions,
  .image-node-view:focus-within .image-actions {
    pointer-events: auto;
    opacity: 1;
  }

  button:focus-visible {
    background: #e6e6e6;
    border-radius: 4px;
    outline: 2px solid #0097f2;
  }

</style>
