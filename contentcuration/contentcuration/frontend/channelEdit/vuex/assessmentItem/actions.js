import { sortAssessmentItems } from './order';
import { AssessmentItem } from 'shared/data/resources';
import { isNodeComplete } from 'shared/utils/validation';
import db from 'shared/data/db';
import { TABLE_NAMES } from 'shared/data/constants';

const pendingMoves = new WeakMap();

// We implement a retry mechanism to ensure that we wait for retrival of contentnode
// when all the nodes for the
// currently displayed topic in the tree view are reloaded
function updateNodeComplete(nodeId, context, maxTries = 10, delayMs = 100) {
  let tries = 0;

  function tryUpdate() {
    const node = context.rootGetters['contentNode/getContentNode'](nodeId);
    if (node) {
      return AssessmentItem.getForContentNode(nodeId).then(rows => {
        const storedItems = context.state.assessmentItemsMap[nodeId];
        const assessmentItems = rows.map(row => {
          const cached = storedItems?.[row.assessment_id];
          return cached && cached.raw_data === row.raw_data && cached.type === row.type
            ? cached
            : row;
        });
        const complete = isNodeComplete({
          nodeDetails: node,
          assessmentItems,
          files: context.rootGetters['file/getContentNodeFiles'](nodeId),
        });
        return context.dispatch(
          'contentNode/updateContentNode',
          { id: nodeId, complete },
          { root: true },
        );
      });
    } else if (tries < maxTries) {
      tries++;
      setTimeout(() => {
        if (!context.rootGetters['contentNode/getContentNode'](nodeId)) {
          tryUpdate();
          return;
        }
        return db.transaction(
          'rw',
          [TABLE_NAMES.CONTENTNODE, TABLE_NAMES.ASSESSMENTITEM, TABLE_NAMES.CHANGES_TABLE],
          tryUpdate,
        );
      }, delayMs);
    } else {
      // eslint-disable-next-line no-console
      console.error(`updateNodeComplete: Node ${nodeId} not found in Vuex after ${maxTries} tries`);
    }
  }
  return tryUpdate();
}

/**
 * Load all assessment items belonging to a content node.
 */
export function loadNodeAssessmentItems(context, nodeId) {
  return loadAssessmentItems(context, { contentnode__in: [nodeId] });
}

export function loadAssessmentItems(context, params = {}) {
  return AssessmentItem.where(params).then(assessmentItems => {
    assessmentItems.forEach(assessmentItem => {
      context.commit('UPDATE_ASSESSMENTITEM', assessmentItem);
    });
    return assessmentItems;
  });
}

export function addAssessmentItem(context, assessmentItem, placement) {
  // Questions are authored as QTI, whose content lives in raw_data.
  return db.transaction(
    'rw',
    [TABLE_NAMES.CONTENTNODE, TABLE_NAMES.ASSESSMENTITEM, TABLE_NAMES.CHANGES_TABLE],
    async () => {
      let positions = [];
      if (placement) {
        const rows = await AssessmentItem.getForContentNode(assessmentItem.contentnode);
        sortAssessmentItems(
          rows,
          Object.values(context.state.assessmentItemsMap[assessmentItem.contentnode] ?? {}),
        );
        let index = rows.length;
        if (!placement.append) {
          const anchor = rows.findIndex(item => item.assessment_id === placement.anchorId);
          const before = rows.findIndex(item => item.assessment_id === placement.beforeId);
          const after = rows.findIndex(item => item.assessment_id === placement.afterId);
          if (anchor !== -1) index = anchor + Number(placement.after);
          else if (after !== -1) index = after;
          else if (before !== -1) index = before + 1;
        }
        rows.splice(index, 0, assessmentItem);
        assessmentItem = { ...assessmentItem, order: index };
        positions = rows.map(({ assessment_id }, order) => ({ assessment_id, order }));
        await saveOrders(orderUpdates(rows, assessmentItem.assessment_id));
      }
      return AssessmentItem.add(assessmentItem).then(([contentnode, assessment_id]) => {
        context.commit('INSERT_ASSESSMENTITEM', {
          item: { ...assessmentItem, contentnode, assessment_id },
          positions,
        });
        return updateNodeComplete(contentnode, context);
      });
    },
  );
}
export function updateAssessmentItem(context, assessmentItem) {
  return updateAssessmentItems(context, [assessmentItem]);
}

