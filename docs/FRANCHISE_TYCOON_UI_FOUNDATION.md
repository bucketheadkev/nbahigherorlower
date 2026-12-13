# Franchise Tycoon — UI foundation

Premium Franchise hub tab (owner + acquisition). Gated off in production by default.

## Flag

`isFranchiseTycoonUiEnabled()` in `lib/tradeup/tycoon/featureFlag.ts`

- Default **on** in non-production (`next dev`)
- Default **off** in production / Capacitor export builds
- Force on: `NEXT_PUBLIC_FRANCHISE_TYCOON_UI=1`
- Force off: `NEXT_PUBLIC_FRANCHISE_TYCOON_UI=0`

When on: bottom nav **Franchise** replaces **My Runs**. My Runs remains via Home → profile → “View all My Runs”.

### Preview fixtures (dev only)

`?franchisePreview=<kind>` is for visual QA in `next dev` only.

Kinds: `locked`, `ready`, `l1`, `l2`, `l3`, `l5`, `l6`, `l7`, `capped`, `paused`, `loading`, `error`.

**Fail closed in release builds** (`NODE_ENV=production` and `NEXT_PUBLIC_VERCEL_ENV=production`). Simulated previews are never evidence of backend correctness.

## Assets

| File | Levels |
|------|--------|
| `/images/franchise/arena-basic.png` | 1–2 |
| `/images/franchise/arena-premium.png` | 3–5 |
| `/images/franchise/arena-elite.png` | 6–7 |

Helpers: `lib/tradeup/tycoon/assets.ts`.

## State

- RPCs: `lib/account/tycoonCloud.ts`
- Hook: `hooks/useTycoonFranchise.ts` (live 1s counter, resume refresh, duplicate-tap lock, Bank notify + authoritative seed)
- Live math: `lib/tradeup/tycoon/liveEarnings.ts`
- Screen: `components/tradeup/FranchiseScreen.tsx`
- Styles: `app/franchise-tycoon.css`

## Bank display

Franchise Bank chip uses the same `useBankBalance` path as Home. After purchase / upgrade / collect, the shared store is seeded from the RPC’s `bank.balance` so Home and Franchise stay aligned with `bank_accounts`.

## Staging automated checks

```bash
node scripts/_verify-staging-tycoon-env.mjs
node scripts/staging-franchise-tycoon-validate.mjs
node scripts/dev-staging.mjs   # separate terminal → :3002
node scripts/staging-franchise-bank-ui-e2e.mjs
node scripts/check-franchise-preview-failclosed.mjs
```

Both staging scripts temporarily enable earnings, use disposable accounts, restore flags, and delete users. Staging project only: `wxifsgypdyrruxybcrcw`.

## Mac → physical iPhone (staging)

Ordinary `npm run ios` / `npm run build:ios` stay production-default (Franchise UI off unless `.env.local` forces it).

For a **staging-only** Franchise build on the Mac:

1. Ensure `.env.staging.local` exists with `STAGING_SUPABASE_URL` / `STAGING_SUPABASE_ANON_KEY` targeting **only** `wxifsgypdyrruxybcrcw`.
2. From the repo root:

```bash
node scripts/build-ios-staging.mjs
npx cap open ios
```

The script **fails closed** if staging credentials are missing or point at production. It does **not** rewrite `.env.local`. It injects staging URL/key + `NEXT_PUBLIC_FRANCHISE_TYCOON_UI=1` into that build only. Preview query params stay disabled (`NODE_ENV=production`).

3. In Xcode: select the physical iPhone → Cmd+R.

### Earnings for device testing

Production and default staging leave `passive_enabled` / `classic_bonus_enabled` **false**. Automated scripts restore them after runs.

For manual iPhone testing of collect / live earnings / Classic bonuses, enable once on staging (SQL editor or service role):

```sql
select public.tycoon_admin_set_earnings(true, true);
```

Restore when done:

```sql
select public.tycoon_admin_set_earnings(false, false);
```

Never enable these flags on production without an explicit ops decision.
