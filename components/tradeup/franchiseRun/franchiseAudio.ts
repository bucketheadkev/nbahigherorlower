import { playH2HRowWinSound, playLevelUpSound, playResultsDefeatSound, playResultsVictorySound } from '@/lib/tradeup/gameAudio';

/**
 * One game result at a time. A fast simulation can finish several games inside one beat, so anything
 * that arrives while the last result is still sounding replaces whatever was waiting, and is heard
 * as soon as that gap is up. The sound that plays is always the latest result, never a pile of them.
 */
const GAP_MS = 500;
let lastAt = -1e9;
let waiting: boolean | null = null;
let timer = 0;

function speak(won: boolean) {
  lastAt = performance.now();
  playH2HRowWinSound(won);
}

function release() {
  timer = 0;
  if (waiting == null) return;
  const won = waiting;
  waiting = null;
  speak(won);
}

export function playFranchiseGameSound(won: boolean): void {
  const now = performance.now();
  if (now - lastAt >= GAP_MS && waiting == null) {
    speak(won);
    return;
  }
  waiting = won;
  if (!timer) timer = window.setTimeout(release, Math.max(0, GAP_MS - (now - lastAt)));
}

/** Drop a result that hasn't been heard yet, so a later, bigger sound isn't covered by it. */
export function hushFranchiseGameSounds(): void {
  waiting = null;
  if (timer) window.clearTimeout(timer);
  timer = 0;
}

/** A series, or the season, went the player's way. Distinct from a single game, and from the title. */
export function playFranchiseSeriesWinSound(): void {
  hushFranchiseGameSounds();
  playLevelUpSound(false);
}

export function playFranchiseSeriesLossSound(): void {
  hushFranchiseGameSounds();
  playResultsDefeatSound();
}

/** The championship. The strongest victory sting the game already has. */
export function playFranchiseCrownSound(): void {
  hushFranchiseGameSounds();
  playResultsVictorySound();
}
