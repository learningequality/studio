<template>

  <div class="associate-layout">
    <!-- Prompt -->
    <div class="editor-section">
      <ValidationMessage v-if="promptHasError">
        {{ errorPromptRequired$() }}
      </ValidationMessage>
      <h4
        class="field-label"
        :style="{ color: $themePalette.grey.v_700 }"
      >
        {{ questionLabel$() }}
      </h4>
      <ClickableRegion
        :class="promptWrapperClass"
        :style="promptWrapperStyle"
        :suppressed="mode !== 'edit' || isPromptOpen"
        :aria-label="editQuestionLabel$()"
        @click="openPrompt"
      >
        <div
          class="item-card-text"
          :class="{ 'is-closed': !isPromptOpen }"
        >
          <TipTapEditor
            :value="state.prompt"
            :mode="isPromptOpen ? mode : 'view'"
            format="html"
            :minHeight="'80px'"
            :autofocus="isPromptOpen"
            :imageProcessor="EditorImageProcessor"
            :tabindex="-1"
            class="editor"
            @update="setPrompt"
            @minimize="closeOpenTarget"
            @blur="touch('prompt')"
          />
        </div>
      </ClickableRegion>
    </div>

    <!--
      Shuffled response pool — what the learner will actually see. Kept alive
      so that only a content change, not a trip through edit mode, reorders it.
    -->
    <KeepAlive>
      <ShuffledResponsePool
        v-if="mode === 'view'"
        :choices="poolChoices"
        :label="responsePoolLabel$()"
      />
    </KeepAlive>

    <!-- Correct pairs — editable in edit mode, read-only when revealing answers -->
    <div
      v-if="mode === 'edit' || showAnswers"
      class="editor-section"
      data-testid="pairsSection"
    >
      <ValidationMessage v-if="tooFewPairsError">
        {{ errorTooFewPairs$() }}
      </ValidationMessage>
      <ValidationMessage
        v-if="tooManyPairsWarning"
        key="too-many-pairs-warning"
        warning
      >
        {{ tooManyPairsWarning }}
      </ValidationMessage>

      <div class="section-headers">
        <h4
          class="section-label"
          :style="{ color: $themePalette.grey.v_700 }"
        >
          {{ pairsSectionLabel }}
        </h4>
        <div
          v-if="mode === 'edit'"
          class="section-sublabel"
          :style="{ color: $themeTokens.annotation }"
        >
          {{ correctPairsDescription$() }}
        </div>
      </div>

      <ol
        class="pairs-list"
        :aria-label="pairsSectionLabel"
      >
        <li
          v-for="(pair, index) in state.pairs"
          :key="index"
          class="pair-row"
          :class="{ 'is-stacked': isPairRowStacked(index), 'is-editable': mode === 'edit' }"
        >
          <div
            class="pair-number"
            :style="{ color: $themePalette.grey.v_700 }"
          >
            {{ pairNumberLabel$({ number: index + 1 }) }}
          </div>

          <div class="pair-cards">
            <template v-if="mode === 'edit'">
              <ClickableRegion
                v-for="(choice, position) in pair"
                :key="`${choice.id}-${position}`"
                class="pair-card"
                :class="{ 'is-clickable item-border': !isPairItemOpen(index, position) }"
                :style="pairItemStyles[index][position]"
                :suppressed="isPairItemOpen(index, position)"
                :aria-label="editPairItemLabel$({ number: index + 1, position: position + 1 })"
                @click="openPairItem(index, position)"
              >
                <div
                  class="item-card-text"
                  :class="{ 'is-closed': !isPairItemOpen(index, position) }"
                >
                  <TipTapEditor
                    :value="choice.content"
                    :mode="isPairItemOpen(index, position) ? 'edit' : 'view'"
                    format="html"
                    padding="small"
                    :minHeight="'48px'"
                    :autofocus="isPairItemOpen(index, position)"
                    :imageProcessor="EditorImageProcessor"
                    :tabindex="-1"
                    class="editor"
                    @update="html => setPairItemContent(index, position, html)"
                    @minimize="closeOpenTarget"
                    @blur="touch('answers', pairKeys[index], position)"
                  />
                </div>
              </ClickableRegion>
            </template>
            <template v-else>
              <div
                v-for="(choice, position) in pair"
                :key="`${choice.id}-${position}`"
                class="chip"
                :style="{ borderColor: $themeTokens.fineLine }"
              >
                <TipTapEditor
                  :value="choice.content"
                  mode="view"
                  format="html"
                  padding="none"
                  :imageProcessor="EditorImageProcessor"
                  :tabindex="-1"
                  class="editor"
                />
              </div>
            </template>
          </div>

          <div
            v-if="mode === 'edit'"
            class="pair-actions"
            @click.stop
          >
            <KIconButton
              ref="deletePairButtons"
              icon="close"
              size="small"
              :disabled="isOnlyPair"
              :ariaLabel="deletePairBtn$({ number: index + 1 })"
              :tooltip="deletePairBtn$({ number: index + 1 })"
              :color="isOnlyPair ? $themeTokens.textDisabled : $themePalette.grey.v_700"
              @click="onRemovePair(index)"
            />
          </div>

          <div
            v-if="pairErrorMessages[index].length"
            class="pair-messages"
          >
            <ValidationMessage
              v-for="message in pairErrorMessages[index]"
              :key="message"
            >
              {{ message }}
            </ValidationMessage>
          </div>
        </li>
      </ol>

      <!--
        The editor this opens mounts before the click finishes bubbling, and
        TipTap closes on any click outside itself — so the click stops here.
      -->
      <div
        v-if="mode === 'edit'"
        @click.stop
      >
        <AddListItemButton
          ref="addPairButton"
          :label="addPairBtn$()"
          @click="onAddPair"
        />
      </div>
    </div>

    <!-- Distractors -->
    <div
      v-if="mode === 'edit'"
      class="editor-section"
      data-testid="distractorsSection"
    >
      <ValidationMessage
        v-if="tooManyDistractorsWarning"
        warning
      >
        {{ tooManyDistractorsWarning }}
      </ValidationMessage>
      <div class="section-headers">
        <h4
          class="section-label"
          :style="{ color: $themePalette.grey.v_700 }"
        >
          {{ distractorsLabel$() }}
        </h4>
        <div
          class="section-sublabel"
          :style="{ color: $themeTokens.annotation }"
        >
          {{ distractorsDescription$() }}
        </div>
      </div>

      <EditableChipList
        ref="distractorList"
        addMode="button"
        :chips="state.distractors"
        :addLabel="addDistractorBtn$()"
        :listLabel="distractorsLabel$()"
        :chipLabel="distractorChipLabel"
        :deleteLabel="distractorDeleteLabel"
        :errorMessages="distractorErrorMessages"
        @open="onDistractorsOpen"
        @close="onDistractorsClose"
        @leave="touch('distractors')"
        @add-chip="onAddDistractor"
        @update-chip="setDistractorContent"
        @remove-chip="onRemoveDistractor"
      />
    </div>
  </div>

