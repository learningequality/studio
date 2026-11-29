import { AssessmentItemTypes } from 'shared/constants';
import { AssessmentItem } from 'shared/data/resources';
import { isNodeComplete } from 'shared/utils/validation';
import db from 'shared/data/db';
import { TABLE_NAMES } from 'shared/data/constants';

// We implement a retry mechanism to ensure that we wait for retrival of contentnode
// when all the nodes for the
// currently displayed topic in the tree view are reloaded
function updateNodeComplete(nodeId, context, maxTries = 10, delayMs = 100) {
  let tries = 0;

  function tryUpdate() {
    const node = context.rootGetters['contentNode/getContentNode'](nodeId);
    if (node) {
      const complete = isNodeComplete({
        nodeDetails: node,
        assessmentItems: context.getters.getAssessmentItems(nodeId),
        files: context.rootGetters['file/getContentNodeFiles'](nodeId),
      });
      return context.dispatch(
        'contentNode/updateContentNode',
        { id: nodeId, complete },
        { root: true },
      );
    } else if (tries < maxTries) {
      tries++;
      setTimeout(tryUpdate, delayMs);
    } else {
      // eslint-disable-next-line no-console
      console.error(`updateNodeComplete: Node ${nodeId} not found in Vuex after ${maxTries} tries`);
    }
  }
  tryUpdate();
}

/**
 * Load all assessment items belonging to a content node.
 */
export function loadNodeAssessmentItems(context, nodeId) {
  return loadAssessmentItems(context, { contentnode__in: [nodeId] });
}

const nodesLoadedFromServer = new Set();
const isLegacy = item =>
  item.type !== AssessmentItemTypes.QTI && item.type !== AssessmentItemTypes.PERSEUS_QUESTION;

export async function loadAssessmentItems(context, params = {}) {
  const nodeIds = [].concat(params.contentnode__in || params.contentnode || []);
  if (Array.isArray(params.contentnode__in) && !nodeIds.length) {
    return [];
  }
  const fetchFromServer = async () => {
    const response = await AssessmentItem.fetchCollection(params);
    nodeIds.forEach(id => nodesLoadedFromServer.add(id));
    return response.results || response;
  };
  const loadCached = () => {
    nodeIds.forEach(id => nodesLoadedFromServer.delete(id));
    return AssessmentItem.where(params, false, fetchFromServer);
  };

  let assessmentItems;
  if (nodeIds.some(id => !nodesLoadedFromServer.has(id))) {
    assessmentItems = await fetchFromServer().catch(loadCached);
  } else {
    assessmentItems = await AssessmentItem.where(params);
    if (assessmentItems.some(isLegacy)) {
      assessmentItems = await fetchFromServer().catch(loadCached);
    }
  }
  assessmentItems.forEach(assessmentItem => {
    context.commit('UPDATE_ASSESSMENTITEM', assessmentItem);
  });
  return assessmentItems;
}

export function addAssessmentItem(context, assessmentItem) {
  // Questions are authored as QTI, whose content lives in raw_data.
  return db.transaction(
    'rw',
    [TABLE_NAMES.CONTENTNODE, TABLE_NAMES.ASSESSMENTITEM, TABLE_NAMES.CHANGES_TABLE],
    () => {
      return AssessmentItem.add(assessmentItem).then(([contentnode, assessment_id]) => {
        context.commit('UPDATE_ASSESSMENTITEM', {
          ...assessmentItem,
          contentnode,
          assessment_id,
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
      return Promise.all(
        assessmentItems.map(assessmentItem => {
          return AssessmentItem.update(
            [assessmentItem.contentnode, assessmentItem.assessment_id],
            assessmentItem,
          ).then(() => {
            updateNodeComplete(assessmentItem.contentnode, context);
          });
        }),
      );
    },
  );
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
