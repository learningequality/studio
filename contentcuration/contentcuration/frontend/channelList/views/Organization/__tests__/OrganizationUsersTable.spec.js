import { render, screen, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { createLocalVue } from '@vue/test-utils';
import VueRouter from 'vue-router';
import Vuex, { Store } from 'vuex';
import OrganizationUsersTable from '../OrganizationUsersTable.vue';
import { organizationStrings } from 'shared/strings/organizationStrings';

const localVue = createLocalVue();
localVue.use(VueRouter);
localVue.use(Vuex);

const router = new VueRouter();

const createStore = ({ currentUserId = 'user-other', isAdmin = false } = {}) => {
  return new Store({
    getters: {
      currentUserId: () => currentUserId,
      isAdmin: () => isAdmin,
      snackbarIsVisible: () => false,
      snackbarOptions: () => null,
    },
    actions: {
      showSnackbar: jest.fn(),
    },
  });
};

const baseProps = () => ({
  members: [
    {
      id: 'role-1',
      user: 'user-ann',
      user_first_name: 'Ann',
      user_last_name: 'Admin',
      user_name: 'Ann Admin',
      user_email: 'ann@example.com',
      role: 'admin',
    },
    {
      id: 'role-2',
      user: 'user-bob',
      user_first_name: 'Bob',
      user_last_name: 'Viewer',
      user_name: 'Bob Viewer',
      user_email: 'bob@example.com',
      role: 'viewer',
    },
  ],
  invitations: [
    {
      id: 'invite-1',
      first_name: '',
      last_name: '',
      email: 'pending@example.com',
      share_mode: 'edit',
    },
  ],
  loading: false,
  changeRole: jest.fn().mockResolvedValue({}),
  closeMemberRole: jest.fn().mockResolvedValue({}),
  resendInvitation: jest.fn().mockResolvedValue({}),
  revokeInvitation: jest.fn().mockResolvedValue({}),
});

const secondAdmin = () => ({
  id: 'role-3',
  user: 'user-cara',
  user_first_name: 'Cara',
  user_last_name: 'Admin',
  user_name: 'Cara Admin',
  user_email: 'cara@example.com',
  role: 'admin',
});

const openMenuFor = (user, email) =>
  user.click(screen.getByRole('button', { name: organizationStrings.optionsFor$({ email }) }));

describe('OrganizationUsersTable', () => {
  it('resends the invitation when "Resend invitation" is selected', async () => {
    const props = baseProps();
    render(OrganizationUsersTable, { localVue, router, store: createStore(), props });

    const user = userEvent.setup();
    await openMenuFor(user, 'pending@example.com');
    await user.click(screen.getByText(organizationStrings.resendInvitation$()));

    expect(props.resendInvitation).toHaveBeenCalledWith('invite-1');
  });

  it.each([
    ['viewer', ['editor', 'admin']],
    ['editor', ['viewer', 'admin']],
    ['admin', ['viewer', 'editor']],
  ])('offers a member whose role is %s only the roles %j', async (role, otherRoles) => {
    const props = baseProps();
    props.members[1].role = role;
    render(OrganizationUsersTable, {
      localVue,
      router,
      store: createStore({ isAdmin: true }),
      props,
    });

    await openMenuFor(userEvent.setup(), 'bob@example.com');
    // KDS gives menu options the non-ARIA role `menu-item`.
    screen.getAllByRole('menu-item').forEach(option => option.click());

    expect(props.changeRole.mock.calls).toEqual(otherRoles.map(other => ['role-2', other]));
  });

  it('closes a member role after confirming the modal', async () => {
    const props = baseProps();
    render(OrganizationUsersTable, { localVue, router, store: createStore(), props });

    const user = userEvent.setup();
    await openMenuFor(user, 'bob@example.com');
    await user.click(screen.getByText(organizationStrings.closeRole$()));
    await user.click(screen.getByRole('button', { name: organizationStrings.closeRoleConfirm$() }));

    expect(props.closeMemberRole).toHaveBeenCalledWith('role-2');
  });

  it('hides the options button for the sole active admin', () => {
    render(OrganizationUsersTable, { localVue, router, store: createStore(), props: baseProps() });

    expect(
      screen.queryByRole('button', {
        name: organizationStrings.optionsFor$({ email: 'ann@example.com' }),
      }),
    ).not.toBeInTheDocument();
  });

  it('shows the options button for an admin when another active admin exists', () => {
    const props = baseProps();
    props.members.push(secondAdmin());
    render(OrganizationUsersTable, { localVue, router, store: createStore(), props });

    expect(
      screen.getByRole('button', {
        name: organizationStrings.optionsFor$({ email: 'ann@example.com' }),
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: organizationStrings.optionsFor$({ email: 'cara@example.com' }),
      }),
    ).toBeInTheDocument();
  });

  describe("on the viewer's own row", () => {
    const renderWithSecondAdmin = storeOptions => {
      const props = baseProps();
      props.members.push(secondAdmin());
      render(OrganizationUsersTable, {
        localVue,
        router,
        store: createStore(storeOptions),
        props,
      });
      return userEvent.setup();
    };

    it('omits "Remove from organization" for a non-site-admin', async () => {
      const user = renderWithSecondAdmin({ currentUserId: 'user-ann', isAdmin: false });

      await openMenuFor(user, 'ann@example.com');

      expect(
        within(screen.getByRole('menu')).getByText(organizationStrings.makeViewer$()),
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole('menu')).queryByText(organizationStrings.closeRole$()),
      ).not.toBeInTheDocument();
    });

    it('still offers "Remove from organization" on other rows', async () => {
      const user = renderWithSecondAdmin({ currentUserId: 'user-ann', isAdmin: false });

      await openMenuFor(user, 'bob@example.com');

      expect(
        within(screen.getByRole('menu')).getByText(organizationStrings.closeRole$()),
      ).toBeInTheDocument();
    });

    it('offers "Remove from organization" to a site admin', async () => {
      const user = renderWithSecondAdmin({ currentUserId: 'user-ann', isAdmin: true });

      await openMenuFor(user, 'ann@example.com');

      expect(
        within(screen.getByRole('menu')).getByText(organizationStrings.closeRole$()),
      ).toBeInTheDocument();
    });
  });
});
