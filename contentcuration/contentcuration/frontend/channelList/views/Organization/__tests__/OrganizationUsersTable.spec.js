import { render, screen, waitFor, within } from '@testing-library/vue';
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

const createStore = ({ currentUserId = 'user-ann', isAdmin = false } = {}) => {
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

  it('hides the options button for the sole active admin', () => {
    render(OrganizationUsersTable, { localVue, router, store: createStore(), props: baseProps() });

    expect(
      screen.queryByRole('button', {
        name: organizationStrings.optionsFor$({ email: 'ann@example.com' }),
      }),
    ).not.toBeInTheDocument();
  });

  it('keeps keyboard focus in the row when promoting a member hides its options button', async () => {
    const props = baseProps();
    const { updateProps } = render(OrganizationUsersTable, {
      localVue,
      router,
      store: createStore(),
      props,
    });
    props.changeRole.mockImplementation((roleId, role) =>
      updateProps({
        members: props.members.map(member => (member.id === roleId ? { ...member, role } : member)),
      }),
    );

    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', {
        name: organizationStrings.optionsFor$({ email: 'bob@example.com' }),
      }),
    );
    await user.click(screen.getByText(organizationStrings.makeAdmin$()));

    const bobRow = screen.getByText('bob@example.com').closest('tr');
    const bobOptionsCell = within(bobRow).getAllByRole('gridcell')[3];
    await waitFor(() => expect(bobOptionsCell).toHaveFocus());
  });

  describe('with a second active admin', () => {
    const propsWithSecondAdmin = () => {
      const props = baseProps();
      props.members.push({
        id: 'role-3',
        user: 'user-cara',
        user_first_name: 'Cara',
        user_last_name: 'Admin',
        user_name: 'Cara Admin',
        user_email: 'cara@example.com',
        role: 'admin',
      });
      props.invitations.push({
        id: 'invite-2',
        first_name: '',
        last_name: '',
        email: 'pending-admin@example.com',
        share_mode: 'admin',
      });
      return props;
    };

    const optionsButton = email =>
      screen.queryByRole('button', { name: organizationStrings.optionsFor$({ email }) });

    it('hides the options button for another admin from an org admin', () => {
      render(OrganizationUsersTable, {
        localVue,
        router,
        store: createStore(),
        props: propsWithSecondAdmin(),
      });

      expect(optionsButton('cara@example.com')).not.toBeInTheDocument();
      expect(optionsButton('ann@example.com')).toBeInTheDocument();
      expect(optionsButton('pending-admin@example.com')).toBeInTheDocument();
    });

    it('shows the options button for another admin to a website admin', () => {
      render(OrganizationUsersTable, {
        localVue,
        router,
        store: createStore({ isAdmin: true }),
        props: propsWithSecondAdmin(),
      });

      expect(optionsButton('cara@example.com')).toBeInTheDocument();
      expect(optionsButton('ann@example.com')).toBeInTheDocument();
    });
  });
});
