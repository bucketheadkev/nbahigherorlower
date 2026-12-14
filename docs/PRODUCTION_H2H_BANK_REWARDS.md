# Production packet — Private 1v1 Bank rewards

**Status:** prepared — **do not apply until explicit ops approval.**  
**Branch:** `feature/home-xp-progression`  
**Production project:** `rqogjyjfatnyuoorvyix`  
**Staging project:** `wxifsgypdyrruxybcrcw` (validated)

## What this ships

- Winner of a **private free** 1v1 Classic or Trivia match receives **$5,000,000** Bank via `bank_post` (`kind = h2h_win`).
- Loser / draw / forfeit / disconnect / timeout / abandoned: **$0** Bank.
- Cap: **3 rewarded wins / $15M per permanent account per America/Los_Angeles day**.
- XP unchanged (winner 150, loser/tie 50; forfeiter still earns no XP).
- Coin wagering stays **off** (`H2H_COIN_WAGERS_ENABLED = false`).

## Migration (single file)

Apply **exactly once** on production after backup:

1. `supabase/migrations/20261214_1_h2h_bank_rewards.sql`

Safeguards already in SQL:

- `bank_ledger_kind_check` is **merge-widen only** (adds `h2h_win`).
- Awards only when `match_kind = 'friend'`, `entry_fee = 0`, both users permanent, no forfeit, decisive winner.
- Idempotent `source_ref`: `h2h_bank:{classic|trivia}:{room_id}:m{seq}`.
- Per-winner advisory lock prevents concurrent over-cap.

## Pre-apply backup

```sql
-- Save constraint + peak LB / bank_post defs if not already backed up
select pg_get_constraintdef(oid) from pg_constraint where conname = 'bank_ledger_kind_check';
select pg_get_functiondef('public.bank_post(uuid,bigint,text,text,jsonb)'::regprocedure);
select pg_get_functiondef('public.get_bank_leaderboard_top(integer)'::regprocedure);
select pg_get_functiondef('public._h2h_trivia_finish(public.h2h_trivia_matches)'::regprocedure);
```

Optional table snapshot: `bank_accounts`, `bank_ledger` (counts + recent rows).

## Post-apply verify (read-only)

```sql
select to_regprocedure(
  'public._h2h_try_award_bank_win(uuid,uuid,smallint,smallint,text,uuid,integer,bigint,text)'
) is not null as award_fn;

select tgname from pg_trigger
 where tgrelid = 'public.h2h_matches'::regclass and tgname = 'bank_on_h2h_finish_trg';

select pg_get_constraintdef(oid) like '%h2h_win%' as kind_has_h2h_win
from pg_constraint where conname = 'bank_ledger_kind_check';
```

Smoke (staging pattern already green): two permanent accounts, free friend room, completed non-forfeit win → one `h2h_win` ledger row + peak raise; forfeit/timeout → zero `h2h_win`.

## Rollback

### A) Disable awards immediately (keep schema)

```sql
drop trigger if exists bank_on_h2h_finish_trg on public.h2h_matches;
-- Restore prior _h2h_trivia_finish body from pre-apply backup (XP-only version).
```

Client kill-switch (optional): stop showing chips by not shipping UI, or hide via a future flag — awards are server-side.

### B) Stop new posts but keep history

Leave trigger dropped; historical `h2h_win` ledger rows remain (do not delete player balances unless product explicitly demands clawback).

### C) Full reverse (last resort)

1. Drop trigger `bank_on_h2h_finish_trg`.
2. Restore backed-up `_h2h_trivia_finish`.
3. Drop functions: `_h2h_try_award_bank_win`, `get_h2h_bank_reward`, `get_my_h2h_bank_daily`, helpers.
4. Optionally remove `h2h_win` from `bank_ledger_kind_check` **only if** no ledger rows use it.

## App deploy order

1. Apply SQL on production (earnings/Bank path live for any build that finishes matches).
2. Deploy website / iOS build that includes results UI (`+$5M BANK · n/3`).
3. Older clients still get server Bank credits; they simply omit the new chip until updated.

## Not in this packet

- Production SQL apply
- Vercel / App Store deploy
- Coin entry fees / wagering
- Clawback of staging test credits
