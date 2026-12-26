import { render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import useKSnackbar from 'kolibri-design-system/lib/composables/useKSnackbar';
import { createLocalVue } from '@vue/test-utils';
import VueRouter from 'vue-router';
import Vuex, { Store } from 'vuex';
import OrganizationUsersTable from '../OrganizationUsersTable.vue';
import { organizationsStrings } from 'shared/strings/organizationsStrings';
import GlobalSnackbar from 'shared/views/GlobalSnackbar';
import { communityChannelsStrings } from 'shared/strings/communityChannelsStrings';
import Deferred from 'shared/utils/deferred';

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

const withBobAsAdmin = members =>
  members.map(member => (member.id === 'role-2' ? { ...member, role: 'admin' } : member));

const expectSnackbar = text =>
  waitFor(() => expect(useKSnackbar().snackbarOptions.value.text).toBe(text));

const optionsButton = email =>
  screen.queryByRole('button', { name: organizationsStrings.optionsFor$({ email }) });

const openMenuFor = (user, email) =>
  user.click(screen.getByRole('button', { name: organizationsStrings.optionsFor$({ email }) }));

const removeMember = async (user, email) => {
  await openMenuFor(user, email);
  await user.click(screen.getByText(organizationsStrings.closeRole$()));
  await user.click(screen.getByRole('button', { name: organizationsStrings.closeRoleConfirm$() }));
};

const renderTable = (props, storeOptions) => ({
  user: userEvent.setup(),
  ...render(OrganizationUsersTable, {
    localVue,
    router,
    store: createStore(storeOptions),
    props,
  }),
});

const renderWithSecondAdmin = storeOptions => {
  const props = baseProps();
  props.members.push(secondAdmin());
  return renderTable(props, storeOptions).user;
};

const renderBelowInput = props => {
  render(
    {
      components: { GlobalSnackbar, OrganizationUsersTable },
      data: () => ({ props }),
      template:
        '<div><input aria-label="Invite email"><OrganizationUsersTable v-bind="props" /><GlobalSnackbar /></div>',
    },
    { localVue, router, store: createStore() },
  );
  return userEvent.setup();
};

describe('OrganizationUsersTable', () => {
  afterEach(() => {
    useKSnackbar().clearSnackbar();
  });

  it('resends the invitation when "Resend invitation" is selected', async () => {
    const props = baseProps();
    render(OrganizationUsersTable, { localVue, router, store: createStore(), props });

    const user = userEvent.setup();
    await openMenuFor(user, 'pending@example.com');
    await user.click(screen.getByText(organizationsStrings.resendInvitation$()));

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
    await user.click(screen.getByText(organizationsStrings.closeRole$()));
    await user.click(
      screen.getByRole('button', { name: organizationsStrings.closeRoleConfirm$() }),
    );

    expect(props.closeMemberRole).toHaveBeenCalledWith('role-2');
  });

  it('announces a removal that resolves after the table unmounts', async () => {
    const props = baseProps();
    const pendingClose = new Deferred();
    props.closeMemberRole = jest.fn(() => pendingClose.promise());
    const { user, unmount } = renderTable(props);

    await removeMember(user, 'bob@example.com');
    unmount();
    pendingClose.resolve({});

    await expectSnackbar(organizationsStrings.roleClosed$());
  });

  it('leaves focus where the user moved it while a removal was pending', async () => {
    const props = baseProps();
    const pendingClose = new Deferred();
    props.closeMemberRole = jest.fn(() => pendingClose.promise());
    const user = renderBelowInput(props);

    await removeMember(user, 'bob@example.com');
    await user.type(screen.getByLabelText('Invite email'), 'abc');
    pendingClose.resolve({});
    await expectSnackbar(organizationsStrings.roleClosed$());
    await user.keyboard('def');

    expect(screen.getByLabelText('Invite email')).toHaveValue('abcdef');
  });

  it('revokes a pending invitation after confirming the modal', async () => {
    const props = baseProps();
    render(OrganizationUsersTable, { localVue, router, store: createStore(), props });

    const user = userEvent.setup();
    await openMenuFor(user, 'pending@example.com');
    await user.click(screen.getByText(organizationsStrings.revokeInvitation$()));
    await user.click(
      screen.getByRole('button', { name: organizationsStrings.revokeInvitationConfirm$() }),
    );

    expect(props.revokeInvitation).toHaveBeenCalledWith('invite-1');
  });

  it('labels each row with its role', () => {
    const props = baseProps();
    props.members.push({
      id: 'role-3',
      user_first_name: 'Eve',
      user_last_name: 'Smith',
      user_name: 'Eve Smith',
      user_email: 'eve@example.com',
      role: 'editor',
    });
    render(OrganizationUsersTable, { localVue, router, store: createStore(), props });

    const roles = Object.fromEntries(
      within(screen.getByRole('grid'))
        .getAllByRole('row')
        .slice(1)
        .map(row => {
          const cells = within(row).getAllByRole('gridcell');
          return [cells[1].textContent.trim(), cells[2].textContent.trim()];
        }),
    );
    expect(roles).toEqual({
      'ann@example.com': communityChannelsStrings.adminLabel$(),
      'bob@example.com': organizationsStrings.viewerRole$(),
      'eve@example.com': communityChannelsStrings.editorLabel$(),
      'pending@example.com': organizationsStrings.pendingEditorRole$(),
    });
  });

  it('leaves focus where the user moved it when the removal snackbar closes', async () => {
    const props = baseProps();
    const pendingClose = new Deferred();
    props.closeMemberRole = jest.fn(async () => {
      await pendingClose.promise();
      props.members = props.members.filter(member => member.id !== 'role-2');
    });
    const user = renderBelowInput(props);

    await removeMember(user, 'bob@example.com');
    pendingClose.resolve({});
    const heading = screen.getByRole('heading', { name: organizationsStrings.users$() });
    await waitFor(() => expect(heading).toHaveFocus());
    await expectSnackbar(organizationsStrings.roleClosed$());
    await user.type(screen.getByLabelText('Invite email'), 'abc');
    useKSnackbar().clearSnackbar();
    await user.keyboard('def');

    expect(screen.getByLabelText('Invite email')).toHaveValue('abcdef');
  });

  it('moves focus to the heading when a promotion to admin removes the row options', async () => {
    const props = baseProps();
    props.changeRole = jest.fn(async () => {
      await updateProps({ members: withBobAsAdmin(props.members) });
    });
    const { user, updateProps } = renderTable(props);

    await openMenuFor(user, 'bob@example.com');
    await user.click(screen.getByText(organizationsStrings.makeAdmin$()));

    expect(props.changeRole).toHaveBeenCalledWith('role-2', 'admin');
    expect(optionsButton('bob@example.com')).not.toBeInTheDocument();
    const heading = screen.getByRole('heading', { name: organizationsStrings.users$() });
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it("leaves focus on another row's options button while a promotion was pending", async () => {
    const props = baseProps();
    const pendingChange = new Deferred();
    props.changeRole = jest.fn(async () => {
      await pendingChange.promise();
      await updateProps({ members: withBobAsAdmin(props.members) });
    });
    const { user, updateProps } = renderTable(props);
    const otherRowOptions = optionsButton('pending@example.com');

    await openMenuFor(user, 'bob@example.com');
    await user.click(screen.getByText(organizationsStrings.makeAdmin$()));
    otherRowOptions.focus();
    pendingChange.resolve({});
    await waitFor(() => expect(optionsButton('bob@example.com')).not.toBeInTheDocument());
    await user.keyboard('{Shift}');

    expect(otherRowOptions).toHaveFocus();
  });

  it('hides the options button for the sole active admin', () => {
    renderTable(baseProps(), { currentUserId: 'user-ann' });

    expect(optionsButton('ann@example.com')).not.toBeInTheDocument();
  });

  it('hides the options button on another admin row for a non-web-admin', () => {
    renderWithSecondAdmin({ currentUserId: 'user-ann', isAdmin: false });

    expect(optionsButton('cara@example.com')).not.toBeInTheDocument();
    expect(optionsButton('ann@example.com')).toBeInTheDocument();
    expect(optionsButton('bob@example.com')).toBeInTheDocument();
  });

  describe("on the viewer's own row", () => {
    it('omits "Remove from organization" for a non-site-admin', async () => {
      const user = renderWithSecondAdmin({ currentUserId: 'user-ann', isAdmin: false });

      await openMenuFor(user, 'ann@example.com');

      expect(
        within(screen.getByRole('menu')).getByText(organizationsStrings.makeViewer$()),
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole('menu')).queryByText(organizationsStrings.closeRole$()),
      ).not.toBeInTheDocument();
    });

    it('still offers "Remove from organization" on other rows', async () => {
      const user = renderWithSecondAdmin({ currentUserId: 'user-ann', isAdmin: false });

      await openMenuFor(user, 'bob@example.com');

      expect(
        within(screen.getByRole('menu')).getByText(organizationsStrings.closeRole$()),
      ).toBeInTheDocument();
    });

    it('offers "Remove from organization" to a site admin', async () => {
      const user = renderWithSecondAdmin({ currentUserId: 'user-ann', isAdmin: true });

      await openMenuFor(user, 'ann@example.com');

      expect(
        within(screen.getByRole('menu')).getByText(organizationsStrings.closeRole$()),
      ).toBeInTheDocument();
    });
  });
});
