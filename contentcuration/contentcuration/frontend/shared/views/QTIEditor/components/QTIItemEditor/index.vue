<template>

  <!--
    a11y: The whole closed card opens on click, as a shortcut for pointer users only. It is
    deliberately not a ClickableRegion: keyboard and screen reader users already have the
    Edit button in the card's toolbar, which does the same thing, so a second focusable
    control covering the card would just add a redundant tab stop and announcement.
  -->
  <KPageContainer
    ref="card"
    tabindex="-1"
    supports-modality="keyboard"
    role="group"
    :aria-labelledby="headingId"
    noPadding
    :topMargin="0"
    class="item question-card"
    :class="[
      { 'is-clickable': canOpen },
      $computedClass({ ':focus': { ...$coreOutline, outlineOffset: 0 } }),
    ]"
    @click.native="onCardClick"
  >
    <div
      class="question-card-header"
      :style="{ borderBottom: mode === 'edit' ? `1px solid ${$themeTokens.fineLine}` : 'none' }"
    >
      <h3
        :id="headingId"
        class="question-card-title"
        :style="{ color: $themePalette.grey.v_800 }"
      >
        <template v-if="mode === 'edit'">
          {{ questionNumberLabel }}
        </template>
        <template v-else>
          {{ questionNumberAndTypeLabel }}
        </template>
      </h3>

      <div class="question-card-actions toolbar">
        <span
          v-if="isIncomplete"
          class="incomplete-indicator"
          :style="{ color: $themeTokens.error }"
          data-testid="incompleteIndicator"
        >
          <KIcon
            icon="error"
            :color="$themeTokens.error"
          />
          <span>{{ incompleteItemIndicatorLabel$() }}</span>
        </span>
        <!-- .stop: the toolbar actions handle their own clicks, which must not open the card -->
        <div @click.stop>
          <slot
            name="toolbarActions"
            :canOpen="canOpen"
          ></slot>
        </div>
      </div>
    </div>

    <div class="question-card-body">
      <p
        v-if="isUnsupported"
        :style="{ color: $themeTokens.annotation, margin: 0, fontStyle: 'italic' }"
        data-testid="unsupportedMessage"
      >
        {{ unsupportedMessage }}
      </p>
      <InteractionSection
        v-else-if="interactions.length > 0"
        ref="interactionSection"
        :key="revision"
        :interaction="currentInteraction"
        :mode="mode"
        :showAnswers="showAnswers"
        :allowFreeResponse="allowFreeResponse"
        :language="language"
        @update:questionType="type => (currentQuestionType = type)"
        @update:interaction="onUpdateInteraction"
        @update:errors="onUpdateErrors"
      />
      <p
        v-else
        :style="{ color: $themeTokens.annotation, margin: 0, fontStyle: 'italic' }"
      >
        {{ questionContentPlaceholder$() }}
      </p>

      <!-- .stop: expanding or collapsing the hints must not open the card -->
      <HintsSection
        v-if="showHints"
        :hints="mode === 'edit' ? hints : savedHints"
        :mode="mode"
        @update:hints="onUpdateHints"
        @click.native.stop
      />
    </div>

    <div
      v-if="mode === 'edit'"
      class="question-card-footer"
    >
      <!--
        .stop: closing re-renders the card closed, and removes this footer, before the click
        finishes bubbling, so it would reach the card as a click on a closed card and reopen
        it. It has to stop here, in the button's own listener: one on the footer is detached
        by that re-render before the click gets to it.
      -->
      <KButton
        :text="closeBtnLabel$()"
        class="close-item-btn"
        @click.stop="$emit('close')"
      />
    </div>
  </KPageContainer>

</template>


