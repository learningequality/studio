<template>

  <div class="organization-users-table">
    <h2
      ref="heading"
      tabindex="-1"
    >
      {{ organizationsStrings.users$() }}
    </h2>

    <div
      v-if="show('loader', loading, 500)"
      class="loader"
    >
      <KCircularLoader />
    </div>

    <KTable
      v-else
      :caption="organizationsStrings.users$()"
      :headers="headers"
      :rows="rows"
    >
      <template #cell="{ content, colIndex, rowIndex }">
        <span v-if="colIndex < 3">{{ content }}</span>
        <KIconButton
          v-else-if="mayManage(rows[rowIndex][3])"
          icon="optionsVertical"
          appearance="flat-button"
          :ariaLabel="organizationsStrings.optionsFor$({ email: rows[rowIndex][1] })"
        >
          <template #menu>
            <KDropdownMenu
              :options="menuOptions(rows[rowIndex][3])"
              @select="option => handleSelect(option, rows[rowIndex][3])"
            />
          </template>
        </KIconButton>
        <span v-else></span>
      </template>
    </KTable>

    <KModal
      v-if="closeTarget"
      :title="organizationsStrings.closeRole$()"
      :submitText="organizationsStrings.closeRoleConfirm$()"
      :cancelText="cancelAction$()"
      @submit="confirmClose"
      @cancel="closeTarget = null"
    >
      {{ organizationsStrings.closeRoleText$({ email: closeTarget.email }) }}
    </KModal>

    <KModal
      v-if="revokeTarget"
      :title="organizationsStrings.revokeInvitation$()"
      :submitText="organizationsStrings.revokeInvitationConfirm$()"
      :cancelText="cancelAction$()"
      @submit="confirmRevoke"
      @cancel="revokeTarget = null"
    >
      {{ organizationsStrings.revokeInvitationText$({ email: revokeTarget.email }) }}
    </KModal>
  </div>

</template>


