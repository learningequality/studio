<template>

  <div
    ref="field"
    class="chip-list-field"
    @focusout="onFocusout"
  >
    <ClickableRegion
      ref="poolBox"
      :class="['pool-box', { 'is-region': addMode === 'region' }]"
      :style="{ borderColor: $themeTokens.fineLine }"
      :suppressed="!isRegionActive"
      :pointerOnly="firstBlankIndex !== -1"
      :ariaLabel="addLabel"
      textCursor
      @click="onRegionClick"
    >
      <div class="pool-content">
        <ul
          class="chip-list"
          :aria-label="listLabel"
        >
          <li
            v-for="(chip, index) in chips"
            :key="`${chip.id}-${index}`"
            class="chip-item"
            :class="{ 'is-editing': isChipOpen(index) }"
          >
            <ClickableRegion
              ref="chipRegions"
              :class="{ chip: !isChipOpen(index) }"
              :style="chipStyles[index]"
              :suppressed="isChipOpen(index)"
              :aria-label="chipLabel(index + 1)"
              :ariaDescribedby="messageIds[index]"
              @click="openChip(index)"
            >
              <div class="chip-body">
                <KIcon
                  v-if="errorMessages[index] && !isChipOpen(index)"
                  icon="error"
                  class="error-icon"
                  data-testid="chipErrorIcon"
                  :color="$themeTokens.error"
                />
                <div class="chip-content">
                  <span
                    v-if="showsPlaceholder(index)"
                    :style="{ color: $themeTokens.annotation }"
                  >
                    {{ placeholder }}
                  </span>
                  <TipTapEditor
                    v-else
                    :value="chip.content"
                    :mode="isChipOpen(index) ? 'edit' : 'view'"
                    format="html"
                    :padding="isChipOpen(index) ? 'default' : 'none'"
                    :minHeight="'48px'"
                    :autofocus="isChipOpen(index)"
                    :imageProcessor="EditorImageProcessor"
                    :inlineOnly="inlineOnly"
                    :tabindex="-1"
                    class="editor"
                    @update="html => onChipUpdate(index, html)"
                    @minimize="close"
                  />
                  <div
                    v-if="isChipOpen(index)"
                    class="save-row"
                  >
                    <KButton
                      :text="saveChipBtn$()"
                      appearance="raised-button"
                      :primary="true"
                      @click="onSave"
                    />
                  </div>
                </div>

                <!-- `@click.stop` so removing the chip does not also open it -->
                <div
                  class="chip-actions"
                  @click.stop
                >
                  <KIconButton
                    ref="deleteButtons"
                    icon="close"
                    size="small"
                    :disabled="!canRemove"
                    :ariaLabel="deleteLabel(index + 1)"
                    :tooltip="deleteLabel(index + 1)"
                    :color="canRemove ? $themePalette.grey.v_700 : $themeTokens.textDisabled"
                    @click="event => onRemove(index, event)"
                  />
                </div>
              </div>
            </ClickableRegion>
          </li>
        </ul>

        <!--
          A new chip is written below the list and joins it when saved or when its
          editor closes, so the list never holds a half-written chip. Clicks stop
          here for the same reason they stop on the add button.
        -->
        <div
          v-if="isDraftOpen"
          ref="draftRow"
          class="draft-row"
          @click.stop
        >
          <div class="draft-editor">
            <TipTapEditor
              :key="draftKey"
              :value="open.content"
              mode="edit"
              format="html"
              :minHeight="'48px'"
              autofocus
              :imageProcessor="EditorImageProcessor"
              :inlineOnly="inlineOnly"
              :tabindex="-1"
              class="editor"
              @update="onDraftUpdate"
              @minimize="close"
            />
            <div class="save-row">
              <KButton
                :text="saveChipBtn$()"
                appearance="raised-button"
                :primary="true"
                @click="onSave"
              />
            </div>
          </div>
          <!-- Numbered for the place it would take, so it reads as this row's
               remove button while doubling as the way to abandon the draft. -->
          <KIconButton
            icon="close"
            size="small"
            :ariaLabel="deleteLabel(chips.length + 1)"
            :tooltip="deleteLabel(chips.length + 1)"
            :color="$themePalette.grey.v_700"
            @click="onDiscard"
          />
        </div>

        <!--
          The editor this opens mounts before the click finishes bubbling, and
          TipTap closes on any click outside itself — so the click stops here.
        -->
        <div
          v-if="addMode === 'button'"
          @click.stop
        >
          <AddListItemButton
            ref="addButton"
            :label="addLabel"
            @click="openDraft"
          />
        </div>
      </div>
    </ClickableRegion>
    <ValidationMessage
      v-for="message in messages"
      :id="message.id"
      :key="message.text"
      :alert="false"
    >
      {{ message.text }}
    </ValidationMessage>
  </div>

