import { render, screen, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { createLocalVue } from '@vue/test-utils';
import VueRouter from 'vue-router';
import Vuex, { Store } from 'vuex';
import OrganizationUsersTable from '../OrganizationUsersTable.vue';
import { organizationsStrings } from 'shared/strings/organizationsStrings';
import { communityChannelsStrings } from 'shared/strings/communityChannelsStrings';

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
        name: organizationsStrings.optionsFor$({ email: 'pending@example.com' }),
      }),
    );
    await user.click(screen.getByText(organizationsStrings.resendInvitation$()));

    expect(props.resendInvitation).toHaveBeenCalledWith('invite-1');
  });

  it('closes a member role after confirming the modal', async () => {
    const props = baseProps();
    render(OrganizationUsersTable, { localVue, router, store: createStore(), props });

    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', {
        name: organizationsStrings.optionsFor$({ email: 'bob@example.com' }),
      }),
    );
    await user.click(screen.getByText(organizationsStrings.closeRole$()));
    await user.click(
      screen.getByRole('button', { name: organizationsStrings.closeRoleConfirm$() }),
    );

    expect(props.closeMemberRole).toHaveBeenCalledWith('role-2');
  });

  it('revokes a pending invitation after confirming the modal', async () => {
    const props = baseProps();
    render(OrganizationUsersTable, { localVue, router, store: createStore(), props });

    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', {
        name: organizationsStrings.optionsFor$({ email: 'pending@example.com' }),
      }),
    );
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

  it('hides the options button for the sole active admin', () => {
    render(OrganizationUsersTable, { localVue, router, store: createStore(), props: baseProps() });

    expect(
      screen.queryByRole('button', {
        name: organizationsStrings.optionsFor$({ email: 'ann@example.com' }),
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
        name: organizationsStrings.optionsFor$({ email: 'ann@example.com' }),
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: organizationsStrings.optionsFor$({ email: 'cara@example.com' }),
      }),
    ).toBeInTheDocument();
  });
});
