# Franchise Tycoon — Phase 2

Server-authoritative passive income and Classic completion bonuses. **No UI.** Earnings flags default **OFF** (production-safe).

Requires Phase 1: `20261212_1_franchise_tycoon.sql`.

## Migrations

| File | Role |
|------|------|
| `supabase/migrations/20261212_1_franchise_tycoon.sql` | Ownership, purchase, upgrade |
| `supabase/migrations/20261212_2_franchise_tycoon_earnings.sql` | Accrual, collect, Classic trigger |

Apply on **staging or isolated local only** — never production until product enables flags.

## Passive income

- Accrues on `tycoon_get_state` / `tycoon_collect_earnings` / `tycoon_upgrade` via `tycoon_accrue_at(uid, server_now)`.
- No cron, no client polling jobs.
- Window: `income_accrual_started_at` + `passive_cap_hours` (24). Cap is wall-clock; upgrade does **not** reset it.
- Rate: `income_rate_snapshot` for the open segment. Upgrade settles outstanding time at the old rate first, then sets the new rate for future accrual only.
- Fractional dollars preserved in `income_carry_units` (mod 3_600_000).
- Start time: `greatest(purchased_at, passive_activated_at)`.
- Collect: `tycoon_collect_earnings(request_id)` → `bank_post(..., 'tycoon_passive', 'collect:'||request_id)`. Resets accrued/carry and starts a new 24h window.
- Idempotent on `request_id`; concurrent claims serialized by `tycoon_lock_user` + row lock.

## Classic franchise revenue

- AFTER INSERT trigger on `user_leaderboard_runs` → `tycoon_try_classic_bonus` (exception-safe; never fails submit).
- First `classic_bonus_daily_cap` (5) completed runs per Pacific calendar day (`America/Los_Angeles`, DST-aware).
- Wins and losses both qualify (any verified insert). Incomplete/abandoned runs never reach this table.
- Owners only; amount = ownership `classic_bonus` at completion.
- Ledger: `tycoon_classic_bonus` with `source_ref = run_id` (unique with user+kind → no double pay).
- Separate from rollover / trivia / XP / coins / seat values.

## Typed client (`lib/account/tycoonCloud.ts`)

```ts
fetchTycoonState()
purchaseTycoon()
upgradeTycoon(level)
collectTycoonEarnings()
setTycoonIdentity()

tycoonCurrentLevel(state)
tycoonHourlyIncome(state)
tycoonCollectibleEarnings(state)
tycoonCapRemainingMs(state)
tycoonClassicCompletionBonus(state)
tycoonClassicRunsRemainingToday(state)
tycoonNextUpgradeCost(state)
tycoonNextUpgradeRates(state)
```

Snapshot fields: `owned`, `earnings`, `classicRevenue`, `next`, `phase`, `bank`.

## Enabling (staging)

```sql
SELECT public.tycoon_admin_set_earnings(true, true);
-- Not granted to authenticated — SQL editor / service role only.
```

Production must leave `passive_enabled` / `classic_bonus_enabled` false until an explicit ops decision.

## Tests

```bash
npm run check:tycoon          # Phase 1
npm run check:tycoon:phase2   # Phase 1+2 PGlite + simulated accrual math
```

## Out of scope (later)

- UI / visual design
- Leaderboard ranking changes
- Arena Events
- Other monetization