</template>


<script>

  import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
  import { themeTokens } from 'kolibri-design-system/lib/styles/theme';
  import useKLiveRegion from 'kolibri-design-system/lib/composables/useKLiveRegion';
  import AddListItemButton from '../AddListItemButton/index.vue';
  import ClickableRegion from '../ClickableRegion/index.vue';
  import ValidationMessage from '../ValidationMessage/index.vue';
  import { generateRandomSlug } from '../../utils/generateRandomSlug';
  import { qtiEditorStrings } from '../../qtiEditorStrings';
  import TipTapEditor from 'shared/views/TipTapEditor/TipTapEditor/TipTapEditor';
  import { hasOpenPopup } from 'shared/views/TipTapEditor/TipTapEditor/composables/useClickOutside';
  import { provideEditorBoundary } from 'shared/views/TipTapEditor/TipTapEditor/composables/useEditorBoundary';
  import EditorImageProcessor from 'shared/views/TipTapEditor/TipTapEditor/services/imageService';
  import { hasRichTextContent } from 'shared/views/TipTapEditor/TipTapEditor/utils/comparisonKey';

  export default {
    name: 'EditableChipList',

    components: {
      AddListItemButton,
      ClickableRegion,
      ValidationMessage,
      TipTapEditor,
    },

    setup(props, { emit }) {
      const tokens = themeTokens();
      const { saveChipBtn$ } = qtiEditorStrings;

      const field = ref(null);
      const poolBox = ref(null);
      const addButton = ref(null);
      const deleteButtons = ref([]);
      const chipRegions = ref([]);
      const draftRow = ref(null);

      function isOnClosedChip(target) {
        return chipRegions.value.some(
          ({ $el, $props }) => !$props.suppressed && $el.contains(target),
        );
      }

      function isOnOpenEditorButton(target) {
        const button = target.closest('button');
        const openEditorRows = [
          ...chipRegions.value.filter(({ $props }) => $props.suppressed).map(({ $el }) => $el),
          draftRow.value,
        ];
        return Boolean(button) && openEditorRows.some(row => row?.contains(button));
      }

      provideEditorBoundary(target => isOnClosedChip(target) || isOnOpenEditorButton(target));

      // The chip whose editor is open — `index` null for a new one — holding its
      // content as last written, since the chip prop lags a render behind.
      const open = ref(null);

      // A TipTap editor takes focus only as it mounts, so bumping this key on every
      // add press remounts the draft editor — patched in place it leaves focus behind.
      const draftKey = ref(0);

      const isDraftOpen = computed(() => open.value?.index === null);

      // A click inside an open editor bubbles up to the box, and must not start a draft.
      const isRegionActive = computed(() => props.addMode === 'region' && !open.value);

      const canRemove = computed(() => props.chips.length > props.minChips);

      function isChipOpen(index) {
        return open.value?.index === index;
      }

      const blankChips = computed(() => props.chips.map(chip => !hasRichTextContent(chip.content)));

      function showsPlaceholder(index) {
        return Boolean(props.placeholder) && !isChipOpen(index) && blankChips.value[index];
      }

      const messageIdPrefix = generateRandomSlug('chip-list-error');

      const messages = computed(() =>
        [...new Set(props.errorMessages.filter(Boolean))].map((text, i) => ({
          text,
          id: `${messageIdPrefix}-${i}`,
        })),
      );

      const messageIds = computed(() => {
        const idByText = new Map(messages.value.map(({ text, id }) => [text, id]));
        return props.chips.map((_, index) => idByText.get(props.errorMessages[index]) ?? null);
      });

      const { sendPoliteMessage } = useKLiveRegion();
      const messageByChipKey = computed(() => {
        const occurrences = new Map();
        return new Map(
          props.chips.map(({ id }, index) => {
            const occurrence = occurrences.get(id) || 0;
            occurrences.set(id, occurrence + 1);
            return [`${id}#${occurrence}`, props.errorMessages[index]];
          }),
        );
      });
      watch(messageByChipKey, (current, before) => {
        const gained = [...current]
          .filter(([id, text]) => text && text !== before.get(id))
          .map(([, text]) => text);
        if (gained.length) sendPoliteMessage([...new Set(gained)].join(' '));
      });

      const chipStyles = computed(() =>
        props.chips.map((_, index) => ({
          borderColor: props.errorMessages[index] ? tokens.error : tokens.fineLine,
        })),
      );

      // A blank chip is already a place to write, so the region opens it rather
      // than start another, leaving the chip's own button as the keyboard route.
      const firstBlankIndex = computed(() => blankChips.value.indexOf(true));

      // Where focus goes once nothing nearer is left to take it.
      function getAddControl() {
        if (props.addMode === 'button') return addButton.value.$el;
        return firstBlankIndex.value === -1
          ? poolBox.value
          : chipRegions.value[firstBlankIndex.value];
      }

      /**
       * Closing an editor is what commits it: a written draft joins the list, and
       * a chip left blank drops out of it. Returns the index of a dropped chip,
       * which shifts the ones after it.
       */
      function commit(keepBlank = false) {
        const target = open.value;
        open.value = null;
        if (!target) return null;
        const isBlank = !hasRichTextContent(target.content);
        if (target.index === null) {
          if (!isBlank) emit('add-chip', target.content);
          return null;
        }
        if (!isBlank || keepBlank || !canRemove.value) return null;
        emit('remove-chip', target.index);
        return target.index;
      }

      // Public: the parent closes this list's editor when it opens another.
      function close() {
        if (!open.value) return;
        commit();
        emit('close');
      }

      // Where a chip at `index` sits once the chip at `dropped` has left the list.
      function shiftPast(dropped, index) {
        return dropped !== null && dropped < index ? index - 1 : index;
      }

      function openChip(index) {
        const { content } = props.chips[index];
        const dropped = commit();
        open.value = { index: shiftPast(dropped, index), content };
        emit('open');
      }

      function openDraft() {
        commit();
        draftKey.value += 1;
        open.value = { index: null, content: '' };
        emit('open');
      }

      function onRegionClick() {
        if (firstBlankIndex.value === -1) {
          openDraft();
        } else {
          openChip(firstBlankIndex.value);
        }
      }

      function onChipUpdate(index, html) {
        if (isChipOpen(index)) open.value = { index, content: html };
        emit('update-chip', index, html);
      }

      function onDraftUpdate(html) {
        open.value = { index: null, content: html };
      }

      // Focus moving to a part of the page outside the list, as a Tab past its last control
      // does. An editor stays open meanwhile. Focus that goes nowhere, as when a modal closes or
      // the window loses focus, may come back, so it counts only as staying. A chip editor's menu
      // renders outside the list and takes focus before its trigger shows it open, so where focus
      // went is read a frame later.
      let pendingLeave = null;
      function onFocusout(event) {
        if (!event.relatedTarget || pendingLeave !== null) return;
        pendingLeave = requestAnimationFrame(() => {
          pendingLeave = null;
          const to = document.activeElement;
          const isOut = to && to !== document.body && !field.value.contains(to);
          if (isOut && !hasOpenPopup(field.value)) emit('leave');
        });
      }
      onBeforeUnmount(() => cancelAnimationFrame(pendingLeave));

      // Closing an editor re-enables the region, and a native click lets that render
      // run before the click bubbles on — unmounting any wrapper that would stop it.
      // So the buttons that close one stop their own click.

      // The press that removes a chip unmounts its own delete button, dropping focus
      // to the body. Hand focus to the chip taking its place, or to the add control.
      async function onRemove(index, event) {
        event.stopPropagation();
        const wasOpen = open.value !== null;
        // With room for one removal only, the pressed chip is the one that goes.
        const dropped = commit(props.chips.length - 1 <= props.minChips);
        const target = shiftPast(dropped, index);
        if (dropped !== index) emit('remove-chip', target);
        if (wasOpen) emit('close');
        await nextTick();
        if (canRemove.value) {
          deleteButtons.value[Math.min(target, props.chips.length - 1)].$el.focus();
        } else {
          getAddControl().focus();
        }
      }

      async function onSave(event) {
        event.stopPropagation();
        const { index } = open.value;
        const wasNew = index === null;
        const wasDropped = commit() !== null;
        emit('close');
        await nextTick();
        if (wasNew || wasDropped) {
          getAddControl().focus();
        } else {
          chipRegions.value[index].focus();
        }
      }

      async function onDiscard(event) {
        event.stopPropagation();
        open.value = null;
        emit('close');
        await nextTick();
        getAddControl().focus();
      }

      return {
        EditorImageProcessor,
        field,
        onFocusout,
        poolBox,
        addButton,
        deleteButtons,
        chipRegions,
        draftRow,
        open,
        draftKey,
        isDraftOpen,
        isRegionActive,
        firstBlankIndex,
        canRemove,
        isChipOpen,
        showsPlaceholder,
        chipStyles,
        messages,
        messageIds,
        // eslint-disable-next-line vue/no-unused-properties
        close,
        openChip,
        openDraft,
        onRegionClick,
        onChipUpdate,
        onDraftUpdate,
        onRemove,
        onSave,
        onDiscard,
        saveChipBtn$,
      };
    },

    props: {
      /** @type {Array<{ id: String, content: String }>} */
      chips: {
        type: Array,
        required: true,
      },
      /** 'button' renders an AddListItemButton; 'region' makes the whole box clickable. */
      addMode: {
        type: String,
        default: 'button',
        validator: val => ['button', 'region'].includes(val),
      },
      /** Add button label, or the region's accessible name while no chip is blank */
      addLabel: {
        type: String,
        required: true,
      },
      /** Accessible name of the chip list */
      listLabel: {
        type: String,
        required: true,
      },
      /** (position: Number) => String — 1-based; accessible label for editing a chip */
      chipLabel: {
        type: Function,
        required: true,
      },
      /** (position: Number) => String — 1-based; accessible label for deleting a chip */
      deleteLabel: {
        type: Function,
        required: true,
      },
      /** Parallel to `chips`; null where a chip has no error */
      errorMessages: {
        type: Array,
        default: () => [],
      },
      /** Fewest chips the list keeps: at this count none can be removed */
      minChips: {
        type: Number,
        default: 0,
      },
      /** Shown in a closed chip that has no content */
      placeholder: {
        type: String,
        default: '',
      },
      /** Edits each chip with no blocks, line breaks or images, as a <qti-gap-text> holds */
      inlineOnly: {
        type: Boolean,
        default: false,
      },
    },

    emits: ['open', 'close', 'leave', 'add-chip', 'update-chip', 'remove-chip'],
  };

