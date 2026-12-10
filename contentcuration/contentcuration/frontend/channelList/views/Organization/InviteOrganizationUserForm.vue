<template>

  <div class="invite-organization-user-form">
    <h2>{{ organizationsStrings.inviteUsers$() }}</h2>

    <div class="fields">
      <KTextbox
        v-model="email"
        type="email"
        data-test="email-input"
        :label="organizationsStrings.emailLabel$()"
        :invalid="Boolean(emailError)"
        :invalidText="emailError"
        :showInvalidText="Boolean(emailError)"
        @input="emailError = ''"
      />
      <KSelect
        v-model="role"
        data-testid="role-select"
        :label="organizationsStrings.roleLabel$()"
        :options="roleOptions"
      />
    </div>

    <KButton
      appearance="raised-button"
      primary
      :text="organizationsStrings.sendInvitation$()"
      :disabled="sending"
      @click="submit"
    />
  </div>

</template>


<script>

  import useKSnackbar from 'kolibri-design-system/lib/composables/useKSnackbar';
  import { InvitationShareModes } from '../../constants';
  import { getApiErrorMessage } from '../../utils';
  import { organizationsStrings } from 'shared/strings/organizationsStrings';
  import { communityChannelsStrings } from 'shared/strings/communityChannelsStrings';

  export default {
    name: 'InviteOrganizationUserForm',
    setup() {
      const { createSnackbar } = useKSnackbar();
      return { createSnackbar, organizationsStrings };
    },
    props: {
      organizationId: {
        type: String,
        required: true,
      },
      sendInvitation: {
        type: Function,
        required: true,
      },
    },
    data() {
      return {
        email: '',
        role: null,
        emailError: '',
        sending: false,
      };
    },
    computed: {
      roleOptions() {
        return [
          { label: organizationsStrings.viewerRole$(), value: InvitationShareModes.VIEW_ONLY },
          { label: communityChannelsStrings.editorLabel$(), value: InvitationShareModes.EDIT },
          { label: communityChannelsStrings.adminLabel$(), value: InvitationShareModes.ADMIN },
        ];
      },
    },
    created() {
      this.role = this.roleOptions[0];
    },
    methods: {
      submit() {
        const email = this.email.trim();
        if (!email) {
          this.emailError = organizationsStrings.emailRequired$();
          return;
        }
        this.sending = true;
        this.sendInvitation({
          organizationId: this.organizationId,
          email,
          shareMode: this.role.value,
        })
          .then(() => {
            this.email = '';
            this.role = this.roleOptions[0];
            this.createSnackbar({ text: organizationsStrings.invitationSent$(), announce: true });
          })
          .catch(error => {
            this.createSnackbar({
              text: getApiErrorMessage(error, organizationsStrings.invitationError$()),
              announce: true,
            });
          })
          .finally(() => {
            this.sending = false;
          });
      },
    },
  };

</script>


<style lang="scss" scoped>

  .fields {
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
    align-items: flex-start;
    margin-top: 8px;

    > * {
      flex: 1 1 260px;
    }
  }

</style>
