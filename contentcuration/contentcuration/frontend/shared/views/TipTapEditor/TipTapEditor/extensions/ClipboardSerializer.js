import { Extension, getExtensionField } from '@tiptap/core';
import { DOMSerializer } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';

// ProseMirror uses only the first `clipboardSerializer` among an editor's plugins.
export const ClipboardSerializer = Extension.create({
  name: 'clipboardSerializer',

  extendNodeSchema(extension) {
    return { renderClipboardHTML: getExtensionField(extension, 'renderClipboardHTML') };
  },

  addProseMirrorPlugins() {
    const { nodes, marks } = DOMSerializer.fromSchema(this.editor.schema);
    const copied = { ...nodes };
    for (const { name, spec } of Object.values(this.editor.schema.nodes)) {
      if (spec.renderClipboardHTML) {
        copied[name] = node => spec.renderClipboardHTML(node, nodes[name](node));
      }
    }
    return [new Plugin({ props: { clipboardSerializer: new DOMSerializer(copied, marks) } })];
  },
});
