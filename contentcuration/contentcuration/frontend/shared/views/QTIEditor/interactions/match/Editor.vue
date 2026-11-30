<template>

  <div class="match-layout">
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

    <!-- Matching rows -->
    <div
      class="editor-section"
      data-testid="rowsSection"
    >
      <ValidationMessage v-if="tooFewRowsError">
        {{ errorTooFewRows$() }}
      </ValidationMessage>
      <ValidationMessage
        v-if="tooManyRowsWarning"
        key="too-many-rows-warning"
        warning
      >
        {{ tooManyRowsWarning }}
      </ValidationMessage>

      <div class="section-headers">
        <h4
          class="section-label"
          :style="{ color: $themePalette.grey.v_700 }"
        >
          {{ matchingRowsLabel$() }}
        </h4>
        <div
          v-if="mode === 'edit'"
          class="section-sublabel"
          :style="{ color: $themeTokens.annotation }"
        >
          {{ matchingRowsDescription$() }}
        </div>
      </div>

      <!-- A stacked row labels its own prompt and answers instead. -->
      <div
        v-if="!windowIsSmall"
        class="column-headers"
        :class="{ 'is-editable': mode === 'edit' }"
        :style="{ color: $themePalette.grey.v_700 }"
      >
        <div>{{ promptColumnLabel$() }}</div>
        <div v-if="showsAnswers">{{ answersColumnLabel$() }}</div>
      </div>

      <ol
        class="rows-list"
        :aria-label="matchingRowsLabel$()"
      >
        <li
          v-for="(row, index) in state.rows"
          :key="index"
          class="match-row"
          :class="{ 'is-stacked': isRowStacked(index), 'is-editable': mode === 'edit' }"
        >
          <template v-if="isRowStacked(index)">
            <div
              class="prompt-label row-label"
              :style="{ color: $themePalette.grey.v_700 }"
            >
              {{ promptColumnLabel$() }}
            </div>
            <div
              v-if="showsAnswers"
              class="answers-label row-label"
              :style="{ color: $themePalette.grey.v_700 }"
            >
              {{ answersColumnLabel$() }}
            </div>
          </template>

          <template v-if="mode === 'edit'">
            <ClickableRegion
              class="row-prompt"
              :class="{ 'is-clickable item-border': !isRowPromptOpen(index) }"
              :style="rowPromptStyles[index]"
              :suppressed="isRowPromptOpen(index)"
              :aria-label="editRowLabel$({ number: index + 1 })"
              @click="openRow(index)"
            >
              <div
                class="item-card-text"
                :class="{ 'is-closed': !isRowPromptOpen(index) }"
              >
                <span
                  v-if="!isRowPromptOpen(index) && blankRows[index]"
                  class="row-placeholder"
                  :style="{ color: $themeTokens.annotation }"
                >
                  {{ rowPromptPlaceholder$() }}
                </span>
                <TipTapEditor
                  v-else
                  :value="row.content"
                  :mode="isRowPromptOpen(index) ? 'edit' : 'view'"
                  format="html"
                  padding="small"
                  :minHeight="'48px'"
                  :autofocus="isRowPromptOpen(index)"
                  :imageProcessor="EditorImageProcessor"
                  :tabindex="-1"
                  class="editor"
                  @update="html => setRowContent(index, html)"
                  @minimize="closeOpenTarget"
                  @blur="touch('answers', row.id, 'prompt')"
                />
              </div>
            </ClickableRegion>

            <EditableChipList
              ref="answerLists"
              class="row-answers"
              addMode="region"
              :minChips="1"
              :placeholder="answerPlaceholder$()"
              :chips="row.matches"
              :addLabel="addMatchLabel$({ number: index + 1 })"
              :listLabel="rowAnswersLabel$({ number: index + 1 })"
              :chipLabel="position => editMatchLabel$({ number: index + 1, position })"
              :deleteLabel="position => deleteMatchBtn$({ number: index + 1, position })"
              :errorMessages="matchErrorMessages[index]"
              @open="onListOpen(OpenTarget.ANSWERS, index)"
              @close="onListClose(OpenTarget.ANSWERS, index)"
              @add-chip="html => addMatch(index, html)"
              @update-chip="(position, html) => setMatchContent(index, position, html)"
              @remove-chip="position => onRemoveMatch(index, position)"
            />

            <!-- Keyed so a row that stacks as it shifts keeps its delete button. -->
            <div
              key="actions"
              class="row-actions"
              @click.stop
            >
              <KIconButton
                ref="deleteRowButtons"
                icon="close"
                size="small"
                :disabled="isOnlyRow"
                :ariaLabel="deleteRowBtn$({ number: index + 1 })"
                :tooltip="deleteRowBtn$({ number: index + 1 })"
                :color="isOnlyRow ? $themeTokens.textDisabled : $themePalette.grey.v_700"
                @click="onRemoveRow(index)"
              />
            </div>
          </template>
          <template v-else>
            <div
              class="chip view-prompt"
              :style="{ borderColor: $themeTokens.fineLine }"
            >
              <TipTapEditor
                :value="row.content"
                mode="view"
                format="html"
                padding="none"
                :imageProcessor="EditorImageProcessor"
                :tabindex="-1"
                class="editor"
              />
            </div>
            <ul
              v-if="showsAnswers"
              class="chip-list row-answers"
              :aria-label="rowAnswersLabel$({ number: index + 1 })"
            >
              <li
                v-for="(choice, position) in row.matches"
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
              </li>
            </ul>
          </template>

          <div
            v-if="rowErrorMessages[index].length"
            class="row-messages"
          >
            <ValidationMessage
              v-for="message in rowErrorMessages[index]"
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
          ref="addRowButton"
          :label="addRowBtn$()"
          @click="onAddRow"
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
        :chipLabel="number => editDistractorLabel$({ number })"
        :deleteLabel="number => deleteDistractorBtn$({ number })"
        :errorMessages="distractorErrorMessages"
        @open="onListOpen(OpenTarget.DISTRACTORS)"
        @close="onListClose(OpenTarget.DISTRACTORS)"
        @add-chip="onAddDistractor"
        @update-chip="setDistractorContent"
        @remove-chip="onRemoveDistractor"
      />
    </div>
  </div>