<script>

  import { computed } from 'vue';
  import useKShow from 'kolibri-design-system/lib/composables/useKShow';
  import useKSnackbar from 'kolibri-design-system/lib/composables/useKSnackbar';
  import { OrganizationRoles, InvitationShareModes } from '../../constants';
  import { getApiErrorMessage } from '../../utils';
  import useStore from 'shared/composables/useStore';
  import { organizationsStrings } from 'shared/strings/organizationsStrings';
  import { communityChannelsStrings } from 'shared/strings/communityChannelsStrings';
  import { commonStrings } from 'shared/strings/commonStrings';

  const roleLabels = {
    [OrganizationRoles.ADMIN]: communityChannelsStrings.adminLabel$,
    [OrganizationRoles.EDITOR]: communityChannelsStrings.editorLabel$,
    [OrganizationRoles.VIEWER]: organizationsStrings.viewerRole$,
  };

  const pendingRoleLabels = {
    [OrganizationRoles.ADMIN]: organizationsStrings.pendingAdminRole$,
    [OrganizationRoles.EDITOR]: organizationsStrings.pendingEditorRole$,
    [OrganizationRoles.VIEWER]: organizationsStrings.pendingViewerRole$,
  };

  const shareModeToRole = {
    [InvitationShareModes.ADMIN]: OrganizationRoles.ADMIN,
    [InvitationShareModes.EDIT]: OrganizationRoles.EDITOR,
    [InvitationShareModes.VIEW_ONLY]: OrganizationRoles.VIEWER,
  };

  export default {
    name: 'OrganizationUsersTable',
    setup() {
      const { show } = useKShow();
      const { createSnackbar } = useKSnackbar();
      const { cancelAction$ } = communityChannelsStrings;
      const store = useStore();
      return {
        show,
        createSnackbar,
        organizationsStrings,
        cancelAction$,
        currentUserId: computed(() => store.getters.currentUserId),
        isAdmin: computed(() => store.getters.isAdmin),
      };
    },
    props: {
      members: {
        type: Array,
        required: true,
      },
      invitations: {
        type: Array,
        required: true,
      },
      loading: {
        type: Boolean,
        default: false,
      },
      changeRole: {
        type: Function,
        required: true,
      },
      closeMemberRole: {
        type: Function,
        required: true,
      },
      resendInvitation: {
        type: Function,
        required: true,
      },
      revokeInvitation: {
        type: Function,
        required: true,
      },
    },
    data() {
      return {
        closeTarget: null,
        revokeTarget: null,
      };
    },
    computed: {
      headers() {
        return [
          { label: organizationsStrings.nameHeader$(), dataType: 'string', columnId: 'name' },
          { label: organizationsStrings.emailLabel$(), dataType: 'string', columnId: 'email' },
          { label: organizationsStrings.role$(), dataType: 'string', columnId: 'role' },
          { label: commonStrings.optionsLabel$(), dataType: 'undefined', columnId: 'options' },
        ];
      },
      rows() {
        const memberRows = this.members.map(member => [
          member.user_name || member.user_email,
          member.user_email,
          roleLabels[member.role](),
          {
            type: 'member',
            id: member.id,
            userId: member.user,
            role: member.role,
            email: member.user_email,
          },
        ]);
        const invitationRows = this.invitations.map(invitation => [
          `${invitation.first_name || ''} ${invitation.last_name || ''}`.trim() || invitation.email,
          invitation.email,
          (
            pendingRoleLabels[shareModeToRole[invitation.share_mode]] ||
            organizationsStrings.pendingViewerRole$
          )(),
          { type: 'pending', id: invitation.id, email: invitation.email },
        ]);
        return memberRows.concat(invitationRows);
      },
    },
    methods: {
      mayManage(target) {
        const isAnotherAdmin =
          target.role === OrganizationRoles.ADMIN && target.userId !== this.currentUserId;
        return (this.isAdmin || !isAnotherAdmin) && !this.isSoleActiveAdmin(target);
      },
      isSoleActiveAdmin(target) {
        if (target.type !== 'member') {
          return false;
        }
        const activeAdmins = this.members.filter(member => member.role === OrganizationRoles.ADMIN);
        return activeAdmins.length === 1 && activeAdmins[0].id === target.id;
      },
      menuOptions(target) {
        if (target.type === 'pending') {
          return [
            { label: organizationsStrings.resendInvitation$(), value: 'resend' },
            { label: organizationsStrings.revokeInvitation$(), value: 'revoke' },
          ];
        }
        const options = [
          { label: organizationsStrings.makeViewer$(), value: OrganizationRoles.VIEWER },
          { label: organizationsStrings.makeEditor$(), value: OrganizationRoles.EDITOR },
          { label: organizationsStrings.makeAdmin$(), value: OrganizationRoles.ADMIN },
        ];
        if (this.isAdmin || target.userId !== this.currentUserId) {
          options.push({ label: organizationsStrings.closeRole$(), value: 'close' });
        }
        return options.filter(option => option.value !== target.role);
      },
      handleSelect(option, target) {
        if (target.type === 'pending') {
          if (option.value === 'resend') {
            this.resendInvitation(target.id)
              .then(() => {
                this.createSnackbar({
                  text: organizationsStrings.invitationResent$(),
                  announce: true,
                });
              })
              .catch(error => {
                this.handleMembershipError(error);
              });
          } else if (option.value === 'revoke') {
            this.revokeTarget = target;
          }
          return;
        }
        if (option.value === 'close') {
          this.closeTarget = target;
        } else {
          this.changeRole(target.id, option.value)
            .then(() => {
              if (!this.mayManage({ ...target, role: option.value })) {
                this.$nextTick(() => {
                  // The browser moves focus to <body> when the focused element is removed.
                  if (document.activeElement === document.body) {
                    this.$refs.heading?.focus();
                  }
                });
              }
            })
            .catch(error => {
              this.handleMembershipError(error);
            });
        }
      },
      confirmClose() {
        const target = this.closeTarget;
        this.closeTarget = null;
        this.closeMemberRole(target.id)
          .then(() => {
            const { activeElement } = document;
            if (activeElement === document.body || this.$el.contains(activeElement)) {
              // On close, KSnackbar refocuses whatever had focus when it opened, even if the
              // user has moved on (learningequality/kolibri-design-system#1464).
              activeElement.blur();
              setTimeout(() => this.$refs.heading?.focus());
            }
            this.createSnackbar({ text: organizationsStrings.roleClosed$(), announce: true });
          })
          .catch(error => {
            this.handleMembershipError(error);
          });
      },
      confirmRevoke() {
        const target = this.revokeTarget;
        this.revokeTarget = null;
        this.revokeInvitation(target.id)
          .then(() => {
            this.createSnackbar({
              text: organizationsStrings.invitationRevoked$(),
              announce: true,
            });
          })
          .catch(error => {
            this.handleMembershipError(error);
          });
      },
      handleMembershipError(error) {
        this.createSnackbar({
          text: getApiErrorMessage(error, organizationsStrings.genericMembershipError$()),
          announce: true,
        });
      },
    },
  };

</script>


<style lang="scss" scoped>

  .loader {
    margin: 48px auto;
    text-align: center;
  }

</style>
