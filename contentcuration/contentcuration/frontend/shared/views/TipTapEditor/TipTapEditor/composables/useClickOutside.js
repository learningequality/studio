import { onBeforeUnmount, watch } from 'vue';

// A popup can render outside the editor: the toolbar's menus in an overlay, or a panel a node
// view opens beside the editor, such as an inline choice chip's options. While one is open, a
// click is either on it or dismisses it. KDropdownMenu emits no open or close, so its
// trigger's ARIA state is the only signal, and any trigger inside the editor that sets both
// attributes keeps it open the same way; docs/rich_text_editor.md states this for consumers.
const hasOpenPopup = container =>
  Boolean(container.querySelector('[aria-haspopup][aria-expanded="true"]'));

/**
 * Closes the editor on a click outside it, syncs its content when it loses focus, and reports
 * when focus leaves it while it is open for editing.
 *
 * @param {Object} options
 * @param {Ref<HTMLElement>} options.container the editor's root element
 * @param {Ref<boolean>} options.isFocused whether the editor content has focus
 * @param {Ref<boolean>} options.hasFocusWithin whether focus is anywhere in the editor: its
 *   content, its toolbars or its modals
 * @param {Function} options.isEditing whether the editor is open for editing
 * @param {Function} [options.isInsideBoundary] (target: Element) => whether a click on `target`
 *   outside the editor only syncs its content, leaving it open
 * @param {Function} options.syncContent emits the content if it changed
 * @param {Function} options.close syncs the content and closes the editor
 * @param {Function} options.leave reports that focus left the editor, after the content it
 *   wrote is synced
 */
export function useClickOutside({
  container,
  isFocused,
  hasFocusWithin,
  isEditing,
  isInsideBoundary = null,
  syncContent,
  close,
  leave,
}) {
  // A blur caused by a press syncs and reports once the press ends, so the re-render either
  // may cause cannot move the pressed target away before the click.
  let isPressing = false;
  let hasHeldSync = false;
  let hasHeldLeave = false;
  // Focus that went into one of its menus may never come back: a click outside can close the
  // menu and open another field. Then the editor was left, once it stops editing or is clicked
  // outside.
  let hasLeftIntoPopup = false;
  // Focus that goes nowhere may come back: a closing modal takes its focused button with it, and
  // the content takes focus a frame later. Such a leave counts only if focus is still out then.
  let pendingLeave = null;
  const cancelPendingLeave = () => {
    const wasPending = pendingLeave !== null;
    cancelAnimationFrame(pendingLeave);
    pendingLeave = null;
    return wasPending;
  };
  const isFocusNowhere = () => !document.activeElement || document.activeElement === document.body;

  const flushHeld = () => {
    const [sync, left] = [hasHeldSync, hasHeldLeave];
    hasHeldSync = false;
    hasHeldLeave = false;
    if (sync) syncContent();
    // Focus can come back during the press, as when a press in the content closes a modal.
    if (left && !hasFocusWithin.value) leave();
  };

  // One watcher, so that a blur that also moves focus out syncs before it reports.
  watch([isFocused, hasFocusWithin], ([focused, within], [wasFocused, wasWithin]) => {
    const blurred = wasFocused && !focused;
    // Focus moving into one of its popups, such as a toolbar menu, has not left it.
    const movedOut = wasWithin && !within && isEditing();
    const intoPopup = movedOut && hasOpenPopup(container.value);
    const left = movedOut && !intoPopup;
    hasLeftIntoPopup = !within && (hasLeftIntoPopup || intoPopup);
    if (isPressing) {
      hasHeldSync = hasHeldSync || blurred;
      hasHeldLeave = hasHeldLeave || left;
      return;
    }
    if (blurred) syncContent();
    if (!left) return;
    if (!isFocusNowhere()) {
      leave();
      return;
    }
    cancelPendingLeave();
    pendingLeave = requestAnimationFrame(() => {
      pendingLeave = null;
      if (!hasFocusWithin.value) leave();
    });
  });

  const handlePointerdown = () => {
    isPressing = true;
  };

  const handlePointerEnd = () => {
    isPressing = false;
    // Covers a press that ends without a click.
    setTimeout(flushHeld);
  };

  // Captured, so that clicks stopped on their way up (a Vuetify dialog stops all of them)
  // still count, and so this runs before the click's own handlers.
  const handleClick = event => {
    isPressing = false;
    const root = container.value;
    const isOutside = isEditing() && root && !root.contains(event.target) && !hasOpenPopup(root);
    if (!isOutside) {
      flushHeld();
      return;
    }
    const left = hasHeldLeave || hasLeftIntoPopup;
    hasHeldSync = false;
    hasHeldLeave = false;
    hasLeftIntoPopup = false;
    if (isInsideBoundary?.(event.target)) {
      syncContent();
    } else {
      // `close` syncs the content itself.
      close();
    }
    if (left) leave();
  };

  const listeners = [
    ['pointerdown', handlePointerdown],
    ['pointerup', handlePointerEnd],
    ['pointercancel', handlePointerEnd],
    // No pointerup may follow a context menu.
    ['contextmenu', handlePointerEnd],
    ['click', handleClick],
  ];
  let isListening = false;

  // Only an editor open for editing listens, so the many in view mode add nothing.
  const listen = () => {
    if (isListening) return;
    isListening = true;
    listeners.forEach(([type, handler]) => document.addEventListener(type, handler, true));
  };

  // A press still going on is over for this editor, and what it held is due now.
  const stopListening = () => {
    if (!isListening) return;
    isListening = false;
    listeners.forEach(([type, handler]) => document.removeEventListener(type, handler, true));
    isPressing = false;
    hasHeldLeave = cancelPendingLeave() || hasHeldLeave || hasLeftIntoPopup;
    hasLeftIntoPopup = false;
    flushHeld();
  };

  watch(isEditing, editing => (editing ? listen() : stopListening()), { immediate: true });

  // Reaches the parent only while the parent stays mounted: Vue stops a parent's
  // watchers before its children unmount, so a watcher relaying the update misses it.
  onBeforeUnmount(stopListening);
}
