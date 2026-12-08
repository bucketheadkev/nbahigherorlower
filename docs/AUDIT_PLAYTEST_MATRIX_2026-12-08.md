# Playtest matrix — 2026-12-08 (post staging UI)

Staging UI `:3002`. Browser ≠ iPhone.

| ID | Area | Status | Evidence |
|----|------|--------|----------|
| B01 | Exact $1B Hard +$25M UI | PASS | `_audit_staging_ui_e2e_out.txt` |
| B04 | Easy/Med UI | PASS | same |
| B06-07 | Dup / wrong / timeout UI | PASS | same |
| H05 | Community Vote UI | PASS | Modes + 1970s board |
| F02 | Two-account 1v1 UI | PASS | `PASS_match_entered` |
| Vote→Back→PLAY | Focused regression ×6 | PASS | `_audit_vote_home_play_repro.json` |
| Soak (entry) | classicEntered + remount | classicEntered 46/46 | Not classicCompleted; +$6M/+$10M = Easy+L5/L15 level_reward (harness fixed) |
| Level-bank regression | Easy + L5/L15 ledger | PASS_legitimate_level_bank | Isolated account; id-window ledger |
| Permanent UI | Below/exact/above $1B trivia + 60s | Trivia/ledger PASS | Fixture inject labeled |
| Classic UI | classicCompleted + Build Another×2 | PASS failCount 0 | Real SPIN/jersey; not fixture |
| StoreKit / AVAudio | — | BLOCKED | physical only |
