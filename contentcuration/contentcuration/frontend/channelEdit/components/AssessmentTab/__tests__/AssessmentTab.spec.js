import { render, screen, fireEvent, waitFor, within } from '@testing-library/vue';
import CompletionCriteriaModels from 'kolibri-constants/CompletionCriteria';
import VueRouter from 'vue-router';
import currentChannel from '../../../vuex/currentChannel/index';
import contentNode from '../../../vuex/contentNode/index';
import assessmentItem from '../../../vuex/assessmentItem/index';
import AssessmentTab from '../AssessmentTab.vue';
import ResourcePanel from '../../ResourcePanel.vue';
import { MasteryModelsNames } from 'shared/leUtils/MasteryModels';
import db from 'shared/data/db';
import { CHANGE_TYPES } from 'shared/data/constants';
import storeFactory from 'shared/vuex/baseStore';
import file from 'shared/vuex/file';
import { AssessmentItem, ContentNode } from 'shared/data/resources';
import { AssessmentItemTypes } from 'shared/constants';
import { ContentKindsNames } from 'shared/leUtils/ContentKinds';
import { mockChannelScope, resetMockChannelScope } from 'shared/utils/testing';
import { qtiEditorStrings } from 'shared/views/QTIEditor/qtiEditorStrings';
import {
  VALID_CHOICE_ITEM_DOCUMENT,
  NUMERIC_ITEM_DOCUMENT,
  CHOICE_ITEM_DOCUMENT_NO_PROMPT,
  CHOICE_ITEM_DOCUMENT_WITH_HINTS,
} from 'shared/views/QTIEditor/utils/testingFixtures';

jest.mock('shared/views/TipTapEditor/TipTapEditor/TipTapEditor');
jest.mock('kolibri-design-system/lib/composables/useKResponsiveWindow', () => {
  const { ref } = require('vue');
  return {
    __esModule: true,
    default: () => ({
      windowIsSmall: ref(globalThis.innerWidth <= 480),
      windowIsLarge: ref(globalThis.innerWidth > 480),
    }),
  };
});

const { toolbarLabelEdit$, toolbarLabelMoveUp$, toolbarLabelMoveDown$, closeBtnLabel$ } =
  qtiEditorStrings;

const NODE_ID = 'node-1';
const key = id => [NODE_ID, id];
const item = (assessment_id, order, raw_data = VALID_CHOICE_ITEM_DOCUMENT, extra = {}) => ({
  contentnode: NODE_ID,
  assessment_id,
  type: AssessmentItemTypes.QTI,
  order,
  raw_data,
  ...extra,
});
const withPrompt = prompt => VALID_CHOICE_ITEM_DOCUMENT.replace('Pick one.', prompt);

beforeAll(() => {
  Element.prototype.scrollIntoView = jest.fn();
});
afterAll(() => {
  delete Element.prototype.scrollIntoView;
});

