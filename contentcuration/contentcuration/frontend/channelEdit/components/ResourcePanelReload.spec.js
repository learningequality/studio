import cloneDeep from 'lodash/cloneDeep';
import { render, waitFor } from '@testing-library/vue';
import { STORE_CONFIG } from '../store';
import { cancelQtiReload, setQtiReloadBlocked } from '../vuex/assessmentItem/qtiReload';
import ResourcePanel from './ResourcePanel';
import client from 'shared/client';
import { CHANGES_TABLE } from 'shared/data/constants';
import db from 'shared/data/db';
import { AssessmentItem } from 'shared/data/resources';
import { ContentKindsNames } from 'shared/leUtils/ContentKinds';
import { reloadBrowser } from 'shared/utils/navigation';
import storeFactory from 'shared/vuex/baseStore';

jest.mock('shared/utils/navigation', () => ({ reloadBrowser: jest.fn() }));

let store;

function waitForItems(contentnode) {
  return waitFor(() =>
    expect(store.getters['assessmentItem/getAssessmentItems'](contentnode)).toHaveLength(1),
  );
}

async function openPanel(secondType = 'QTI') {
  await AssessmentItem.table.bulkPut(
    [
      { contentnode: 'first', type: 'QTI' },
      { contentnode: 'second', type: secondType },
    ].map(item => ({
      ...item,
      assessment_id: 'question',
      question: '',
      answers: '[]',
      hints: '[]',
    })),
  );
  const panel = render(ResourcePanel, {
    store,
    routes: [],
    props: { nodeId: 'first', useRouting: false },
  });
  await waitForItems('first');
  return panel;
}

async function finishHold() {
  await db[CHANGES_TABLE].count();
  await new Promise(resolve => setTimeout(resolve, 5));
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  store.commit('SET_UNSAVED_CHANGES', false);
  setQtiReloadBlocked(false);
  await jest.advanceTimersByTimeAsync(2100);
}

beforeEach(() => {
  sessionStorage.clear();
  jest.spyOn(client, 'get').mockResolvedValue({ data: [] });
  store = storeFactory(cloneDeep(STORE_CONFIG));
  setQtiReloadBlocked(true);
  store.commit('SET_ONLINE_STATUS', true);
  store.commit(
    'contentNode/ADD_CONTENTNODES',
    ['first', 'second'].map(id => ({ id, title: id, kind: ContentKindsNames.EXERCISE })),
  );
});

afterEach(async () => {
  cancelQtiReload();
  jest.useRealTimers();
  jest.restoreAllMocks();
  reloadBrowser.mockClear();
  await AssessmentItem.table.clear();
});

it.each([
  ['QTI', 1],
  ['single_selection', 0],
])('after switching to an exercise with a %s item, reloads %i times', async (type, expected) => {
  const { updateProps } = await openPanel(type);
  await updateProps({ nodeId: 'second' });
  await waitForItems('second');
  await finishHold();
  expect(reloadBrowser).toHaveBeenCalledTimes(expected);
});

it('cancels a pending reload when the panel closes', async () => {
  const { unmount } = await openPanel();
  unmount();
  await finishHold();
  expect(reloadBrowser).not.toHaveBeenCalled();
});
