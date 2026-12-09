# Classic Bank mismatch — evaluation +$10M vs Bank +$7M (86d7145 iPhone)

## Identified run (production)
- **Run id:** `3156f936-a39b-436f-8af9-858c72ca7d1c`
- **Achieved:** 2026-12-08T23:57:26.429Z
- **verified_value:** `$1,007,000,000`
- **bank_ledger classic_run_bonus:** `$7,000,000` (matches verified − $1B)

| Slot | Player | Primary | Client | Prod seat |
|------|--------|---------|--------|-----------|
| PG | 2020s GSW Curry | PG | 206M | 206M |
| SG | 2020s WAS Trae Young | PG | 199M | 199M |
| SF | 2010s DAL Luka | PG | 202M | 202M |
| PF | 2020s PHX Durant | SF | 202M | 202M |
| C | 2010s DAL Dirk | PF | **201M** | **198M** |
| **Total** | | | **$1.010B** | **$1.007B** |

## Root cause
Not an alternate-position penalty on this run (prod seats are flat across slots).  
**Production `classic_player_seat_values` for Dirk is stale ($198M) vs client CV buff / staging ($201M).**  
`classic_run_submit` / leaderboard verify sum seat columns → Bank pays verified surplus only. Evaluation UI uses client `getDollarValueForSlot` (full value).

Staging already has Dirk at $201M all seats. Production has **115** seat-value mismatches vs staging (paste prepared, not applied).

## Fix
1. Regenerated repo seat catalog so all seats = client full value (`npm run generate:leaderboard-values`).
2. Regression: `npm run check:classic-rollover` (alt seats + exact $1.010B → $10M).
3. Production correction paste (approval required, no apply in this pass):  
   `supabase/admin/2026-12-08_PRODUCTION_SYNC_SEAT_VALUES_STAGING_PARITY.sql`

No optimistic `Math.max(verified, settled)` restore. No balance compensation.
