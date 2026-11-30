<template>

  <div class="choice-editor">
    <Teleport
      v-if="mode === 'edit' && teleportTargetId"
      :to="`#${teleportTargetId}`"
    >
      <AnswerSettings
        :questionType="questionType"
        :shuffle="state.shuffle"
        :showAnswerCount="state.showAnswerCount"
        @update:shuffle="setShuffle"
        @update:showAnswerCount="setShowAnswerCount"
      />
    </Teleport>

    <!-- Prompt -->
    <div class="choice-editor__section">
      <ValidationMessage v-if="questionHasError">
        {{ errorPromptRequired$() }}
      </ValidationMessage>
      <h4
        class="field-label"
        :style="{ color: $themePalette.grey.v_700 }"
      >
        {{ questionLabel$() }}
      </h4>

      <!-- Prompt -->
      <ClickableRegion
        :class="getPromptWrapperClass()"
        :style="promptWrapperStyle"
        :suppressed="mode !== 'edit' || isQuestionOpen"
        :aria-label="editQuestionLabel$()"
        @click="handlePromptClick"
      >
        <div class="choice-card-text is-closed">
          <div class="choice-layout">
            <div class="choice-content">
              <TipTapEditor
                :value="state.prompt"
                :mode="isQuestionOpen ? mode : 'view'"
                format="html"
                :minHeight="'80px'"
                :autofocus="mode === 'edit' && isQuestionOpen"
                :imageProcessor="EditorImageProcessor"
                :tabindex="-1"
                class="editor"
                @update="setPrompt"
                @minimize="closeQuestion"
                @blur="touch('prompt')"
              />
            </div>
          </div>
        </div>
      </ClickableRegion>
    </div>

    <!-- Choice list -->
    <div
      v-if="mode === 'edit' || showAnswers"
      class="choice-editor__section"
      data-testid="answersSection"
    >
      <ValidationMessage v-if="noCorrectAnswerError">
        {{ errorNoCorrectAnswer$() }}
      </ValidationMessage>
      <ValidationMessage v-if="tooManyCorrectError">
        {{ errorTooManyCorrectAnswers$() }}
      </ValidationMessage>
      <!-- Keyed so Vue mounts a new instance (which announces) instead of reusing an error's -->
      <ValidationMessage
        v-if="singleChoiceWarning"
        key="single-choice-warning"
        warning
      >
        {{ warningSingleChoice$() }}
      </ValidationMessage>
      <ValidationMessage
        v-if="tooManyChoicesWarning"
        key="too-many-choices-warning"
        warning
      >
        {{ tooManyChoicesWarning }}
      </ValidationMessage>
      <h4
        :id="answersHeaderId"
        class="answers-header field-label"
        :style="{ color: $themePalette.grey.v_700 }"
      >
        {{ answersLabel$() }}
      </h4>
      <div
        v-if="mode === 'edit'"
        class="choices-label"
        :style="{ color: $themeTokens.annotation }"
      >
        {{ answersDescription }}
      </div>

      <!-- A group role would override the <ol>'s list role, so grouping sits on this wrapper.
           `radiogroup` deliberately restates KRadioButtonGroup's own role: binding `undefined`
           instead makes Vue strip the child's role on a later re-render. -->
      <component
        :is="listWrapperTag"
        :aria-labelledby="answersHeaderId"
        :role="isSingleSelect ? 'radiogroup' : 'group'"
        :readonly="isSingleSelect && mode !== 'edit'"
      >
        <DraggableRegion
          :items="state.choices"
          :sortable="isReorderable"
          @update:items="onReorderChoices"
        >
          <!-- role is explicit: `list-style: none` drops the implicit one in Safari -->
          <ol
            class="choices-list"
            role="list"
          >
            <DraggableItem
              v-for="(choice, index) in state.choices"
              :key="choice.id"
            >
              <li class="choice-group">
                <!-- Bordered choice card -->
                <ClickableRegion
                  class="choice-border"
                  :class="getChoiceClasses(choice)"
                  :style="getChoiceStyle(choice)"
                  :suppressed="mode !== 'edit' || isChoiceOpen(choice.id)"
                  :aria-label="editAnswerOptionLabel$({ number: index + 1 })"
                  @click="handleChoiceClick(choice.id)"
                >
                  <div
                    class="choice-card-text"
                    :class="{
                      'is-closed': isChoiceClosed(choice.id),
                      'small-screen': windowIsSmall,
                    }"
                  >
                    <div
                      class="choice-layout"
                      :class="{
                        'is-open': isChoiceOpen(choice.id),
                        'small-screen': windowIsSmall,
                      }"
                    >
                      <div class="choice-handlers">
                        <!-- `@click.stop` so using the handle does not open the choice
                           for editing -->
                        <DraggableHandle v-if="isReorderable">
                          <div
                            class="choice-drag"
                            @click.stop
                          >
                            <DragSortWidget
                              :color="$themePalette.grey.v_700"
                              :isFirst="index === 0"
                              :isLast="index === state.choices.length - 1"
                              :itemLabel="choiceItemLabel$({ number: index + 1 })"
                              :position="index + 1"
                              :total="state.choices.length"
                              @moveUp="moveChoiceUp(choice.id)"
                              @moveDown="moveChoiceDown(choice.id)"
                            />
                          </div>
                        </DraggableHandle>

                        <!-- Selection control; an invalid choice shows the error icon after
                           it. The control stays: the author may be clicking it, or have
                           tabbed onto it, as their leaving reveals the error. -->
                        <div
                          class="choice-selection"
                          @click.stop
                        >
                          <KRadioButton
                            v-if="isSingleSelect"
                            class="margin-0"
                            :currentValue="correctChoiceId || ''"
                            :buttonValue="choice.id"
                            :label="markCorrectLabel$()"
                            :showLabel="false"
                            :style="{ width: 'auto' }"
                            :color="$themePalette.green.v_600"
                            @change="onToggleCorrect(choice.id)"
                          />
                          <!-- KCheckbox color prop colors the checked icon green -->
                          <KCheckbox
                            v-else
                            class="margin-0"
                            :checked="choice.correct"
                            :label="markCorrectLabel$()"
                            :showLabel="false"
                            :readonly="mode !== 'edit'"
                            :color="$themePalette.green.v_600"
                            @change="onToggleCorrect(choice.id)"
                          />
                          <KIcon
                            v-if="choiceHasError(choice.id)"
                            icon="error"
                            class="choice-error-icon"
                            :color="$themeTokens.error"
                          />
                        </div>
                      </div>

                      <div class="choice-content">
                        <TipTapEditor
                          :value="choice.content"
                          :mode="isChoiceOpen(choice.id) ? 'edit' : 'view'"
                          format="html"
                          :minHeight="'80px'"
                          :autofocus="isChoiceOpen(choice.id)"
                          :imageProcessor="EditorImageProcessor"
                          :tabindex="-1"
                          class="editor"
                          @update="html => setChoiceContent(choice.id, html)"
                          @minimize="closeChoice"
                          @blur="touch('answers', choice.id)"
                        />
                      </div>

                      <div
                        v-if="mode === 'edit'"
                        class="choice-actions"
                        @click.stop
                      >
                        <KIconButton
                          icon="close"
                          :ariaLabel="deleteChoiceBtn$()"
                          :tooltip="deleteChoiceBtn$()"
                          :disabled="isOnlyChoice"
                          :color="
                            isOnlyChoice ? $themeTokens.textDisabled : $themePalette.grey.v_700
                          "
                          @click="onRemoveChoice(choice.id)"
                        />
                      </div>
                    </div>
                  </div>
                  <!-- Per-choice validation messages sit INSIDE the bordered card -->
                  <ValidationMessage
                    v-if="emptyChoiceIds.has(choice.id)"
                    class="choice-validation-message"
                  >
                    {{ errorEmptyChoiceContent$() }}
                  </ValidationMessage>
                  <ValidationMessage
                    v-if="duplicateChoiceIds.has(choice.id)"
                    class="choice-validation-message"
                  >
                    {{ errorDuplicateChoiceContent$() }}
                  </ValidationMessage>
                </ClickableRegion>
              </li>
            </DraggableItem>
          </ol>
        </DraggableRegion>
      </component>

      <!-- Add choice button (edit only) -->
      <AddListItemButton
        v-if="mode === 'edit'"
        :label="addChoiceBtn$()"
        :aria-label="addChoiceBtn$()"
        @click="onAddChoice"
      />
    </div>
  </div>