</template>


<script>

  import { computed, nextTick, ref, watch } from 'vue';
  import flatten from 'lodash/flatten';
  import useKResponsiveWindow from 'kolibri-design-system/lib/composables/useKResponsiveWindow';
  import { themeTokens } from 'kolibri-design-system/lib/styles/theme';
  import { qtiEditorStrings } from '../../qtiEditorStrings';
  import { RECOMMENDED_MAX_OPTIONS, ValidationError } from '../../constants';
  import { useAssociateInteraction } from '../../composables/useAssociateInteraction';
  import { useInteractionUpdates } from '../../composables/useInteractionUpdates';
  import { useErrorReveal } from '../../composables/useErrorReveal';
  import { defaultErrorSubject } from '../../utils/errorSubject';
  import ValidationMessage from '../../components/ValidationMessage/index.vue';
  import AddListItemButton from '../../components/AddListItemButton/index.vue';
  import ClickableRegion from '../../components/ClickableRegion/index.vue';
  import ShuffledResponsePool from '../../components/ShuffledResponsePool/index.vue';
  import EditableChipList from '../../components/EditableChipList/index.vue';
  import { resolveAssociateChoices } from './parse';
  import TipTapEditor from 'shared/views/TipTapEditor/TipTapEditor/TipTapEditor';
  import {
    hasRichTextContent,
    richTextComparisonKey,
  } from 'shared/views/TipTapEditor/TipTapEditor/utils/comparisonKey';
  import EditorImageProcessor from 'shared/views/TipTapEditor/TipTapEditor/services/imageService';

  /** Which card currently holds the open TipTap editor. */
  const OpenTarget = Object.freeze({
    PROMPT: 'prompt',
    PAIR: 'pair',
    DISTRACTORS: 'distractors',
  });

  export default {
    name: 'AssociateInteractionEditor',

    components: {
      TipTapEditor,
      ValidationMessage,
      AddListItemButton,
      ClickableRegion,
      ShuffledResponsePool,
      EditableChipList,
    },

    setup(props, { emit }) {
      const { windowIsLarge, windowIsSmall } = useKResponsiveWindow();
      const tokens = themeTokens();

      const {
        questionLabel$,
        editQuestionLabel$,
        errorPromptRequired$,
        correctPairsLabel$,
        correctPairsDescription$,
        correctAnswersLabel$,
        responsePoolLabel$,
        distractorsLabel$,
        distractorsDescription$,
        pairNumberLabel$,
        addPairBtn$,
        deletePairBtn$,
        addDistractorBtn$,
        deleteDistractorBtn$,
        editPairItemLabel$,
        editDistractorLabel$,
        errorTooFewPairs$,
        errorDuplicatePairContent$,
        errorRepeatedPair$,
        errorDuplicateDistractorContent$,
        errorEmptyChoiceContent$,
        warningTooManyPairs$,
        warningTooManyDistractors$,
      } = qtiEditorStrings;

      const questionTypeRef = computed(() => props.questionType);

      const {
        state,
        bodyXml,
        responseDeclarations,
        errors,
        addPair,
        removePair,
        setPair,
        addDistractor,
        removeDistractor,
        setDistractorContent,
        setPrompt,
        pairKeys,
      } = useAssociateInteraction(props.interaction, questionTypeRef);

      // Pairs and distractors read their faults from the state, through `isRevealed`.
      const { shownErrors, isRevealed, touch, markAdded } = useErrorReveal(errors, {
        subjectOf: defaultErrorSubject,
      });

      // At most one card holds an open TipTap editor at a time.
      const openTarget = ref(null);

      const addPairButton = ref(null);
      const deletePairButtons = ref([]);
      const distractorList = ref(null);

      const isPromptOpen = computed(
        () => props.mode === 'edit' && openTarget.value?.kind === OpenTarget.PROMPT,
      );

      function isPairRowOpen(index) {
        const target = openTarget.value;
        return props.mode === 'edit' && target?.kind === OpenTarget.PAIR && target.index === index;
      }

      function isPairItemOpen(index, position) {
        return isPairRowOpen(index) && openTarget.value.position === position;
      }

      // Two cards side by side leave an open editor too narrow to hold its
      // toolbar on anything but a large screen, so the row being edited stacks.
      // A small screen is too narrow for the pair even closed, so it stacks throughout.
      function isPairRowStacked(index) {
        return windowIsSmall.value || (!windowIsLarge.value && isPairRowOpen(index));
      }

      const isDistractorsOpen = () => openTarget.value?.kind === OpenTarget.DISTRACTORS;

      // The distractor list commits its own editor as it closes.
      function closeOpenTarget() {
        const wasDistractorsOpen = isDistractorsOpen();
        openTarget.value = null;
        if (wasDistractorsOpen) distractorList.value.close();
      }

      function onDistractorsOpen() {
        if (isDistractorsOpen()) return;
        closeOpenTarget();
        openTarget.value = { kind: OpenTarget.DISTRACTORS };
      }

      // Closing the list leaves every distractor: it names no chip, and ids may repeat.
      function onDistractorsClose() {
        if (isDistractorsOpen()) openTarget.value = null;
        touch('distractors');
      }

      function openPrompt() {
        if (props.mode !== 'edit') return;
        closeOpenTarget();
        openTarget.value = { kind: OpenTarget.PROMPT };
      }

      function openPairItem(index, position) {
        if (props.mode !== 'edit') return;
        closeOpenTarget();
        openTarget.value = { kind: OpenTarget.PAIR, index, position };
      }

      function setPairItemContent(index, position, html) {
        const pair = state.value.pairs[index].map((choice, i) =>
          i === position ? { ...choice, content: html } : choice,
        );
        setPair(index, pair);
      }

      function onAddPair() {
        addPair();
        markAdded('answers', pairKeys.value.at(-1));
        openPairItem(state.value.pairs.length - 1, 0);
      }

      // Open targets are held by index, so a deletion shifts the ones after it —
      // close the editor rather than let it land on a different item. The press
      // unmounts its own delete button, so focus moves to the pair taking its place.
      async function onRemovePair(index) {
        closeOpenTarget();
        removePair(index);
        await nextTick();
        if (isOnlyPair.value) {
          addPairButton.value.$el.focus();
        } else {
          deletePairButtons.value[Math.min(index, state.value.pairs.length - 1)].$el.focus();
        }
      }

      function onRemoveDistractor(index) {
        closeOpenTarget();
        removeDistractor(index);
      }

      const distractorChipLabel = number => editDistractorLabel$({ number });
      const distractorDeleteLabel = number => deleteDistractorBtn$({ number });

      const workingInteraction = computed(() => ({
        bodyXml: bodyXml.value,
        responseDeclarations: responseDeclarations.value,
      }));

      watch(
        () => props.mode,
        newMode => {
          // Leaving edit mode unmounts the distractor list, throwing a draft away
          // rather than committing it: the parent stops listening for updates, so
          // a commit would go unreported.
          if (newMode !== 'edit') {
            openTarget.value = null;
          }
        },
        { immediate: true },
      );

      useInteractionUpdates(
        workingInteraction,
        () => props.mode,
        newVal => emit('update:interaction', newVal),
      );

      // Errors are reported the same way, for the card to show that the question needs work.
      watch(errors, newVal => emit('update:errors', newVal), { immediate: true });

      const errorCodes = computed(() => shownErrors.value.map(e => e.code));

      const promptHasError = computed(() =>
        errorCodes.value.includes(ValidationError.PROMPT_REQUIRED),
      );

      const tooFewPairsError = computed(() =>
        errorCodes.value.includes(ValidationError.TOO_FEW_PAIRS),
      );

      const tooManyPairsText = warningTooManyPairs$({ count: RECOMMENDED_MAX_OPTIONS });
      const tooManyPairsWarning = computed(() =>
        props.mode === 'edit' && state.value.pairs.length > RECOMMENDED_MAX_OPTIONS
          ? tooManyPairsText
          : null,
      );

      const tooManyDistractorsText = warningTooManyDistractors$({ count: RECOMMENDED_MAX_OPTIONS });
      const tooManyDistractorsWarning = computed(() =>
        state.value.distractors.length > RECOMMENDED_MAX_OPTIONS ? tooManyDistractorsText : null,
      );

      // Blankness is re-derived from the content rather than read off the
      // EMPTY_CHOICE_CONTENT error's id, because an id may repeat across choices.
      function isBlank(choice) {
        return !hasRichTextContent(choice.content);
      }

      const duplicatedTexts = computed(
        () =>
          new Set(
            errors.value
              .filter(e => e.code === ValidationError.DUPLICATE_DISTRACTOR_CONTENT)
              .map(e => e.text),
          ),
      );

      function isDuplicated(choice) {
        return duplicatedTexts.value.has(richTextComparisonKey(choice.content));
      }

      const pairMessages = {
        [ValidationError.DUPLICATE_PAIR_CONTENT]: errorDuplicatePairContent$,
        [ValidationError.REPEATED_PAIR]: errorRepeatedPair$,
      };

      // A pair's own faults show once either of its items is left; an item's, once it is.
      const isPairRevealed = index => isRevealed('answers', pairKeys.value[index]);
      const isItemRevealed = (index, position) =>
        isRevealed('answers', pairKeys.value[index], position);

      const pairFaultMessages = computed(() =>
        state.value.pairs.map((_, index) =>
          isPairRevealed(index)
            ? errors.value
              .filter(e => pairMessages[e.code] && e.index === index)
              .map(e => pairMessages[e.code]())
            : [],
        ),
      );

      // Every fault that reddens a card in the row is also named under the row.
      const pairErrorMessages = computed(() =>
        state.value.pairs.map((pair, index) => {
          const messages = [...pairFaultMessages.value[index]];
          const shownItems = pair.filter((_, position) => isItemRevealed(index, position));
          if (shownItems.some(isBlank)) messages.push(errorEmptyChoiceContent$());
          if (shownItems.some(isDuplicated)) messages.push(errorDuplicateDistractorContent$());
          return messages;
        }),
      );

      const distractorErrorMessages = computed(() =>
        state.value.distractors.map(choice => {
          if (!isRevealed('distractors')) return null;
          if (isBlank(choice)) return errorEmptyChoiceContent$();
          if (isDuplicated(choice)) return errorDuplicateDistractorContent$();
          return null;
        }),
      );

      function choiceHasError(choice) {
        return isBlank(choice) || isDuplicated(choice);
      }

      function borderStyle(hasError) {
        return { borderColor: hasError ? tokens.error : tokens.fineLine };
      }

      // A pair member turns red for its own fault or for the pair's, so the two
      // items of an identical pair are both marked.
      function isPairItemMarked(index, position) {
        if (pairFaultMessages.value[index].length > 0) return true;
        if (!isItemRevealed(index, position)) return false;
        return choiceHasError(state.value.pairs[index][position]);
      }

      const pairItemStyles = computed(() =>
        state.value.pairs.map((pair, index) =>
          pair.map((_, position) =>
            isPairItemOpen(index, position) ? {} : borderStyle(isPairItemMarked(index, position)),
          ),
        ),
      );

      const promptWrapperClass = computed(() =>
        isPromptOpen.value
          ? 'prompt-wrapper'
          : ['item-border', { 'is-clickable': props.mode === 'edit' }],
      );

      const promptWrapperStyle = computed(() =>
        isPromptOpen.value ? {} : borderStyle(promptHasError.value),
      );

      const isOnlyPair = computed(() => state.value.pairs.length <= 1);

      const pairsSectionLabel = computed(() =>
        props.mode === 'edit' ? correctPairsLabel$() : correctAnswersLabel$(),
      );

      // Kolibri's pool shows each choice of the interaction once.
      const poolChoices = computed(() => {
        const { pairs, pool } = resolveAssociateChoices(state.value.pairs, state.value.distractors);
        // Blank pair members are left out: every blank choice keys the same, so
        // keeping them would mark an unwritten option in the pool as correct.
        const pairedKeys = new Set(
          flatten(pairs)
            .map(({ key }) => key)
            .filter(Boolean),
        );
        return pool.map(({ content, key }) => ({
          content,
          isCorrect: props.showAnswers && pairedKeys.has(key),
        }));
      });

      // A committed draft has been left, as an added choice is once left.
      function onAddDistractor(content) {
        addDistractor(content);
        touch('distractors');
      }

      return {
        // Public: opens the question for editing, which focuses it.
        // eslint-disable-next-line vue/no-unused-properties
        focus: openPrompt,
        EditorImageProcessor,
        addPairButton,
        deletePairButtons,
        distractorList,
        state,
        isPromptOpen,
        promptWrapperClass,
        promptWrapperStyle,
        openPrompt,
        closeOpenTarget,
        isPairItemOpen,
        isPairRowStacked,
        distractorChipLabel,
        distractorDeleteLabel,
        openPairItem,
        onDistractorsOpen,
        onDistractorsClose,
        setPairItemContent,
        onAddDistractor,
        setDistractorContent,
        setPrompt,
        onRemovePair,
        onRemoveDistractor,
        onAddPair,
        promptHasError,
        pairKeys,
        touch,
        tooFewPairsError,
        tooManyPairsWarning,
        tooManyDistractorsWarning,
        pairErrorMessages,
        distractorErrorMessages,
        pairItemStyles,
        isOnlyPair,
        pairsSectionLabel,
        poolChoices,
        questionLabel$,
        editQuestionLabel$,
        errorPromptRequired$,
        correctPairsDescription$,
        responsePoolLabel$,
        distractorsLabel$,
        distractorsDescription$,
        pairNumberLabel$,
        addPairBtn$,
        deletePairBtn$,
        addDistractorBtn$,
        editPairItemLabel$,
        errorTooFewPairs$,
      };
    },

    props: {
      interaction: {
        type: Object,
        required: true,
        validator: val => typeof val.bodyXml === 'string',
      },
      questionType: {
        type: String,
        default: null,
      },
      mode: {
        type: String,
        default: 'view',
        validator: val => ['view', 'edit'].includes(val),
      },
      /** Whether to display correct answers (used in view mode previews) */
      showAnswers: {
        type: Boolean,
        default: false,
      },
    },

    emits: ['update:interaction', 'update:errors'],
  };

