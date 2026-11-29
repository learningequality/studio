import useKLiveRegion from 'kolibri-design-system/lib/composables/useKLiveRegion';
import flushPromises from 'flush-promises';
import { render, waitFor } from '@testing-library/vue';
import Vuex from 'vuex';
import VueRouter from 'vue-router';
import EditModal from '../edit/EditModal.vue';
import ResourcePanel from '../ResourcePanel.vue';
import { RouteNames } from '../../constants';
import { ContentKindsNames } from 'shared/leUtils/ContentKinds';

jest.mock('kolibri-design-system/lib/composables/useKLiveRegion');

describe('exercise loading', () => {
  let sendPoliteMessage;
  beforeEach(() => {
    sendPoliteMessage = jest.fn();
    useKLiveRegion.mockReturnValue({ sendPoliteMessage });
  });
  it('skips completion repair if related resources fail while questions are still pending', async () => {
    let rejectRelatedResources;
    const relatedResources = new Promise((resolve, reject) => {
      rejectRelatedResources = reject;
    });
    const loadAssessmentItems = jest.fn(() => new Promise(() => {}));
    const updateContentNode = jest.fn();
    const store = new Vuex.Store({
      state: { connection: { online: true } },
      actions: { fetchUserStorage: () => {} },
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
            loadRelatedResources: () => relatedResources,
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
      routes: [
        {
          name: RouteNames.CONTENTNODE_DETAILS,
          path: '/:nodeId/:detailNodeIds',
          component: EditModal,
          props: true,
        },
      ],
    });
    const passthrough = { template: '<div><slot /></div>' };
    const { findByText } = render(
      { template: '<router-view />' },
      {
        store,
        routes: router,
        stubs: {
          VDialog: passthrough,
          VCard: passthrough,
          VContent: passthrough,
          VLayout: passthrough,
          VFlex: passthrough,
          Uploader: { template: '<div><slot :handleFiles="null" /></div>' },
          ResizableNavigationDrawer: true,
          LoadingText: true,
          BottomBar: true,
          FileStorage: true,
          OfflineText: true,
          InheritAncestorMetadataModal: true,
          EditView: true,
        },
      },
    );

    await router.push('/parent/exercise');
    await waitFor(() => expect(sendPoliteMessage).toHaveBeenCalledWith('Loading content'));
    await waitFor(() => expect(loadAssessmentItems).toHaveBeenCalled());

    rejectRelatedResources(new Error('offline'));
    await findByText('Failed to load content');
    expect(sendPoliteMessage).toHaveBeenLastCalledWith('Failed to load content');
    expect(updateContentNode).not.toHaveBeenCalled();
  });

  it('loads the full selection and keeps the editor open when repair fails', async () => {
    const exercise = {
      learning_activities: {},
      freeze_authoring_data: true,
      title: '',
      id: 'exercise',
      kind: ContentKindsNames.EXERCISE,
      complete: true,
    };
    const video = {
      learning_activities: {},
      freeze_authoring_data: true,
      title: '',
      id: 'video',
      kind: ContentKindsNames.VIDEO,
      complete: false,
    };
    const vm = {
      canEdit: true,
      loadError: false,
      loadContentNodes: jest.fn(),
      loadRelatedResources: jest.fn(),
      loadFiles: jest.fn(),
      loadAssessmentItems: jest.fn(),
      getContentNode: id => ({ exercise, video })[id],
      getAssessmentItems: () => [],
      getContentNodeFiles: () => [],
      updateTitleForPage: jest.fn(),
      updateContentNode: jest.fn().mockRejectedValue(new Error('offline')),
    };

    await EditModal.beforeRouteEnter(
      {
        name: RouteNames.CONTENTNODE_DETAILS,
        params: { nodeId: 'parent', detailNodeIds: 'exercise,video' },
      },
      {},
      enter => enter(vm),
    );

    expect(vm.loadAssessmentItems).toHaveBeenCalledWith({ contentnode__in: ['exercise', 'video'] });
    expect(vm.updateContentNode).toHaveBeenCalledWith(expect.objectContaining({ id: 'exercise' }));
    expect(vm.loading).toBe(false);
    expect(vm.loadError).toBe(false);
  });

  it('keeps the second preview loading when the first preview finishes', async () => {
    let finishFirst;
    let finishSecond;
    const loadNodeAssessmentItems = jest
      .fn()
      .mockReturnValueOnce(new Promise(resolve => (finishFirst = resolve)))
      .mockReturnValueOnce(new Promise(resolve => (finishSecond = resolve)));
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
      stubs: {
        VLayout: { template: '<div><slot /></div>' },
        VFlex: { template: '<div><slot /></div>' },
        LoadingText: { template: '<div role="progressbar" />' },
      },
    });

    await waitFor(() => expect(sendPoliteMessage).toHaveBeenCalledWith('Loading content'));
    await updateProps({ nodeId: 'second' });
    expect(loadNodeAssessmentItems).toHaveBeenLastCalledWith(expect.anything(), 'second');
    finishFirst();
    await flushPromises();
    expect(getByRole('progressbar')).toBeInTheDocument();

    finishSecond();
    await waitFor(() => expect(queryByRole('progressbar')).not.toBeInTheDocument());
  });
});