async function renderTab(items, preview = false, relatedResources) {
  const pendingKeys = new Set(
    items.map(row => JSON.stringify([row.contentnode, row.assessment_id])),
  );
  const seeded = new Promise(resolve => {
    if (!pendingKeys.size) {
      resolve();
      return;
    }
    const onChanges = changes => {
      for (const change of changes) {
        if (change.table === AssessmentItem.tableName && change.type === CHANGE_TYPES.CREATED) {
          pendingKeys.delete(JSON.stringify(change.key));
        }
      }
      if (!pendingKeys.size) {
        db.on.changes.unsubscribe(onChanges);
        resolve();
      }
    };
    db.on('changes', onChanges);
  });
  await AssessmentItem.table.bulkPut(items);
  await seeded;
  jest.spyOn(ContentNode, 'fetchModel').mockResolvedValue(null);
  const store = storeFactory({
    modules: {
      assessmentItem: { ...assessmentItem },
      contentNode: { ...contentNode },
      currentChannel,
      channel: { namespaced: true, getters: { getChannel: () => () => ({}) } },
      file,
    },
  });
  const node = {
    id: NODE_ID,
    title: 'Exercise',
    kind: ContentKindsNames.EXERCISE,
    freeze_authoring_data: true,
    learning_activities: { test: true },
    extra_fields: {
      mastery_model: MasteryModelsNames.DO_ALL,
      options: {
        completion_criteria: {
          model: CompletionCriteriaModels.MASTERY,
          threshold: { mastery_model: MasteryModelsNames.DO_ALL },
        },
      },
    },
    complete: true,
  };
  await ContentNode.table.put(node);
  store.commit('contentNode/ADD_CONTENTNODE', node);
  jest
    .spyOn(AssessmentItem, 'fetchCollection')
    .mockResolvedValue(items.filter(row => row.contentnode === NODE_ID));
  await store.dispatch('assessmentItem/loadNodeAssessmentItems', NODE_ID);
  if (preview) {
    if (relatedResources) {
      jest.spyOn(ContentNode, 'getRequisites').mockReturnValue(relatedResources);
    } else {
      jest.spyOn(ResourcePanel.methods, 'loadNode').mockImplementation(() => {});
    }
    render(ResourcePanel, {
      props: { nodeId: NODE_ID, useRouting: false },
      store,
      routes: new VueRouter(),
      stubs: { ContentNodeValidator: true },
    });
  } else {
    render(AssessmentTab, { props: { nodeId: NODE_ID }, store, routes: new VueRouter() });
  }
  return store;
}

const cards = () => screen.getAllByTestId('item');

