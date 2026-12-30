import { fireEvent, render, screen, waitFor } from '@testing-library/vue';
import AssessmentTab from '../../../components/AssessmentTab/AssessmentTab';
import contentNode from '../../contentNode/index';
import currentChannel from '../../currentChannel/index';
import assessmentItem from '../index';
import { CHANGES_TABLE } from 'shared/data/constants';
import db from 'shared/data/db';
import { AssessmentItem, ContentNode } from 'shared/data/resources';
import { ContentKindsNames } from 'shared/leUtils/ContentKinds';
import { LearningActivities } from 'shared/constants';
import { mockChannelScope, resetMockChannelScope } from 'shared/utils/testing';
import storeFactory from 'shared/vuex/baseStore';

jest.mock('../../currentChannel/index');
jest.mock('shared/views/TipTapEditor/TipTapEditor/TipTapEditor.vue');

const legacy = {
  contentnode: 'exercise',
  assessment_id: 'question',
  type: 'single_selection',
  answers: '[]',
  hints: '[]',
};
const qti = { ...legacy, type: 'QTI' };
const exercise = {
  id: legacy.contentnode,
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

let store;

beforeEach(async () => {
  await mockChannelScope('test-channel');
  await ContentNode.table.bulkPut([exercise]);
  store = storeFactory({
    modules: {
      assessmentItem: { ...assessmentItem },
      contentNode: { ...contentNode },
      currentChannel,
    },
  });
  store.commit('contentNode/ADD_CONTENTNODE', exercise);
});

afterEach(async () => {
  await AssessmentItem.table.clear();
  await ContentNode.table.clear();
  await db[CHANGES_TABLE].clear();
  await resetMockChannelScope();
});

it('keeps only the new question open when a QTI create shares its order', async () => {
  render(AssessmentTab, { store, routes: [], props: { nodeId: legacy.contentnode } });
  await fireEvent.click(screen.getByRole('button', { name: 'New question' }));
  await screen.findByRole('button', { name: 'Close' });
  store.commit('assessmentItem/UPDATE_ASSESSMENTITEM', { ...qti, order: 0 });
  await waitFor(() => expect(screen.getByText('2')).toBeInTheDocument());
  expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(1);
});
