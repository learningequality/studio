import Vue, { set } from 'vue';
import { Dexie } from 'dexie';
import cloneDeep from 'lodash/cloneDeep';
import isEqual from 'lodash/isEqual';
import { mergeMapItem } from 'shared/vuex/utils';

export function UPDATE_ASSESSMENTITEM(state, assessmentItem) {
  if (!assessmentItem.assessment_id) {
    throw ReferenceError('assessment_id must be defined to update an assessment item');
  }
  if (!assessmentItem.contentnode) {
    throw ReferenceError('contentnode must be defined to update an assessment item');
  }

  set(
    state.assessmentItemsMap,
    assessmentItem.contentnode,
    mergeMapItem(
      state.assessmentItemsMap[assessmentItem.contentnode] || {},
      assessmentItem,
      'assessment_id',
    ),
  );
}

export function INSERT_ASSESSMENTITEM(state, { item, positions }) {
  const items = { ...state.assessmentItemsMap[item.contentnode] };
  for (const { assessment_id, order } of positions) {
    const visible = items[assessment_id];
    if (visible && visible.order !== order) {
      items[assessment_id] = { ...visible, order };
    }
  }
  items[item.assessment_id] = { ...items[item.assessment_id], ...item };
  set(state.assessmentItemsMap, item.contentnode, items);
}

const KEY = 'contentnode,assessment_id';

export function ADD_ASSESSMENTITEM_FROM_INDEXEDDB(
  state,
  { [KEY]: [contentnode, assessment_id], ...assessmentItem },
) {
  UPDATE_ASSESSMENTITEM(state, { ...assessmentItem, contentnode, assessment_id });
}

export function UPDATE_ASSESSMENTITEM_FROM_INDEXEDDB(
  state,
  { [KEY]: [contentnode, assessment_id], resultingRow, ...mods },
) {
  if (
    state.assessmentItemsMap[contentnode] &&
    state.assessmentItemsMap[contentnode][assessment_id]
  ) {
    const current = state.assessmentItemsMap[contentnode][assessment_id];
    const patches = Object.keys(mods)
      .map(key => [key, Dexie.getByKeyPath(resultingRow, key)])
      .filter(([key, value]) => !isEqual(Dexie.getByKeyPath(current, key), value));

    if (patches.length) {
      const updated = cloneDeep(current);
      for (const [key, value] of patches) {
        Dexie.setByKeyPath(updated, key, value);
      }
      set(state.assessmentItemsMap[contentnode], assessment_id, updated);
    }
  }
}

export function DELETE_ASSESSMENTITEM(state, assessmentItem) {
  if (state.assessmentItemsMap[assessmentItem.contentnode]) {
    Vue.delete(state.assessmentItemsMap[assessmentItem.contentnode], assessmentItem.assessment_id);
  }
}

export function DELETE_ASSESSMENTITEM_FROM_INDEXEDDB(
  state,
  { [KEY]: [contentnode, assessment_id] },
) {
  DELETE_ASSESSMENTITEM(state, { contentnode, assessment_id });
}