</script>


<style lang="scss" scoped>

  .chip-list-field {
    display: flex;
    flex-direction: column;
  }

  .pool-box {
    flex: 1;
    padding: 12px;
    background-color: v-bind('$themeTokens.surface');
    border: 1px solid;
    border-radius: 4px;

    // An empty list still needs a target to click.
    &.is-region {
      min-height: 64px;
    }
  }

  .pool-content {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .chip-list {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 0;
    margin: 0;
    list-style: none;
  }

  // A chip is a compact pill, so its editor has no padding of its own. An open
  // chip drops the class, leaving its editor to draw the border.
  .chip {
    min-width: 0;
    max-width: 100%;
    padding: 4px 12px;
    cursor: pointer;
    background-color: v-bind('$themePalette.grey.v_50');
    border: 1px solid;
    border-radius: 8px;
    transition: background-color 0.3s;

    &:hover {
      background-color: v-bind('$themeTokens.fineLine');
    }
  }

  .chip-body {
    display: flex;
    gap: 8px;
    align-items: center;
    min-width: 0;
  }

  .error-icon {
    top: 0;
    flex-shrink: 0;
  }

  .draft-row {
    display: flex;
    gap: 8px;
    align-items: flex-start;
  }

  // The open editor draws its own border, so the row it sits in adds none.
  .draft-editor {
    flex: 1;
    min-width: 0;
  }

  .chip-item {
    max-width: 100%;

    &.is-editing {
      flex-basis: 100%;

      // Level with the editor, not with the editor and its save button.
      .chip-body {
        align-items: flex-start;
      }
    }
  }

  // A blank choice renders nothing, so without a floor the chip collapses to a
  // strip too small to click.
  .chip-content {
    flex: 1;
    min-width: 24px;
    min-height: 24px;
  }

  .editor {
    width: 100%;
  }

  .save-row {
    display: flex;
    justify-content: flex-end;
    margin-top: 8px;
  }

</style>
