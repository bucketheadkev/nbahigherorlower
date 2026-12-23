/**
 * Size a one-line number so its widest value fits its parent. Measured once with the final text,
 * so a count-up never changes size part way.
 */
export function fitText(el: HTMLElement | null, widest: string, maxPx: number): void {
  const box = el?.parentElement;
  if (!el || !box) return;
  const now = el.textContent;
  el.style.fontSize = `${maxPx}px`;
  el.textContent = widest;
  const room = box.clientWidth;
  const need = el.scrollWidth;
  el.textContent = now;
  if (room > 0 && need > room) el.style.fontSize = `${Math.floor((maxPx * room) / need)}px`;
}
