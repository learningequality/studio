import { fireEvent, render, screen } from '@testing-library/vue';
import contentNode from '../../vuex/contentNode';
import assessmentItem from '../../vuex/assessmentItem';
import { cancelQtiReload, setQtiReloadBlocked } from '../../vuex/assessmentItem/qtiReload';
import AssessmentTab from './AssessmentTab';
import client from 'shared/client';
import { CHANGES_TABLE } from 'shared/data/constants';
import db from 'shared/data/db';
import { AssessmentItem } from 'shared/data/resources';
import { reloadBrowser } from 'shared/utils/navigation';
import storeFactory from 'shared/vuex/baseStore';

jest.mock('shared/utils/navigation', () => ({ reloadBrowser: jest.fn() }));
jest.mock('shared/views/TipTapEditor/TipTapEditor/TipTapEditor.vue');

const legacy = {
  contentnode: 'other',
  assessment_id: 'question',
  type: 'single_selection',
  question: 'Question',
  answers: '[]',
  hints: '[]',
  order: 0,
};

let store;

beforeEach(async () => {
  sessionStorage.clear();
  jest.spyOn(client, 'get').mockResolvedValue({ data: [] });
  await AssessmentItem.table.put({ ...legacy, contentnode: 'exercise', type: 'QTI' });
  store = storeFactory({ modules: { assessmentItem, contentNode } });
  store.commit('SET_ONLINE_STATUS', true);
  store.commit('assessmentItem/UPDATE_ASSESSMENTITEM', legacy);
});

afterEach(async () => {
  cancelQtiReload();
  setQtiReloadBlocked(false);
  jest.useRealTimers();
  jest.restoreAllMocks();
  reloadBrowser.mockClear();
  await AssessmentItem.table.clear();
  await db[CHANGES_TABLE].clear();
});

it.each(['close', 'unmount'])('holds the reload until question %s', async end => {
  const { unmount } = render(AssessmentTab, { store, routes: [], props: { nodeId: 'other' } });
  await fireEvent.click(screen.getByText('1'));
  const closeButton = screen.getByRole('button', { name: 'Close' });
  await store.dispatch('assessmentItem/loadNodeAssessmentItems', 'exercise');
  await db[CHANGES_TABLE].count();
  await new Promise(resolve => setTimeout(resolve, 5));
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  store.commit('SET_UNSAVED_CHANGES', false);
  await jest.advanceTimersByTimeAsync(2100);
  expect(reloadBrowser).not.toHaveBeenCalled();
  if (end === 'unmount') {
    unmount();
  } else {
    await fireEvent.click(closeButton);
  }
  await jest.advanceTimersByTimeAsync(2100);
  expect(reloadBrowser).toHaveBeenCalledTimes(1);
});
