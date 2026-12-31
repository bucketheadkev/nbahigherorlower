/**
 * 1B Run Pro + Beat the Pro RPCs. Every rule (who is Pro, what a claim pays, which run can be
 * featured, who won) lives in supabase/migrations/20261228_1_pro_membership.sql and
 * 20261229_3_player_hub_cash_cups.sql; this file only carries requests and answers.
 */

import { applyAuthoritativeServerBankBalance } from '@/hooks/useBankBalance';
import { mirrorProUntil } from '@/lib/purchases';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { deferCoinSync, getCoinRevision, hasInFlightCoinSpends, setXpCoins } from '@/lib/tradeup/xp/storage';
import type { Position } from '@/lib/tradeup/types';
import { fillRunLineups } from '@/lib/pro/runLineups';

export interface LineupSeat {
  slot: Position;
  player_id: string;
  team: string;
  era: string;
  value?: number;
}

export type CompetitionStatus = 'live' | 'won' | 'defended' | 'void';

export interface BtpSubmission {
  id: string;
  session_id: string;
  value: number;
  status: 'pending' | 'featured' | 'completed' | 'rejected' | 'withdrawn' | 'replaced';
  reject_reason: string | null;
  created_at: string;
  competition: {
    status: CompetitionStatus;
    ends_at: string;
    attempts: number;
    payout: number;
    winner: string | null;
  } | null;
}

export interface ProState {
  server_now: string;
  active: boolean;
  until: string | null;
  auto_renew: boolean;
  in_grace: boolean;
  simulated: boolean;
  welcome_received: boolean;
  daily: { amount: number; claimed: boolean; resets_at: string };
  coins_balance: number;
  submissions: BtpSubmission[];
  front_office: { pending: number; approved: number; declined: number };
  is_admin: boolean;
  dev_tools: boolean;
}

export type FrontOfficeStatus = 'pending' | 'approved' | 'declined';

export interface FrontOfficeRequest {
  id: string;
  player_name: string;
  team_id: string;
  era: string;
  position: Position;
  suggested_value: number;
  reasoning: string | null;
  status: FrontOfficeStatus;
  review_note: string | null;
  reviewed_at: string | null;
  created_at: string;
  username?: string | null;
  hidden?: boolean;
}

/** What everyone can read about a request: no author and no reasoning. */
export interface PublicRequest {
  id: string;
  player_name: string;
  team_id: string;
  era: string;
  position: Position;
  suggested_value: number;
  status: FrontOfficeStatus;
  review_note: string | null;
  reviewed_at: string | null;
  created_at: string;
  mine: boolean;
}

export interface PublicRequests {
  counts: Record<FrontOfficeStatus, number>;
  requests: PublicRequest[];
}

/** A finished $1B+ run and whether it can be featured. */
export interface SubmittableRun {
  session_id: string;
  completed_at: string;
  value: number;
  eligible: boolean;
  reason: string | null;
  lineup: LineupSeat[];
}

export interface MyRuns {
  runs: SubmittableRun[];
  pro: boolean;
  active: BtpSubmission | null;
}

export interface CupPrize {
  from: number;
  to: number;
  bank?: number;
  avatar?: string;
}

/** A scheduled Cash Cup. Entry is paid in coins; prizes are Bank Money and avatars. */
export interface CashCup {
  id: string;
  slug: string;
  title: string;
  mode: string;
  art: string | null;
  phase: 'soon' | 'open' | 'live' | 'settling' | 'settled';
  entry_opens_at: string;
  starts_at: string;
  ends_at: string;
  entry_fee_coins: number;
  entries: number;
  max_entries: number | null;
  prizes: CupPrize[];
  me: { status: string; score: number | null; placement: number | null } | null;
}

export interface CashCupsState {
  server_now: string;
  entries_enabled: boolean;
  cups: CashCup[];
}

export interface FrontOfficeDraft {
  name: string;
  team: string;
  era: string;
  position: Position;
  value: number;
  reasoning: string;
}

export interface BtpCompetition {
  id: string;
  status: CompetitionStatus;
  pro: string;
  is_mine: boolean;
  target: number;
  prize: number;
  defense_prize: number;
  attempts: number;
  starts_at: string;
  ends_at: string;
  settled_at: string | null;
  /** Who is in the featured lineup, without values. Missing on servers that still keep it hidden while live. */
  jerseys?: LineupSeat[] | null;
  /** The full lineup, once the competition has ended. */
  pro_lineup: LineupSeat[] | null;
  winner: { name: string; total: number; is_me?: boolean; lineup: LineupSeat[] } | null;
}

export interface BtpAttempt {
  id: string;
  competition_id: string;
  attempt_no: number;
  status: 'open' | 'won' | 'short' | 'late' | 'forfeit';
  round: number;
  board: { team: string; era: string } | null;
  reroll: 'team' | 'era' | null;
  stuck: boolean;
  picks: LineupSeat[];
  total: number | null;
  bank_balance?: number | null;
}