</script>


<style lang="scss" scoped>

  .associate-layout {
    display: flex;
    flex-direction: column;
    gap: 20px;
  }

  .editor-section {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  /* A heading, so its own margins are set rather than inherited from the UA stylesheet */
  .field-label {
    margin: 0 0 8px;
    font-size: 14px;
    font-weight: 600;
  }

  .section-headers {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin-bottom: 4px;
  }

  .section-label {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
  }

  .section-sublabel {
    font-size: 12px;
    font-weight: 400;
  }

  .item-border {
    border: 1px solid;
    border-radius: 4px;
    transition: background-color 0.3s;

    &.is-clickable {
      cursor: pointer;

      &:hover {
        background-color: v-bind('$themeTokens.fineLine');
      }
    }
  }

  .item-card-text {
    padding: 8px 16px;

    &.is-closed {
      display: flex;
      flex-direction: column;
      justify-content: center;
      min-height: 52px;
      padding-top: 0;
      padding-bottom: 0;
    }
  }

  .prompt-wrapper {
    position: relative;
    padding: 4px 0;
  }

  .pairs-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 0;
    margin: 0;
    list-style: none;
  }

  .pair-row {
    display: grid;
    grid-template-areas:
      'label cards actions'
      'message message message';
    grid-template-columns: auto 1fr auto;

    // Column-only: the message row track exists even when empty, so a row gap
    // would pad every row without a message.
    column-gap: 8px;
    align-items: center;
    border-radius: 4px;

    &.is-editable {
      padding: 8px;
      background-color: v-bind('$themePalette.grey.v_50');
      border: 1px solid v-bind('$themeTokens.fineLine');
    }

    &.is-stacked {
      grid-template-areas:
        'label actions'
        'cards cards'
        'message message';
      grid-template-columns: 1fr auto;
    }
  }

  .pair-number {
    grid-area: label;
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
  }

  .pair-cards {
    display: flex;
    grid-area: cards;
    gap: 8px;
    align-items: stretch;
    min-width: 0;

    .is-stacked & {
      flex-direction: column;
      margin-top: 8px;

      // A view-mode chip is a pill sized by its content, so the column that
      // stacks it must not stretch it to the row's width.
      > .chip {
        align-self: flex-start;
      }
    }
  }

  // A pair card sits on the tinted row, so it carries the surface colour itself.
  // Its editor stretches with it: a card pulled taller by the one beside it
  // would otherwise show the editor's own bottom border above its own. As a
  // grid, the card stretches the slot wrapper inside it to its own height. Its
  // one track may shrink below a long formula, leaving the editor to clip it.
  .pair-card {
    display: grid;
    flex: 1;
    grid-template-columns: minmax(0, 1fr);
    min-width: 0;
    background-color: v-bind('$themeTokens.surface');

    .editor {
      flex: 1;
    }

    .item-card-text {
      display: flex;
      flex-direction: column;
      height: 100%;
      padding: 0;

      &.is-closed {
        min-height: 40px;
      }
    }
  }

  .pair-actions {
    display: flex;
    grid-area: actions;
    align-items: center;
  }

  .pair-messages {
    display: flex;
    flex-direction: column;
    grid-area: message;
    gap: 4px;
    margin-top: 8px;
  }

  // A chip is a compact pill, so its editor has no padding of its own.
  .chip {
    display: flex;
    gap: 8px;
    align-items: center;
    min-width: 0;
    max-width: 100%;
    padding: 4px 12px;
    background-color: v-bind('$themeTokens.surface');
    border: 1px solid;
    border-radius: 8px;
  }

  .editor {
    width: 100%;
  }

</style>
