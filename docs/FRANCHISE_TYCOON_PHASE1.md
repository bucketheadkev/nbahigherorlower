# Franchise Tycoon — Phase 1

Database + typed client for Bank-funded franchise ownership and upgrades. **No UI.** Earnings are schema-ready but dormant.

## Relation to existing Franchise Ownership

| | NBA Franchise Ownership (`franchise_*`) | Franchise Tycoon (`tycoon_*`) |
|--|--|--|
| What you buy | A current NBA team from the catalog | One personal Tycoon franchise (7 levels) |
| Cost | $20M–$200M (catalog) | L1 $1B, then L2–L7 ladder |
| Income | 48h draft cycles / chests (live) | Passive $/hr + Classic bonuses (**Phase 2**) |
| Tables | `franchise_ownership`, … | `tycoon_ownership`, `tycoon_levels`, … |

Do not mix RPCs. Tycoon never writes `franchise_*` tables.

## Eligibility & purchase

1. Permanent account required.
2. `bank_peak(user) >= $1B` (`acquire_peak_required`) to be eligible.
3. `tycoon_purchase(request_id, name, colors)` debits **exactly** L1 cost via `bank_post(..., 'tycoon_acquire', purchase_id)`.
4. One ownership row per account. Replay of the same `request_id` is a no-op.

## Upgrades

- `tycoon_upgrade(request_id, to_level)` requires `to_level = current + 1`.
- Cost and rates come only from `tycoon_levels` (never client).
- Rates **replace** the previous level (no stacking).
- Ledger kind: `tycoon_upgrade`. Idempotent on `request_id` and unique `(user_id, to_level)`.

## Milestone / Wall of Fame

Spending Bank Cash does **not**:

- Delete or alter `wall_of_fame` rows
- Delete `progression_claims`
- Lower `bank_peak`

Claimed Bank milestones stay claimed. Induction stays permanent.

## Leaderboard implication (decision pending)

Live Bank leaderboard ranks **`bank_accounts.balance` (current)**. A $1B Tycoon purchase **will drop** that ranking.

Unchanged: peak / My Rank / Wall of Fame.

Product choice before Phase 2 UI: keep current-balance ranking, or redefine Bank LB (e.g. peak or liquid + franchise equity). No ranking code was changed in Phase 1.

## Future UI integration

```ts
import {
  fetchTycoonState,
  purchaseTycoon,
  upgradeTycoon,
  setTycoonIdentity,
} from '@/lib/account/tycoonCloud';
import { TYCOON_LEVELS } from '@/lib/tradeup/tycoon/config';

// Hub / sheet mount
const snap = await fetchTycoonState();
// snap.eligible, snap.owned, snap.next.canAfford, snap.levels

// Acquire
await purchaseTycoon({
  requestId: crypto.randomUUID(),
  displayName: 'Court Kings',
  primaryColor: '#0B1F3A',
  secondaryColor: '#F26A2C',
});

// Next upgrade only
if (snap.next && !snap.next.isAcquire) {
  await upgradeTycoon(snap.next.level, crypto.randomUUID());
}
```

Display copy may use `TYCOON_LEVELS`, but never send prices to the server.

## Phase 2

Implemented in `20261212_2_franchise_tycoon_earnings.sql`. Flags stay **OFF** by default.
See `docs/FRANCHISE_TYCOON_PHASE2.md`.

## Apply & test

- Migration: `supabase/migrations/20261212_1_franchise_tycoon.sql` (staging / local only — not production in this phase).
- Tests: `npm run check:tycoon` (Phase 1) · `npm run check:tycoon:phase2` (Phase 1+2)
