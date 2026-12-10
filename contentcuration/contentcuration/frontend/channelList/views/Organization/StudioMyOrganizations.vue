<template>

  <div class="organizations-page">
    <StudioRaisedBox
      v-if="invitations.length"
      class="invitations"
    >
      <template #header>
        {{ organizationsStrings.invitations$({ count: invitations.length }) }}
      </template>
      <template #main>
        <ul>
          <OrganizationInvitation
            v-for="invitation in invitations"
            :key="invitation.id"
            :invitation="invitation"
            @accept="acceptInvitation(invitation.id)"
            @decline="declineInvitation(invitation.id)"
          />
        </ul>
      </template>
    </StudioRaisedBox>

    <KPageContainer class="page-container">
      <div
        class="header"
        :class="{ 'larger-window': !windowIsSmall }"
      >
        <h1>{{ organizationsStrings.title$() }}</h1>
        <KButton
          appearance="raised-button"
          primary
          class="new-organization-button"
          :text="organizationsStrings.newOrganization$()"
          @click="newOrganization"
        />
      </div>

      <div
        v-if="show('loader', organizationsLoading, 500)"
        class="loader"
      >
        <KCircularLoader />
      </div>

      <p
        v-else-if="!organizations.length"
        class="no-organizations"
      >
        {{ organizationsStrings.noOrganizationsFound$() }}
      </p>

      <KCardGrid
        v-else
        layout="1-1-1"
        class="cards"
      >
        <OrganizationCard
          v-for="organization in organizations"
          :key="organization.id"
          :headingLevel="2"
          :organization="organization"
          @click="openOrganization(organization.id)"
        />
      </KCardGrid>
    </KPageContainer>
  </div>

</template>


<script>

  import useKShow from 'kolibri-design-system/lib/composables/useKShow';
  import useKResponsiveWindow from 'kolibri-design-system/lib/composables/useKResponsiveWindow';
  import useKSnackbar from 'kolibri-design-system/lib/composables/useKSnackbar';
  import { RouteNames, OrganizationEditTabs } from '../../constants';
  import { useOrganizationList } from '../../composables/useOrganizationList';
  import { useOrganizationInvitations } from '../../composables/useOrganizationInvitations';
  import { getApiErrorMessage } from '../../utils';
  import OrganizationCard from './OrganizationCard.vue';
  import OrganizationInvitation from './OrganizationInvitation.vue';
  import { organizationsStrings } from 'shared/strings/organizationsStrings';
  import StudioRaisedBox from 'shared/views/StudioRaisedBox';

  export default {
    name: 'StudioMyOrganizations',
    components: {
      OrganizationCard,
      OrganizationInvitation,
      StudioRaisedBox,
    },
    setup() {
      const { show } = useKShow();
      const { windowIsSmall } = useKResponsiveWindow();
      const {
        loading: organizationsLoading,
        organizations,
        refresh: refreshOrganizations,
      } = useOrganizationList();
      const { invitations, accept, decline } = useOrganizationInvitations();
      const { createSnackbar } = useKSnackbar();

      return {
        show,
        windowIsSmall,
        organizationsLoading,
        organizations,
        refreshOrganizations,
        invitations,
        accept,
        decline,
        createSnackbar,
        organizationsStrings,
      };
    },
    methods: {
      newOrganization() {
        this.$router.push({ name: RouteNames.NEW_ORGANIZATION });
      },
      openOrganization(organizationId) {
        this.$router.push({
          name: RouteNames.ORGANIZATION_EDIT,
          params: { organizationId, tab: OrganizationEditTabs.DETAILS },
          query: { last: RouteNames.MY_ORGANIZATIONS },
        });
      },
      acceptInvitation(invitationId) {
        this.accept(invitationId)
          .then(() => this.refreshOrganizations())
          .catch(error => {
            this.createSnackbar({
              text: getApiErrorMessage(error, organizationsStrings.invitationActionError$()),
              announce: true,
            });
          });
      },
      declineInvitation(invitationId) {
        this.decline(invitationId).catch(error => {
          this.createSnackbar({
            text: getApiErrorMessage(error, organizationsStrings.invitationActionError$()),
            announce: true,
          });
        });
      },
    },
  };

</script>


<style lang="scss" scoped>

  .organizations-page {
    padding-bottom: 24px;
    margin: auto;
  }

  .invitations {
    max-width: 900px;
    margin: 24px auto;
  }

  .page-container {
    width: 100%;
    max-width: 1440px;
    margin: 0 auto;
  }

  .header {
    display: flex;
    flex-direction: column;
    margin-top: 16px;

    .new-organization-button {
      align-self: flex-start;
      margin-top: 16px;
    }
  }

  .header.larger-window {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;

    .new-organization-button {
      margin-top: 0;
    }
  }

  .no-organizations,
  .loader {
    max-width: 800px;
    margin: 84px auto;
    font-size: 24px;
    text-align: center;
  }

  .cards {
    margin-top: 16px;
  }

</style>
