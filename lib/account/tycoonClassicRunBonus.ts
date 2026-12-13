/**
 * Resolve Franchise Classic completion bonus after a verified run submit.
 * Server posts `tycoon_classic_bonus` via AFTER INSERT on user_leaderboard_runs;
 * clients may SELECT their own bank_ledger rows.
 */

import { getSupabaseBrowserClient } from '@/lib/supabase/client';

export type ClassicRunBankCredits = {
  /** classic_run_bonus (rollover surplus above $1B). */
  rollover: number;
  /** tycoon_classic_bonus (Franchise daily completion bonus). */
  franchiseBonus: number;
};

function asCash(value: unknown): number {
  const n = Math.round(Number(value) || 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Read ledger credits for a verified leaderboard run id (server UUID).
 * Returns zeros when the run id is missing or rows are not visible yet.
 */
export async function fetchClassicRunBankCredits(runId: string | null | undefined): Promise<ClassicRunBankCredits> {
  const id = typeof runId === 'string' ? runId.trim() : '';
  if (!id) return { rollover: 0, franchiseBonus: 0 };
  try {
    const { data, error } = await getSupabaseBrowserClient()
      .from('bank_ledger')
      .select('kind, amount')
      .eq('source_ref', id)
      .in('kind', ['classic_run_bonus', 'tycoon_classic_bonus']);
    if (error || !Array.isArray(data)) return { rollover: 0, franchiseBonus: 0 };
    let rollover = 0;
    let franchiseBonus = 0;
    for (const row of data) {
      const kind = String((row as { kind?: unknown }).kind ?? '');
      const amount = asCash((row as { amount?: unknown }).amount);
      if (kind === 'classic_run_bonus') rollover = amount;
      if (kind === 'tycoon_classic_bonus') franchiseBonus = amount;
    }
    return { rollover, franchiseBonus };
  } catch {
    return { rollover: 0, franchiseBonus: 0 };
  }
}

/** Short retry for rare replica lag after classic_run_submit. */
export async function fetchClassicRunBankCreditsWithRetry(
  runId: string | null | undefined,
  opts?: { attempts?: number; delayMs?: number },
): Promise<ClassicRunBankCredits> {
  const attempts = Math.max(1, opts?.attempts ?? 3);
  const delayMs = Math.max(0, opts?.delayMs ?? 120);
  let last: ClassicRunBankCredits = { rollover: 0, franchiseBonus: 0 };
  for (let i = 0; i < attempts; i += 1) {
    last = await fetchClassicRunBankCredits(runId);
    if (last.rollover > 0 || last.franchiseBonus > 0) return last;
    if (i + 1 < attempts && delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  return last;
}