export function updateAssessmentItems(context, assessmentItems) {
  // Don't wait for IndexedDB update to be finished before
  // commiting update to store on purpose to allow for immediate
  // updates (needed when typing text to answers or hints editor
  // fast for example)
  assessmentItems.forEach(assessmentItem => {
    context.commit('UPDATE_ASSESSMENTITEM', assessmentItem);
  });

  return db.transaction(
    'rw',
    [TABLE_NAMES.CONTENTNODE, TABLE_NAMES.ASSESSMENTITEM, TABLE_NAMES.CHANGES_TABLE],
    () => {
      const contentNodes = new Set(assessmentItems.map(item => item.contentnode));
      return Promise.all(
        assessmentItems.map(assessmentItem => {
          return AssessmentItem.update(
            [assessmentItem.contentnode, assessmentItem.assessment_id],
            assessmentItem,
          );
        }),
      ).then(() =>
        Promise.all(Array.from(contentNodes, nodeId => updateNodeComplete(nodeId, context))),
      );
    },
  );
}

function moveRow(rows, { id, after }) {
  const source = rows.findIndex(item => item.assessment_id === id);
  const target = source + (after ? 1 : -1);
  if (source === -1 || target < 0 || target >= rows.length) return false;
  const [moved] = rows.splice(source, 1);
  rows.splice(target, 0, moved);
  return true;
}

function orderUpdates(rows, excludedId) {
  return rows.flatMap(({ contentnode, assessment_id, order }, index) =>
    assessment_id === excludedId || order === index
      ? []
      : [{ contentnode, assessment_id, order: index }],
  );
}

function saveOrders(updates) {
  return Promise.all(
    updates.map(item => AssessmentItem.update([item.contentnode, item.assessment_id], item)),
  );
}

export function insertAssessmentItem(context, { item, ...placement }) {
  return addAssessmentItem(context, item, placement);
}

export async function moveAssessmentItem(context, { contentnode, id, after }) {
  const move = { id, after };
  const visibleRows = context.getters.getAssessmentItems(contentnode);
  const previousOrders = new Map(visibleRows.map(item => [item.assessment_id, item.order]));
  const optimistic = moveRow(visibleRows, move) ? orderUpdates(visibleRows) : [];
  optimistic.forEach(item => context.commit('UPDATE_ASSESSMENTITEM', item));
  if (!pendingMoves.has(context.state)) pendingMoves.set(context.state, new Map());
  const pending = pendingMoves.get(context.state);
  pending.set(contentnode, move);
  try {
    const rows = await db.transaction(
      'rw',
      [TABLE_NAMES.CONTENTNODE, TABLE_NAMES.ASSESSMENTITEM, TABLE_NAMES.CHANGES_TABLE],
      async () => {
        const rows = await AssessmentItem.getForContentNode(contentnode);
        sortAssessmentItems(
          rows,
          Object.values(context.state.assessmentItemsMap[contentnode] ?? {}),
        );
        if (!moveRow(rows, move)) return rows;
        await saveOrders(orderUpdates(rows));
        await updateNodeComplete(contentnode, context);
        return rows.map((item, order) => ({ ...item, order }));
      },
    );
    if (pending.get(contentnode) !== move) return;
    const visible = context.state.assessmentItemsMap[contentnode];
    rows.forEach(({ assessment_id, order }) => {
      if (visible?.[assessment_id] && visible[assessment_id].order !== order) {
        context.commit('UPDATE_ASSESSMENTITEM', { contentnode, assessment_id, order });
      }
    });
  } catch (error) {
    const savedRows =
      pending.get(contentnode) === move
        ? await AssessmentItem.table
            .bulkGet(optimistic.map(({ assessment_id }) => [contentnode, assessment_id]))
            .catch(() => [])
        : [];
    if (pending.get(contentnode) === move) {
      const visible = context.state.assessmentItemsMap[contentnode];
      optimistic.forEach(({ assessment_id, order }, index) => {
        if (visible?.[assessment_id]?.order === order) {
          context.commit('UPDATE_ASSESSMENTITEM', {
            contentnode,
            assessment_id,
            order: savedRows[index]?.order ?? previousOrders.get(assessment_id),
          });
        }
      });
    }
    throw error;
  } finally {
    if (pending.get(contentnode) === move) pending.delete(contentnode);
  }
}

export function deleteAssessmentItem(context, assessmentItem) {
  return db.transaction(
    'rw',
    [TABLE_NAMES.CONTENTNODE, TABLE_NAMES.ASSESSMENTITEM, TABLE_NAMES.CHANGES_TABLE],
    () => {
      return AssessmentItem.delete([assessmentItem.contentnode, assessmentItem.assessment_id]).then(
        () => {
          context.commit('DELETE_ASSESSMENTITEM', assessmentItem);
          const contentnode = assessmentItem.contentnode;
          return updateNodeComplete(contentnode, context);
        },
      );
    },
  );
}
