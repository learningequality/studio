<template>

  <section ref="tableRoot">
    <h1
      ref="heading"
      tabindex="-1"
    >
      {{
        loading || error
          ? strings.contestedMigrationsTitle$()
          : strings.contestedMigrationsCount$({ count: migrations.length })
      }}
    </h1>
    <p
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {{ confirmation }}
    </p>
    <KCircularLoader v-if="loading" />
    <p
      v-else-if="error"
      role="alert"
    >
      {{ strings.migrationsLoadError$() }}
      <KButton
        :text="retry$()"
        @click="load"
      />
    </p>
    <p v-else-if="!migrations.length">{{ strings.noContestedMigrations$() }}</p>
    <KTable
      v-else
      :caption="strings.contestedMigrationsTitle$()"
      :headers="headers"
      :rows="rows"
    >
      <template #cell="{ content, colIndex }">
        <KRouterLink
          v-if="colIndex === 0"
          class="notranslate"
          :text="content.name"
          :to="{ name: channelRoute, params: { channelId: content.id } }"
        />
        <KButton
          v-else-if="colIndex === 3"
          :text="optionsLabel$()"
          :data-migration-id="content"
          hasDropdown
          :disabled="Boolean(resolving)"
          @keydown.enter.native.stop
        >
          <template #menu>
            <KDropdownMenu
              :options="actions"
              @select="option => resolve(content, option.value)"
            />
          </template>
        </KButton>
        <span
          v-else
          class="notranslate"
          dir="auto"
        >{{ content }}</span>
      </template>
    </KTable>
  </section>

</template>


<script>

  import { computed, nextTick, onMounted, ref } from 'vue';
  import { RouteNames } from '../../constants';
  import { Invitation } from 'shared/data/resources';
  import { organizationsStrings as strings } from 'shared/strings/organizationsStrings';
  import { communityChannelsStrings } from 'shared/strings/communityChannelsStrings';
  import { commonStrings } from 'shared/strings/commonStrings';

  export default {
    name: 'MigrationTable',
    setup() {
      const tableRoot = ref(null);
      const heading = ref(null);
      const confirmation = ref('');
      const migrations = ref([]);
      const loading = ref(true);
      const error = ref(false);
      const resolving = ref(null);
      const headers = computed(() =>
        [
          ['channel', strings.channelHeader$],
          ['organization', strings.organizationHeader$],
          ['user', strings.requestorHeader$],
          ['options', commonStrings.optionsLabel$],
        ].map(([columnId, label]) => ({ label: label(), columnId, dataType: 'string' })),
      );
      const rows = computed(() =>
        migrations.value.map(item => [
          { id: item.channel, name: item.channel_name },
          item.organization_name,
          item.sender_email,
          item.id,
        ]),
      );
      const actions = computed(() => [
        { label: strings.acceptAction$(), value: 'accept' },
        { label: strings.declineAction$(), value: 'decline' },
      ]);
      async function load() {
        loading.value = true;
        error.value = false;
        try {
          const data = await Invitation.fetchCollection({ migration: true });
          migrations.value = Array.isArray(data) ? data : data.results;
        } catch (e) {
          error.value = true;
        } finally {
          loading.value = false;
        }
      }
      async function resolve(id, action) {
        if (resolving.value) return;
        const index = migrations.value.findIndex(item => item.id === id);
        const migration = migrations.value[index];
        if (!migration) return;
        confirmation.value = '';
        resolving.value = id;
        error.value = false;
        try {
          await Invitation[action](id);
          migrations.value = migrations.value.filter(item => item.id !== id);
          confirmation.value =
            action === 'accept'
              ? strings.migrationAccepted$({ channel: migration.channel_name })
              : strings.migrationDeclined$({ channel: migration.channel_name });
        } catch (e) {
          error.value = true;
        } finally {
          resolving.value = null;
          await nextTick();
          const buttons = tableRoot.value?.querySelectorAll('[data-migration-id]');
          const target = buttons?.[Math.min(index, buttons.length - 1)] || heading.value;
          target?.focus();
        }
      }
      onMounted(load);
      return {
        tableRoot,
        heading,
        confirmation,
        strings,
        retry$: communityChannelsStrings.retry$,
        optionsLabel$: commonStrings.optionsLabel$,
        channelRoute: RouteNames.CHANNEL,
        migrations,
        loading,
        error,
        resolving,
        headers,
        rows,
        actions,
        load,
        resolve,
      };
    },
  };

</script>
