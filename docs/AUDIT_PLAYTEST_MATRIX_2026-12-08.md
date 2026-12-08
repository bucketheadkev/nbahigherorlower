# Playtest matrix — 2026-12-08 (post-fix update)

Base audit commit `6d0e81e` · Fixes on `feature/home-xp-progression` after Kevin approval.  
Browser mobile emulation ≠ physical iPhone.

Statuses: PASS | FIXED | INTENTIONAL | CONFIRMED DEFECT | POSSIBLE CONCERN | PRODUCT DECISION | BLOCKED | NOT TESTED

---

## A. Classic Run

| Test ID | Feature | Status | Notes |
|---------|---------|--------|-------|
| A01–A04, A10, A12 | Guest draft / eval / reroll UI / perks | PASS | Prior audit |
| A03 / C-POS-01 | PF selectable when PF filled | INTENTIONAL | Multi-position (`playerFitsSlot`); Zion→SF |
| A05 Exact $1B UI permanent | NOT TESTED | Staging-pointed UI not run |
| A06 Above $1B rollover | PASS (RPC) | `staging-bank-rollover-leaderboard-test.mjs` 9/9; inject also auto-posts surplus |
| A07–A09, A11 | Double-tap / Build Another / paid reroll | NOT TESTED | |

---

## B. Post-run trivia

| Test ID | Feature | Status | Notes |
|---------|---------|--------|-------|
| B01 Hard $25M | PASS | Staging RPC + ledger |
| B02 Local fallback permanent | FIXED | No unpaid local Q; error/retry |
| B03 Below $1B no trivia | PASS | Guest prior |
| B04 Easy/Med/Hard amounts | PASS | Staging 1M / 5M / 25M |
| B05 Rollover vs trivia | PASS | Above inject: 50M surplus + 25M trivia = 75M |
| B06 Dup answer | PASS | `already_answered`, balance stable |
| B07 Wrong answer | PASS | paid 0 |
| B08 Structure | PASS | 300 Qs, 0 structural issues |
| B09 Facts | NOT TESTED | Authority check not done |
| B10 Standalone Trivia mode | NOT TESTED | |
| B11 iPhone repro | BLOCKED | Windows |
| Gate wait on submit | FIXED | C-GATE-01 addressed with F-TRIVIA-01 |

---

## C. Bank / rewards

| Test ID | Status | Notes |
|---------|--------|-------|
| C01 Trivia ledger/balance | PASS | Numeric assert fixed (F-PROBE-01) |
| C03 Surplus e2e | PASS (RPC) | Rollover script |
| C-COIN-01 200→220 | INTENTIONAL | `COINS_COMPLETED_RUN=20` |
| C06 Optimistic 10s | NOT RETESTED | Prior `6d0e81e` checks still pass |
| C07 Cross-client | BLOCKED | |

---

## D–E. Coins / XP

| Test ID | Status | Notes |
|---------|--------|-------|
| D03 Underfunded perk shop | PASS | |
| E01 Below-$1B XP guest | PASS | |
| E02 Private 1v1 winner 3× | PASS | `staging-private-h2h-xp-audit.mjs` |

---

## F. Private 1v1

| Test ID | Status | Notes |
|---------|--------|-------|
| F01–F02 Private free friend | PASS | Staging RPC audit: create/join/ready/turns/forfeit/XP; entry_fee 0 |
| F03 Public MM / AI | PRODUCT DECISION | Deferred |

---

## G–H. Accounts / daily / vote

| Test ID | Status | Notes |
|---------|--------|-------|
| H01–H03 Clipboard guest | PASS | Prior |
| H04 Midnight PT | NOT TESTED | |
| H05 Community Vote | NOT TESTED | Flag off locally |

---

## I. Shop

| Test ID | Status | Notes |
|---------|--------|-------|
| I01 UI inventory | PASS | |
| Restore (web) | PASS (safe) | Unavailable until StoreKit — no phantom coins |
| Watch Ad | PRODUCT DECISION | “Coming soon” — no credit |
| Real IAP | BLOCKED | |

---

## J–K. Nav / soak

| Test ID | Status | Notes |
|---------|--------|-------|
| J01–J05 Dock / modes | PASS | Prior |
| K04 30–45m soak | NOT TESTED | Incomplete |
| Native audio | BLOCKED | |

---

## Source / check regressions (this fix)

| Check | Result |
|-------|--------|
| `scripts/check-trivia-gate.ts` | PASS |
| `scripts/check-bank-optimistic-expiry.ts` | PASS |
| `npx tsc --noEmit` | PASS |
| `scripts/_audit-classic-trivia-rpc-staging.mjs` | PASS `failCount:0` |