</template>


<script>

  import { computed, ref, watch } from 'vue';
  import Teleport from 'vue2-teleport';
  import useKResponsiveWindow from 'kolibri-design-system/lib/composables/useKResponsiveWindow';
  import { themePalette, themeTokens } from 'kolibri-design-system/lib/styles/theme';
  import { qtiEditorStrings } from '../../qtiEditorStrings';
  import { RECOMMENDED_MAX_OPTIONS, ValidationError } from '../../constants';
  import { generateRandomSlug } from '../../utils/generateRandomSlug';
  import { useChoiceInteraction } from '../../composables/useChoiceInteraction';
  import { useInteractionUpdates } from '../../composables/useInteractionUpdates';
  import { useErrorReveal } from '../../composables/useErrorReveal';
  import { defaultErrorSubject } from '../../utils/errorSubject';
  import ValidationMessage from '../../components/ValidationMessage/index.vue';
  import AddListItemButton from '../../components/AddListItemButton/index.vue';
  import ClickableRegion from '../../components/ClickableRegion/index.vue';
  import AnswerSettings from './components/AnswerSettings/index.vue';
  import DraggableRegion from 'shared/views/dragSort/DraggableRegion.vue';
  import DraggableItem from 'shared/views/dragSort/DraggableItem.vue';
  import DraggableHandle from 'shared/views/dragSort/DraggableHandle.vue';
  import DragSortWidget from 'shared/views/dragSort/DragSortWidget/index.vue';
  import TipTapEditor from 'shared/views/TipTapEditor/TipTapEditor/TipTapEditor';
  import EditorImageProcessor from 'shared/views/TipTapEditor/TipTapEditor/services/imageService';

  export default {
    name: 'ChoiceInteractionEditor',

    components: {
      ClickableRegion,
      TipTapEditor,
      DraggableRegion,
      DraggableItem,
      DraggableHandle,
      DragSortWidget,
      ValidationMessage,
      AddListItemButton,
      AnswerSettings,
      Teleport,
    },

    setup(props, { emit }) {
      const { windowIsSmall } = useKResponsiveWindow();

      const {
        addChoiceBtn$,
        deleteChoiceBtn$,
        choiceItemLabel$,
        markCorrectLabel$,
        errorPromptRequired$,
        errorNoCorrectAnswer$,
        errorTooManyCorrectAnswers$,
        errorEmptyChoiceContent$,
        errorDuplicateChoiceContent$,
        warningSingleChoice$,
        warningTooManyChoices$,
        questionLabel$,
        answersLabel$,
        answersDescriptionSingleChoice$,
        answersDescriptionMultipleChoice$,
        editQuestionLabel$,
        editAnswerOptionLabel$,
      } = qtiEditorStrings;

      const palette = themePalette();
      const tokens = themeTokens();

      // questionType prop is not a Ref — wrap it so useChoiceInteraction can react to changes.
      const questionTypeRef = computed(() => props.questionType);

      const {
        state,
        bodyXml,
        responseDeclarations,
        errors,
        isSingleSelect,
        addChoice,
        removeChoice,
        moveChoiceUp,
        moveChoiceDown,
        setChoiceOrder,
        toggleCorrectChoice,
        setPrompt,
        setChoiceContent,
        setShuffle,
        setShowAnswerCount,
      } = useChoiceInteraction(props.interaction, questionTypeRef);

      const isQuestionOpen = ref(false);
      const openChoiceId = ref(null);

      function openQuestion() {
        isQuestionOpen.value = true;
        openChoiceId.value = null;
      }

      function handlePromptClick() {
        if (props.mode !== 'edit') return;
        if (!isQuestionOpen.value) {
          openQuestion();
        }
      }

      function handleChoiceClick(choiceId) {
        if (props.mode !== 'edit') return;
        if (openChoiceId.value === choiceId) return;
        openChoice(choiceId);
      }

      function closeQuestion() {
        isQuestionOpen.value = false;
      }

      function openChoice(id) {
        openChoiceId.value = id;
        isQuestionOpen.value = false;
      }

      function closeChoice() {
        openChoiceId.value = null;
      }

      watch(
        () => props.mode,
        newMode => {
          if (newMode !== 'edit') {
            isQuestionOpen.value = false;
            openChoiceId.value = null;
          }
        },
        { immediate: true },
      );

      const workingInteraction = computed(() => ({
        bodyXml: bodyXml.value,
        responseDeclarations: responseDeclarations.value,
      }));
      useInteractionUpdates(
        workingInteraction,
        () => props.mode,
        newVal => emit('update:interaction', newVal),
      );

      // Errors are reported the same way, for the card to show that the question needs work.
      watch(errors, newVal => emit('update:errors', newVal), { immediate: true });

      const { shownErrors, touch, markAdded } = useErrorReveal(errors, {
        subjectOf: defaultErrorSubject,
      });

      const answersDescription = computed(() =>
        isSingleSelect.value
          ? answersDescriptionSingleChoice$()
          : answersDescriptionMultipleChoice$(),
      );

      const correctChoiceId = computed(() => state.value.choices.find(a => a.correct)?.id ?? null);

      const isOnlyChoice = computed(() => state.value.choices.length <= 1);

      // Shuffled choices reach the learner in a random order, so an authored
      // order has nothing to say.
      const isReorderable = computed(() => props.mode === 'edit' && !state.value.shuffle);

      const listWrapperTag = computed(() => (isSingleSelect.value ? 'KRadioButtonGroup' : 'div'));

      const errorCodes = computed(() => shownErrors.value.map(e => e.code));
      const emptyChoiceIds = computed(
        () =>
          new Set(
            shownErrors.value
              .filter(e => e.code === ValidationError.EMPTY_CHOICE_CONTENT)
              .map(e => e.id),
          ),
      );

      const duplicateChoiceIds = computed(
        () =>
          new Set(
            shownErrors.value
              .filter(e => e.code === ValidationError.DUPLICATE_CHOICE_CONTENT)
              .map(e => e.id),
          ),
      );

      const questionHasError = computed(() =>
        errorCodes.value.includes(ValidationError.PROMPT_REQUIRED),
      );
      const noCorrectAnswerError = computed(() =>
        errorCodes.value.includes(ValidationError.NO_CORRECT_ANSWER),
      );
      const tooManyCorrectError = computed(() =>
        errorCodes.value.includes(ValidationError.TOO_MANY_CORRECT_ANSWERS),
      );
      // Not a validation error: a single choice is unusual but valid (e.g. a confirmation).
      const singleChoiceWarning = computed(
        () =>
          props.mode === 'edit' && errors.value.length === 0 && state.value.choices.length === 1,
      );
      const tooManyChoicesText = warningTooManyChoices$({ count: RECOMMENDED_MAX_OPTIONS });
      const tooManyChoicesWarning = computed(() =>
        props.mode === 'edit' && state.value.choices.length > RECOMMENDED_MAX_OPTIONS
          ? tooManyChoicesText
          : null,
      );

      function onToggleCorrect(id) {
        // Readonly controls can still emit `change`, e.g. arrow keys on a radio
        if (props.mode !== 'edit') return;
        toggleCorrectChoice(id);
      }

      function onAddChoice() {
        addChoice();
        const newChoiceId = state.value.choices[state.value.choices.length - 1]?.id;
        if (newChoiceId) {
          markAdded('answers', newChoiceId);
          openChoice(newChoiceId);
        }
      }

      function onRemoveChoice(id) {
        removeChoice(id);
        if (openChoiceId.value === id) {
          openChoiceId.value = null;
        }
      }

      function onReorderChoices(nextChoices) {
        setChoiceOrder(nextChoices.map(c => c.id));
      }

      const isPromptEditing = computed(() => props.mode === 'edit' && isQuestionOpen.value);

      function getPromptWrapperClass() {
        if (isPromptEditing.value) {
          return 'choice-editor__prompt-wrap';
        }
        return ['choice-border', { 'is-clickable': props.mode === 'edit' }];
      }

      const promptWrapperStyle = computed(() => {
        if (isPromptEditing.value) {
          return {};
        }
        return {
          borderColor: questionHasError.value ? tokens.error : tokens.fineLine,
        };
      });

      function isChoiceClosed(id) {
        return props.mode !== 'edit' || openChoiceId.value !== id;
      }

      function choiceHasError(id) {
        return emptyChoiceIds.value.has(id) || duplicateChoiceIds.value.has(id);
      }

      function isChoiceOpen(id) {
        return props.mode === 'edit' && openChoiceId.value === id;
      }

      function getChoiceClasses(choice) {
        return {
          'is-clickable': props.mode === 'edit' && isChoiceClosed(choice.id),
        };
      }

      function getChoiceStyle(choice) {
        const isCorrect = choice.correct && (props.mode === 'edit' || props.showAnswers);
        const hasError = choiceHasError(choice.id);

        let borderColor = tokens.fineLine;
        if (hasError) {
          borderColor = tokens.error;
        } else if (isCorrect) {
          borderColor = palette.green.v_500;
        }

        const hoverBg = isCorrect ? palette.green.v_100 : tokens.fineLine;

        return {
          borderColor,
          backgroundColor: isCorrect ? palette.green.v_50 : null,
          '--clickable-region-hover-bg': hoverBg,
        };
      }

      const answersHeaderId = generateRandomSlug('answers-header');

      return {
        // Public: opens the question for editing, which focuses it.
        // eslint-disable-next-line vue/no-unused-properties
        focus: openQuestion,
        EditorImageProcessor,
        getPromptWrapperClass,
        promptWrapperStyle,
        state,
        isSingleSelect,
        windowIsSmall,
        answersLabel$,
        answersDescription,
        answersHeaderId,
        isQuestionOpen,
        closeQuestion,
        closeChoice,
        correctChoiceId,
        isOnlyChoice,
        isReorderable,
        listWrapperTag,
        questionHasError,
        noCorrectAnswerError,
        tooManyCorrectError,
        singleChoiceWarning,
        tooManyChoicesWarning,
        emptyChoiceIds,
        duplicateChoiceIds,
        choiceHasError,
        touch,
        setPrompt,
        setChoiceContent,
        setShuffle,
        setShowAnswerCount,
        onToggleCorrect,
        onAddChoice,
        onRemoveChoice,
        onReorderChoices,
        moveChoiceUp,
        moveChoiceDown,
        isChoiceClosed,
        isChoiceOpen,
        getChoiceClasses,
        getChoiceStyle,
        handlePromptClick,
        handleChoiceClick,
        addChoiceBtn$,
        deleteChoiceBtn$,
        choiceItemLabel$,
        markCorrectLabel$,
        errorPromptRequired$,
        errorNoCorrectAnswer$,
        errorTooManyCorrectAnswers$,
        errorEmptyChoiceContent$,
        errorDuplicateChoiceContent$,
        warningSingleChoice$,
        questionLabel$,
        editQuestionLabel$,
        editAnswerOptionLabel$,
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
      teleportTargetId: {
        type: String,
        required: true,
      },
    },

    emits: ['update:interaction', 'update:errors'],
  };

</script>


<style lang="scss" scoped>

  .choice-editor {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  /* A heading, so its own margins are set rather than inherited from the UA stylesheet */
  .field-label {
    margin: 0 0 8px;
    font-size: 14px;
    font-weight: 600;
  }

  .answers-header {
    margin-bottom: 2px;
  }

  .choices-label {
    margin-bottom: 5px;
    font-size: 12px;
    font-weight: 400;
  }

  .choice-editor__section {
    display: flex;
    flex-direction: column;
  }

  .choices-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 0;
    margin: 0;
    list-style: none;
  }

  /* Groups the bordered card with its per-choice error messages */
  .choice-group {
    display: flex;
    flex-direction: column;
  }

  /* Opaque, so a row dragged over the rows beneath it stays readable */
  .choice-border {
    position: relative;
    background-color: v-bind('$themeTokens.surface');
    border: 1px solid;
    border-radius: 4px;
    transition: background-color 0.3s;
  }

  .choice-card-text {
    padding: 7.5px;

    &.is-closed {
      min-height: 42px;
      padding-top: 0;
      padding-bottom: 0;

      .small-screen & {
        min-height: 36px;
      }
    }
  }

  .choice-validation-message {
    padding: 7.5px;
  }

  /* Flex row: [[drag] [selection]] [content] [actions] */
  .choice-layout {
    display: flex;
    align-items: center;
    justify-content: space-between;

    &.is-open {
      align-items: flex-start;
    }

    &.small-screen {
      &.is-open {
        flex-wrap: wrap;
        align-items: center;

        .choice-drag,
        .choice-selection,
        .choice-actions {
          flex: 0 0 auto;
          margin-bottom: 4px;
        }

        .choice-content {
          flex: 0 0 100%;
          order: 1;
          min-width: 0;
        }
      }
    }

    .choice-handlers {
      display: flex;
      flex-shrink: 0;
      align-items: center;
    }
  }

  .choice-drag {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    margin-right: 8px;

    .small-screen & {
      margin-right: 4px;
    }
  }

  .margin-0 {
    margin: 0 !important;
  }

  /* KRadioButton/KCheckbox wrap their 24px control in a table with 8px block margins,
     and the inline icon adds descender space under it. Both push the control off the
     row centre, out of line with the drag handle. */
  .choice-selection {
    display: flex;
    flex-shrink: 0;
    gap: 4px;
    align-items: center;
    margin-right: 16px;
    line-height: 0;

    .small-screen & {
      margin-right: 6px;
    }
  }

  .choice-error-icon {
    top: 0;
    width: 24px;
    height: 24px;
  }

  .choice-content {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: hidden;
  }

  .choice-actions {
    display: flex;
    flex-shrink: 0;
    gap: 2px;
    align-items: center;
    margin-left: 16px;
  }

  .editor {
    width: 100%;
  }

  .choice-editor__prompt-wrap {
    position: relative;
    padding: 4px 0;

    .choice-card-text.is-closed {
      min-height: auto;
      padding: 0;
    }

    .choice-layout {
      display: block;
    }
  }

  .choice-border.is-clickable {
    cursor: pointer;

    &:hover {
      background-color: var(--clickable-region-hover-bg, v-bind('$themeTokens.fineLine'));
    }
  }

</style>
