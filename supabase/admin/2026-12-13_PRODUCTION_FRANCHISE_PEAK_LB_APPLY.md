# Production apply packet — Franchise + lifetime milestones + peak Bank LB

**DO NOT RUN until ops approval.** Target: `rqogjyjfatnyuoorvyix` only.  
Refuse any connection string containing `wxifsgypdyrruxybcrcw`.

Companion: `docs/PRODUCTION_FRANCHISE_ACTIVATION.md`.

## Safeguards

- Earnings remain **OFF** (`passive_enabled` / `classic_bonus_enabled` default false in Phase 1/2 SQL).
- Coin ledger constraint is **merge-widen only** in `20261213_1` — production already has the correct wide set; do not paste staging-only narrow CHECK repairs.
- Bank leaderboard RPC **signatures unchanged** (compatible with older app builds).
- `get_my_bank_balance` unchanged (Home / Franchise spendable).

## Backup (before apply)

1. Logical dump or table export of:  
   `bank_accounts`, `bank_ledger`, `coin_accounts`, `coin_ledger`,  
   `progression_state`, `progression_claims`, `wall_of_fame`.
2. Save function bodies:

```sql
-- paste results into the rollback ticket
select pg_get_functiondef('public.bank_post(uuid,bigint,text,text,jsonb)'::regprocedure);
select pg_get_functiondef('public.get_bank_leaderboard_top(integer)'::regprocedure);
select pg_get_functiondef('public.get_my_bank_leaderboard_rank()'::regprocedure);
select pg_get_functiondef('public._progression_snapshot(uuid)'::regprocedure);
select pg_get_functiondef('public.claim_progression_reward(text)'::regprocedure);
select pg_get_constraintdef(oid) from pg_constraint
 where conname in ('bank_ledger_kind_check','coin_ledger_kind_check');
```

## Apply order (SQL editor)

Paste each file in full, wait for success, then next:

1. `../migrations/20261212_1_franchise_tycoon.sql`
2. `../migrations/20261212_2_franchise_tycoon_earnings.sql`
3. `../migrations/20261213_1_bank_milestones_lifetime_and_coin_kinds.sql`
4. `../migrations/20261213_2_bank_leaderboard_peak.sql`

## Immediate verify

```sql
select to_regclass('public.tycoon_ownership') is not null as tycoon_ok;
select passive_enabled, classic_bonus_enabled from public.tycoon_settings where id;
-- expect false, false

select pg_get_functiondef('public.get_bank_leaderboard_top(integer)'::regprocedure)
  like '%peak_balance%' as lb_is_peak;

select column_name from information_schema.columns
 where table_schema='public' and table_name='bank_accounts' and column_name='peak_balance';

-- claimable bank keys must not include bank:5+ for a $10B peak account sample
-- (use a test account or staging mirror; do not invent production writes here)
```

## Rollback snippets

### A) Peak leaderboard → current balance (restore saved defs)

Re-run the saved pre-apply `bank_post`, `get_bank_leaderboard_top`, and `get_my_bank_leaderboard_rank` bodies from the backup ticket.  
Leaving `peak_balance` in place is safe (unused by old RPCs).

### B) Lifetime milestones → prior cycling behavior

Restore saved `_progression_snapshot` + `claim_progression_reward` from backup.

### C) Disable Franchise earnings (if flipped)

```sql
select public.tycoon_admin_set_earnings(false, false);
```

### D) Hide Franchise UI without DB rollback

Set Vercel / iOS env `NEXT_PUBLIC_FRANCHISE_TYCOON_UI=0` and redeploy / rebuild.

### E) Full Franchise schema removal (destructive — last resort)

```sql
drop trigger if exists tycoon_on_classic_run_trg on public.user_leaderboard_runs;
-- then drop tycoon_* functions/tables only with explicit product approval
```

## After website deploy

1. Confirm Franchise tab visible on 1brun.com.  
2. Confirm Bank board numbers match peaks for known accounts.  
3. Confirm Home Bank chip matches spendable `get_my_bank_balance`.  
4. Enable earnings only with explicit approval.
