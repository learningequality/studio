import { liveQuery } from 'dexie';
import Vue from 'vue';
import { AssessmentItemTypes } from 'shared/constants';
import { CHANGES_TABLE } from 'shared/data/constants';
import db, { channelScope } from 'shared/data/db';
import { reloadBrowser } from 'shared/utils/navigation';

const reloadKey = 'qtiReloadedAt';
const waitingIds = new Set();
const pendingLoads = new Set();
const state = Vue.observable({ blocked: false, changesApplied: false });
let watcher;
let changesSubscription;
let holdTimer;

export function isQtiItem(item) {
  return (
    item.type === AssessmentItemTypes.QTI ||
    (Boolean(item.raw_data) && item.type !== AssessmentItemTypes.PERSEUS_QUESTION)
  );
}

export function markQtiLoadStart() {
  const load = { cancelledIds: new Set() };
  pendingLoads.add(load);
  return load;
}

export function finishQtiLoad(load) {
  pendingLoads.delete(load);
}

function watchChanges() {
  changesSubscription = liveQuery(() =>
    db[CHANGES_TABLE].toCollection()
      .filter(
        change =>
          !change.errored &&
          !change.disallowed &&
          (!change.channel_id || change.channel_id === channelScope.id),
      )
      .first(Boolean),
  ).subscribe({
    next(changesPending) {
      state.changesApplied = !changesPending;
    },
    error() {
      state.changesApplied = false;
    },
  });
}

function stopWatching() {
  clearTimeout(holdTimer);
  changesSubscription?.unsubscribe();
  changesSubscription = null;
  if (watcher) {
    watcher.$destroy();
    watcher = null;
  }
  state.changesApplied = false;
}

function isReloadOnCooldown() {
  return Date.now() - Number(window.sessionStorage.getItem(reloadKey)) < 60000;
}

export function requestQtiReload({ rootGetters, rootState }, nodeIds, loadStart) {
  if (!pendingLoads.has(loadStart) || isReloadOnCooldown()) {
    return;
  }

  for (const id of nodeIds) {
    if (!loadStart.cancelledIds.has(id)) {
      waitingIds.add(id);
    }
  }
  if (watcher || !waitingIds.size) {
    return;
  }

  const ready = () =>
    !state.blocked &&
    rootState.connection.online &&
    rootGetters.areAllChangesSaved &&
    state.changesApplied &&
    !rootGetters['file/filesAreUploading'];

  watchChanges();
  watcher = new Vue();
  watcher.$watch(
    ready,
    canReload => {
      clearTimeout(holdTimer);
      if (canReload) {
        holdTimer = setTimeout(() => {
          waitingIds.clear();
          stopWatching();
          if (isReloadOnCooldown()) {
            return;
          }
          window.sessionStorage.setItem(reloadKey, String(Date.now()));
          reloadBrowser();
        }, 2000);
      }
    },
    { immediate: true },
  );
}

export function cancelQtiReload(nodeIds) {
  if (nodeIds) {
    for (const id of nodeIds) {
      waitingIds.delete(id);
      for (const load of pendingLoads) {
        load.cancelledIds.add(id);
      }
    }
  } else {
    pendingLoads.clear();
    waitingIds.clear();
  }
  if (!waitingIds.size) {
    stopWatching();
  }
}

export function setQtiReloadBlocked(blocked) {
  state.blocked = blocked;
}
