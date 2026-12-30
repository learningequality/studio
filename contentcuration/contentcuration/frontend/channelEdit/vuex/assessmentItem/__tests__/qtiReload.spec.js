import { nextTick } from 'vue';
import {
  cancelQtiReload,
  finishQtiLoad,
  markQtiLoadStart,
  requestQtiReload,
  setQtiReloadBlocked,
} from '../qtiReload';
import { CHANGE_TYPES, CHANGES_TABLE, TABLE_NAMES } from 'shared/data/constants';
import db from 'shared/data/db';
import storeFactory from 'shared/vuex/baseStore';
import { reloadBrowser } from 'shared/utils/navigation';
import { mockChannelScope, resetMockChannelScope } from 'shared/utils/testing';

jest.mock('shared/utils/navigation', () => ({ reloadBrowser: jest.fn() }));

const { setTimeout: realSetTimeout } = global;
const acceptedChange = {
  table: TABLE_NAMES.ASSESSMENTITEM,
  key: ['a', 'question'],
  type: CHANGE_TYPES.UPDATED,
  mods: { question: 'edited' },
  channel_id: 'channel',
  server_rev: 1,
  synced: true,
};

let store;

function request(ids = ['a'], start = markQtiLoadStart()) {
  requestQtiReload({ rootState: store.state, rootGetters: store.getters }, ids, start);
  finishQtiLoad(start);
}

async function advance(ms = 2000) {
  await nextTick();
  await db[CHANGES_TABLE].count();
  await new Promise(resolve => realSetTimeout(resolve, 5));
  jest.advanceTimersByTime(ms);
}

beforeEach(async () => {
  await mockChannelScope('channel');
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  sessionStorage.clear();
  store = storeFactory();
  store.commit('SET_UNSAVED_CHANGES', false);
  store.commit('SET_ONLINE_STATUS', true);
});

afterEach(async () => {
  cancelQtiReload();
  setQtiReloadBlocked(false);
  reloadBrowser.mockClear();
  jest.useRealTimers();
  await resetMockChannelScope();
  await db[CHANGES_TABLE].clear();
});

it('holds for two seconds and limits reloads per tab', async () => {
  request();
  await advance(1999);
  expect(reloadBrowser).not.toHaveBeenCalled();
  await advance(1);
  expect(reloadBrowser).toHaveBeenCalledTimes(1);
  expect(sessionStorage.getItem('qtiReloadedAt')).toBe(String(Date.now()));
  request();
  await advance(59999);
  request();
  await advance(1);
  expect(reloadBrowser).toHaveBeenCalledTimes(1);
  await advance();
  expect(reloadBrowser).toHaveBeenCalledTimes(1);
  request();
  await advance();
  expect(reloadBrowser).toHaveBeenCalledTimes(2);
});

it('skips the first load when session storage contains a recent reload', async () => {
  sessionStorage.setItem('qtiReloadedAt', String(Date.now()));
  request();
  await advance(60000);
  expect(reloadBrowser).not.toHaveBeenCalled();
  request();
  await advance();
  expect(reloadBrowser).toHaveBeenCalledTimes(1);
});

it('drops a queued reload when another page reloads in the same tab', async () => {
  request();
  await advance(1999);
  const lastReload = String(Date.now());
  sessionStorage.setItem('qtiReloadedAt', lastReload);
  await advance(1);
  expect(reloadBrowser).not.toHaveBeenCalled();
  expect(sessionStorage.getItem('qtiReloadedAt')).toBe(lastReload);
  await advance(60000);
  store.commit('SET_UNSAVED_CHANGES', true);
  store.commit('SET_UNSAVED_CHANGES', false);
  await advance();
  expect(reloadBrowser).not.toHaveBeenCalled();
});

it('waits indefinitely for saves and restarts an interrupted hold', async () => {
  store.commit('SET_UNSAVED_CHANGES', true);
  request();
  await advance(120000);
  expect(reloadBrowser).not.toHaveBeenCalled();
  store.commit('SET_UNSAVED_CHANGES', false);
  await advance(1000);
  store.commit('SET_UNSAVED_CHANGES', true);
  await advance(1);
  store.commit('SET_UNSAVED_CHANGES', false);
  await advance(1999);
  expect(reloadBrowser).not.toHaveBeenCalled();
  await advance(1);
  expect(reloadBrowser).toHaveBeenCalledTimes(1);
});

it('waits until an accepted change is applied', async () => {
  const rev = await db[CHANGES_TABLE].add(acceptedChange);
  request();
  await advance(120000);
  expect(reloadBrowser).not.toHaveBeenCalled();
  await db[CHANGES_TABLE].delete(rev);
  await advance(1999);
  expect(reloadBrowser).not.toHaveBeenCalled();
  await advance(1);
  expect(reloadBrowser).toHaveBeenCalledTimes(1);
});

it('interrupts the hold when a new change is accepted', async () => {
  request();
  await advance(1999);
  await db[CHANGES_TABLE].add(acceptedChange);
  await advance(120000);
  expect(reloadBrowser).not.toHaveBeenCalled();
});

it.each([{ errored: true }, { disallowed: true }, { channel_id: 'other' }])(
  'does not wait for an accepted change with %j',
  async fields => {
    await db[CHANGES_TABLE].add({ ...acceptedChange, ...fields });
    request();
    await advance();
    expect(reloadBrowser).toHaveBeenCalledTimes(1);
  },
);

it('waits for connection and uploads', async () => {
  store.commit('SET_ONLINE_STATUS', false);
  request();
  await advance();
  expect(reloadBrowser).not.toHaveBeenCalled();
  store.commit('file/START_UPLOAD');
  store.commit('SET_ONLINE_STATUS', true);
  await advance();
  expect(reloadBrowser).not.toHaveBeenCalled();
  store.commit('file/FINISH_UPLOAD');
  await advance();
  expect(reloadBrowser).toHaveBeenCalledTimes(1);
});

it('cancels waiting ids and invalidates older loads for those ids', async () => {
  const start = markQtiLoadStart();
  request();
  cancelQtiReload(['a']);
  request(['a'], start);
  await advance();
  expect(reloadBrowser).not.toHaveBeenCalled();
  request(['a', 'b']);
  cancelQtiReload(['b']);
  await advance();
  expect(reloadBrowser).toHaveBeenCalledTimes(1);
});

it('cancels all waiting ids and invalidates all older loads', async () => {
  const start = markQtiLoadStart();
  request(['a', 'b']);
  cancelQtiReload();
  request(['c'], start);
  await advance();
  expect(reloadBrowser).not.toHaveBeenCalled();
});
