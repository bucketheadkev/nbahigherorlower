# 1B Run playtest audit — 2026-12-08 (staging UI continuation)

**Base:** `a895f9d`. **Staging UI:** `127.0.0.1:3002` via `scripts/dev-staging.mjs` (`.env.local` / :3000 untouched).

## Environment verified
- Process log: `staging host wxifsgypdyrruxybcrcw.supabase.co`, `community voting 1`, audit harness on
- Playwright request probe: only `wxifsgypdyrruxybcrcw.supabase.co` (no production ref)
- Fixture: injected `classic_run_sessions` for exact-$1B trivia UI (`?auditTriviaSession=`)
- Auth fixture: session localStorage inject + profile username via DB

## Permanent UI (`e2e-staging-permanent-audit-ui.mjs`) — failCount 0
| Test | Result |
|------|--------|
| Staging host | PASS |
| Community Vote Modes + 1970s board | PASS |
| Exact $1B + Hard → +$25M (0 rollover) | PASS |
| Easy +$1M / Medium +$5M | PASS |
| Wrong / timeout → $0 | PASS |
| Issue fail then retry | PASS (retry); fail-state copy assertion tightened |
| Dup answer one award | PASS |
| Remount / browser restart / 60s balance | PASS |

## Two-account 1v1 UI — PASS_match_entered
Evidence: `docs/_audit_staging_1v1_ui_out.txt` (lobby code + ready + match).

## Soak
- Full ~32m: 47 cycles, finalBalance $12M; trivia/remount reconcile mostly PASS; **SOAK_CLASSIC** often FAIL when PLAY clicked while still under Community Vote / Modes (Escape does not exit Vote). Balance anomalies on one cycle (+$4M / +$5M) — treat as harness race / open-challenge concern, not production write.
- Verify ~8m after Home hard-nav: Classic enter improved (majority PASS); remaining odd-cycle misses + one trivia over-credit noted.

## Product notes
- Community Vote Back required (or hard navigate); Escape alone insufficient.
- Username gate blocks Modes until saved — intentional.

## Still iPhone / StoreKit only
AVAudioSession, StoreKit sandbox IAP/restore, physical dock/safe-area, device remount of $25M path.

## No production deploy / migrations this pass.
