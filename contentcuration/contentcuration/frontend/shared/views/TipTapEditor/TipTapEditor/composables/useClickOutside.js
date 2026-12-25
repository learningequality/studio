import { onBeforeUnmount, watch } from 'vue';

// A popup can render outside the editor: the toolbar's menus in an overlay, or a panel a node
// view opens beside the editor, such as an inline choice chip's options. While one is open, a
// click is either on it or dismisses it. KDropdownMenu emits no open or close, so its
// trigger's ARIA state is the only signal, and any trigger inside the editor that sets both
// attributes keeps it open the same way; docs/rich_text_editor.md states this for consumers.
const hasOpenPopup = container =>
  Boolean(container.querySelector('[aria-haspopup][aria-expanded="true"]'));

/**
 * Closes the editor on a click outside it, and syncs its content when it loses focus.
 *
 * @param {Object} options
 * @param {Ref<HTMLElement>} options.container the editor's root element
 * @param {Ref<boolean>} options.isFocused whether the editor content has focus
 * @param {Function} options.isEditing whether the editor is open for editing
 * @param {Function} [options.isInsideBoundary] (target: Element) => whether a click on `target`
 *   outside the editor only syncs its content, leaving it open
 * @param {Function} options.syncContent emits the content if it changed
 * @param {Function} options.close syncs the content and closes the editor
 */
export function useClickOutside({
  container,
  isFocused,
  isEditing,
  isInsideBoundary = null,
  syncContent,
  close,
}) {
  // A blur caused by a press syncs once the press ends, so the re-render it may cause
  // cannot move the pressed target away before the click.
  let isPressing = false;
  // The browser sends the click of a press released elsewhere to the nearest common ancestor.
  let pressStartedInside = false;
  let hasHeldSync = false;

  const flushHeldSync = () => {
    if (!hasHeldSync) return;
    hasHeldSync = false;
    syncContent();
  };

  watch(isFocused, (focused, wasFocused) => {
    if (!wasFocused || focused) return;
    if (isPressing) {
      hasHeldSync = true;
    } else {
      syncContent();
    }
  });

  const handlePointerdown = event => {
    isPressing = true;
    pressStartedInside = Boolean(container.value?.contains(event.target));
  };

  const handlePointerEnd = () => {
    setTimeout(() => {
      if (!isPressing) pressStartedInside = false;
    });
    isPressing = false;
    // Covers a press that ends without a click.
    setTimeout(flushHeldSync);
  };

  // Captured, so that clicks stopped on their way up (a Vuetify dialog stops all of them)
  // still count, and so this runs before the click's own handlers.
  const handleClick = event => {
    const root = container.value;
    const isOutside =
      isEditing() &&
      root &&
      !pressStartedInside &&
      !root.contains(event.target) &&
      !hasOpenPopup(root);
    if (!isOutside) {
      flushHeldSync();
      return;
    }
    hasHeldSync = false;
    if (isInsideBoundary?.(event.target)) {
      syncContent();
    } else {
      // `close` syncs the content itself.
      close();
    }
  };

  const listeners = [
    ['pointerdown', handlePointerdown],
    ['pointerup', handlePointerEnd],
    ['pointercancel', handlePointerEnd],
    ['click', handleClick],
  ];
  let isListening = false;

  // Only an editor open for editing listens, so the many in view mode add nothing.
  const listen = () => {
    if (isListening) return;
    isListening = true;
    pressStartedInside = false;
    listeners.forEach(([type, handler]) => document.addEventListener(type, handler, true));
  };

  // A press still going on is over for this editor, and its held sync is due now.
  const stopListening = () => {
    if (!isListening) return;
    isListening = false;
    listeners.forEach(([type, handler]) => document.removeEventListener(type, handler, true));
    isPressing = false;
    flushHeldSync();
  };

  watch(isEditing, editing => (editing ? listen() : stopListening()), { immediate: true });

  // Reaches the parent only while the parent stays mounted: Vue stops a parent's
  // watchers before its children unmount, so a watcher relaying the update misses it.
  onBeforeUnmount(stopListening);
}
