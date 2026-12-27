import { render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { createLocalVue } from '@vue/test-utils';
import VueRouter from 'vue-router';
import Vuex, { Store } from 'vuex';
import OrganizationEditPage from '../OrganizationEditPage.vue';
import { RouteNames } from '../../../constants';
import { Invitation, Organization, OrganizationRole } from 'shared/data/resources';
import { organizationsStrings } from 'shared/strings/organizationsStrings';

const localVue = createLocalVue();
localVue.use(VueRouter);
localVue.use(Vuex);

const createStore = ({ currentUserId = null } = {}) => {
  return new Store({
    state: {
      connection: { online: true },
    },
    getters: {
      snackbarIsVisible: () => false,
      snackbarOptions: () => null,
      currentUserId: () => currentUserId,
      isAdmin: () => false,
    },
    actions: {
      showSnackbar: jest.fn(),
    },
  });
};

const createRouter = initialPath => {
  const router = new VueRouter({
    routes: [
      {
        name: RouteNames.NEW_ORGANIZATION,
        path: '/organization/new',
        component: OrganizationEditPage,
        props: true,
      },
      {
        name: RouteNames.ORGANIZATION_EDIT,
        path: '/organization/:organizationId/:tab',
        component: OrganizationEditPage,
        props: true,
      },
      {
        name: RouteNames.MY_ORGANIZATIONS,
        path: '/my-organizations',
        component: { template: '<div>My organizations</div>' },
      },
    ],
  });
  router.push(initialPath);
  return router;
};

describe('OrganizationEditPage', () => {
  beforeEach(() => {
    jest
      .spyOn(Organization, 'fetchModel')
      .mockResolvedValue({ id: 'org-1', name: 'Acme', description: '' });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders the organization name and the details tab by default', async () => {
    const router = createRouter('/organization/org-1/details');
    render(OrganizationEditPage, {
      localVue,
      router,
      store: createStore(),
      props: { organizationId: 'org-1', tab: 'details' },
    });

    expect(await screen.findByText('Acme')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Organization name' })).toBeInTheDocument();
  });

  it('shows nothing on the sharing tab', async () => {
    const router = createRouter('/organization/org-1/sharing');
    render(OrganizationEditPage, {
      localVue,
      router,
      store: createStore(),
      props: { organizationId: 'org-1', tab: 'sharing' },
    });

    await screen.findByText('Acme');
    expect(screen.queryByRole('textbox', { name: 'Organization name' })).not.toBeInTheDocument();
  });

  it("shows the organization's channels on the channels tab", async () => {
    jest.spyOn(Organization, 'fetchChannels').mockResolvedValue({
      channels: [{ id: 'channel-1', name: 'Alpha', description: '', size: 0 }],
      size: 0,
    });
    const router = createRouter('/organization/org-1/channels');
    render(OrganizationEditPage, {
      localVue,
      router,
      store: createStore(),
      props: { organizationId: 'org-1', tab: 'channels' },
    });

    expect(
      screen.getByRole('tab', { name: organizationsStrings.channelsTab$() }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /Alpha/ })).toBeInTheDocument();
    expect(Organization.fetchChannels).toHaveBeenCalledWith('org-1');
  });

  it('shows the not-admin message on the sharing tab after the viewer demotes themselves', async () => {
    const ownMembership = {
      id: 'role-1',
      user: 5,
      user_name: 'Olga',
      user_email: 'olga@example.com',
      role: 'admin',
      status: 'active',
    };
    Organization.fetchModel
      .mockResolvedValueOnce({ id: 'org-1', name: 'Acme', description: '', role: 'admin' })
      .mockResolvedValue({ id: 'org-1', name: 'Acme', description: '', role: 'editor' });
    jest
      .spyOn(OrganizationRole, 'fetchCollection')
      .mockResolvedValue([
        ownMembership,
        { ...ownMembership, id: 'role-2', user: 6, user_email: 'bob@example.com' },
      ]);
    jest.spyOn(OrganizationRole, 'update').mockResolvedValue({ ...ownMembership, role: 'editor' });
    jest.spyOn(Invitation, 'fetchCollection').mockResolvedValue([]);
    const router = createRouter('/organization/org-1/sharing');
    render(OrganizationEditPage, {
      localVue,
      router,
      store: createStore({ currentUserId: 5 }),
      props: { organizationId: 'org-1', tab: 'sharing' },
    });

    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', {
        name: organizationsStrings.optionsFor$({ email: 'olga@example.com' }),
      }),
    );
    await user.click(screen.getByText(organizationsStrings.makeEditor$()));

    const message = await screen.findByText(organizationsStrings.notAdmin$());
    await waitFor(() => expect(message).toHaveFocus());
    expect(
      screen.queryByRole('button', {
        name: organizationsStrings.optionsFor$({ email: 'olga@example.com' }),
      }),
    ).not.toBeInTheDocument();
  });

  it('navigates to the "last" route when the close button is clicked', async () => {
    const router = createRouter('/organization/org-1/details?last=' + RouteNames.MY_ORGANIZATIONS);
    render(OrganizationEditPage, {
      localVue,
      router,
      store: createStore(),
      props: { organizationId: 'org-1', tab: 'details' },
    });

    await screen.findByText('Acme');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Close' }));

    expect(router.currentRoute.name).toBe(RouteNames.MY_ORGANIZATIONS);
  });

  it("navigates to the new organization's edit page after creating it, with no Sharing tab while creating", async () => {
    jest
      .spyOn(Organization, 'create')
      .mockResolvedValue({ id: 'org-2', name: 'New Org', description: '' });
    const router = createRouter('/organization/new');
    render(OrganizationEditPage, {
      localVue,
      router,
      store: createStore(),
      props: {},
    });

    expect(
      screen.queryByRole('tab', { name: organizationsStrings.sharingTab$() }),
    ).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: 'Organization name' }), 'New Org');
    await user.click(
      screen.getByRole('button', { name: organizationsStrings.createOrganization$() }),
    );

    await screen.findByRole('textbox', { name: 'Organization name' });
    expect(router.currentRoute.name).toBe(RouteNames.ORGANIZATION_EDIT);
    expect(router.currentRoute.params).toMatchObject({ organizationId: 'org-2', tab: 'details' });
  });
});
