/** Openers for the membership screen and the places it links to (same idea as openShop.ts). */

import type { SubmittableRun } from './api';

export const OPEN_PRO_EVENT = 'oneb:open-pro';
export const OPEN_BTP_EVENT = 'oneb:open-beat-the-pro';
export const OPEN_MY_RUNS_EVENT = 'oneb:open-my-runs';
export const OPEN_SUBMIT_EVENT = 'oneb:open-submit-run';
export const OPEN_REQUEST_EVENT = 'oneb:open-player-request';

const send = (name: string, detail?: unknown) => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(name, { detail }));
};

/** Pass 'run' when the player got here from a lineup they want to submit (see chosenRun). */
export const requestOpenPro = (from?: 'run') => send(OPEN_PRO_EVENT, from ?? null);
/** Cash Cups, where Beat the Pro lives. */
export const requestOpenBeatThePro = () => send(OPEN_BTP_EVENT);
export const requestOpenMyRuns = () => send(OPEN_MY_RUNS_EVENT);
/** The one run submission flow. Pass a run to open it already chosen. */
export const requestOpenSubmitRun = (runId?: string) => send(OPEN_SUBMIT_EVENT, runId ?? null);
/** Player Hub, on its Request side. */
export const requestOpenPlayerRequest = () => send(OPEN_REQUEST_EVENT);

/**
 * The run a player picked before joining Pro. It outlives the sheet, the membership screen and the
 * App Store's own purchase window, including a reload on the way back.
 */
const KEY = 'oneb:submit-run:v1';
let chosen: SubmittableRun | null | undefined;

export function chosenRun(): SubmittableRun | null {
  if (chosen !== undefined) return chosen;
  chosen = null;
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) chosen = JSON.parse(raw) as SubmittableRun;
  } catch {
    /* private mode */
  }
  return chosen;
}

export function setChosenRun(run: SubmittableRun | null): void {
  chosen = run;
  try {
    if (run) sessionStorage.setItem(KEY, JSON.stringify(run));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* private mode */
  }
}
