import flushPromises from 'flush-promises';
import { render, waitFor } from '@testing-library/vue';
import Vuex from 'vuex';
import VueRouter from 'vue-router';
import EditModal from '../edit/EditModal.vue';
import ResourcePanel from '../ResourcePanel.vue';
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

  it('keeps the second preview loading when the first preview finishes', async () => {
    const first = new Deferred();
    const second = new Deferred();
    const loadNodeAssessmentItems = jest
      .fn()
      .mockReturnValueOnce(first.promise())
      .mockReturnValueOnce(second.promise());
    const nodes = {
      first: { id: 'first', kind: ContentKindsNames.EXERCISE },
      second: { id: 'second', kind: ContentKindsNames.EXERCISE },
    };
    const store = new Vuex.Store({
      modules: {
        contentNode: {
          namespaced: true,
          getters: {
            getContentNode: () => id => nodes[id],
            getImmediatePreviousStepsList: () => () => [],
            getImmediateNextStepsList: () => () => [],
          },
          actions: { loadRelatedResources: () => {} },
        },
        file: { namespaced: true, getters: { getContentNodeFiles: () => () => [] } },
        channel: { namespaced: true, getters: { getChannel: () => () => null } },
        assessmentItem: {
          namespaced: true,
          actions: { loadNodeAssessmentItems },
          getters: {
            getAssessmentItems: () => () => [],
            getInvalidAssessmentItemsCount: () => () => 0,
          },
        },
      },
    });
    const { updateProps, getByRole, queryByRole } = render(ResourcePanel, {
      store,
      routes: new VueRouter(),
      props: { nodeId: 'first', hideNavigation: true, useRouting: false },
    });

    await updateProps({ nodeId: 'second' });
    expect(loadNodeAssessmentItems).toHaveBeenLastCalledWith(expect.anything(), 'second');
    first.resolve();
    await flushPromises();
    expect(getByRole('progressbar')).toBeInTheDocument();

    second.resolve();
    await waitFor(() => expect(queryByRole('progressbar')).not.toBeInTheDocument());
  });
});