export interface BtpState {
  server_now: string;
  signed_in: boolean;
  competition: BtpCompetition | null;
  previous: BtpCompetition | null;
  /** The next daily draw, and how many member runs are in it. */
  next_draw_at?: string;
  entrants?: number;
  /** What the next competition pays: the first challenger to win, or an unbeaten Pro. */
  prize?: number;
  defense_prize?: number;
  max_attempts: number;
  attempts_used: number;
  my_best: number | null;
  open_attempt: BtpAttempt | null;
}

export interface BtpRunCheck {
  eligible: boolean;
  reason: string | null;
  target: number | null;
  pro: boolean;
  active: BtpSubmission | null;
}

export type DevAction =
  | 'activate'
  | 'renew'
  | 'cancel'
  | 'expire'
  | 'reset_rewards'
  | 'btp_feature_mine'
  | 'btp_feature_rival'
  | 'btp_win'
  | 'btp_expire'
  | 'btp_next'
  | 'btp_clear'
  | 'btp_reset_attempts';

export type Result<T> = { ok: true; data: T; error?: undefined } | { ok: false; error: string; data?: undefined };

/** The functions aren't on this backend yet. */
const MISSING = new Set(['PGRST202', '42883', '42P01']);

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<Result<T>> {
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc(fn, args);
    if (!error) return { ok: true, data: data as T };
    if (MISSING.has(error.code)) return { ok: false, error: 'unavailable' };
    // Our own refusals are a bare word; anything else is not for players to read.
    return { ok: false, error: /^[a-z_]+$/i.test(error.message ?? '') ? error.message : 'network' };
  } catch {
    return { ok: false, error: 'network' };
  }
}

/** Puts a server coin balance on screen unless a purchase made meanwhile is still settling. */
function applyCoins(balance: number, revision: number): void {
  if (hasInFlightCoinSpends() || revision !== getCoinRevision()) deferCoinSync(true);
  else setXpCoins(balance);
}

async function proCall<T extends ProState>(fn: string, args?: Record<string, unknown>): Promise<Result<T>> {
  const revision = getCoinRevision();
  const res = await rpc<T>(fn, args);
  if (res.ok) {
    applyCoins(res.data.coins_balance, revision);
    // A lapsed period keeps its date; on a phone with a slow clock that date could still be ahead.
    mirrorProUntil(res.data.active ? res.data.until : null);
  }
  return res;
}

export const fetchProState = () => proCall<ProState>('pro_state');

export const runDevAction = (action: DevAction) =>
  proCall<ProState & { welcome_coins?: number }>('pro_dev_action', { p_action: action });

export async function claimProDaily(): Promise<Result<{ granted: number; coins_balance: number; resets_at: string }>> {
  const revision = getCoinRevision();
  const res = await rpc<{ granted: number; coins_balance: number; resets_at: string }>('pro_claim_daily');
  if (res.ok) applyCoins(res.data.coins_balance, revision);
  return res;
}

export const submitFrontOffice = (d: FrontOfficeDraft) =>
  rpc<FrontOfficeRequest>('front_office_submit', {
    p_player_name: d.name.trim(),
    p_team: d.team,
    p_era: d.era,
    p_position: d.position,
    p_value: d.value,
    p_reasoning: d.reasoning.trim() || null,
  });
export const fetchFrontOffice = () => rpc<FrontOfficeRequest[]>('front_office_list');
export const fetchFrontOfficeQueue = (status: FrontOfficeStatus) =>
  rpc<{ pending: number; requests: FrontOfficeRequest[] }>('front_office_admin_list', { p_status: status });
export const hideFrontOffice = (id: string, hidden: boolean) =>
  rpc<FrontOfficeRequest>('front_office_admin_hide', { p_id: id, p_hidden: hidden });
export const fetchPlayerRequests = (status: FrontOfficeStatus | null, before: string | null) =>
  rpc<PublicRequests>('player_requests_public', { p_status: status, p_before: before });
export const reviewFrontOffice = (id: string, decision: 'approved' | 'declined', note: string) =>
  rpc<FrontOfficeRequest>('front_office_admin_review', { p_id: id, p_decision: decision, p_note: note.trim() || null });

export const fetchBtpState = () => rpc<BtpState>('btp_state');
export const beginAttempt = (competition: string) => rpc<BtpAttempt>('btp_attempt_begin', { p_competition: competition });
export const spinAttempt = (attempt: string) => rpc<BtpAttempt>('btp_attempt_spin', { p_attempt: attempt });
export const rerollAttempt = (attempt: string, kind: 'team' | 'era') =>
  rpc<BtpAttempt>('btp_attempt_reroll', { p_attempt: attempt, p_kind: kind });
export const moveAttempt = (attempt: string, from: string, to: string) =>
  rpc<BtpAttempt>('btp_attempt_move', { p_attempt: attempt, p_from: from, p_to: to });
