import { computed, unref } from 'vue';
import useStore from 'shared/composables/useStore';
import { ContentModalities } from 'shared/constants';
import { currentLanguage } from 'shared/i18n';

/**
 * Work out what changed between the list Studio holds and the list the editor produced.
 *
 * The QTI editor is a controlled list component: it hands back the whole array and knows
 * nothing about how questions are stored. Studio, on the other hand, syncs one change
 * record per assessment item, so the array has to be translated back into per-item writes.
 *
 * @param {Array<object>} prevItems - Current Vuex snapshot
 * @param {Array<object>} nextItems - Full list emitted by the editor
 * @returns {{ added: Array, deleted: Array }}
 */
function diffAssessmentItems(prevItems, nextItems) {
  const prevIds = new Set(prevItems.map(item => item.assessment_id));
  const nextIds = new Set(nextItems.map(item => item.assessment_id));
  return {
    added: nextItems.filter(item => !prevIds.has(item.assessment_id)),
    deleted: prevItems.filter(item => !nextIds.has(item.assessment_id)),
  };
}

/**
 * The first of the exercise's language, the channel's and the author's UI language that this
 * browser has number conventions for. Empty when it has none, as `Intl` would use the
 * browser's own.
 *
 * @param {object} [node]
 * @param {object} [channel]
 * @returns {string}
 */
export function exerciseLanguage(node, channel) {
  const candidates = [node?.language, channel?.language, currentLanguage].filter(Boolean);
  return candidates.find(l => Intl.NumberFormat.supportedLocalesOf([l]).length) ?? '';
}

/**
 * Everything the questions tab needs about one content node's assessment items: the
 * ordered list to render, how many of them are incomplete, and a way to save an edited
 * list back through the change-sync layer.
 *
 * @param {string|import('vue').Ref<string>} nodeId
 */
export default function useAssessmentItems(nodeId) {
  const store = useStore();

  const assessmentItems = computed(() =>
    store.getters['assessmentItem/getAssessmentItems'](unref(nodeId)),
  );

  const node = computed(() => store.getters['contentNode/getContentNode'](unref(nodeId)));

  /**
   * Currently free responses are only allowed in surveys
   */
  const allowFreeResponse = computed(
    () => node.value?.extra_fields?.options?.modality === ContentModalities.SURVEY,
  );

  const language = computed(() =>
    exerciseLanguage(node.value, store.getters['currentChannel/currentChannel']),
  );

  const invalidItemsCount = computed(() =>
    store.getters['assessmentItem/getInvalidAssessmentItemsCount']({
      contentNodeId: unref(nodeId),
    }),
  );

  /**
   * Persist an edited list of items.
   *
   * @param {Array<object>} nextItems - Full list emitted by the editor
   * @param {string} [editedId] - ID of the question whose content changed
   * @param {{id: string, after: boolean}} [move]
   * @param {{append?: boolean, anchorId?: string, after?: boolean,
   *   beforeId?: string, afterId?: string}} [placement]
   */
  async function applyUpdate(nextItems, editedId, move, placement) {
    const contentnode = unref(nodeId);
    if (move) {
      await store.dispatch('assessmentItem/moveAssessmentItem', { contentnode, ...move });
      return;
    }
    const currentItems = assessmentItems.value;
    if (editedId !== undefined) {
      const edited = nextItems.find(item => item.assessment_id === editedId);
      if (edited && currentItems.some(item => item.assessment_id === editedId)) {
        await store.dispatch('assessmentItem/updateAssessmentItem', {
          contentnode,
          assessment_id: editedId,
          raw_data: edited.raw_data,
          type: edited.type,
        });
      }
      return;
    }

    const { added, deleted } = diffAssessmentItems(currentItems, nextItems);

    for (const item of added) {
      await store.dispatch('assessmentItem/insertAssessmentItem', {
        item: { contentnode, ...item },
        ...placement,
      });
    }
    for (const item of deleted) {
      await store.dispatch('assessmentItem/deleteAssessmentItem', {
        contentnode,
        assessment_id: item.assessment_id,
      });
    }
  }

  return { assessmentItems, invalidItemsCount, allowFreeResponse, language, applyUpdate };
}
