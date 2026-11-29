import { Dexie } from 'dexie';
import { Store } from 'vuex';
import CompletionCriteriaModels from 'kolibri-constants/CompletionCriteria';
import currentChannel from '../../currentChannel';
import contentNode from '../../contentNode';
import assessmentItem from '../index';
import { AssessmentItemTypes, ContentModalities } from 'shared/constants';
import { AssessmentItem, ContentNode } from 'shared/data/resources';
import { ContentKindsNames } from 'shared/leUtils/ContentKinds';
import { MasteryModelsNames } from 'shared/leUtils/MasteryModels';
import { mockChannelScope, resetMockChannelScope } from 'shared/utils/testing';
import {
  CHOICE_ITEM_DOCUMENT_NO_PROMPT,
  FREE_RESPONSE_ITEM_DOCUMENT,
  VALID_CHOICE_ITEM_DOCUMENT,
} from 'shared/views/QTIEditor/utils/testingFixtures';
import storeFactory from 'shared/vuex/baseStore';
import file from 'shared/vuex/file';
import { getAssessmentItemErrors } from 'shared/utils/validation';

const node = {
  id: 'exercise',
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

function question(assessment_id, raw_data = VALID_CHOICE_ITEM_DOCUMENT) {
  return { contentnode: node.id, assessment_id, raw_data, type: AssessmentItemTypes.QTI };
}

let store;

beforeEach(async () => {
  await mockChannelScope('test-channel');
  store = storeFactory({ modules: { assessmentItem, contentNode, currentChannel, file } });
  await ContentNode.table.put(node);
  store.commit('contentNode/ADD_CONTENTNODE', node);
});

afterEach(async () => {
  await AssessmentItem.table.clear();
  await ContentNode.table.clear();
  await resetMockChannelScope();
});

it('uses the saved edit when Vuex receives an older valid question', async () => {
  const valid = question('first');
  await AssessmentItem.table.put(valid);

  const write = store.dispatch('assessmentItem/updateAssessmentItem', {
    ...valid,
    raw_data: CHOICE_ITEM_DOCUMENT_NO_PROMPT,
  });
  store.commit('assessmentItem/UPDATE_ASSESSMENTITEM', valid);
  await write;

  expect(await ContentNode.table.get(node.id)).toHaveProperty('complete', false);
});

it('marks the exercise incomplete when an invalid question is added', async () => {
  await AssessmentItem.table.put(question('first'));

  await store.dispatch(
    'assessmentItem/addAssessmentItem',
    question('second', CHOICE_ITEM_DOCUMENT_NO_PROMPT),
  );

  expect(await ContentNode.table.get(node.id)).toHaveProperty('complete', false);
});

it('marks the exercise complete after deleting its only invalid question', async () => {
  const invalid = question('second', CHOICE_ITEM_DOCUMENT_NO_PROMPT);
  await ContentNode.table.update(node.id, { complete: false });
  await AssessmentItem.table.bulkPut([question('first'), invalid]);

  await store.dispatch('assessmentItem/deleteAssessmentItem', invalid);

  expect(await ContentNode.table.get(node.id)).toHaveProperty('complete', true);
});

it('restores the visible order when saving a move fails', async () => {
  const rows = ['a', 'b', 'c'].map((id, order) => ({ ...question(id), order }));
  await AssessmentItem.table.bulkPut(rows);
  rows.forEach(row => store.commit('assessmentItem/UPDATE_ASSESSMENTITEM', row));
  const query = jest.spyOn(AssessmentItem, 'getForContentNode');
  query.mockRejectedValueOnce(new Error('Query failed'));
  try {
    await expect(
      store.dispatch('assessmentItem/moveAssessmentItem', {
        contentnode: node.id,
        id: 'c',
        anchorId: 'b',
        after: false,
      }),
    ).rejects.toThrow('Query failed');

    expect(store.getters['assessmentItem/getAssessmentItems'](node.id)).toEqual(rows);
    expect(await AssessmentItem.table.toArray()).toEqual(rows);
  } finally {
    query.mockRestore();
  }
});

it('preserves completeness when saving an existing free-response question without a modality', async () => {
  const assessment = question('first', FREE_RESPONSE_ITEM_DOCUMENT);
  await AssessmentItem.table.put(assessment);
  await store.dispatch('assessmentItem/updateAssessmentItem', {
    ...assessment,
    raw_data: assessment.raw_data.replace(/ title="[^"]*"/, ' title="Updated"'),
  });

  expect(await ContentNode.table.get(node.id)).toHaveProperty('complete', true);
});

it('reuses validation of unchanged questions when returning to another survey', async () => {
  const surveyStore = new Store({ modules: { assessmentItem, contentNode, currentChannel, file } });
  const surveys = ['first-survey', 'second-survey'];
  for (const id of surveys) {
    const survey = {
      ...node,
      id,
      extra_fields: {
        ...node.extra_fields,
        options: { modality: ContentModalities.SURVEY },
      },
    };
    await ContentNode.table.put(survey);
    surveyStore.commit('contentNode/ADD_CONTENTNODE', survey);
    const rows = Array.from({ length: 130 }, (_, order) => ({
      ...question(
        String(order),
        VALID_CHOICE_ITEM_DOCUMENT.replace('Pick one.', `Pick ${id} ${order}.`),
      ),
      contentnode: id,
      order,
    }));
    await AssessmentItem.table.bulkPut(rows);
    rows.forEach(row => surveyStore.commit('assessmentItem/UPDATE_ASSESSMENTITEM', row));
  }

  const move = (contentnode, after) =>
    surveyStore.dispatch('assessmentItem/moveAssessmentItem', {
      contentnode,
      id: '129',
      anchorId: '128',
      after,
    });
  await move(surveys[0], false);
  await move(surveys[1], false);

  const getter = surveyStore.getters['assessmentItem/getAssessmentItems'];
  const parse = jest.spyOn(DOMParser.prototype, 'parseFromString');
  try {
    const moved = getter(surveys[0]).find(item => item.assessment_id === '129');
    getAssessmentItemErrors({ ...moved });
    const callsPerQuestion = parse.mock.calls.length;
    parse.mockClear();
    await move(surveys[0], true);
    expect(parse.mock.calls.length).toBeLessThanOrEqual(2 * callsPerQuestion);
  } finally {
    parse.mockRestore();
  }
}, 30000);

it('decrements the question count once when two tabs delete the same question', async () => {
  const other = new Store({ modules: { assessmentItem, contentNode, currentChannel, file } });
  other.commit('contentNode/ADD_CONTENTNODE', node);
  await ContentNode.table.update(node.id, { assessment_item_count: 3 });
  const removed = question('second');
  await AssessmentItem.table.bulkPut([question('first'), removed, question('third')]);

  await Promise.all([
    store.dispatch('assessmentItem/deleteAssessmentItem', removed),
    other.dispatch('assessmentItem/deleteAssessmentItem', removed),
  ]);

  expect(await AssessmentItem.table.count()).toBe(2);
  expect(await ContentNode.table.get(node.id)).toHaveProperty('assessment_item_count', 2);
});

it('keeps a delayed completeness check from overwriting a newer edit', async () => {
  const delayed = new Store({ modules: { assessmentItem, contentNode, currentChannel, file } });
  const item = question('first');
  await delayed.dispatch('assessmentItem/addAssessmentItem', item);
  delayed.commit('contentNode/ADD_CONTENTNODE', node);

  const getForContentNode = AssessmentItem.getForContentNode.bind(AssessmentItem);
  const query = jest.spyOn(AssessmentItem, 'getForContentNode');
  try {
    await new Promise((resolve, reject) => {
      query.mockImplementationOnce(id => {
        const rows = getForContentNode(id);
        Dexie.ignoreTransaction(() =>
          store
            .dispatch('assessmentItem/updateAssessmentItem', {
              ...item,
              raw_data: CHOICE_ITEM_DOCUMENT_NO_PROMPT,
            })
            .then(resolve, reject),
        );
        return rows;
      });
    });
    expect(await ContentNode.table.get(node.id)).toHaveProperty('complete', false);
  } finally {
    query.mockRestore();
  }
});