export const forfeitAttempt = (attempt: string) => rpc<BtpAttempt>('btp_attempt_forfeit', { p_attempt: attempt });

/** The fifth pick scores the lineup. A win is already in the Bank when this returns. */
export async function pickAttempt(attempt: string, playerId: string, slot: string): Promise<Result<BtpAttempt>> {
  const res = await rpc<BtpAttempt>('btp_attempt_pick', { p_attempt: attempt, p_player_id: playerId, p_slot: slot });
  if (res.ok && typeof res.data.bank_balance === 'number') applyAuthoritativeServerBankBalance(res.data.bank_balance);
  return res;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Only runs the server played along with carry a session id; older and guest runs don't. */
export async function checkRun(runId: string): Promise<Result<BtpRunCheck>> {
  if (!UUID.test(runId)) return { ok: true, data: { eligible: false, reason: 'not_verified', target: null, pro: false, active: null } };
  return rpc<BtpRunCheck>('btp_check_run', { p_session: runId });
}
/** The account's best eligible-or-not $1B+ runs. `runId` makes sure one particular run is among them. */
export async function fetchMyRuns(runId: string | null): Promise<Result<MyRuns>> {
  const res = await rpc<MyRuns>('btp_my_runs', { p_session: runId && UUID.test(runId) ? runId : null });
  if (!res.ok) return res;
  return { ok: true, data: { ...res.data, runs: await fillRunLineups(res.data.runs ?? []) } };
}
export const submitRun = (runId: string) => rpc<BtpSubmission>('btp_submit_run', { p_session: runId });
export const withdrawSubmission = () => rpc<unknown>('btp_withdraw_submission');

export const fetchCashCups = () => rpc<CashCupsState>('cash_cups_state');

export async function enterCashCup(cup: string): Promise<Result<{ ok: true; coins_balance: number }>> {
  const revision = getCoinRevision();
  const res = await rpc<{ ok: true; coins_balance: number }>('cash_cup_enter', { p_cup: cup });
  if (res.ok) applyCoins(res.data.coins_balance, revision);
  return res;
}

const ERRORS: Record<string, string> = {
  network: 'No connection. Please try again.',
  unavailable: 'This isn’t available yet. Please check back soon.',
  pro_required: 'This is for Pro members.',
  account_required: 'Sign in to continue.',
  admin_required: 'This page is for administrators.',
  invalid_name: 'Enter the player’s full name.',
  invalid_team: 'Choose a team.',
  invalid_era: 'Choose an era.',
  invalid_position: 'Choose a position.',
  invalid_value: 'Enter a value from $1 million to $1 billion.',
  reasoning_too_long: 'Keep the reasoning under 500 characters.',
  already_in_game: 'That player is already in the game for this team and era.',
  duplicate_request: 'You already requested this player for this team and era.',
  too_many_pending: 'You’ve reached the limit of open requests. We’ll review them soon.',
  submission_live: 'Your run is being featured right now. Submit another when it ends.',
  already_featured: 'This run has already been featured.',
  own_run: 'This is your run. Other players are trying to beat it.',
  no_attempts_left: 'You’ve used all three attempts.',
  competition_closed: 'This competition has ended.',
  attempt_closed: 'This attempt has ended.',
  invalid_pick: 'That player can’t go there. Choose another.',
  invalid_move: 'That player can’t move there.',
  competition_running: 'A competition is still live. End it first.',
  entries_closed: 'Entries are closed.',
  cup_full: 'This Cash Cup is full.',
  insufficient_coins: 'You don’t have enough coins to enter.',
  developer_required: 'Only developer accounts can do this.',
  already_active: 'Pro is already active on this account.',
  dev_tools_disabled: 'Developer controls are off on this server.',
};

export function proErrorText(error: string): string {
  return ERRORS[error] ?? 'Something went wrong. Please try again.';
}

/** Why a finished run can't be featured. */
const INELIGIBLE: Record<string, string> = {
  not_verified: 'This run wasn’t recorded by our server, so it can’t be replayed for everyone.',
  below_goal: 'Only runs worth $1 billion or more can be featured.',
  perks_used: 'Runs that used perks can’t be featured.',
  paid_rerolls: 'Runs that used paid rerolls can’t be featured.',
  not_reproducible: 'This run can’t be replayed exactly, so it can’t be featured.',
  already_featured: 'This run has already been featured.',
};

export function ineligibleText(reason: string | null): string {
  return INELIGIBLE[reason ?? ''] ?? 'This run can’t be featured.';
}

/** Short card label for a run that can't enter the draw. */
export function ineligibleLabel(reason: string | null): string {
  switch (reason) {
    case 'perks_used':
      return 'Perks used';
    case 'paid_rerolls':
      return 'Paid rerolls';
    case 'below_goal':
      return 'Under $1B today';
    case 'already_featured':
      return 'Already featured';
    case 'not_reproducible':
      return 'Can’t be replayed';
    case 'not_verified':
      return 'Not recorded';
    default:
      return 'Can’t be featured';
  }
}
