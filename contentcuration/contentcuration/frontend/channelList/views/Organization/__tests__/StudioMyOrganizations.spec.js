import { render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { createLocalVue } from '@vue/test-utils';
import VueRouter from 'vue-router';
import Vuex, { Store } from 'vuex';
import StudioMyOrganizations from '../StudioMyOrganizations.vue';
import { Organization, Invitation } from 'shared/data/resources';
import { organizationsStrings } from 'shared/strings/organizationsStrings';

const localVue = createLocalVue();
localVue.use(VueRouter);
localVue.use(Vuex);

const createStore = () => {
  return new Store({
    getters: {
      snackbarIsVisible: () => false,
      snackbarOptions: () => null,
    },
    actions: {
      showSnackbar: jest.fn(),
    },
  });
};

describe('StudioMyOrganizations', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('requests accessible organizations, including public organizations outside the user membership', async () => {
    jest.spyOn(Invitation, 'fetchCollection').mockResolvedValue([]);
    const fetchCollection = jest
      .spyOn(Organization, 'fetchCollection')
      .mockResolvedValue([{ id: 'public-org', name: 'Public learning', public: true, role: null }]);
    render(StudioMyOrganizations, {
      localVue,
      router: new VueRouter(),
      store: createStore(),
    });

    expect(await screen.findByTestId('organization-card')).toHaveTextContent('Public learning');
    expect(fetchCollection).toHaveBeenCalledWith({ page_size: 100 });
  });

  it('renders pending organization invitations and lets the user accept them', async () => {
    jest.spyOn(Invitation, 'fetchCollection').mockResolvedValue([
      {
        id: 'invite-1',
        organization: 'org-1',
        organization_name: 'Org One',
        sender_name: 'Admin User',
        share_mode: 'edit',
        accepted: false,
        declined: false,
        revoked: false,
      },
    ]);
    const accept = jest.spyOn(Invitation, 'accept').mockResolvedValue();
    const router = new VueRouter({
      routes: [{ path: '/my-organizations', component: StudioMyOrganizations }],
    });

    const { container } = render(StudioMyOrganizations, {
      localVue,
      router,
      store: createStore(),
    });

    expect(
      await screen.findByText(
        organizationsStrings.editText$({ sender: 'Admin User', organization: 'Org One' }),
      ),
    ).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(container.querySelector('[data-test="accept"]'));

    expect(accept).toHaveBeenCalledWith('invite-1');
    expect(
      screen.queryByText(
        organizationsStrings.editText$({ sender: 'Admin User', organization: 'Org One' }),
      ),
    ).not.toBeInTheDocument();
  });

  it('refreshes the organization list after accepting an invitation', async () => {
    jest.spyOn(Invitation, 'fetchCollection').mockResolvedValue([
      {
        id: 'invite-1',
        organization: 'org-1',
        organization_name: 'Org One',
        sender_name: 'Admin User',
        share_mode: 'edit',
        accepted: false,
        declined: false,
        revoked: false,
      },
    ]);
    jest.spyOn(Invitation, 'accept').mockResolvedValue();
    const fetchCollection = jest
      .spyOn(Organization, 'fetchCollection')
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'org-1', name: 'Org One', description: '', role: 'editor' }]);
    const router = new VueRouter({
      routes: [{ path: '/my-organizations', component: StudioMyOrganizations }],
    });

    const { container } = render(StudioMyOrganizations, {
      localVue,
      router,
      store: createStore(),
    });

    expect(
      await screen.findByText(organizationsStrings.noOrganizationsFound$()),
    ).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(container.querySelector('[data-test="accept"]'));

    expect((await screen.findAllByText('Org One')).length).toBeGreaterThan(0);
    expect(fetchCollection).toHaveBeenCalledTimes(2);
    expect(
      screen.queryByText(organizationsStrings.noOrganizationsFound$()),
    ).not.toBeInTheDocument();
  });

  it('declines a pending invitation after confirming the modal', async () => {
    jest.spyOn(Invitation, 'fetchCollection').mockResolvedValue([
      {
        id: 'invite-1',
        organization: 'org-1',
        organization_name: 'Org One',
        sender_name: 'Admin User',
        share_mode: 'edit',
        accepted: false,
        declined: false,
        revoked: false,
      },
    ]);
    jest.spyOn(Organization, 'fetchCollection').mockResolvedValue([]);
    const decline = jest.spyOn(Invitation, 'decline').mockResolvedValue();
    const router = new VueRouter({
      routes: [{ path: '/my-organizations', component: StudioMyOrganizations }],
    });

    render(StudioMyOrganizations, { localVue, router, store: createStore() });

    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', {
        name: organizationsStrings.declineTooltip$({ organization: 'Org One' }),
      }),
    );
    await user.click(screen.getByRole('button', { name: organizationsStrings.declineAction$() }));

    expect(decline).toHaveBeenCalledWith('invite-1');
  });
});
