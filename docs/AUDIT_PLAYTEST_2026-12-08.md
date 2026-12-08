# 1B Run playtest audit — 2026-12-08 (staging UI continuation)

**Branch:** `feature/home-xp-progression` (from `7d686c0`). **Staging UI:** `127.0.0.1:3002` via `scripts/dev-staging.mjs`.

## Terminology (corrected)
| Term | Meaning |
|------|---------|
| **classicEntered** | Reached Classic gameplay (SPIN / PICKS) via normal hub navigation |
| **classicCompleted** | Drafted five players **and** reached evaluation / submission results |

Prior soak **46/46** = **classicEntered** only — not full Classic completion or rollover.

## +$6M / +$10M Easy windows — legitimate (not overpayments)

Focused regression: `scripts/e2e-staging-trivia-level-bank-regression.mjs` → **PASS_legitimate_level_bank**

| Event | Balance Δ | Independent ledger | Refs |
|-------|-----------|--------------------|------|
| L5 Easy window | **+$6M** | Easy `trivia_bonus` **$1M** + `level_reward` **level:5 $5M** | soak +$6M analogy |
| L15 Easy window | **+$11M** | Easy **$1M** + `level_reward` **level:15 $10M** | soak +$10M family |

Checked before calling overpayment: duplicate trivia rows (none), reused fixtures (new session each inject), delayed prior awards (id-window ledger), concurrent activity (isolated account). Matching final balance to jump sum alone is insufficient.

**Harness fix (not reward rules):** `e2e-staging-soak-ui.mjs` authorizes `trivia_bonus` + `level_reward` + `bank_milestone` via `ledgerAfterId`, tracks `expectedAuthorizedTotal`, uses `classicEntered` / `classicCompleted`. No production balance compensation.

Evidence: `docs/_audit_trivia_level_bank_regression.json`.

## Permanent UI (`e2e-staging-permanent-audit-ui.mjs`)

Labeled setup: `injectSession` / `?auditTriviaSession=` — **not** `classicCompleted`.

| Flow | Result |
|------|--------|
| Below $1B inject | No auto bank credit |
| Exact $1B + Hard UI | **$25M** `trivia_bonus`, 0 rollover (ledger-aware) |
| Easy / Medium | Ledger-aware `$1M` / `$5M` (+ optional concurrent `level_reward`) |
| Above $1B inject | **$50M** `classic_run_bonus` (labeled inject) + Easy **$1M** |
| Wrong / timeout / dup | No extra trivia; one award on dup |
| Remount / browser restart / 60s | PASS on full permanent run |
| Real Classic | **classicEntered** + **classicCompleted** via SPIN→player→jersey×5 |
| Build Another ×2 | PASS — remount to SPIN (`restartPath: spin_button`) then second full completed run |

Classic/Build Another evidence: `docs/_audit_classic_build_another_console.txt` (failCount 0). Full trivia+bank suite evidence from same harness prior in-session run (all trivia/ledger assertions PASS).

## Soak
- Entry soak after 7d686c0: **classicEntered 46/46**; prior “trivia over-credit” fails **reclassified** as authorized level bank.
- Long soak **not** re-run (accounting resolved). Future soaks must track independently expected awards; `classicCompleted` remains separate unless extended.

## Remaining gaps
- Physical iPhone / StoreKit.
- Soak harness still entry-only by design (`classicCompleted` not exercised in soak loop).

## No production deploy / migrations / balance writes this pass.
