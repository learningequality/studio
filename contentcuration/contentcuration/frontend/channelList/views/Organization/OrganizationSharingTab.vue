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
        :closeMemberRole="closeMemberRole"
        :resendInvitation="resendInvitation"
        :revokeInvitation="revokeInvitation"
      />
    </template>

    <p
      v-else
      ref="notAdminMessage"
      class="not-admin"
      tabindex="-1"
    >
      {{ organizationsStrings.notAdmin$() }}
    </p>
  </div>

</template>


<script>

  import { nextTick, ref, watch } from 'vue';
  import { useOrganizationMembers } from '../../composables/useOrganizationMembers';
  import { useOrganizationInvitations } from '../../composables/useOrganizationInvitations';
  import InviteOrganizationUserForm from './InviteOrganizationUserForm.vue';
  import OrganizationUsersTable from './OrganizationUsersTable.vue';
  import { organizationsStrings } from 'shared/strings/organizationsStrings';
  import useStore from 'shared/composables/useStore';
  import { Invitation } from 'shared/data/resources';

  export default {
    name: 'OrganizationSharingTab',
    components: {
      InviteOrganizationUserForm,
      OrganizationUsersTable,
    },
    setup(props, { emit }) {
      const store = useStore();
      const notAdminMessage = ref(null);
      const {
        loading: membersLoading,
        members,
        changeRole,
        close: closeMemberRole,
      } = useOrganizationMembers(props.organizationId);
      const {
        loading: invitationsLoading,
        invitations,
        revoke: revokeInvitation,
        refresh: refreshInvitations,
      } = useOrganizationInvitations({ organization: props.organizationId });

      function sendOrganizationInvitation({ organizationId, email, shareMode }) {
        return Invitation.sendOrganizationInvitation({ organizationId, email, shareMode }).then(
          () => refreshInvitations(),
        );
      }

      function changeMemberRole(roleId, role) {
        return changeRole(roleId, role).then(updated => {
          if (updated.user === store.getters.currentUserId) {
            emit('ownRoleChanged');
          }
          return updated;
        });
      }

      watch(
        () => props.isAdmin,
        isAdmin => {
          if (!isAdmin) {
            nextTick(() => notAdminMessage.value.focus());
          }
        },
      );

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
        closeMemberRole,
        invitationsLoading,
        invitations,
        revokeInvitation,
        sendOrganizationInvitation,
        resendInvitation,
        organizationsStrings,
        notAdminMessage,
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
