<template>

  <div class="organization-sharing-tab">
    <template v-if="isAdmin">
      <InviteOrganizationUserForm
        :organizationId="organizationId"
        :sendInvitation="sendOrganizationInvitation"
      />

      <OrganizationUsersTable
        class="users-table"
        :members="members"
        :invitations="invitations"
        :loading="membersLoading || invitationsLoading"
        :changeRole="changeMemberRole"
        :closeMemberRole="closeMember"
        :resendInvitation="resendInvitation"
        :revokeInvitation="revokeInvitation"
      />
    </template>

    <p
      v-else
      ref="notAdmin"
      class="not-admin"
      tabindex="-1"
    >
      {{ organizationStrings.notAdmin$() }}
    </p>
  </div>

</template>


<script>

  import { useOrganizationMembers } from '../../composables/useOrganizationMembers';
  import { useOrganizationInvitations } from '../../composables/useOrganizationInvitations';
  import InviteOrganizationUserForm from './InviteOrganizationUserForm.vue';
  import OrganizationUsersTable from './OrganizationUsersTable.vue';
  import useStore from 'shared/composables/useStore';
  import { organizationStrings } from 'shared/strings/organizationStrings';
  import { Invitation } from 'shared/data/resources';

  export default {
    name: 'OrganizationSharingTab',
    components: {
      InviteOrganizationUserForm,
      OrganizationUsersTable,
    },
    setup(props, { emit }) {
      const store = useStore();
      const {
        loading: membersLoading,
        members,
        changeRole,
        close,
      } = useOrganizationMembers(props.organizationId);
      const {
        loading: invitationsLoading,
        invitations,
        revoke: revokeInvitation,
        refresh: refreshInvitations,
      } = useOrganizationInvitations({ organization: props.organizationId });

      function changeMemberRole(roleId, role) {
        return changeRole(roleId, role).then(updated => {
          if (updated.user === store.getters.currentUserId) {
            emit('ownRoleChanged');
          }
          return updated;
        });
      }

      function closeMember(roleId) {
        const closed = members.value.find(member => member.id === roleId);
        return close(roleId).then(() => {
          if (closed.user === store.getters.currentUserId) {
            emit('ownMembershipClosed');
          }
        });
      }

      function sendOrganizationInvitation({ organizationId, email, shareMode }) {
        return Invitation.sendOrganizationInvitation({ organizationId, email, shareMode }).then(
          () => refreshInvitations(),
        );
      }

      function resendInvitation(invitationId) {
        const invitation = invitations.value.find(i => i.id === invitationId);
        return sendOrganizationInvitation({
          organizationId: props.organizationId,
          email: invitation.email,
          shareMode: invitation.share_mode,
        });
      }

      return {
        membersLoading,
        members,
        changeMemberRole,
        closeMember,
        invitationsLoading,
        invitations,
        revokeInvitation,
        sendOrganizationInvitation,
        resendInvitation,
        organizationStrings,
      };
    },
    props: {
      organizationId: {
        type: String,
        required: true,
      },
      isAdmin: {
        type: Boolean,
        default: false,
      },
    },
    watch: {
      isAdmin(isAdmin) {
        if (!isAdmin) {
          this.$nextTick(() => this.$refs.notAdmin.focus());
        }
      },
    },
  };

</script>


<style lang="scss" scoped>

  .users-table {
    margin-top: 32px;
  }

  .not-admin {
    max-width: 600px;
    margin: 48px auto;
    font-size: 16px;
    text-align: center;
  }

</style>
