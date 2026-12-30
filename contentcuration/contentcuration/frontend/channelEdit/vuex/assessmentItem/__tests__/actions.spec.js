import { fireEvent, render, screen, waitFor } from '@testing-library/vue';
import VueRouter from 'vue-router';
import EditModal from '../../../components/edit/EditModal';
import { RouteNames } from '../../../constants';
import AssessmentTab from '../../../components/AssessmentTab/AssessmentTab';
import contentNode from '../../contentNode/index';
import currentChannel from '../../currentChannel/index';
import assessmentItem from '../index';
import { cancelQtiReload, setQtiReloadBlocked } from '../qtiReload';
import client from 'shared/client';
import { changeStream } from 'shared/data/applyRemoteChanges';
import { CHANGES_TABLE, CHANGE_TYPES, TABLE_NAMES } from 'shared/data/constants';
import db from 'shared/data/db';
import { AssessmentItem, ContentNode } from 'shared/data/resources';
import { ContentKindsNames } from 'shared/leUtils/ContentKinds';
import { LearningActivities } from 'shared/constants';
import { reloadBrowser } from 'shared/utils/navigation';
import { mockChannelScope, resetMockChannelScope } from 'shared/utils/testing';
import storeFactory from 'shared/vuex/baseStore';

jest.mock('../../currentChannel/index');
jest.mock('shared/views/TipTapEditor/TipTapEditor/TipTapEditor.vue');
jest.mock('shared/utils/navigation', () => ({ reloadBrowser: jest.fn() }));

const legacy = {
  contentnode: 'exercise',
  assessment_id: 'question',
  type: 'single_selection',
  answers: '[]',
  hints: '[]',
};
const qti = { ...legacy, type: 'QTI' };
const topic = { id: 'parent', title: 'Topic', kind: ContentKindsNames.TOPIC, complete: true };
const exercise = {
  id: legacy.contentnode,
  parent: topic.id,
  title: 'Exercise',
  kind: ContentKindsNames.EXERCISE,
  license: 8,
  learning_activities: { [LearningActivities.PRACTICE]: true },
  extra_fields: {
    options: {
      completion_criteria: { model: 'mastery', threshold: { mastery_model: 'do_all' } },
    },
  },
  complete: true,
  changed: true,
};
const params = { contentnode__in: [legacy.contentnode] };

let store;
let get;
let resolveResponse;

function load() {
  return store.dispatch('assessmentItem/loadAssessmentItems', params);
}

async function finishHold() {
  await db[CHANGES_TABLE].count();
  await new Promise(resolve => setTimeout(resolve, 5));
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  store.commit('SET_UNSAVED_CHANGES', false);
  setQtiReloadBlocked(false);
  await jest.advanceTimersByTimeAsync(2100);
}

async function expectReload(expected) {
  await finishHold();
  expect(reloadBrowser).toHaveBeenCalledTimes(expected);
}

beforeEach(async () => {
  await mockChannelScope('test-channel');
  AssessmentItem._requests = {};
  jest
    .spyOn(AssessmentItem, 'fetchCollection')
    .mockImplementation(Object.getPrototypeOf(AssessmentItem).fetchCollection);
  sessionStorage.clear();
  setQtiReloadBlocked(true);
  await ContentNode.table.bulkPut([topic, exercise]);
  store = storeFactory({
    getters: { appendChannelName: () => title => title },
    modules: {
      assessmentItem: { ...assessmentItem },
      contentNode: { ...contentNode },
      currentChannel,
    },
  });
  store.commit('contentNode/ADD_CONTENTNODE', exercise);
  store.commit('SET_ONLINE_STATUS', true);
  get = jest.fn(
    () =>
      new Promise(resolve => {
        resolveResponse = items => resolve({ data: items });
      }),
  );
  jest.spyOn(client, 'get').mockImplementation((url, options) => {
    // The Jest setup gives every endpoint the same URL.
    return options?.params.contentnode__in
      ? get(url, options).then(({ data }) => ({ data: data.map(item => ({ ...item })) }))
      : Promise.resolve({ data: [] });
  });
});

afterEach(async () => {
  cancelQtiReload();
  jest.useRealTimers();
  document.documentElement.removeAttribute('style');
  reloadBrowser.mockClear();
  jest.restoreAllMocks();
  await AssessmentItem.table.clear();
  await ContentNode.table.clear();
  await db[CHANGES_TABLE].clear();
  await resetMockChannelScope();
});

it.each([
  [qti, 1],
  [{ ...legacy, raw_data: '{}' }, 1],
  [{ ...legacy, type: 'perseus_question', raw_data: '{}' }, 0],
  [legacy, 0],
])('loads and commits server item %j', async (item, expected) => {
  get.mockResolvedValue({ data: [item] });
  await load();
  expect(store.getters['assessmentItem/getAssessmentItems'](legacy.contentnode)).toMatchObject([
    { type: item.type },
  ]);
  await expectReload(expected);
});

