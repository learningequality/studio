<template>

  <StudioImmersiveModal
    :key="organizationId || 'new'"
    v-model="dialog"
  >
    <template #header>
      <span class="notranslate">
        {{
          isNew
            ? organizationStrings.newOrganizationTitle$()
            : organization
              ? organization.name
              : ''
        }}
      </span>
    </template>

    <nav
      v-if="!isNew"
      class="tabs-nav"
    >
      <KTabsList
        tabsId="organization-edit-tabs"
        :tabs="tabs"
        :activeTabId="tab"
        :ariaLabel="organizationStrings.tabsLabel$()"
      />
    </nav>

    <div class="content">
      <OrganizationDetailsTab
        v-if="isNew"
        :loading="loading"
        :isNew="true"
        :save="create"
        :isAdmin="true"
        @created="onCreated"
      />
      <KTabsPanel
        v-else
        tabsId="organization-edit-tabs"
        :activeTabId="tab"
      >
        <OrganizationDetailsTab
          v-if="tab === tabIds.DETAILS"
          :organization="organization"
          :loading="loading"
          :isNew="false"
          :save="update"
          :isAdmin="isAdmin"
        />
        <OrganizationChannelsTab
          v-else-if="tab === tabIds.CHANNELS"
          :organizationId="organizationId"
        />
        <OrganizationSharingTab
          v-else-if="!loading"
          :organizationId="organizationId"
          :isAdmin="isAdmin"
          @ownRoleChanged="refresh"
          @ownMembershipClosed="dialog = false"
        />
      </KTabsPanel>
    </div>
  </StudioImmersiveModal>

</template>


<script>

  import { RouteNames, OrganizationEditTabs, OrganizationRoles } from '../../constants';
  import { useOrganization } from '../../composables/useOrganization';
  import OrganizationChannelsTab from './OrganizationChannelsTab.vue';
  import OrganizationDetailsTab from './OrganizationDetailsTab.vue';
  import OrganizationSharingTab from './OrganizationSharingTab.vue';
  import { organizationStrings } from 'shared/strings/organizationStrings';
  import { routerMixin } from 'shared/mixins';
  import StudioImmersiveModal from 'shared/views/StudioImmersiveModal';

  export default {
    name: 'OrganizationEditPage',
    components: {
      StudioImmersiveModal,
      OrganizationDetailsTab,
      OrganizationChannelsTab,
      OrganizationSharingTab,
    },
    mixins: [routerMixin],
    setup(props) {
      const { loading, organization, update, create, refresh } = useOrganization(
        () => props.organizationId,
      );

      return {
        loading,
        organization,
        update,
        create,
        refresh,
        tabIds: OrganizationEditTabs,
        organizationStrings,
      };
    },
    props: {
      organizationId: {
        type: String,
        default: '',
      },
      tab: {
        type: String,
        default: OrganizationEditTabs.DETAILS,
      },
    },
    data() {
      return {
        dialog: true,
      };
    },
    computed: {
      isNew() {
        return !this.organizationId;
      },
      isAdmin() {
        if (this.isNew) {
          return true;
        }
        return Boolean(this.organization && this.organization.role === OrganizationRoles.ADMIN);
      },
      tabs() {
        return [
          {
            id: OrganizationEditTabs.DETAILS,
            label: organizationStrings.detailsTab$(),
            to: this.tabLink(OrganizationEditTabs.DETAILS),
          },
          {
            id: OrganizationEditTabs.CHANNELS,
            label: organizationStrings.channelsTab$(),
            to: this.tabLink(OrganizationEditTabs.CHANNELS),
          },
          {
            id: OrganizationEditTabs.SHARING,
            label: organizationStrings.sharingTab$(),
            to: this.tabLink(OrganizationEditTabs.SHARING),
          },
        ];
      },
      backLink() {
        return {
          name: this.$route.query.last || RouteNames.MY_ORGANIZATIONS,
          query: {
            ...this.$route.query,
            last: undefined,
          },
        };
      },
    },
    watch: {
      tab() {
        this.updateTitle();
      },
      organization() {
        this.updateTitle();
      },
      isNew(isNew) {
        if (!isNew) {
          this.updateTitle();
        }
      },
      dialog(newValue) {
        if (!newValue) {
          this.$router.push(this.backLink).catch(() => {});
        }
      },
    },
    mounted() {
      this.updateTitle();
    },
    methods: {
      tabLink(tab) {
        return {
          name: RouteNames.ORGANIZATION_EDIT,
          params: { organizationId: this.organizationId, tab },
        };
      },
      onCreated(organizationId) {
        this.$router.replace({
          name: RouteNames.ORGANIZATION_EDIT,
          params: { organizationId, tab: OrganizationEditTabs.DETAILS },
          query: this.$route.query,
        });
      },
      updateTitle() {
        if (this.isNew) {
          this.updateTabTitle(organizationStrings.newOrganizationTitle$());
          return;
        }
        const orgName = this.organization ? this.organization.name : '';
        const tabLabel = (this.tabs.find(tab => tab.id === this.tab) || this.tabs[0]).label;
        this.updateTabTitle(orgName ? `${tabLabel} - ${orgName}` : tabLabel);
      },
    },
  };

</script>


<style lang="scss" scoped>

  .tabs-nav {
    padding: 8px 24px 0;
  }

  .content {
    max-width: 1000px;
    padding: 24px;
    margin: 0 auto;
  }

</style>
