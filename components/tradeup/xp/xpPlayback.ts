/**
 * Which runs / matches have already played their XP fill, and which have handed over a level-up.
 * Shared by every XP display, so a later screen shows the same gain settled instead of replaying it.
 */
export const xpPlayed = new Set<string>();
export const xpPresented = new Set<string>();
