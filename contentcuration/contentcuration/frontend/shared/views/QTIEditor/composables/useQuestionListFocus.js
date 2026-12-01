import { nextTick, onBeforeUnmount, onMounted, watch } from 'vue';

let lastFocusedCard;

export default function useQuestionListFocus(items, container, fallback) {
  function rememberCard(event) {
    if (!event.target.closest('#k-overlay')) {
      lastFocusedCard = event.target.closest('[data-assessment-id]');
    }
  }
  onMounted(() => document.addEventListener('focusin', rememberCard));
  onBeforeUnmount(() => {
    document.removeEventListener('focusin', rememberCard);
    if (container()?.contains(lastFocusedCard)) lastFocusedCard = null;
  });

  watch(
    () => items().map(item => item.assessment_id),
    (ids, previousIds) => {
      const focused = document.activeElement;
      const list = container();
      // Tippy 4 exposes the trigger as reference on its popper instance.
      const trigger = focused?.closest('.tippy-popper')?._tippy?.reference;
      const inOverlay = Boolean(focused?.closest('#k-overlay'));
      const owner = trigger ?? (inOverlay ? lastFocusedCard : focused);
      if (!owner || !list?.contains(owner)) return;
      const card = owner.closest('[data-assessment-id]');
      const id = card?.dataset.assessmentId;
      nextTick(() => {
        if (document.activeElement !== document.body && document.activeElement !== focused) return;
        if (inOverlay && focused.isConnected) return;
        if (ids.includes(id)) {
          if (!focused.isConnected || focused.disabled) {
            card.focus();
          } else if (document.activeElement === document.body) {
            focused.focus();
          }
          return;
        }
        if (!card) {
          if (!focused.isConnected) fallback()?.focus();
          return;
        }
        const cards = list.querySelectorAll('[data-assessment-id]');
        const next = cards[previousIds.indexOf(id)];
        (next ?? cards[cards.length - 1] ?? fallback())?.focus();
      });
    },
  );
}
