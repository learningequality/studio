import { Store } from 'vuex';
import VueRouter from 'vue-router';
import { render } from '@testing-library/vue';
import useAssessmentItems from '../useAssessmentItems';
import contentNode from '../../vuex/contentNode';
import assessmentItem from '../../vuex/assessmentItem';
import file from 'shared/vuex/file';
import { AssessmentItem, ContentNode } from 'shared/data/resources';
import { AssessmentItemTypes, ContentModalities } from 'shared/constants';
import { mockChannelScope, resetMockChannelScope } from 'shared/utils/testing';
import { i18nSetup } from 'shared/i18n';

// Not Jest's default `en`, so a fallback hard-coded to `en` would fail.
beforeAll(async () => {
  window.languageCode = 'es';
  await i18nSetup(true);
});
afterAll(() => {
  delete window.languageCode;
});

const NODE_ID = 'node-1';

const item = (assessment_id, order, raw_data = `<xml>${assessment_id}</xml>`) => ({
  assessment_id,
  contentnode: NODE_ID,
  type: AssessmentItemTypes.QTI,
  order,
  raw_data,
});

/**
 * Renders a component that does nothing but run the composable, and returns it alongside
 * the actions the composable dispatched, in the order it dispatched them.
 */
function setup(storedItems, { modality = null, nodeLanguage = null, channelLanguage = null } = {}) {
  const dispatched = [];
  const record = name => (context, payload) => dispatched.push([name, payload]);

  const store = new Store({
    modules: {
      contentNode: {
        namespaced: true,
        getters: {
          getContentNode: () => () => ({
            language: nodeLanguage,
            extra_fields: { options: { modality } },
          }),
        },
      },
      currentChannel: {
        namespaced: true,
        getters: {
          currentChannel: () => ({ language: channelLanguage }),
        },
      },
      assessmentItem: {
        namespaced: true,
        getters: {
          getAssessmentItems: () => () => storedItems,
          getInvalidAssessmentItemsCount: () => () => 0,
        },
        actions: {
          updateAssessmentItems: record('updateAssessmentItems'),
          updateAssessmentItem: record('updateAssessmentItem'),
          insertAssessmentItem: record('insertAssessmentItem'),
          deleteAssessmentItem: record('deleteAssessmentItem'),
        },
      },
    },
  });

  return { composable: renderComposable(store), dispatched };
}

function renderComposable(store) {
  let composable;
  render(
    {
      template: '<div />',
      setup() {
        composable = useAssessmentItems(NODE_ID);
      },
    },
    { store, routes: new VueRouter() },
  );

  return composable;
}

describe('useAssessmentItems', () => {
  describe('allowFreeResponse', () => {
    it('accepts a question with no correct answer on a survey', () => {
      const { composable } = setup([], { modality: ContentModalities.SURVEY });

      expect(composable.allowFreeResponse.value).toBe(true);
    });

    it('does not accept one on an exercise, whose questions are scored', () => {
      const { composable } = setup([]);

      expect(composable.allowFreeResponse.value).toBe(false);
    });
  });

  describe('language', () => {
    it("is the exercise's own language when it has one", () => {
      const { composable } = setup([], { nodeLanguage: 'fr', channelLanguage: 'hi' });

      expect(composable.language.value).toBe('fr');
    });

    it("falls back to the channel's language", () => {
      const { composable } = setup([], { channelLanguage: 'hi' });

      expect(composable.language.value).toBe('hi');
    });

    it("falls back to the author's interface language when neither has one", () => {
      const { composable } = setup([]);

      expect(composable.language.value).toBe('es');
    });

    // `qaa` and `qab` are reserved for private use, so no browser has conventions for them.
    it('skips a language with no number conventions in this browser', () => {
      const { composable } = setup([], { nodeLanguage: 'qaa', channelLanguage: 'hi' });

      expect(composable.language.value).toBe('hi');
    });

    it('falls back to the interface language when the others have no number conventions', () => {
      const { composable } = setup([], { nodeLanguage: 'qaa', channelLanguage: 'qab' });

      expect(composable.language.value).toBe('es');
    });
  });

  it('dispatches nothing when the list is unchanged', async () => {
    const items = [item('a', 0), item('b', 1)];
    const { composable, dispatched } = setup(items);

    await composable.applyUpdate([...items]);

    expect(dispatched).toEqual([]);
  });

  it('updates only the question whose content changed', async () => {
    const { composable, dispatched } = setup([item('a', 0), item('b', 1)]);

    await composable.applyUpdate([item('a', 0), item('b', 1, '<xml>edited</xml>')], 'b');

    expect(dispatched).toEqual([
      [
        'updateAssessmentItem',
        {
          contentnode: NODE_ID,
          assessment_id: 'b',
          raw_data: '<xml>edited</xml>',
          type: AssessmentItemTypes.QTI,
        },
      ],
    ]);
  });

  it('deletes the removed question without sending stale positions', async () => {
    const { composable, dispatched } = setup([item('a', 0), item('b', 1), item('c', 2)]);

    await composable.applyUpdate([item('a', 0), item('c', 2)]);

    expect(dispatched).toEqual([
      ['deleteAssessmentItem', { contentnode: NODE_ID, assessment_id: 'b' }],
    ]);
  });
});