describe('AssessmentTab with changes made elsewhere', () => {
  beforeEach(() => mockChannelScope('test-123'));
  afterEach(async () => {
    await resetMockChannelScope();
    jest.restoreAllMocks();
    await AssessmentItem.table.clear();
    await ContentNode.table.clear();
  });

  it('updates the existing live region when a question becomes incomplete', async () => {
    await renderTab([item('a', 0)]);
    const [region] = screen.getAllByRole('status');
    expect(region).toBeEmptyDOMElement();

    await AssessmentItem.table.update(key('a'), { raw_data: CHOICE_ITEM_DOCUMENT_NO_PROMPT });
    await waitFor(() => expect(region).not.toBeEmptyDOMElement());
    expect(screen.getAllByRole('status')).toContain(region);
  });

  it('shows a question added elsewhere', async () => {
    const store = await renderTab([item('a', 0, withPrompt('First'))]);
    await AssessmentItem.table.put(item('b', 1, withPrompt('Second')));
    expect(await screen.findByText('Second', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(store.getters['assessmentItem/getAssessmentItems'](NODE_ID)).toEqual(
      await AssessmentItem.table.toArray(),
    );
  });

  it('shows a question changed elsewhere', async () => {
    await renderTab([item('a', 0, withPrompt('First'))]);
    await AssessmentItem.table.update(key('a'), { raw_data: withPrompt('Changed elsewhere') });
    expect(await screen.findByText('Changed elsewhere')).toBeInTheDocument();
    expect(screen.queryByText('First')).not.toBeInTheDocument();
  });

  it('shows the background refresh', async () => {
    await renderTab([item('a', 0, withPrompt('First'))]);
    await AssessmentItem.setData([item('a', 0, withPrompt('Refreshed'))]);
    expect(await screen.findByText('Refreshed', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it('does not load an exercise from an update to one of its questions', async () => {
    const otherNode = 'unopened';
    const store = await renderTab([
      item('a', 0, withPrompt('First')),
      item('b', 0, withPrompt('Other'), { contentnode: otherNode }),
    ]);
    await AssessmentItem.table.update([otherNode, 'b'], { order: 1 });
    await AssessmentItem.table.update(key('a'), { raw_data: withPrompt('Changed') });
    await screen.findByText('Changed', {}, { timeout: 5000 });
    expect(store.getters['assessmentItem/getAssessmentItems'](otherNode)).toEqual([]);
  });

  it.each(['move', 'append'])('can %s after an earlier local move echo', async operation => {
    const store = await renderTab(['a', 'b', 'c'].map((id, order) => item(id, order)));
    const dispatch = jest.spyOn(store, 'dispatch');
    const move = async (index, label) => {
      await fireEvent.click(button(index, label));
      await dispatch.mock.results.at(-1).value;
    };
    const commit = store.commit;
    jest.spyOn(store, 'commit').mockImplementation((type, ...args) => {
      if (type !== 'assessmentItem/UPDATE_ASSESSMENTITEM_FROM_INDEXEDDB') {
        return commit(type, ...args);
      }
    });
    const readPositions = async () => {
      const rows = await AssessmentItem.getForContentNode(NODE_ID);
      return rows.sort((a, b) => a.order - b.order).map(row => [row.assessment_id, row.order]);
    };
    const button = (index, name) => within(cards()[index]).getByRole('button', { name });

    await move(1, toolbarLabelMoveDown$());
    await waitFor(() => expect(cards()[2].dataset.assessmentId).toBe('b'));
    await move(2, toolbarLabelMoveUp$());
    await waitFor(async () =>
      expect(await readPositions()).toEqual([
        ['a', 0],
        ['b', 1],
        ['c', 2],
      ]),
    );

    for (const [id, order] of [
      ['b', 2],
      ['c', 1],
    ]) {
      commit('assessmentItem/UPDATE_ASSESSMENTITEM_FROM_INDEXEDDB', {
        'contentnode,assessment_id': key(id),
        order,
        resultingRow: { order },
      });
    }
    await waitFor(() => expect(cards()[2].dataset.assessmentId).toBe('b'));
    if (operation === 'move') {
      await move(2, toolbarLabelMoveUp$());
      await waitFor(async () =>
        expect(await readPositions()).toEqual([
          ['b', 0],
          ['a', 1],
          ['c', 2],
        ]),
      );
    } else {
      await fireEvent.click(screen.getByTestId('newQuestionBtn'));
      await dispatch.mock.results.at(-1).value;
      await waitFor(async () =>
        expect(await readPositions()).toEqual([
          ['a', 0],
          ['b', 1],
          ['c', 2],
          [expect.any(String), 3],
        ]),
      );
    }
  });

  it('shows a reorder made elsewhere', async () => {
    await renderTab([item('a', 0, withPrompt('First')), item('b', 1, withPrompt('Second'))]);
    await AssessmentItem.table.update(key('a'), { order: 1 });
    await AssessmentItem.table.update(key('b'), { order: 0 });
    await waitFor(() => expect(cards()[0]).toHaveTextContent('Second'), { timeout: 5000 });
  });

  it('shows a legacy item converted elsewhere', async () => {
    await renderTab([item('a', 0, '', { type: 'single_selection', question: 'Legacy' })]);
    expect(within(cards()[0]).getByRole('button', { name: toolbarLabelEdit$() })).toBeDisabled();
    await AssessmentItem.table.update(key('a'), {
      type: AssessmentItemTypes.QTI,
      raw_data: withPrompt('Converted'),
    });
    expect(await screen.findByText('Converted')).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: toolbarLabelEdit$() }));
    expect(screen.getByRole('button', { name: closeBtnLabel$() })).toBeInTheDocument();
    expect(screen.getByText('Converted')).toBeInTheDocument();
  });

  it('keeps the version being edited, and stores the next save', async () => {
    const store = await renderTab([item('a', 0, withPrompt('First'))]);
    await fireEvent.click(screen.getByRole('button', { name: toolbarLabelEdit$() }));
    await AssessmentItem.table.update(key('a'), {
      raw_data: NUMERIC_ITEM_DOCUMENT,
      type: 'perseus_question',
    });
    await waitFor(
      () => {
        expect(store.getters['assessmentItem/getAssessmentItems'](NODE_ID)[0].raw_data).toBe(
          NUMERIC_ITEM_DOCUMENT,
        );
      },
      { timeout: 5000 },
    );
    expect(screen.getByText('First')).toBeInTheDocument();

    await fireEvent.click(screen.getByRole('button', { name: /add choice/i }));
    await waitFor(async () => {
      const stored = await AssessmentItem.table.get(key('a'));
      expect(stored.raw_data.match(/<qti-simple-choice/g)).toHaveLength(3);
      expect(stored.raw_data).toContain('First');
      expect(stored.type).toBe(AssessmentItemTypes.QTI);
    });
  });

  it('shows the change made elsewhere when the question closes with no later save', async () => {
    const store = await renderTab([item('a', 0, withPrompt('First'))]);
    await fireEvent.click(screen.getByRole('button', { name: toolbarLabelEdit$() }));
    await AssessmentItem.table.update(key('a'), { raw_data: withPrompt('Changed elsewhere') });
    await waitFor(
      () => {
        expect(store.getters['assessmentItem/getAssessmentItems'](NODE_ID)[0].raw_data).toBe(
          withPrompt('Changed elsewhere'),
        );
      },
      { timeout: 5000 },
    );
    await fireEvent.click(screen.getByRole('button', { name: closeBtnLabel$() }));
    expect(await screen.findByText('Changed elsewhere')).toBeInTheDocument();
  });

  it('keeps a change made just before closing over one made elsewhere', async () => {
    const store = await renderTab([item('a', 0, withPrompt('First'))]);
    await fireEvent.click(screen.getByRole('button', { name: toolbarLabelEdit$() }));
    await AssessmentItem.table.update(key('a'), { raw_data: withPrompt('Changed elsewhere') });
    await waitFor(
      () => {
        expect(store.getters['assessmentItem/getAssessmentItems'](NODE_ID)[0].raw_data).toBe(
          withPrompt('Changed elsewhere'),
        );
      },
      { timeout: 5000 },
    );
    fireEvent.click(screen.getByRole('button', { name: /add choice/i }));
    await fireEvent.click(screen.getByRole('button', { name: closeBtnLabel$() }));
    await waitFor(async () => {
      const stored = await AssessmentItem.table.get(key('a'));
      expect(stored.raw_data.match(/<qti-simple-choice/g)).toHaveLength(3);
      expect(stored.raw_data).toContain('First');
    });
    await waitFor(() => expect(screen.getByText('First')).toBeInTheDocument(), { timeout: 5000 });
    expect(screen.queryByText('Changed elsewhere')).not.toBeInTheDocument();
  });

  it('closes the open question when it is deleted elsewhere', async () => {
    await renderTab([item('a', 0, withPrompt('First')), item('b', 1, withPrompt('Second'))]);
    await fireEvent.click(within(cards()[0]).getByRole('button', { name: toolbarLabelEdit$() }));
    screen.getByRole('button', { name: closeBtnLabel$() }).focus();
    await AssessmentItem.table.delete(key('a'));
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(cards()[0]).toHaveFocus();
    expect(await AssessmentItem.table.get(key('a'))).toBeUndefined();
    await fireEvent.click(screen.getByRole('button', { name: toolbarLabelEdit$() }));
    expect(screen.getByRole('button', { name: closeBtnLabel$() })).toBeInTheDocument();
    await AssessmentItem.table.put(item('a', 0, withPrompt('First')));
    await screen.findByText('First', {}, { timeout: 5000 });
    expect(within(cards()[0]).getByRole('button', { name: toolbarLabelEdit$() })).toBeEnabled();
  });

  it('preserves null and removes deleted fields while keeping matching echoes stable', async () => {
    const store = await renderTab([item('a', 0, undefined, { source_url: 'https://example.com' })]);
    const current = () => store.getters['assessmentItem/getAssessmentItems'](NODE_ID)[0];

    await AssessmentItem.table.update(key('a'), { source_url: null });
    await waitFor(() => expect(current()).toHaveProperty('source_url', null));
    await AssessmentItem.table.update(key('a'), { source_url: undefined });
    await waitFor(() => expect(current()).not.toHaveProperty('source_url'));

    const changed = new Promise(resolve => {
      const onChanges = changes => {
        if (changes.some(change => change.table === AssessmentItem.tableName)) {
          db.on.changes.unsubscribe(onChanges);
          resolve();
        }
      };
      db.on('changes', onChanges);
    });
    store.commit('assessmentItem/UPDATE_ASSESSMENTITEM', { ...current(), order: 1 });
    const optimistic = current();
    await AssessmentItem.table.update(key('a'), { order: 1 });
    await changed;
    expect(current()).toBe(optimistic);
  });

  it('recovers focus on the same card when a move action becomes disabled', async () => {
    await renderTab(['a', 'b', 'c'].map((id, order) => item(id, order)));
    const middle = cards()[1];
    const down = within(middle).getByRole('button', { name: toolbarLabelMoveDown$() });
    down.focus();

    await AssessmentItem.table.update(key('b'), { order: 3 });

    await waitFor(() => expect(down).toBeDisabled());
    expect(middle).toHaveFocus();
  });

  it('keeps focus in a changed question when its position also changes', async () => {
    await renderTab(['a', 'b'].map((id, order) => item(id, order)));
    await fireEvent.click(await screen.findByText('Show answers'));
    const card = document.querySelector('[data-assessment-id="a"]');
    within(card).getAllByRole('radio')[0].focus();

    await db.transaction('rw', AssessmentItem.table, async () => {
      await AssessmentItem.table.update(key('b'), { order: 0 });
      await AssessmentItem.table.update(key('a'), { order: 1, raw_data: NUMERIC_ITEM_DOCUMENT });
    });

    await waitFor(() => expect(card).toHaveFocus());
  });

  it('keeps focus in a changed question when another question is removed', async () => {
    await renderTab(
      ['a', 'b', 'c'].map((id, order) => item(id, order)),
      true,
    );
    await fireEvent.click(await screen.findByText('Show answers'));
    const card = document.querySelector('[data-assessment-id="c"]');
    within(card).getAllByRole('radio')[0].focus();

    await db.transaction('rw', AssessmentItem.table, async () => {
      await AssessmentItem.table.delete(key('a'));
      await AssessmentItem.table.update(key('c'), { raw_data: NUMERIC_ITEM_DOCUMENT });
    });

    await waitFor(() => expect(card).toHaveFocus());
  });

  it('announces the preview question count after loading related resources', async () => {
    let finishLoading;
    const relatedResources = new Promise(resolve => {
      finishLoading = resolve;
    });
    await renderTab([item('a', 0)], true, relatedResources);

    const count = screen.getAllByRole('status').find(region => !region.textContent.trim());
    expect(count).toBeInTheDocument();
    finishLoading([]);

    await waitFor(() => expect(count).toHaveTextContent('1 question'));
  });

  it('announces preview warnings in the same status region', async () => {
    await renderTab([item('a', 0)], true);
    const region = await waitFor(() => {
      const warning = screen.getAllByRole('status').find(status => !status.textContent.trim());
      expect(warning).toBeInTheDocument();
      return warning;
    });
    await AssessmentItem.table.update(key('a'), { raw_data: CHOICE_ITEM_DOCUMENT_NO_PROMPT });
    await waitFor(() => expect(region).toHaveTextContent(/incomplete/i));
    await AssessmentItem.table.delete(key('a'));
    await waitFor(() => expect(region).toHaveTextContent('Exercise is empty'));
  });

  it('focuses the next surviving preview card after a batch delete', async () => {
    const rows = ['a', 'b', 'c', 'd'].map((id, order) =>
      item(id, order, CHOICE_ITEM_DOCUMENT_WITH_HINTS),
    );
    await renderTab(rows, true);
    await fireEvent.click(await screen.findByText('Show answers'));
    const card = id => document.querySelector(`[data-assessment-id="${id}"]`);
    within(card('b')).getByRole('button', { name: qtiEditorStrings.hintsLabel$() }).focus();
    await AssessmentItem.table.bulkDelete([key('a'), key('b')]);
    await waitFor(() => expect(card('d')).toHaveFocus());
  });

  it('recovers focus in the resource preview after Dexie deletes questions', async () => {
    await renderTab([item('a', 0, CHOICE_ITEM_DOCUMENT_WITH_HINTS), item('b', 1)], true);
    await fireEvent.click(await screen.findByText('Show answers'));
    const hint = await screen.findByRole('button', { name: qtiEditorStrings.hintsLabel$() });
    hint.focus();
    expect(hint).toHaveFocus();
    await AssessmentItem.table.delete(key('a'));
    const remaining = document.querySelector('[data-assessment-id="b"]');
    await waitFor(() => expect(remaining).toHaveFocus());
    expect(remaining).toHaveAccessibleName(/question 1/i);
    await AssessmentItem.table.delete(key('b'));
    await waitFor(() => expect(screen.getByRole('link', { name: 'Questions' })).toHaveFocus());
  });

  it('recovers focus when Dexie removes a question with a hint menu open', async () => {
    const width = window.innerWidth;
    window.innerWidth = 480;
    try {
      await renderTab([item('a', 0, CHOICE_ITEM_DOCUMENT_WITH_HINTS), item('b', 1)]);
      await fireEvent.click(within(cards()[0]).getByRole('button', { name: toolbarLabelEdit$() }));
      await fireEvent.click(screen.getByRole('button', { name: qtiEditorStrings.hintsLabel$() }));
      const hintCard = screen.getAllByTestId('hint')[0];
      await fireEvent.click(within(hintCard).getByRole('button', { name: 'Options' }));
      const menuItem = (await screen.findByText('Delete hint')).closest('[role="menu-item"]');
      menuItem.focus();
      expect(menuItem).toHaveFocus();
      expect(cards()[0]).not.toContainElement(menuItem);
      await AssessmentItem.table.delete(key('a'));
      await waitFor(() => expect(cards()).toHaveLength(1));
      expect(cards()[0]).toHaveFocus();
    } finally {
      window.innerWidth = width;
    }
  });

  it.each(['deleted', 'moved'])(
    'adds below the clicked card when the next question was %s in Dexie',
    async change => {
      await renderTab(['a', 'b', 'c', 'd'].map((id, order) => item(id, order, withPrompt(id))));
      if (change === 'deleted') {
        await AssessmentItem.table.delete(key('b'));
      } else {
        await AssessmentItem.table.update(key('b'), { order: 4 });
      }
      await fireEvent.click(within(cards()[0]).getByRole('button', { name: 'Options' }));
      await fireEvent.click(await screen.findByText(qtiEditorStrings.toolbarLabelAddBelow$()));
      await waitFor(
        async () => {
          const rows = await AssessmentItem.getForContentNode(NODE_ID);
          const inserted = rows.find(row => !['a', 'b', 'c', 'd'].includes(row.assessment_id));
          expect(rows.find(row => row.assessment_id === 'c').order).toBe(2);
          expect(inserted?.order).toBe(1);
        },
        { timeout: 5000 },
      );
    },
  );

  it('opens a question added above another', async () => {
    await renderTab([item('a', 0, withPrompt('First'))]);
    await fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    await fireEvent.click(await screen.findByText(qtiEditorStrings.toolbarLabelAddAbove$()));
    await waitFor(() => expect(cards()).toHaveLength(2));
    await waitFor(() =>
      expect(
        within(cards()[0]).getByRole('button', { name: closeBtnLabel$() }),
      ).toBeInTheDocument(),
    );
  });
});
