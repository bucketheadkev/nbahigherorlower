import { playAccountSuccessSound, playCue, playLevelUpSound, playResultsDefeatSound, playShopTapSound, type CueHandle } from '@/lib/tradeup/gameAudio';

/**
 * Everything Franchise plays, apart from the bank reveal and the reward collection, which keep the
 * game's own sounds. Cues named fran_* belong to this mode only (scripts/generate-franchise-sounds.mjs).
 */

/** Every ordinary button, tile, tab and close: one sound throughout the mode. */
export const playTap = (): void => playShopTapSound();

/* ---------- The draft ---------- */

/** The drum turning. Returns its stop, for a spin that is cut short. */
export const playSpin = (): CueHandle => playCue('fran_spin', { joinLate: true, force: true });
export const playLand = (): void => void playCue('fran_land');
export const playSelect = (): void => void playCue('fran_select');
export const playSign = (): void => void playCue('fran_sign');

/* ---------- Results ---------- */

let pending = 0;
let streak = 0;
/** A run of wins walks a short scale up and back, so 82 of them never hammer one note. */
const STEPS = [1, 1.1225, 1.2599, 1.1225];

export function playGameResult(won: boolean): void {
  streak = won ? streak + 1 : 0;
  if (won) playCue('fran_game_win', { rate: STEPS[(streak - 1) % STEPS.length] });
  else playCue('fran_game_loss');
}

/** The bigger sound that follows the last game, after a breath. Only one can ever be waiting. */
function follow(play: () => void): void {
  window.clearTimeout(pending);
  pending = window.setTimeout(play, 520);
}
/** Leaving the screen takes the unheard sound with it. */
export const hushResults = (): void => window.clearTimeout(pending);

export function playSeasonEnd(seed: number): void {
  follow(() => (seed <= 6 ? playLevelUpSound(false) : seed <= 10 ? playAccountSuccessSound() : playResultsDefeatSound()));
}
export function playPlayInEnd(survived: boolean): void {
  follow(() => (survived ? void playCue('shot_achieve') : playResultsDefeatSound()));
}
/** Each round is bigger than the last. The Finals win stays silent here: the trophy screen has its own. */
export function playSeriesEnd(round: number, won: boolean): void {
  if (won && round === 3) return;
  follow(() => (won ? void playCue((['fran_series_1', 'fran_series_2', 'fran_series_3'] as const)[round]!) : playResultsDefeatSound()));
}
/** World Champions. Returns its stop, for leaving the celebration early. */
export const playTitle = (): CueHandle => playCue('fran_title');
