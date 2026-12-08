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
| Soak 32m | Classic enter + remount | PASS Classic 46/46 | Normal nav; 2 trivia over-credit fails only |
| StoreKit / AVAudio | — | BLOCKED | physical only |
