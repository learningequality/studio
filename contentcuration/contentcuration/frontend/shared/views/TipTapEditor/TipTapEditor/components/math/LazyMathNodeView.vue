<template>

  <NodeViewWrapper
    as="span"
    class="math-node-wrapper"
  >
    <span
      v-if="!node.attrs.latex"
      :dir="mathDirection"
    >{{ mathText }}</span>
    <div
      v-else-if="!mathComponentLoaded"
      class="math-loading"
      @click="openEditor"
    >
      {{ node.attrs.latex }}
    </div>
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

  import { computed, defineComponent, ref, watch } from 'vue';
  import { NodeViewWrapper } from '@tiptap/vue-2';
  import { mathMLText, parseMathML } from '../../utils/mathml';

  export default defineComponent({
    name: 'LazyMathNodeView',
    components: {
      NodeViewWrapper,
    },
    setup(props) {
      const mathComponentLoaded = ref(false);
      const MathNodeViewComponent = ref(null);
      const math = computed(() => parseMathML(props.node.attrs.mathml));

      // Must have all props defined to match the original component
      const openEditor = () => {
        props.editor.emit('open-math-editor', {
          pos: props.getPos(),
          latex: props.node.attrs.latex,
        });
      };

      const loadMathComponent = async () => {
        try {
          // Load the actual MathNodeView component
          const { default: MathNodeView } = await import(
            /* webpackChunkName: "mathlive" */ './MathNodeView.vue'
          );
          MathNodeViewComponent.value = MathNodeView;
          mathComponentLoaded.value = true;
        } catch (error) {
          // eslint-disable-next-line no-console
          console.error('Failed to load MathLive:', error);
        }
      };

      // ProseMirror can reuse this view for another formula.
      watch(
        () => Boolean(props.node.attrs.latex),
        hasLatex => {
          if (hasLatex && !mathComponentLoaded.value) loadMathComponent();
        },
        { immediate: true },
      );

      return {
        mathText: computed(() => mathMLText(math.value)),
        mathDirection: computed(() => math.value?.getAttribute('dir') || 'auto'),
        mathComponentLoaded,
        MathNodeViewComponent,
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
    cursor: pointer;
    background-color: #f1f3f5;
    border-radius: 4px;
  }

  .math-loading:hover {
    background-color: #e9ecef;
  }

</style>