<script>

  import { computed, nextTick, onMounted, provide, ref, shallowRef, watch } from 'vue';
  import { v4 as uuidv4 } from 'uuid';
  import { qtiEditorStrings } from '../../qtiEditorStrings';
  import { AssessmentItemTypes, QuestionType } from '../../constants';
  import useQtiItem from '../../composables/useQtiItem';
  import {
    isDisplayableItem,
    isEditableItem,
    validateItemShape,
    validateQtiItem,
  } from '../../validateItem';
  import InteractionSection from '../InteractionSection/index.vue';
  import { hintHasContent } from '../../serialization/hints';
  import HintsSection from '../HintsSection/index.vue';

  export default {
    name: 'QTIItemEditor',

    components: { InteractionSection, HintsSection },

    setup(props, { emit, listeners }) {
      const headingId = `question-heading-${uuidv4()}`;
      provide('tipTapRequireDocumentChange', true);
      const {
        questionNumberLabel$,
        questionNumberAndTypeLabel$,
        closeBtnLabel$,
        questionContentPlaceholder$,
        unknownTypeLabel$,
        incompleteItemIndicatorLabel$,
        unsupportedItemMessage$,
        deleteUnsupportedItemMessage$,
      } = qtiEditorStrings;

      /**
       * Track the current bodyXml and responseDeclarations for the interaction.
       * Initialised after parsing; updated atomically when the editor emits
       * update:interaction. Declared before useQtiItem so they can be passed in
       * and observed by the rawData computed inside the composable.
       */
      const currentBodyXml = ref('');
      const currentResponseDeclarations = ref([]);

      // Parse the item XML. rawData is a computed inside useQtiItem that
      // re-assembles the full XML whenever identifier/title/language or the
      // editor refs change — no need to duplicate assembleItemXml here.
      const {
        interactions,
        itemBodyXml,
        hints,
        parseError,
        rawData,
        load: parse,
      } = useQtiItem(null, {
        bodyXml: currentBodyXml,
        responseDeclarations: currentResponseDeclarations,
      });

      const loaded = shallowRef({});
      const revision = ref(0);
      /**
       * Tracks the current question type (a QuestionType value).
       * Initialized to null — populated via the update:questionType event
       * emitted by InteractionSection once the XML is parsed.
       */
      const currentQuestionType = ref(null);
      /** Errors the interaction editor reports about the state it holds. */
      const errors = ref([]);
      /**
       * Whether this question offers hints at all, which is settled by what the item arrived
       * with: only a question that already has them shows the section (product decision).
       *
       * Read from the loaded item rather than from the live list, so removing the last
       * hint does not take the section away while the author is still working in it.
       */
      const hadHints = ref(false);
      /**
       * Whether the change the watcher below is about to report came from an edit in this
       * card. Recorded as the change happens rather than read from `mode` when the watcher
       * flushes: closing the card sets the parent's active item to none, and that re-render
       * lands first, so a change made just before the close would look like it came from a
       * card nobody was editing.
       */
      let editedHere = false;
      const lastReportedXml = ref(null);
      let lastLocalSave;

      function load() {
        const { raw_data, type } = props.item;
        const previousType = loaded.value.type;
        loaded.value = { raw_data, type };
        parse(raw_data);
        hadHints.value =
          lastLocalSave && lastLocalSave.xml === raw_data
            ? lastLocalSave.hadHints
            : hints.value.length > 0;
        /*
         * Seed the editor refs from the parsed item's first block, which for an inline
         * passage holds every declaration.
         */
        const [first] = interactions.value;
        const bodyXml = first?.bodyXml ?? '';
        const declarations = first?.responseDeclarations ?? [];
        if (
          previousType !== type ||
          bodyXml !== currentBodyXml.value ||
          JSON.stringify(declarations) !== JSON.stringify(currentResponseDeclarations.value)
        ) {
          currentBodyXml.value = bodyXml;
          currentResponseDeclarations.value = declarations;
          currentQuestionType.value = null;
          errors.value = [];
          revision.value += 1;
        }
        if (isUnsupported.value) currentQuestionType.value = null;
        editedHere = false;
        lastReportedXml.value = null;
      }
      const isQti = computed(() => loaded.value.type === AssessmentItemTypes.QTI);

      /**
       * Whether the item's XML is readable, and either blank or one this card can edit
       * faithfully. A card that can't be opened only has to display it in full.
       */
      const isSupportedItemXml = listeners.open ? isEditableItem : isDisplayableItem;
      const isSupportedQti = computed(
        () =>
          !parseError.value &&
          (!loaded.value.raw_data ||
            isSupportedItemXml(
              { interactions: interactions.value, itemBodyXml: itemBodyXml.value },
              loaded.value.raw_data,
            )),
      );

      /**
       * Items authored outside this editor (e.g. Perseus questions) and QTI it cannot edit
       * faithfully are shown as read-only cards.
       */
      const isUnsupported = computed(() => !isQti.value || !isSupportedQti.value);
      load();

      const currentInteraction = computed(() => ({
        bodyXml: currentBodyXml.value,
        responseDeclarations: currentResponseDeclarations.value,
      }));

      const questionNumberLabel = computed(() =>
        questionNumberLabel$({
          number: props.index + 1,
          total: props.total,
        }),
      );

      const interactionTypeLabel = computed(() => {
        const type = currentQuestionType.value;
        if (!type) return unknownTypeLabel$();
        const QUESTION_TYPE_LABELS = {
          [QuestionType.SINGLE_SELECT]: qtiEditorStrings.singleSelectLabel$,
          [QuestionType.MULTI_SELECT]: qtiEditorStrings.multiSelectLabel$,
          [QuestionType.NUMERIC]: qtiEditorStrings.numericLabel$,
          [QuestionType.TEXT_ENTRY]: qtiEditorStrings.textEntryLabel$,
          [QuestionType.FREE_RESPONSE]: qtiEditorStrings.freeResponseLabel$,
          [QuestionType.ORDERING]: qtiEditorStrings.orderingLabel$,
          [QuestionType.ASSOCIATE]: qtiEditorStrings.associateLabel$,
          [QuestionType.MATCH]: qtiEditorStrings.matchLabel$,
          [QuestionType.INLINE_CHOICE]: qtiEditorStrings.inlineChoiceLabel$,
          [QuestionType.GAP_MATCH]: qtiEditorStrings.gapMatchLabel$,
        };
        return (QUESTION_TYPE_LABELS[type] ?? unknownTypeLabel$)();
      });

      const questionNumberAndTypeLabel = computed(() =>
        questionNumberAndTypeLabel$({
          number: props.index + 1,
          total: props.total,
          type: interactionTypeLabel.value,
        }),
      );

      function reportEdit() {
        if (!editedHere) return false;
        editedHere = false;
        const newVal = rawData.value;
        if (newVal === lastReportedXml.value) return false;
        lastReportedXml.value = newVal;
        lastLocalSave = { xml: newVal, hadHints: hadHints.value };
        if (process.env.NODE_ENV === 'development') {
          // debug to help devs understand what the editor is sending to the parent
          // eslint-disable-next-line no-console
          console.debug('[QTIItemEditor] assembled XML:\n', newVal);
        }
        emit('update:rawData', newVal);
        return true;
      }
      watch([() => props.item.raw_data, () => props.item.type, () => props.mode], () => {
        if (props.mode === 'edit') return;
        const reported = reportEdit();
        if (reported) return;
        const held = lastReportedXml.value ?? loaded.value.raw_data;
        if (props.item.raw_data === held && props.item.type === loaded.value.type) return;
        const element = card.value?.$el;
        const focused = document.activeElement;
        load();
        if (element?.contains(focused)) {
          nextTick(() => {
            if (
              (!focused.isConnected || focused.disabled) &&
              (document.activeElement === document.body || document.activeElement === focused)
            ) {
              element.focus();
            }
          });
        }
      });

      // Watch the inputs, not rawData: watching the computed would assemble it for every card
      // on screen, logging assembly warnings for items nobody is saving.
      // Emit only when the assembled XML actually changes after initial mount.
      watch([currentBodyXml, currentResponseDeclarations, hints], reportEdit);

      function onUpdateInteraction({ bodyXml, responseDeclarations }) {
        editedHere = props.mode === 'edit';
        currentBodyXml.value = bodyXml;
        currentResponseDeclarations.value = responseDeclarations;
      }

      const savedHints = computed(() =>
        lastReportedXml.value === null ? hints.value : hints.value.filter(hintHasContent),
      );

      const showHints = computed(() =>
        props.mode === 'edit'
          ? hadHints.value && !isUnsupported.value
          : props.showAnswers && savedHints.value.length > 0,
      );

      function onUpdateHints(newHints) {
        editedHere = props.mode === 'edit';
        hints.value = newHints;
      }

      /**
       * Whether this card can be opened for editing, by a click on the card or by its toolbar's
       * Edit action. Only the card knows whether its XML could be read, and a consumer that
       * does not listen for `open` gets no affordance.
       */
      const canOpen = computed(
        () => props.mode === 'view' && !isUnsupported.value && Boolean(listeners.open),
      );

      function onCardClick(event) {
        if (!canOpen.value) return;
        // The click would otherwise carry on to the rich text editor's click-outside handler
        // on `document`, which minimizes the question this just opened.
        event.stopPropagation();
        emit('open');
      }

      const card = ref(null);
      const interactionSection = ref(null);

      /**
       * Brings an opened card to the author: scrolled to its start, with its question open and
       * focused. Only a card opening does this; the editor itself takes no focus, so one
       * remounted for a new question type leaves focus where the author is.
       */
      async function startEditing() {
        await interactionSection.value?.focus();
        // Once the opened question has rendered, as it makes the card taller.
        await nextTick();
        card.value?.$el.scrollIntoView({ block: 'start' });
      }

      onMounted(() => {
        if (props.mode === 'edit') startEditing();
      });

      watch(
        () => props.mode,
        mode => {
          if (mode === 'edit') startEditing();
        },
        // After the re-render, so the card's position is where it has settled.
        { flush: 'post' },
      );

      function onUpdateErrors(newErrors) {
        errors.value = newErrors;
      }

      const storedErrors = computed(() =>
        isQti.value
          ? validateQtiItem(props.item.raw_data, { allowFreeResponse: props.allowFreeResponse })
          : [],
      );

      /**
       * Unreadable or empty QTI can't be fixed here and blocks publishing; other unsupported
       * items are publishable.
       */
      const isUnfixable = computed(() => isUnsupported.value && storedErrors.value.length > 0);

      const unsupportedMessage = computed(() =>
        isUnfixable.value && props.canDelete
          ? deleteUnsupportedItemMessage$()
          : unsupportedItemMessage$(),
      );

      /**
       * Whether the question is missing something an author still has to supply.
       */
      const isIncomplete = computed(() => {
        if (isUnsupported.value) {
          return isUnfixable.value;
        }
        const itemErrors = validateItemShape({
          interactions: interactions.value,
          questionTypes: [currentQuestionType.value],
          allowFreeResponse: props.allowFreeResponse,
        });
        // Publishing reads the stored XML. Skipped while open: each edit is stored as the
        // editor validates it.
        return (
          itemErrors.length > 0 ||
          errors.value.length > 0 ||
          (props.mode !== 'edit' && storedErrors.value.length > 0)
        );
      });

      return {
        headingId,
        card,
        revision,
        interactionSection,
        currentQuestionType,
        interactions,
        currentInteraction,
        isUnsupported,
        unsupportedMessage,
        isIncomplete,
        canOpen,
        onCardClick,
        questionNumberLabel,
        questionNumberAndTypeLabel,
        closeBtnLabel$,
        questionContentPlaceholder$,
        incompleteItemIndicatorLabel$,
        onUpdateInteraction,
        onUpdateErrors,
        hints,
        savedHints,
        showHints,
        onUpdateHints,
      };
    },

    props: {
      /**
       * Assessment item: { assessment_id, type, raw_data }
       * raw_data is the full QTI XML string; absent on blank newly-created items.
       */
      item: {
        type: Object,
        required: true,
      },
      /** 0-based position in the list */
      index: {
        type: Number,
        required: true,
      },
      /** Total items in the list */
      total: {
        type: Number,
        required: true,
      },
      /** Whether this card is currently in view or edit mode */
      mode: {
        type: String,
        default: 'view',
        validator: val => ['view', 'edit'].includes(val),
      },
      /** Whether to show answer previews for closed items */
      showAnswers: {
        type: Boolean,
        default: false,
      },
      /**
       * Whether a question with no correct answer counts as complete. Only a survey
       * accepts those, so a consumer that scores its questions passes false.
       */
      allowFreeResponse: {
        type: Boolean,
        default: true,
      },
      /** Whether the toolbar actions offer Delete, so an unfixable question can point to it */
      canDelete: {
        type: Boolean,
        default: false,
      },
      /**
       * The exercise's language, which numeric answers are read and shown in. Empty means
       * they are read and shown as stored.
       */
      language: {
        type: String,
        default: '',
      },
    },

    emits: ['open', 'close', 'update:rawData'],
  };

</script>


<style lang="scss" scoped>

  @import '~kolibri-design-system/lib/styles/definitions';

  .question-card {
    --question-card-horizontal-padding: 20px;

    padding: 0;
    // Room for the tab bar above, so an opened card is not scrolled in under it.
    scroll-margin-top: 64px;

    &.is-clickable {
      cursor: pointer;
      transition: box-shadow $core-time ease;

      &:hover {
        @extend %dropshadow-6dp;
      }
    }
  }

  .question-card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px var(--question-card-horizontal-padding);
  }

  .question-card-title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }

  .question-card-actions {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .incomplete-indicator {
    display: flex;
    gap: 4px;
    align-items: center;
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
  }

  .question-card-body {
    display: flex;
    flex-direction: column;
    gap: 16px;
    min-width: 0;
    padding: 10px var(--question-card-horizontal-padding) 16px;
  }

  .question-card-footer {
    display: flex;
    justify-content: flex-end;
    padding: 0 var(--question-card-horizontal-padding) 16px;
  }

</style>
