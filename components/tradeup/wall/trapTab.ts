/** Keeps Tab inside a full-screen dialog. */
export function trapTab(e: KeyboardEvent, root: HTMLElement | null) {
  if (e.key !== 'Tab' || !root) return;
  const stops = [...root.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')].filter((el) => el.offsetParent !== null);
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (!first || !last) return;
  const now = document.activeElement;
  if (e.shiftKey ? now === first || !root.contains(now) : now === last || !root.contains(now)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}
