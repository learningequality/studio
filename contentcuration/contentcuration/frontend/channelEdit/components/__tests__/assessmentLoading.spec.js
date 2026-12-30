import flushPromises from 'flush-promises';
import { render, waitFor } from '@testing-library/vue';
import Vuex from 'vuex';
import VueRouter from 'vue-router';
import EditModal from '../edit/EditModal.vue';
import { RouteNames } from '../../constants';
import { ContentKindsNames } from 'shared/leUtils/ContentKinds';
import Deferred from 'shared/utils/deferred';

describe('exercise loading', () => {
  async function openEditor({ loadAssessmentItems, loadRelatedResources = () => {} }) {
    const updateContentNode = jest.fn();
    const store = new Vuex.Store({
      state: { connection: { online: true } },
      getters: { appendChannelName: () => title => title },
      modules: {
        currentChannel: { namespaced: true, getters: { canEdit: () => true } },
        contentNode: {
          namespaced: true,
          getters: {
            getContentNode: () => () => ({
              kind: ContentKindsNames.EXERCISE,
              complete: true,
              learning_activities: {},
              title: '',
            }),
          },
          actions: {
            loadContentNodes: () => {},
            loadRelatedResources,
            updateContentNode,
          },
        },
        assessmentItem: {
          namespaced: true,
          getters: { getAssessmentItems: () => () => [] },
          actions: { loadAssessmentItems },
        },
        file: {
          namespaced: true,
          getters: { getContentNodeFiles: () => () => [] },
          actions: { loadFiles: () => {} },
        },
      },
    });
    const router = new VueRouter({
      mode: 'abstract',
      routes: [
        { path: '/', component: { template: '<div />' } },
        {
          name: RouteNames.CONTENTNODE_DETAILS,
          path: '/:nodeId/:detailNodeIds',
          component: EditModal,
          props: true,
        },
      ],
    });
    const view = render(
      { template: '<router-view />' },
      {
        store,
        routes: router,
        stubs: { EditView: true, FileStorage: true },
      },
    );

    await router.push('/parent/exercise');
    await waitFor(() => expect(loadAssessmentItems).toHaveBeenCalled());
    return { ...view, router, updateContentNode };
  }

  it('skips completion repair if related resources fail while questions are still pending', async () => {
    const relatedResources = new Deferred();
    const { findByText, updateContentNode } = await openEditor({
      loadAssessmentItems: jest.fn(() => new Promise(() => {})),
      loadRelatedResources: () => relatedResources.promise(),
    });

    relatedResources.reject(new Error('offline'));
    await findByText('Failed to load content');
    expect(updateContentNode).not.toHaveBeenCalled();
  });

  it("keeps the next page's title when the editor closes while questions load", async () => {
    const questions = new Deferred();
    const { router } = await openEditor({
      loadAssessmentItems: jest.fn(() => questions.promise()),
    });

    await router.push('/');
    document.title = 'Tree';
    questions.resolve();
    await flushPromises();

    expect(document.title).toBe('Tree');
  });
});
