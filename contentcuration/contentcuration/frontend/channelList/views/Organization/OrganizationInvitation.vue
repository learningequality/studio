<template>

  <li class="invitation">
    <div class="invitation__main">
      <div class="invitation__main--left">
        {{ invitationText }}
      </div>
      <div class="invitation__main--right">
        <div class="invitation__main--right__btn-one">
          <KIconButton
            :tooltip="organizationsStrings.accept$({ organization: invitation.organization_name })"
            :primary="true"
            icon="check"
            :color="$themePalette.green.v_600"
            data-test="accept"
            appearance="flat-button"
            @click="$emit('accept')"
          />
        </div>
        <div class="invitation__main--right__btn-two">
          <KIconButton
            :tooltip="
              organizationsStrings.declineTooltip$({ organization: invitation.organization_name })
            "
            :primary="true"
            icon="close"
            :color="$themePalette.red.v_500"
            data-test="decline"
            appearance="flat-button"
            @click="dialog = true"
          />
        </div>
      </div>
    </div>

    <KModal
      v-if="dialog"
      size="small"
      :submitText="organizationsStrings.declineAction$()"
      :cancelText="cancelAction$()"
      :title="organizationsStrings.decliningInvitation$()"
      data-testid="organization-invitation-modal"
      @submit="declineAndClose"
      @cancel="dialog = false"
    >
      <template>
        {{ organizationsStrings.decliningInvitationMessage$() }}
      </template>
    </KModal>
  </li>

</template>


<script>

  import { InvitationShareModes } from '../../constants';
  import { organizationsStrings } from 'shared/strings/organizationsStrings';
  import { communityChannelsStrings } from 'shared/strings/communityChannelsStrings';

  export default {
    name: 'OrganizationInvitation',
    setup() {
      const { cancelAction$ } = communityChannelsStrings;
      return { cancelAction$, organizationsStrings };
    },
    props: {
      invitation: {
        type: Object,
        required: true,
      },
    },
    data() {
      return {
        dialog: false,
      };
    },
    computed: {
      invitationText() {
        const messageParams = {
          organization: this.invitation.organization_name,
          sender: this.invitation.sender_name,
        };
        if (this.invitation.share_mode === InvitationShareModes.ADMIN) {
          return organizationsStrings.ownText$(messageParams);
        } else if (this.invitation.share_mode === InvitationShareModes.EDIT) {
          return organizationsStrings.editText$(messageParams);
        }
        return organizationsStrings.viewText$(messageParams);
      },
    },
    methods: {
      declineAndClose() {
        this.$emit('decline');
        this.dialog = false;
      },
    },
  };

</script>


<style lang="scss" scoped>

  .invitation {
    padding: 16px 16px 0;
    font-size: 16px;
    list-style: none;

    &__main {
      display: flex;
      align-items: center;
      justify-content: space-between;

      &--right {
        display: flex;
        flex-direction: row;

        [dir='ltr'] &__btn-one {
          margin-right: 15px;
          margin-left: 0;
        }

        [dir='rtl'] &__btn-two,
        &__btn-one {
          margin-right: 0;
          margin-left: 15px;
        }
      }
    }
  }

</style>
