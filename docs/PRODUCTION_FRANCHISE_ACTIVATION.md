# Production readiness — Franchise Tycoon + peak Bank leaderboard

**Status:** reviewed for apply — **do not execute until explicit ops approval.**  
**Branch:** `feature/home-xp-progression`  
**Production project:** `rqogjyjfatnyuoorvyix` (1brun.com)  
**Staging project:** `wxifsgypdyrruxybcrcw` (validated)

## Read-only production review (2026-12-13)

| Area | Production today | Action |
|------|------------------|--------|
| Franchise Tycoon tables / RPCs / trigger | **Absent** | Apply Phase 1+2 migrations |
| Earnings flags | n/a | Leave **OFF** after apply until product flip |
| `bank_peak()` | Present | Reuse; no change to definition required |
| Bank leaderboard | Ranks **current** `balance` | Apply peak leaderboard migration |
| Lifetime Bank milestones (`bank:1..4`) | Not capped (still cycles) | Apply lifetime-cap migration |
| `coin_ledger_kind_check` | Already includes `run_award`, `spend`, `welcome`, … | **Do not replace with staging-only narrow set** — lifetime migration only **widens** via merge |
| `bank_ledger_kind_check` | Missing `tycoon_*` kinds | Phase 1 merge adds them safely |
| Existing balances / WOF / claims | Intact | Peak backfill + Franchise spend leave them alone |

## What ships in the app (this branch)

- Franchise Tycoon UI **enabled** (`isFranchiseTycoonUiEnabled` default on; kill switch `NEXT_PUBLIC_FRANCHISE_TYCOON_UI=0`).
- Classic results show Franchise bonus separately from rollover.
- Bank leaderboard client comments + Home copy: rank by highest Bank ever.
- Lifetime Bank milestone cap in client config (server must match via migration).

Older installed iOS builds without Franchise UI code simply omit the Franchise surface; peak leaderboard is **server-side** and applies as soon as SQL is live (RPC shape unchanged: `rank`, `username`, `bank_total`).

Home + Franchise continue to show **spendable** balance via `get_my_bank_balance` / `useBankBalance`.

## Migration order (production)

Apply **exactly** in this order in the Supabase SQL editor (or scripted runner with production URL checks):

1. `supabase/migrations/20261212_1_franchise_tycoon.sql`  
   Ownership, purchase, upgrade; earnings schema present but flags default OFF.
2. `supabase/migrations/20261212_2_franchise_tycoon_earnings.sql`  
   Passive collect + Classic bonus trigger; still defaults OFF.
3. `supabase/migrations/20261213_1_bank_milestones_lifetime_and_coin_kinds.sql`  
   Caps Bank coin milestones at `bank:1..4`. Coin kind merge only **adds** missing kinds (safe on production).
4. `supabase/migrations/20261213_2_bank_leaderboard_peak.sql`  
   `peak_balance` column, `bank_post` peak raise, leaderboard RPCs by peak.

Orchestrated copy with backups/rollback notes:  
`supabase/admin/2026-12-13_PRODUCTION_FRANCHISE_PEAK_LB_APPLY.md`

## Pre-apply backups

Before any production SQL:

```sql
-- Snapshot critical tables (run as a named backup export / pg_dump of these relations)
-- bank_accounts, bank_ledger, coin_accounts, coin_ledger,
-- progression_state, progression_claims, wall_of_fame,
-- profiles (usernames for board)
```

Also keep a copy of:

```sql
select pg_get_functiondef('public.get_bank_leaderboard_top(integer)'::regprocedure);
select pg_get_functiondef('public.get_my_bank_leaderboard_rank()'::regprocedure);
select pg_get_functiondef('public.bank_post(uuid,bigint,text,text,jsonb)'::regprocedure);
select pg_get_constraintdef(oid) from pg_constraint where conname in ('bank_ledger_kind_check','coin_ledger_kind_check');
```

## Post-apply verification (read-only then smoke)

1. `to_regclass('public.tycoon_ownership')` / `tycoon_settings` / trigger `tycoon_on_classic_run_trg` exist.  
2. `select passive_enabled, classic_bonus_enabled from tycoon_settings` → both **false**.  
3. `get_bank_leaderboard_top` definition orders by `peak_balance`.  
4. `get_my_bank_balance` still returns current balance.  
5. Spot-check: a known high-peak / low-balance account (if any) ranks by peak.  
6. Progression snapshot claimable bank keys never exceed `bank:4`.  
7. Deploy app build that includes Franchise UI (website + later iOS).  
8. Only then enable earnings: `select public.tycoon_admin_set_earnings(true, true);` (service / SQL editor — not granted to clients).

## Rollback (high level)

| Change | Rollback |
|--------|----------|
| Peak leaderboard | Restore saved `bank_post` + `get_bank_leaderboard_*` defs; optional keep `peak_balance` column (harmless) |
| Lifetime milestones | Restore prior `_progression_snapshot` / `claim_progression_reward` from backup |
| Franchise | Drop tycoon trigger; disable UI via `NEXT_PUBLIC_FRANCHISE_TYCOON_UI=0`; table drop only if product accepts data loss |
| Earnings | `select public.tycoon_admin_set_earnings(false, false);` |

## Staging validation already done

- Franchise E2E + Classic submit Franchise bonus  
- Lifetime milestones (`staging-progression-test.mjs`)  
- Peak leaderboard (`staging-bank-peak-leaderboard-test.mjs`) after applying `20261213_2`

## Activation procedure (final review checklist)

1. Approve this doc + migration order.  
2. Take backups listed above.  
3. Apply SQL 1→4 on production (no earnings flip).  
4. Run post-apply verification queries.  
5. Deploy website (`400` / Vercel prod) with Franchise UI on.  
6. Build iOS from same commit when ready (`ios` on Mac).  
7. Smoke: Home Bank = spendable; Bank board = peak; Franchise pane opens; purchase blocked only by eligibility/funds; no passive/Classic bonus until step 8.  
8. Explicit ops: `tycoon_admin_set_earnings(true, true)`.  
9. Monitor ledger kinds `tycoon_*` and support channel.

**Not in this activation:** Net Worth, economy rate changes, manual balance fixes, production deploy/SQL without approval.