describe('writes with a stale assessment item store', () => {
  beforeEach(() => mockChannelScope('test-channel'));

  async function seed(items) {
    const store = new Store({ modules: { assessmentItem, contentNode, file } });
    const node = { id: NODE_ID, learning_activities: [] };
    await ContentNode.table.put(node);
    store.commit('contentNode/ADD_CONTENTNODE', node);
    await AssessmentItem.table.bulkPut(items);
    items.forEach(question => store.commit('assessmentItem/UPDATE_ASSESSMENTITEM', question));
    return renderComposable(store);
  }

  afterEach(async () => {
    await AssessmentItem.table.clear();
    await ContentNode.table.clear();
    await resetMockChannelScope();
  });

  it('saves an edit back to the value the store still holds', async () => {
    const original = item('a', 0);
    const composable = await seed([original]);
    await AssessmentItem.table.update([NODE_ID, 'a'], { raw_data: '<xml>newer</xml>' });

    await composable.applyUpdate([original], 'a');

    expect(await AssessmentItem.table.get([NODE_ID, 'a'])).toEqual(original);
  });

  it('does not restore a deleted question when it reports an edit', async () => {
    const composable = await seed([item('a', 0)]);

    await composable.applyUpdate([item('a', 0), item('deleted', 1)], 'deleted');

    expect(await AssessmentItem.table.get([NODE_ID, 'deleted'])).toBeUndefined();
    expect(composable.assessmentItems.value.map(question => question.assessment_id)).toEqual(['a']);
  });

  it('preserves gapped positions on a content edit', async () => {
    const composable = await seed([item('a', 2), item('b', 4)]);
    const edited = item('a', 2, '<xml>edited</xml>');

    await composable.applyUpdate([edited, item('b', 4)], 'a');

    expect(await AssessmentItem.table.toArray()).toEqual([edited, item('b', 4)]);
  });

  it.each(['insert', 'delete'])('preserves a newer stored order during %s', async operation => {
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id, order) => item(id, order));
    const composable = await seed([a, b, c, d]);
    await AssessmentItem.table.bulkPut([
      { ...a, order: 1 },
      { ...b, order: 0 },
    ]);

    const insert = operation === 'insert';
    await composable.applyUpdate(
      insert ? [a, b, c, item('x'), d] : [a, b, d],
      undefined,
      undefined,
      insert ? { anchorId: 'c', after: true, beforeId: 'c', afterId: 'd' } : undefined,
    );

    const saved = await AssessmentItem.getForContentNode(NODE_ID);
    expect(saved.sort((a, b) => a.order - b.order).map(row => row.assessment_id)).toEqual(
      insert ? ['b', 'a', 'c', 'x', 'd'] : ['b', 'a', 'd'],
    );
  });

  it.each([false, true])(
    'inserts at a surviving neighbor after losing its anchor (%s)',
    async after => {
      const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id, order) => item(id, order));
      const x = item('x');
      const composable = await seed([a, b, c, d]);
      await AssessmentItem.table.delete([NODE_ID, 'b']);

      await composable.applyUpdate(
        after ? [a, b, x, c, d] : [a, x, b, c, d],
        undefined,
        undefined,
        {
          anchorId: 'b',
          after,
          beforeId: after ? 'b' : 'a',
          afterId: after ? 'c' : 'b',
        },
      );

      const saved = await AssessmentItem.getForContentNode(NODE_ID);
      expect(saved.sort((a, b) => a.order - b.order).map(row => row.assessment_id)).toEqual([
        'a',
        'x',
        'c',
        'd',
      ]);
    },
  );

  it('publishes all inserted positions before a following move', async () => {
    const [b, c] = [item('b', 0), item('c', 1)];
    const composable = await seed([b, c]);
    await composable.applyUpdate([item('a'), b, c], undefined, undefined, {
      anchorId: 'b',
      after: false,
      afterId: 'b',
    });
    const visible = composable.assessmentItems.value;
    expect(visible.map(row => row.assessment_id)).toEqual(['a', 'b', 'c']);

    await composable.applyUpdate([], undefined, {
      id: 'c',
      after: false,
    });
    const rows = await AssessmentItem.getForContentNode(NODE_ID);
    expect(rows.sort((a, b) => a.order - b.order).map(row => row.assessment_id)).toEqual([
      'a',
      'c',
      'b',
    ]);
  });

  it('keeps the displayed order of tied questions loaded as z then a', async () => {
    const composable = await seed([item('z', 1), item('a', 1)]);
    expect(composable.assessmentItems.value.map(row => row.assessment_id)).toEqual(['a', 'z']);
  });

  it('moves one position when several questions share a saved position', async () => {
    const rows = ['a', 'b', 'c'].map(id => item(id, 1));
    const composable = await seed(rows);
    expect(composable.assessmentItems.value.map(row => row.assessment_id)).toEqual(['c', 'b', 'a']);

    await composable.applyUpdate([rows[1], rows[2], rows[0]], undefined, {
      id: 'c',
      after: true,
    });

    const saved = await AssessmentItem.getForContentNode(NODE_ID);
    expect(saved.sort((a, b) => a.order - b.order).map(row => row.assessment_id)).toEqual([
      'b',
      'c',
      'a',
    ]);
  });

  it('does not reveal an incomplete store row when moving past an unseen create', async () => {
    const rows = [item('a', 0), item('b', 2), item('c', 4)];
    const composable = await seed(rows);
    await AssessmentItem.table.put(item('x', 3));
    await composable.applyUpdate([rows[1], rows[0], rows[2]], undefined, {
      id: 'a',
      after: true,
    });
    expect(composable.assessmentItems.value.map(row => row.assessment_id)).toEqual(['b', 'a', 'c']);
    expect(await AssessmentItem.table.get([NODE_ID, 'x'])).toEqual(item('x', 2));
  });

  it.each([
    ['a question that moved elsewhere', [{ ...item('c', 2), order: 5 }], ['a', 'd', 'b', 'e', 'c']],
    ['an unseen tied question', [item('x', 1)], ['a', 'x', 'c', 'b', 'd', 'e']],
  ])('moves one saved position with %s', async (_scenario, changes, expected) => {
    const rows = ['a', 'b', 'c', 'd', 'e'].map((id, order) => item(id, order));
    const composable = await seed(rows);
    await AssessmentItem.table.bulkPut(changes);

    await composable.applyUpdate([], undefined, { id: 'b', after: true });

    const saved = await AssessmentItem.getForContentNode(NODE_ID);
    expect(saved.sort((a, b) => a.order - b.order).map(row => row.assessment_id)).toEqual(expected);
  });

  it('preserves an unrelated move before its echo', async () => {
    const items = [item('a', 0), item('b', 1), item('c', 2), item('d', 3)];
    const composable = await seed(items);
    await AssessmentItem.table.update([NODE_ID, 'a'], { order: 1 });

    await AssessmentItem.table.update([NODE_ID, 'b'], { order: 0 });
    await composable.applyUpdate([items[0], items[1], items[3], items[2]], undefined, {
      id: 'c',
      after: true,
    });

    expect(await AssessmentItem.table.toArray()).toEqual([
      item('a', 1),
      item('b', 0),
      item('c', 3),
      item('d', 2),
    ]);
  });
});
