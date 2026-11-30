/**
 * Tabs on until focus leaves the chip list holding `list`, as a keyboard author leaves it, for at
 * most ten presses. The list reports leaving a frame later, so this waits for it.
 *
 * @param {object} user - A user-event instance
 * @param {HTMLElement} list - The chip list's list element
 */
export async function tabOutOf(user, list) {
  const field = list.closest('.chip-list-field');
  for (let presses = 0; presses < 10 && field.contains(document.activeElement); presses++) {
    await user.tab();
  }
  await new Promise(resolve => requestAnimationFrame(resolve));
}