it.each([
  [legacy, qti],
  [qti, legacy],
])(
  'checks cached rows and the background response via one request (%j)',
  async (cached, remote) => {
    await AssessmentItem.table.put(cached);
    expect(await load()).toMatchObject([{ type: cached.type }]);
    expect(get).toHaveBeenCalledTimes(1);
    const refresh = AssessmentItem.fetchCollection.mock.results[0].value;
    resolveResponse([remote]);
    await refresh;
    await new Promise(resolve => process.nextTick(resolve));
    expect(get).toHaveBeenCalledTimes(1);
    expect(store.getters['assessmentItem/getAssessmentItems'](legacy.contentnode)).toMatchObject([
      { type: cached.type },
    ]);
    await expectReload(1);
  },
);

it('keeps cached rows when a refresh fails', async () => {
  await AssessmentItem.table.put(legacy);
  get.mockRejectedValue(new Error('offline'));
  expect(await load()).toMatchObject([{ type: legacy.type }]);
  await expect(AssessmentItem.fetchCollection.mock.results[0].value).rejects.toThrow('offline');
  await new Promise(resolve => process.nextTick(resolve));
  await expectReload(0);
});

it('ignores a pending load after cancellation and checks the next load', async () => {
  const pending = load();
  await waitFor(() => expect(get).toHaveBeenCalled());
  await store.dispatch('assessmentItem/cancelQtiReload', [qti.contentnode]);
  resolveResponse([qti]);
  await pending;
  await expectReloadOnNextLoadOnly();
});

it('locks a returned create without requesting a reload', async () => {
  const returned = { ...qti, assessment_id: 'returned' };
  render(AssessmentTab, { store, routes: [], props: { nodeId: returned.contentnode } });
  expect(screen.queryByText('1')).not.toBeInTheDocument();
  await changeStream.write([
    {
      table: TABLE_NAMES.ASSESSMENTITEM,
      type: CHANGE_TYPES.CREATED,
      key: [returned.contentnode, returned.assessment_id],
      obj: returned,
    },
  ]);
  await fireEvent.click(await screen.findByText('1'));
  expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
  await expectReload(0);
});

it.each([
  [legacy, 0],
  [qti, 1],
])('uses cached rows with a pending refresh (%j)', async (item, expected) => {
  await AssessmentItem.table.put(item);
  expect(await load()).toMatchObject([{ type: item.type }]);
  expect(get).toHaveBeenCalledTimes(1);
  await expectReload(expected);
});

it('keeps only the new question open when a QTI create shares its order', async () => {
  render(AssessmentTab, { store, routes: [], props: { nodeId: legacy.contentnode } });
  await fireEvent.click(screen.getByRole('button', { name: 'New question' }));
  await screen.findByRole('button', { name: 'Close' });
  store.commit('assessmentItem/UPDATE_ASSESSMENTITEM', { ...qti, order: 0 });
  await waitFor(() => expect(screen.getByText('2')).toBeInTheDocument());
  expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(1);
});

async function openEditModal(detailNodeIds) {
  get.mockResolvedValue({ data: [qti] });
  const router = new VueRouter({
    mode: 'abstract',
    routes: [
      { path: '/tree/:nodeId', name: RouteNames.TREE_VIEW, component: { render: h => h('div') } },
      {
        path: '/tree/:nodeId/edit/:detailNodeIds',
        name: RouteNames.CONTENTNODE_DETAILS,
        component: EditModal,
        props: true,
      },
    ],
  });
  await router.push('/tree/parent');
  const slot = {
    render(h) {
      return h('div', this.$slots.default);
    },
  };
  const queries = render(
    { render: h => h('router-view') },
    {
      store,
      routes: router,
      stubs: {
        VDialog: slot,
        BottomBar: slot,
        Uploader: {
          render(h) {
            return h('div', this.$scopedSlots.default({}));
          },
        },
        EditView: {
          methods: { immediateSaveAll: () => Promise.resolve(false) },
          render: h => h('div'),
        },
        InheritAncestorMetadataModal: true,
        FileStorage: true,
        SavingIndicator: true,
      },
    },
  );
  await router.push(`/tree/parent/edit/${detailNodeIds}`);
  await waitFor(() =>
    expect(store.getters['assessmentItem/getAssessmentItems'](qti.contentnode)).toMatchObject([
      { type: 'QTI' },
    ]),
  );
  const finishButton = await queries.findByRole('button', { name: 'Finish' });
  return { router, finishButton };
}

async function expectReloadOnNextLoadOnly() {
  await finishHold();
  expect(reloadBrowser).not.toHaveBeenCalled();
  jest.useRealTimers();
  setQtiReloadBlocked(true);
  await load();
  await finishHold();
  expect(reloadBrowser).toHaveBeenCalledTimes(1);
}

it.each(['Finish', 'Back'])('cancels a server-triggered reload when leaving via %s', async exit => {
  const { router, finishButton } = await openEditModal('exercise');
  if (exit === 'Finish') {
    await fireEvent.click(finishButton);
  } else {
    router.back();
  }
  await waitFor(() => expect(finishButton).not.toBeInTheDocument());
  expect(router.currentRoute.name).toBe(RouteNames.TREE_VIEW);
  await expectReloadOnNextLoadOnly();
});

it('cancels a pending reload when its exercise leaves the edit modal', async () => {
  const { router, finishButton } = await openEditModal('exercise,parent');
  await router.push('/tree/parent/edit/parent');
  expect(finishButton).toBeInTheDocument();
  await expectReloadOnNextLoadOnly();
});
