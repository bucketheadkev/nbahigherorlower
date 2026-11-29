# Economy cutover — staging green → production approval

**Status:** Production Phase A (achievement purge) + full SECURE + Realtime applied on `rqogjyjfatnyuoorvyix` (2026-11-28). Legacy Classic submit is stubbed — new client required. Backup: `%USERPROFILE%\\1brun-backups\\1brun-prod-2026-11-29T02-26-06`.

## What shipped on staging

| Change | How |
|--------|-----|
| Persistent SQL runner | `npm run staging:sql -- path/to.sql` (reads `.env.staging.local`, refuses production) |
| Achievement economy purged | `supabase/admin/2026-11-28_PURGE_ACHIEVEMENT_ECONOMY.sql` |
| Leaderboard Realtime publication | `supabase/admin/2026-11-28_LEADERBOARD_REALTIME.sql` |
| Client SST coins (permanent) | No local Classic/welcome/level-up coin mint; absolute sync from server |
| Achievement UI/cash paths | Classic + H2H unlocks removed; earnings no longer show achievement cash |
| Leaderboard live sync | Realtime + focus/visibility + 45s poll in `LeaderboardScreen` |
| Automated tests | `npm run staging:smoke`, `npm run staging:economy` |

## App Store safety matrix

| Binary | After **achievement purge only** | After **full SECURE** (stubs legacy submit) |
|--------|-----------------------------------|-----------------------------------------------|
| Published App Store | Classic still works via `submit_classic_leaderboard_lineup` | **BREAKS** Classic until new store binary |
| This branch / new TestFlight | Prefer secure session when RPCs exist; legacy fallback if not | Secure session required |
| Staging | Full SECURE + legacy stubbed (tests force secure path) | Already applied |

## Production apply order (approval required)

1. **Verified backup** — fill `.env.production.backup.local` with production Session pooler URI, then:
   ```powershell
   npm install pg@8 --prefix tmp/pg-client
   node scripts/production-backup.mjs
   ```
   Expect `BACKUP VERIFIED` + `MANIFEST.json` (auth users, ledger counts).

2. **Read-only compat audit** — paste `supabase/admin/PRODUCTION_COMPAT_AUDIT_READONLY.sql` in production SQL Editor; confirm Case 2 / surface.

3. **Phase A (App Store safe):** run `supabase/admin/2026-11-28_PRODUCTION_ACHIEVEMENT_PURGE.sql` only.

4. **Phase B (same-day store cutover):** apply `supabase/admin/2026-11-23_SECURE_coin_bank_REVIEW.sql` only when the published binary uses secure Classic sessions. Optionally add Realtime publication (`2026-11-28_LEADERBOARD_REALTIME.sql`).

5. **Rollback**
   - Achievement purge: restore from dump; or re-create prior `achievement_cash_reward` / trigger from `supabase/migrations/20261018_7_achievement_payouts.sql` if intentional.
   - SECURE: `supabase/admin/2026-11-23_SECURE_coin_bank_ROLLBACK.sql` + dump restore if needed.

## Do not

- Apply SECURE to production while the live App Store build still depends on legacy submit.
- Point Vercel / iOS at staging for the public site.
- Delete `auth.users` or historical `bank_ledger` / `coin_ledger` rows.

## Interrupt / approval gate

Reply with explicit approval such as:

- `approve production achievement purge` — Phase A only  
- `approve production SECURE cutover` — Phase B (requires store-ready binary)

Until then, production remains untouched.
