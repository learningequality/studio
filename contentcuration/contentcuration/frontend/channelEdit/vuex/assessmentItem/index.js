import * as getters from './getters';
import * as mutations from './mutations';
import * as actions from './actions';
import { commitListener } from 'shared/vuex/indexedDBPlugin';
import { TABLE_NAMES, CHANGE_TYPES } from 'shared/data';

export default {
  namespaced: true,
  state: () => {
    return {
      // Unlike other maps, this is a nested map
      // the top level key is the content node id
      // then assessment ids are used as keys in
      // the subsidiary maps
      assessmentItemsMap: {},
    };
  },
  getters,
  mutations,
  actions,
  listeners: {
    [TABLE_NAMES.ASSESSMENTITEM]: {
      [CHANGE_TYPES.CREATED]: 'ADD_ASSESSMENTITEM_FROM_INDEXEDDB',
      [CHANGE_TYPES.UPDATED]: commitListener('UPDATE_ASSESSMENTITEM_FROM_INDEXEDDB', {
        includeResultingRow: true,
      }),
      [CHANGE_TYPES.DELETED]: 'DELETE_ASSESSMENTITEM_FROM_INDEXEDDB',
    },
  },
};
