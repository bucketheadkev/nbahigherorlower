# 1B Run playtest audit — 2026-12-08 (updated after Kevin-approved fixes)

**Original nature:** Audit-only.  
**Update:** Kevin approved fixing every confirmed defect + additional defects found while investigating flagged concerns. This document tracks repairs and residual gaps.

---

## 1. Environment

| Item | Value |
|------|-------|
| Branch | `feature/home-xp-progression` |
| Fix commit | *(see git after push — repairs land after `6d0e81e`)* |
| Prior HEAD at audit start | `6d0e81e` |
| Local web | `:3000` → production Supabase host (guest UI only) |
| Staging | `.env.staging.local` → `wxifsgypdyrruxybcrcw` |
| Browser automation | Cursor IDE browser ≠ physical iPhone / WKWebView |
| Evidence scripts | `scripts/_audit-classic-trivia-rpc-staging.mjs`, `scripts/_audit-above-balance-probe.mjs`, `docs/_audit_staging_trivia_probe_out.txt` |

---

## 2. Findings fixed (with evidence)

### F-TRIVIA-01 — FIXED
**Was:** Permanent local trivia fallback could show correct + **$0 Bank**.  
**Fix:**
1. `decideTriviaGate` **waits** while Classic `submitStatus === 'pending'` (permanent needs a saved session for `trivia_issue`).
2. `ClassicTriviaSheet` never opens a local pack question for permanent accounts. Failed/delayed `trivia_issue` → **error/retry** UI (opportunity preserved; Skip still available).
3. `finish()` without `challengeId` on permanent → error phase (no fake win / no phantom credit).
4. Money shown only after `trivia_answer` returns `paid`.

**Verification (staging RPC + source contracts):**
| Case | Result |
|------|--------|
| Exact $1B + Hard correct | `paid:25000000`, balance `25000000`, ledger `25000000` (numeric-normalized) |
| Exact $1B + Easy / Medium | `1_000_000` / `5_000_000` |
| Above $1B inject | Surplus trigger `50M` + Hard trivia `25M` → balance `75M` (fixture: session inject fires `classic_run_bonus`) |
| Wrong answer | `paid:0`, balance `0` |
| Duplicate answer | `already_answered`, `paid:0`, balance unchanged |
| Client path | Gate waits on pending; sheet `setPhase('error')`; no unpaid local reward Q |
| Checks | `check-trivia-gate`, `check-bank-optimistic-expiry`, `tsc --noEmit` PASS |

**Not proven on physical iPhone** — residual checklist below.

### F-PROBE-01 — FIXED
Ledger assert now uses `Number(amount)` / `asAmount()` so pg string `"25000000"` compares equal to `25_000_000`. Probe exit code fails on real FAIL only (`failCount: 0`).

---

## 3. Flagged concerns — resolved as intentional (no rule invent)

### C-POS-01 — INTENTIONAL
PF-labeled players stay selectable when PF is filled **if** they still fit an open slot (e.g. Zion → SF via `POSITION_OVERRIDES` / natural PF→SF). Karl Malone (PF/C only) disables when both PF and C are filled. Seating still rejects illegal jersey taps via `playerFitsSlot`. **No illegal lineup path found — no code change.**

### C-COIN-01 — INTENTIONAL
Guest `200 → 220` = `COINS_COMPLETED_RUN` (`20`) after Classic finish (`lib/tradeup/xp/config.ts`). **Expected — no fix.**

### C-SHOP-01 — SAFE PATHS EXERCISED (StoreKit still blocked)
| Control | Result |
|---------|--------|
| Restore Purchases (web) | Message: “Restore unavailable until iOS StoreKit is connected.” Coins unchanged (320). |
| Watch Ad | Message: “Watch ads for 50 coins — coming soon.” No phantom credit. |
| Perk packs underfunded | Buttons disabled (prior PASS). |
| Real IAP / StoreKit | **BLOCKED** — no real purchase; Windows ≠ native sandbox. |

No implementation failure that invents rewards. “Coming soon” / StoreKit-unavailable are product deferrals, not underpay bugs.

### C-GATE-01 — CHANGED (as part of F-TRIVIA-01)
Previously: open trivia before submit (widened race).  
**Now:** wait while submit pending; open on `ok` / `failed` (failed → sheet retry). Guests still pass `submitStatus: 'ok'`.

---

## 4. Remaining product decisions

1. Watch Ad / StoreKit restore copy vs shipping timeline.
2. Community Vote local flag (`NEXT_PUBLIC_COMMUNITY_VOTING=1`) — still off in local env.
3. Public matchmaking / AI 1v1 — deferred (not broken).
4. Factual accuracy of trivia question bank — structural clean; facts not authority-checked.

---

## 5. Continued matrix (this fix pass)

| Area | Method | Result |
|------|--------|--------|
| Staging trivia payouts (E/M/H, wrong, dup, above) | Direct RPC + ledger | PASS |
| Staging Classic rollover → leaderboard | `staging-bank-rollover-leaderboard-test.mjs` | 9/9 PASS |
| Staging private free 1v1 + XP 3× winner | `staging-private-h2h-xp-audit.mjs` | ALL PASS |
| Guest Shop restore / Watch Ad | Browser | Safe messages; no phantom coins |
| Permanent UI exact-$1B e2e in browser | Needs staging-pointed Next app | **NOT TESTED** (local→prod host) |
| Community Vote UI | Flag off locally | **NOT TESTED** |
| 30–45m soak | Partial only | **NOT COMPLETE** |
| Physical iPhone | Windows | **BLOCKED** |

---

## 6. Blocked / not tested (exact reasons)

| Area | Reason |
|------|--------|
| Physical iPhone / WKWebView / AVAudioSession | Windows session |
| StoreKit sandbox / real IAP | Policy + no Mac/device |
| Permanent Classic UI on staging | Local `.env.local` → production host; no staging web server started this pass |
| Midnight PT daily reset | Not run |
| Cross-client Bank sync soak | Not run |
| Full 30–45m gameplay soak | Not completed |

**Backend migrations:** None required for F-TRIVIA-01 / F-PROBE-01 (client + probe only). Staging already pays trivia correctly. Production deploy of **client** fix still outstanding (Kevin / `400` when ready).

---

## 7. Residual iPhone checklist (not verified here)

1. Exact $1B Classic → $0 rollover → Hard correct → **+$25M Bank** after 30–60s + remount.
2. Trivia sheet shows Linking… / retry if submit lags — **never** a local unpaid “correct” cash win.
3. Easy / Medium amounts on device.
4. Wrong / timeout → no trivia Bank.
5. Dock / Home clearance / Player Swap / AVAudioSession regressions smoke.
6. StoreKit restore / Watch Ad only in native sandbox.

---

## 8. Bottom line

Confirmed defects **F-TRIVIA-01** and **F-PROBE-01** are fixed and staging-verified for the award chain. C-POS / C-COIN documented as intentional; Shop safe paths do not invent credit. **Do not call the game release-ready** while permanent UI e2e on staging, Community Vote, soak, and physical iPhone remain incomplete.
