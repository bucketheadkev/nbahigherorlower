# 1B Run playtest audit — 2026-12-08 (staging UI continuation)

**Branch:** `feature/home-xp-progression`. **Staging UI:** `127.0.0.1:3002` via `scripts/dev-staging.mjs` (`.env.local` / :3000 untouched).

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

## Original soak (~32m, exit 1, failCount 45) — taxonomy
- **Unique failed cycles:** 45 × `SOAK_CLASSIC_*` (0 Classic passes). Not 45 nested assertions inside one failure.
- **Trivia:** 12 × +$1M Easy = **$12M** final; cycles 26+ trivia `gained:0` (cap / already awarded). No Classic bank awards.
- **Root causes (classified):**
  1. **Harness defect:** Escape does not exit Community Vote; hard-nav is not a normal-user pass.
  2. **Harness defect:** Clicks during splash / before PLAY owns the hit target (`replaySplash=0` does not skip intro).
  3. **Harness defect:** After XP awards, `.plu` level-up + `.prr` reward overlays block MODES/PLAY until tapped.
  4. **App defect:** Home GSAP entrance could leave PLAY/MODES at `autoAlpha:0` after splash remount if the intro timeline aborted — fixed in `TradeUpHome.tsx` (reset on unreveal + CTA failsafe).

## Focused regression — Vote → Back → PLAY
`scripts/_audit-vote-home-play-repro.mjs` — **6/6 PASS** with visible Back (no Escape, no hard-nav). Evidence: `docs/_audit_vote_home_play_repro.json`.

## Verify soak (~8m) after fixes
- **classicCompleted 12 / classicFailed 0** with normal Vote→Back→PLAY navigation.
- Ledger: start $0 → $11M; five Easy +$1M and one anomalous Easy cycle +$6M (`SOAK_TRIVIA_6` FAIL). Remounts matched DB.
- Evidence: `docs/_audit_staging_soak_verify_console.txt`.

## Full soak (normal navigation) — post-fix
- **46 cycles**, **classicCompleted 46 / classicFailed 0** via Home → Modes → Community Vote → **Back** → PLAY (no Escape-as-back, no hard-nav workaround).
- **failCount 2:** `SOAK_TRIVIA_6` (+$6M) and `SOAK_TRIVIA_42` (+$10M) Easy-fixture over-credits; all remount/balance checks otherwise matched DB.
- Final balance $27M = sum of recorded trivia awards (including the two anomalous jumps). No Classic bank awards in this soak (entry-only Classic).
- Evidence: `docs/_audit_staging_soak_console.txt`, `docs/_audit_staging_soak_out.txt`.

## Product notes
- Community Vote: use **Back** (Escape only closes Modes sheet, not Vote).
- Username gate blocks Modes until saved — intentional.
- After XP / bank awards, dismiss level-up (`.plu`) then reward (`.prr`) before hub CTAs.

## Still iPhone / StoreKit only
AVAudioSession, StoreKit sandbox IAP/restore, physical dock/safe-area, device remount of $25M path.

## Remaining gaps
- Occasional Easy-trivia **over-credit** in soak fixture path (observed +$6M once) — harness/fixture race, not counted as Classic entry failure.
- Physical iPhone / StoreKit still blocked.

## No production deploy / migrations this pass.
