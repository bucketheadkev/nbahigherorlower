# Playtest matrix — 2026-12-08 (post staging UI)

Commit base `a895f9d` + this continuation. Staging UI `:3002`. Browser ≠ iPhone.

| ID | Area | Status | Evidence |
|----|------|--------|----------|
| B01 | Exact $1B Hard +$25M UI | PASS | `_audit_staging_ui_e2e_out.txt` |
| B04 | Easy/Med UI | PASS | same |
| B06-07 | Dup / wrong / timeout UI | PASS | same |
| H05 | Community Vote UI | PASS | Modes + 1970s board |
| F02 | Two-account 1v1 UI | PASS | `PASS_match_entered` |
| Soak 32m | Remount/trivia balance | PASS w/ notes | Classic enter flaky after Vote until hard-nav; one over-credit cycle |
| StoreKit / AVAudio | — | BLOCKED | physical only |
