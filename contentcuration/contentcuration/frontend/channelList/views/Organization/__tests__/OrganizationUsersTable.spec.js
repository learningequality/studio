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

const baseProps = () => ({
  members: [
    {
      id: 'role-1',
      user_first_name: 'Ann',
      user_last_name: 'Admin',
      user_name: 'Ann Admin',
      user_email: 'ann@example.com',
      role: 'admin',
    },
    {
      id: 'role-2',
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

describe('OrganizationUsersTable', () => {
  it('resends the invitation when "Resend invitation" is selected', async () => {
    const props = baseProps();
    render(OrganizationUsersTable, { localVue, router, store: createStore(), props });

    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', {
        name: organizationStrings.optionsFor$({ email: 'pending@example.com' }),
      }),
    );
    await user.click(screen.getByText(organizationStrings.resendInvitation$()));

    expect(props.resendInvitation).toHaveBeenCalledWith('invite-1');
  });

  it('closes a member role after confirming the modal', async () => {
    const props = baseProps();
    render(OrganizationUsersTable, { localVue, router, store: createStore(), props });

    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', {
        name: organizationStrings.optionsFor$({ email: 'bob@example.com' }),
      }),
    );
    await user.click(screen.getByText(organizationStrings.closeRole$()));
    await user.click(screen.getByRole('button', { name: organizationStrings.closeRoleConfirm$() }));

    expect(props.closeMemberRole).toHaveBeenCalledWith('role-2');
  });

  it("omits the member's current role from their options menu", async () => {
    render(OrganizationUsersTable, { localVue, router, store: createStore(), props: baseProps() });

    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', {
        name: organizationStrings.optionsFor$({ email: 'bob@example.com' }),
      }),
    );

    const menu = screen.getByRole('menu');
    expect(within(menu).getByText(organizationStrings.makeEditor$())).toBeInTheDocument();
    expect(within(menu).getByText(organizationStrings.makeAdmin$())).toBeInTheDocument();
    expect(within(menu).queryByText(organizationStrings.makeViewer$())).not.toBeInTheDocument();
  });

  it("omits an editor's role from that editor's options menu", async () => {
    const props = baseProps();
    props.members.push({
      id: 'role-3',
      user_first_name: 'Eve',
      user_last_name: 'Editor',
      user_name: 'Eve Editor',
      user_email: 'eve@example.com',
      role: 'editor',
    });
    render(OrganizationUsersTable, { localVue, router, store: createStore(), props });

    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', {
        name: organizationStrings.optionsFor$({ email: 'eve@example.com' }),
      }),
    );

    const menu = screen.getByRole('menu');
    expect(within(menu).getByText(organizationStrings.makeViewer$())).toBeInTheDocument();
    expect(within(menu).getByText(organizationStrings.makeAdmin$())).toBeInTheDocument();
    expect(within(menu).queryByText(organizationStrings.makeEditor$())).not.toBeInTheDocument();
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
    props.members.push({
      id: 'role-3',
      user_first_name: 'Cara',
      user_last_name: 'Admin',
      user_name: 'Cara Admin',
      user_email: 'cara@example.com',
      role: 'admin',
    });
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
});
