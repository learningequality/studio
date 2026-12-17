import { render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import useKSnackbar from 'kolibri-design-system/lib/composables/useKSnackbar';
import { createLocalVue } from '@vue/test-utils';
import VueRouter from 'vue-router';
import Vuex, { Store } from 'vuex';
import OrganizationUsersTable from '../OrganizationUsersTable.vue';
import { organizationStrings } from 'shared/strings/organizationStrings';

const localVue = createLocalVue();
localVue.use(VueRouter);
localVue.use(Vuex);

const router = new VueRouter();

const createStore = ({ isAdmin = false, currentUserId = 'user-ann' } = {}) => {
  return new Store({
    getters: {
      isAdmin: () => isAdmin,
      currentUserId: () => currentUserId,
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
  afterEach(() => {
    useKSnackbar().clearSnackbar();
  });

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

  it('announces a removal and moves focus to the heading once the row is gone', async () => {
    const props = baseProps();
    props.closeMemberRole = jest.fn(async () => {
      await new Promise(resolve => setTimeout(resolve, 10));
      await updateProps({ members: props.members.filter(member => member.id !== 'role-2') });
    });
    const { updateProps } = render(OrganizationUsersTable, {
      localVue,
      router,
      store: createStore(),
      props,
    });
    const bobOptions = {
      name: organizationStrings.optionsFor$({ email: 'bob@example.com' }),
    };

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', bobOptions));
    await user.click(screen.getByText(organizationStrings.closeRole$()));
    await user.click(screen.getByRole('button', { name: organizationStrings.closeRoleConfirm$() }));

    const heading = screen.getByRole('heading', { name: organizationStrings.users$() });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(useKSnackbar().snackbarOptions.value.text).toBe(organizationStrings.roleClosed$());
  });

  it('announces a removal that resolves after the table unmounts', async () => {
    const props = baseProps();
    let resolveClose;
    props.closeMemberRole = jest.fn(
      () =>
        new Promise(resolve => {
          resolveClose = resolve;
        }),
    );
    const { unmount } = render(OrganizationUsersTable, {
      localVue,
      router,
      store: createStore(),
      props,
    });

    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', {
        name: organizationStrings.optionsFor$({ email: 'bob@example.com' }),
      }),
    );
    await user.click(screen.getByText(organizationStrings.closeRole$()));
    await user.click(screen.getByRole('button', { name: organizationStrings.closeRoleConfirm$() }));
    unmount();
    resolveClose({});

    await waitFor(() =>
      expect(useKSnackbar().snackbarOptions.value.text).toBe(organizationStrings.roleClosed$()),
    );
  });

  it('announces a promotion to admin that resolves after the table unmounts', async () => {
    const props = baseProps();
    let resolveChange;
    props.changeRole = jest.fn(
      () =>
        new Promise(resolve => {
          resolveChange = resolve;
        }),
    );
    const { unmount } = render(OrganizationUsersTable, {
      localVue,
      router,
      store: createStore(),
      props,
    });

    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', {
        name: organizationStrings.optionsFor$({ email: 'bob@example.com' }),
      }),
    );
    await user.click(screen.getByText(organizationStrings.makeAdmin$()));
    unmount();
    resolveChange({});

    await waitFor(() =>
      expect(useKSnackbar().snackbarOptions.value.text).toBe(organizationStrings.roleChanged$()),
    );
  });

  it('announces a promotion to admin and moves focus to the heading when the row options vanish', async () => {
    const props = baseProps();
    const promoted = props.members.map(member =>
      member.id === 'role-2' ? { ...member, role: 'admin' } : member,
    );
    props.changeRole = jest.fn(async () => {
      await updateProps({ members: promoted });
      return promoted[1];
    });
    const { updateProps } = render(OrganizationUsersTable, {
      localVue,
      router,
      store: createStore(),
      props,
    });
    const bobOptions = {
      name: organizationStrings.optionsFor$({ email: 'bob@example.com' }),
    };

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', bobOptions));
    await user.click(screen.getByText(organizationStrings.makeAdmin$()));

    expect(props.changeRole).toHaveBeenCalledWith('role-2', 'admin');
    expect(screen.queryByRole('button', bobOptions)).not.toBeInTheDocument();
    expect(useKSnackbar().snackbarOptions.value.text).toBe(organizationStrings.roleChanged$());
    expect(screen.getByRole('heading', { name: organizationStrings.users$() })).toHaveFocus();
  });

  it('keeps focus off the heading when the row options survive a role change', async () => {
    const props = baseProps();
    const promoted = props.members.map(member =>
      member.id === 'role-2' ? { ...member, role: 'editor' } : member,
    );
    props.changeRole = jest.fn(async () => {
      await updateProps({ members: promoted });
      return promoted[1];
    });
    const { updateProps } = render(OrganizationUsersTable, {
      localVue,
      router,
      store: createStore(),
      props,
    });
    const bobOptions = {
      name: organizationStrings.optionsFor$({ email: 'bob@example.com' }),
    };

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', bobOptions));
    await user.click(screen.getByText(organizationStrings.makeEditor$()));

    expect(props.changeRole).toHaveBeenCalledWith('role-2', 'editor');
    expect(screen.getByRole('button', bobOptions)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: organizationStrings.users$() })).not.toHaveFocus();
  });

  it('hides the options button for the sole active admin', () => {
    render(OrganizationUsersTable, { localVue, router, store: createStore(), props: baseProps() });

    expect(
      screen.queryByRole('button', {
        name: organizationStrings.optionsFor$({ email: 'ann@example.com' }),
      }),
    ).not.toBeInTheDocument();
  });

  describe('with another active admin', () => {
    const optionsButton = email =>
      screen.queryByRole('button', { name: organizationStrings.optionsFor$({ email }) });

    const propsWithCara = () => {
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
      return props;
    };

    it('hides the options button on another admin row for a non-web-admin', () => {
      render(OrganizationUsersTable, {
        localVue,
        router,
        store: createStore(),
        props: propsWithCara(),
      });

      expect(optionsButton('cara@example.com')).not.toBeInTheDocument();
      expect(optionsButton('ann@example.com')).toBeInTheDocument();
      expect(optionsButton('bob@example.com')).toBeInTheDocument();
    });

    it('lets a web admin demote or remove another admin', async () => {
      render(OrganizationUsersTable, {
        localVue,
        router,
        store: createStore({ isAdmin: true }),
        props: propsWithCara(),
      });

      await userEvent.setup().click(optionsButton('cara@example.com'));

      const menu = screen.getByRole('menu');
      expect(within(menu).getByText(organizationStrings.makeViewer$())).toBeInTheDocument();
      expect(within(menu).getByText(organizationStrings.closeRole$())).toBeInTheDocument();
    });
  });
});
