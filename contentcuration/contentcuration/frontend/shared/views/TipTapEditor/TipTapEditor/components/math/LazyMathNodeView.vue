<template>

  <NodeViewWrapper
    as="span"
    class="math-node-wrapper"
  >
    <span
      v-if="!node.attrs.latex"
      :dir="mathDirection"
    >{{ mathText }}</span>
    <component
      :is="canEdit ? 'button' : 'span'"
      v-else-if="!MathNodeViewComponent || fallbackFocused"
      :type="canEdit ? 'button' : null"
      :data-latex="node.attrs.latex"
      class="math-loading"
      @click="openEditor"
      @focus="fallbackFocused = true"
      @blur="fallbackFocused = false"
    >
      <bdi :dir="mathDirection">{{ mathText || node.attrs.latex }}</bdi>
    </component>
    <component
      :is="MathNodeViewComponent"
      v-else
      :node="node"
      :editor="editor"
      :getPos="getPos"
      :updateAttributes="updateAttributes"
      :deleteNode="deleteNode"
      :fallbackText="mathText || node.attrs.latex"
      :fallbackDirection="mathDirection"
    />
  </NodeViewWrapper>

</template>


<script>

  import { computed, defineComponent, inject, ref, shallowRef, watch } from 'vue';
  import { NodeViewWrapper } from '@tiptap/vue-2';
  import { mathMLText, parseMathML } from '../../utils/mathml';

  export default defineComponent({
    name: 'LazyMathNodeView',
    components: {
      NodeViewWrapper,
    },
    setup(props) {
      const MathNodeViewComponent = shallowRef(null);
      const fallbackFocused = ref(false);
      const math = computed(() => parseMathML(props.node.attrs.mathml));
      const editorMode = inject('editorMode');
      const canEdit = computed(() => editorMode.value === 'edit');

      watch(canEdit, editing => {
        if (!editing) fallbackFocused.value = false;
      });

      const openEditor = () => {
        if (!canEdit.value) return;
        props.editor.emit('open-math-editor', {
          pos: props.getPos(),
          latex: props.node.attrs.latex,
        });
      };

      watch(
        () => Boolean(props.node.attrs.latex),
        async hasLatex => {
          if (!hasLatex || MathNodeViewComponent.value) return;
          try {
            const { default: MathNodeView } = await import(
              /* webpackChunkName: "mathlive" */ './MathNodeView.vue'
            );
            MathNodeViewComponent.value = MathNodeView;
          } catch (error) {
            // eslint-disable-next-line no-console
            console.error('Failed to load MathLive:', error);
          }
        },
        { immediate: true },
      );

      return {
        mathText: computed(() => mathMLText(math.value)),
        mathDirection: computed(() => math.value?.getAttribute('dir') || 'auto'),
        MathNodeViewComponent,
        fallbackFocused,
        canEdit,
        openEditor,
      };
    },
    props: {
      node: {
        type: Object,
        required: true,
      },
      editor: {
        type: Object,
        required: true,
      },
      getPos: {
        type: Function,
        required: true,
      },
      updateAttributes: {
        type: Function,
        default: null,
      },
      deleteNode: {
        type: Function,
        default: null,
      },
    },
  });

</script>


<style scoped>

  .math-node-wrapper {
    display: inline-block;
  }

  .math-loading {
    display: inline-block;
    min-width: 20px;
    min-height: 1em;
    padding: 2px 4px;
    font-family: 'Courier New', monospace;
    font-size: 0.9em;
    background-color: #f1f3f5;
    border-radius: 4px;
  }

  button.math-loading {
    cursor: pointer;
    border: 0;
  }

</style>