</template>


<script>

  import { computed, nextTick, ref, watch } from 'vue';
  import groupBy from 'lodash/groupBy';
  import useKResponsiveWindow from 'kolibri-design-system/lib/composables/useKResponsiveWindow';
  import { themeTokens } from 'kolibri-design-system/lib/styles/theme';
  import { qtiEditorStrings } from '../../qtiEditorStrings';
  import { RECOMMENDED_MAX_OPTIONS, ValidationError } from '../../constants';
  import { useMatchInteraction } from '../../composables/useMatchInteraction';
  import { useInteractionUpdates } from '../../composables/useInteractionUpdates';
  import { useErrorReveal } from '../../composables/useErrorReveal';
  import { listErrorSubject } from '../../utils/errorSubject';
  import ValidationMessage from '../../components/ValidationMessage/index.vue';
  import AddListItemButton from '../../components/AddListItemButton/index.vue';
  import ClickableRegion from '../../components/ClickableRegion/index.vue';
  import EditableChipList from '../../components/EditableChipList/index.vue';
  import ShuffledResponsePool from '../../components/ShuffledResponsePool/index.vue';
  import { resolveMatchAnswers } from './parse';
  import TipTapEditor from 'shared/views/TipTapEditor/TipTapEditor/TipTapEditor';
  import {
    hasRichTextContent,
    richTextComparisonKey,
  } from 'shared/views/TipTapEditor/TipTapEditor/utils/comparisonKey';
  import EditorImageProcessor from 'shared/views/TipTapEditor/TipTapEditor/services/imageService';

  /** Which card or chip list currently holds the open TipTap editor. */
  const OpenTarget = Object.freeze({
    PROMPT: 'prompt',
    ROW: 'row',
    ANSWERS: 'answers',
    DISTRACTORS: 'distractors',
  });

  export default {
    name: 'MatchInteractionEditor',

    components: {
      TipTapEditor,
      ValidationMessage,
      AddListItemButton,
      ClickableRegion,
      EditableChipList,
      ShuffledResponsePool,
    },

    setup(props, { emit }) {
      const { windowIsLarge, windowIsSmall } = useKResponsiveWindow();
      const tokens = themeTokens();

      const {
        questionLabel$,
        editQuestionLabel$,
        errorPromptRequired$,
        matchingRowsLabel$,
        matchingRowsDescription$,
        promptColumnLabel$,
        answersColumnLabel$,
        answerPlaceholder$,
        rowPromptPlaceholder$,
        addRowBtn$,
        deleteRowBtn$,
        editRowLabel$,
        rowAnswersLabel$,
        addMatchLabel$,
        editMatchLabel$,
        deleteMatchBtn$,
        distractorsLabel$,
        distractorsDescription$,
        addDistractorBtn$,
        deleteDistractorBtn$,
        editDistractorLabel$,
        responsePoolLabel$,
        errorTooFewRows$,
        errorEmptyRowContent$,
        errorRowWithoutMatch$,
        errorDuplicateRowContent$,
        errorDuplicateMatchContent$,
        errorDuplicateDistractorContent$,
        errorEmptyChoiceContent$,
        warningTooManyRows$,
        warningTooManyDistractors$,
      } = qtiEditorStrings;

      const questionTypeRef = computed(() => props.questionType);

      const {
        state,
        bodyXml,
        responseDeclarations,
        errors,
        addRow,
        removeRow,
        setRowContent,
        addMatch,
        removeMatch,
        setMatchContent,
        addDistractor,
        removeDistractor,
        setDistractorContent,
        setPrompt,
      } = useMatchInteraction(props.interaction, questionTypeRef);

      // At most one card or chip list holds an open TipTap editor at a time.
      const openTarget = ref(null);

      const addRowButton = ref(null);
      const deleteRowButtons = ref([]);
      const answerLists = ref([]);
      const distractorList = ref(null);

      function isOpen(kind) {
        return props.mode === 'edit' && openTarget.value?.kind === kind;
      }

      const isPromptOpen = computed(() => isOpen(OpenTarget.PROMPT));

      function isOpenInRow(kind, rowIndex) {
        return isOpen(kind) && openTarget.value.rowIndex === rowIndex;
      }

      function isRowPromptOpen(index) {
        return isOpenInRow(OpenTarget.ROW, index);
      }

      // A row is open while its prompt or its answer list holds the editor.
      function isRowOpen(index) {
        return isRowPromptOpen(index) || isOpenInRow(OpenTarget.ANSWERS, index);
      }

      // A prompt beside its answers leaves an open editor too narrow to hold its
      // toolbar on anything but a large screen, so the row being edited stacks.
      // A small screen is too narrow for the row even closed, so it stacks throughout.
      function isRowStacked(index) {
        return windowIsSmall.value || (!windowIsLarge.value && isRowOpen(index));
      }

      const showsAnswers = computed(() => props.mode === 'edit' || props.showAnswers);

      // A chip list commits its own editor as it closes: a written draft joins
      // it and a chip left blank drops out of it.
      function closeOpenTarget() {
        const target = openTarget.value;
        openTarget.value = null;
        if (target?.kind === OpenTarget.ANSWERS) answerLists.value[target.rowIndex].close();
        if (target?.kind === OpenTarget.DISTRACTORS) distractorList.value.close();
      }

      function setOpenTarget(kind, rowIndex = null) {
        closeOpenTarget();
        openTarget.value = { kind, rowIndex };
      }

      function onListOpen(kind, rowIndex = null) {
        if (!isOpenInRow(kind, rowIndex)) setOpenTarget(kind, rowIndex);
      }

      // A list names no chip as it closes, and ids may repeat: closing a row's answers leaves
      // all of them, and closing the distractors leaves them all.
      function onListClose(kind, rowIndex = null) {
        if (isOpenInRow(kind, rowIndex)) openTarget.value = null;
        const row = kind === OpenTarget.ANSWERS && state.value.rows[rowIndex];
        if (row) touch('answers', row.id, 'answers');
        if (kind === OpenTarget.DISTRACTORS) touch('distractors');
      }

      function openPrompt() {
        if (props.mode === 'edit') setOpenTarget(OpenTarget.PROMPT);
      }

      function openRow(index) {
        setOpenTarget(OpenTarget.ROW, index);
      }

      function onAddRow() {
        addRow();
        markAdded('answers', state.value.rows.at(-1).id);
        openRow(state.value.rows.length - 1);
      }

      // Open targets are held by index, so a deletion shifts the ones after it —
      // close the editor rather than let it land on a different item. The press
      // unmounts its own delete button, so focus moves to the row taking its place.
      async function onRemoveRow(index) {
        closeOpenTarget();
        removeRow(index);
        await nextTick();
        if (isOnlyRow.value) {
          addRowButton.value.$el.focus();
        } else {
          deleteRowButtons.value[Math.min(index, state.value.rows.length - 1)].$el.focus();
        }
      }

      function onRemoveMatch(index, position) {
        closeOpenTarget();
        removeMatch(index, position);
      }

      function onRemoveDistractor(position) {
        closeOpenTarget();
        removeDistractor(position);
      }

      const workingInteraction = computed(() => ({
        bodyXml: bodyXml.value,
        responseDeclarations: responseDeclarations.value,
      }));

      watch(
        () => props.mode,
        newMode => {
          // Leaving edit mode unmounts the chip lists, throwing a draft away
          // rather than committing it: the parent stops listening for updates,
          // so a commit would go unreported.
          if (newMode !== 'edit') {
            openTarget.value = null;
          }
        },
      );

      useInteractionUpdates(
        workingInteraction,
        () => props.mode,
        newVal => emit('update:interaction', newVal),
      );

      // Errors are reported the same way, for the card to show that the question needs work.
      watch(errors, newVal => emit('update:errors', newVal), { immediate: true });

      // A row's prompt and its answers are left apart: a fault of either waits for that part.
      const rowSubject = listErrorSubject({
        rowKey: index => state.value.rows[index].id,
        distractors: () => state.value.distractors,
      });
      const rowPartOf = {
        [ValidationError.EMPTY_ROW_CONTENT]: 'prompt',
        [ValidationError.DUPLICATE_ROW_CONTENT]: 'prompt',
        [ValidationError.ROW_WITHOUT_MATCH]: 'answers',
        [ValidationError.DUPLICATE_MATCH_CONTENT]: 'answers',
      };
      const { shownErrors, isRevealed, touch, markAdded } = useErrorReveal(errors, {
        subjectOf: error => {
          const path = rowSubject(error);
          const part = rowPartOf[error.code];
          return part ? [...path, part] : path;
        },
      });

      const errorsByCode = computed(() => groupBy(shownErrors.value, 'code'));
      const getErrorsWith = code => errorsByCode.value[code] || [];

      const promptHasError = computed(
        () => getErrorsWith(ValidationError.PROMPT_REQUIRED).length > 0,
      );
      // A valid row needs an answer, so this is a message about the answers.
      const tooFewRowsError = computed(
        () => showsAnswers.value && getErrorsWith(ValidationError.TOO_FEW_ROWS).length > 0,
      );

      const tooManyRowsText = warningTooManyRows$({ count: RECOMMENDED_MAX_OPTIONS });
      const tooManyRowsWarning = computed(() =>
        props.mode === 'edit' && state.value.rows.length > RECOMMENDED_MAX_OPTIONS
          ? tooManyRowsText
          : null,
      );

      const tooManyDistractorsText = warningTooManyDistractors$({ count: RECOMMENDED_MAX_OPTIONS });
      const tooManyDistractorsWarning = computed(() =>
        state.value.distractors.length > RECOMMENDED_MAX_OPTIONS ? tooManyDistractorsText : null,
      );

      const rowMessages = {
        [ValidationError.EMPTY_ROW_CONTENT]: errorEmptyRowContent$,
        [ValidationError.ROW_WITHOUT_MATCH]: errorRowWithoutMatch$,
        [ValidationError.DUPLICATE_ROW_CONTENT]: errorDuplicateRowContent$,
      };

      // Faults of the prompt itself, rather than of its answers, redden its card.
      const promptFaults = new Set([
        ValidationError.EMPTY_ROW_CONTENT,
        ValidationError.DUPLICATE_ROW_CONTENT,
      ]);

      const rowErrors = computed(() =>
        state.value.rows.map((_, index) =>
          shownErrors.value.filter(
            e =>
              rowMessages[e.code] &&
              e.index === index &&
              (showsAnswers.value || e.code !== ValidationError.ROW_WITHOUT_MATCH),
          ),
        ),
      );

      const rowErrorMessages = computed(() =>
        rowErrors.value.map(rowErrs => rowErrs.map(e => rowMessages[e.code]())),
      );

      // Blankness is re-derived from the content rather than read off the
      // EMPTY_CHOICE_CONTENT error's id, because an id may repeat across choices.
      function isBlank(choice) {
        return !hasRichTextContent(choice.content);
      }

      function isRepeated(choice, texts) {
        return texts.size > 0 && texts.has(richTextComparisonKey(choice.content));
      }

      const repeats = computed(() => {
        const matchRepeatsByRow = groupBy(
          getErrorsWith(ValidationError.DUPLICATE_MATCH_CONTENT),
          'index',
        );
        return {
          distractors: new Set(
            getErrorsWith(ValidationError.DUPLICATE_DISTRACTOR_CONTENT).map(e => e.text),
          ),
          matches: state.value.rows.map(
            (_, index) => new Set((matchRepeatsByRow[index] || []).map(e => e.text)),
          ),
        };
      });

      // An answer a distractor repeats is flagged too, as associate flags its pair.
      function choiceErrorMessage(choice, rowRepeats = new Set()) {
        if (isBlank(choice)) return errorEmptyChoiceContent$();
        if (isRepeated(choice, rowRepeats)) return errorDuplicateMatchContent$();
        if (isRepeated(choice, repeats.value.distractors))
          return errorDuplicateDistractorContent$();
        return null;
      }

      const matchErrorMessages = computed(() =>
        state.value.rows.map((row, index) =>
          row.matches.map(choice =>
            isRevealed('answers', row.id, 'answers')
              ? choiceErrorMessage(choice, repeats.value.matches[index])
              : null,
          ),
        ),
      );

      const distractorErrorMessages = computed(() =>
        state.value.distractors.map(choice =>
          isRevealed('distractors') ? choiceErrorMessage(choice) : null,
        ),
      );

      function getBorderStyle(hasError) {
        return { borderColor: hasError ? tokens.error : tokens.fineLine };
      }

      const rowPromptStyles = computed(() =>
        rowErrors.value.map((rowErrs, index) =>
          isRowPromptOpen(index) ? {} : getBorderStyle(rowErrs.some(e => promptFaults.has(e.code))),
        ),
      );

      const promptWrapperClass = computed(() =>
        isPromptOpen.value
          ? 'prompt-wrapper'
          : ['item-border', { 'is-clickable': props.mode === 'edit' }],
      );

      const promptWrapperStyle = computed(() =>
        isPromptOpen.value ? {} : getBorderStyle(promptHasError.value),
      );

      const blankRows = computed(() => state.value.rows.map(isBlank));

      const isOnlyRow = computed(() => state.value.rows.length <= 1);

      // Kolibri's pool shows each choice of the response match set once.
      const poolChoices = computed(() => [
        ...resolveMatchAnswers(state.value.rows).answers.map(({ content, key }) => ({
          content,
          isCorrect: props.showAnswers && Boolean(key),
        })),
        ...state.value.distractors.map(({ content }) => ({ content, isCorrect: false })),
      ]);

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
        OpenTarget,
        windowIsSmall,
        addRowButton,
        deleteRowButtons,
        answerLists,
        distractorList,
        state,
        isPromptOpen,
        promptWrapperClass,
        promptWrapperStyle,
        openPrompt,
        closeOpenTarget,
        isRowPromptOpen,
        isRowStacked,
        showsAnswers,
        openRow,
        onListOpen,
        onListClose,
        touch,
        setRowContent,
        addMatch,
        onRemoveMatch,
        setMatchContent,
        onAddDistractor,
        onRemoveDistractor,
        setDistractorContent,
        setPrompt,
        onAddRow,
        onRemoveRow,
        promptHasError,
        tooFewRowsError,
        tooManyRowsWarning,
        tooManyDistractorsWarning,
        rowErrorMessages,
        matchErrorMessages,
        distractorErrorMessages,
        rowPromptStyles,
        blankRows,
        isOnlyRow,
        poolChoices,
        questionLabel$,
        editQuestionLabel$,
        errorPromptRequired$,
        matchingRowsLabel$,
        matchingRowsDescription$,
        promptColumnLabel$,
        answersColumnLabel$,
        answerPlaceholder$,
        rowPromptPlaceholder$,
        addRowBtn$,
        deleteRowBtn$,
        editRowLabel$,
        rowAnswersLabel$,
        addMatchLabel$,
        editMatchLabel$,
        deleteMatchBtn$,
        distractorsLabel$,
        distractorsDescription$,
        addDistractorBtn$,
        deleteDistractorBtn$,
        editDistractorLabel$,
        responsePoolLabel$,
        errorTooFewRows$,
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

  // Width of a small KIconButton, so the column headers line up with the rows.
  $actions-width: 32px;

  // An editable row's padding and border, likewise.
  $row-inset: 9px;

  .match-layout {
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

  .column-headers {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    column-gap: 8px;
    font-size: 12px;
    font-weight: 600;

    &.is-editable {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) $actions-width;
      padding: 0 $row-inset;
    }
  }

  .rows-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 0;
    margin: 0;
    list-style: none;
  }

  // Prompt and answers take half the row each.
  .match-row {
    display: grid;
    grid-template-areas:
      'prompt answers'
      'message message';
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);

    // Column-only: the message row track exists even when empty, so a row gap
    // would pad every row without a message.
    column-gap: 8px;
    align-items: center;
    border-radius: 4px;

    &.is-editable {
      grid-template-areas:
        'prompt answers actions'
        'message message message';
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) $actions-width;
      padding: 8px;
      background-color: v-bind('$themePalette.grey.v_50');
      border: 1px solid v-bind('$themeTokens.fineLine');
    }

    &.is-stacked {
      grid-template-areas:
        'prompt-label'
        'prompt'
        'answers-label'
        'answers'
        'message';
      grid-template-columns: minmax(0, 1fr);
    }

    &.is-stacked.is-editable {
      grid-template-areas:
        'prompt-label prompt-label'
        'prompt actions'
        'answers-label answers-label'
        'answers answers'
        'message message';
      grid-template-columns: minmax(0, 1fr) $actions-width;
    }
  }

  // Unbordered stacked rows need extra room to read as separate rows.
  .match-row.is-stacked:not(.is-editable) + .match-row {
    margin-top: 8px;
  }

  .row-label {
    margin-bottom: 4px;
    font-size: 12px;
    font-weight: 600;
  }

  .prompt-label {
    grid-area: prompt-label;
  }

  .answers-label {
    grid-area: answers-label;
    margin-top: 8px;
  }

  // The prompt card sits on the tinted row, so it carries the surface colour
  // itself, and stretches to its answers' height. As a grid, it stretches the
  // slot wrapper inside it to that height too. Its one track may shrink below a
  // long formula, leaving the editor to clip it.
  .row-prompt {
    display: grid;
    grid-area: prompt;
    grid-template-columns: minmax(0, 1fr);
    align-self: stretch;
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

        // Keep the closed text centred in the stretched card.
        .editor {
          flex: none;
        }
      }
    }
  }

  // Inset like the closed editor it stands in for.
  .row-placeholder {
    padding: 8px;
  }

  .row-answers {
    grid-area: answers;
    align-self: stretch;
    min-width: 0;
  }

  .row-actions {
    display: flex;
    grid-area: actions;
    align-items: center;
  }

  // Read-only answers wrap in their column.
  .chip-list {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    padding: 0;
    margin: 0;
    list-style: none;
  }

  // A chip is a compact pill, so its editor has no padding of its own.
  .chip {
    display: flex;
    align-items: center;
    min-width: 0;
    max-width: 100%;
    padding: 4px 12px;
    background-color: v-bind('$themeTokens.surface');
    border: 1px solid;
    border-radius: 8px;
  }

  // A pill sized by its content, so the grid cell must not stretch it.
  .view-prompt {
    grid-area: prompt;
    justify-self: start;
  }

  .row-messages {
    display: flex;
    flex-direction: column;
    grid-area: message;
    gap: 4px;
    margin-top: 8px;
  }

  .editor {
    width: 100%;
  }

</style>
