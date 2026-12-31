# 1B Run sound palette — inventory

Status: **implemented, awaiting Kevin's listening approval on the physical iPhone.** Not approved.

Single source of truth for action → sound → balance: `lib/tradeup/soundPalette.ts`.
Playback engine: `lib/tradeup/gameAudio.ts` (`playCue`). Assets: `public/sounds/palette/*.wav`,
rendered by `scripts/generate-sound-palette.mjs` (`npm run generate:sound-palette`). Original DSP,
no samples, no third-party recordings — owned outright (see `public/sounds/CREDITS.txt`).

## Kept as-is

| Asset | Why |
|---|---|
| `public/audio/h2h/*.mp3` (1v1 emoji reactions) | Character sounds (goat, laugh, rocket…) chosen per emoji; not part of the UI palette. Now silent at SFX volume 0. |
| Background music | Untouched. |

## Trigger map (one action = one cue everywhere)

| Action | Cue | Where |
|---|---|---|
| Bottom nav tab, Shop tabs, Leaderboard tile, coin "+" | `nav_tick` | MobileBottomNav, ShopScreen, TradeUpHome, HomeHubChromeHost |
| Secondary row / button | `ui_tap` | Profile, progression, Wall of Fame, 1v1 hub join/edit |
| Settings / menu / profile card open | `menu_open` | HomeHubChromeHost |
| Close / back / cancel / sheet scrim | `menu_close` | AccountAuthSheet, HomeModesSheet, CommunityVoting back, 1v1 hub back, matchmaking cancel, trivia leave |
| Home PLAY | `home_play` | TradeUpHome |
| Home MODES | `home_modes` | TradeUpHome |
| Home tiles: Bounty / Daily / Pro / No Ads | `home_bounty` / `home_daily` / `home_pro` / `home_no_ads` | TradeUpHome, ProButton. Render: `node scripts/generate-home-tile-sounds.mjs` |
| Mode pick, primary confirm, rematch, play vs AI | `confirm` | TradeUpHome, HomeModesSheet, H2HHub, H2HMatchmaking, H2HTriviaMatch, Account confirms |
| Settings gear / toggle open | `settings_open` | SoundSettings |
| Settings rows and buttons | `settings_tap` | SoundSettings |
| Settings close / back / cancel | `settings_close` | SoundSettings |
| Settings Save / Sign out / Delete | `settings_confirm` | SoundSettings |
| Account success | `success` | SoundSettings, AccountAuthSheet |
| Rejected / unavailable action | `error` | `useSound().playReject` |
| SPIN press | `spin_press` | BallionTicketMachine (Classic + 1v1, both variants) |
| Team / Era spin and rerolls | `public/sounds/reel-spin.wav` | Clicks follow `lib/tradeup/spinCurve.ts`, the curve the reels turn by. Render: `node scripts/generate-sound-palette.mjs --wheel`. Gain 0.42 × 0.55 × SFX volume through the iOS GainNode / MediaElementSource path. |
| First reel locks / last reel locks | `reel_lock` / `reel_lock_final` | BallionTicketMachine |
| Reroll team / era | `reroll` | BillionTradeEngine |
| Player offer selected | `player_select` | BillionTradeEngine, Onboarding |
| Any jersey tap (place, auto-pick, Player Swap, pick up, move, cancel): one identical soft press | `jersey_tap` | BillionTradeEngine, Onboarding |
| Perks tray open / close, perk used | `perk_tray_open` / `perk_tray_close` / `perk_activate` | Perks tray |
| Fifth pick → evaluation (the arena turns over) | `ec_roll` | Classic evaluation |
| Cards PG→PF seat, wheels run | `ec_step_0..3` | Classic evaluation |
| Fifth card and the long count | `ec_final` (after `ev_hold` when four players total $790M) | Classic evaluation |
| $999,999,999 → rollover → the 1 slams in | `ec_billion` | Classic evaluation |
| Short of $1B | `ec_short` | Classic evaluation |
| Result rows, last-row count, short, season claim | `ev_pick_0..4`, `ev_hold`, `ev_climb`, `ev_short`, `ev_billion` | 1v1, Bounty, Rivals |
| XP ribbon tick / level / settle | `ev_xp_tick`, `ev_xp_level`, `ev_xp_land` | Classic evaluation |
| 1v1 count | `eval_suspense` | 1v1 results |
| Money lands (total, Bank, pot) | `total_settle` | Classic results, rewards |
| $1B / 1v1 win / trivia win | `result_win` | ClassicRunResults, H2HV2Results, H2HMatchScreen, H2HTriviaResults, TriviaRun |
| Short of $1B / 1v1 loss | `result_loss` | same |
| Coins land in the coin pill | `coin_pour` → `coin_settle` | Every coin stream (`FxCanvas`, first and last coin), Daily clipboard claims, Shop coin packs. Rendered at 48 kHz: coin ring lives above the 12 kHz limit of the other cues. |
| Reward appear / claim / icon claim | `reward_appear` / `reward_claim` / `reward_claim_icon` | Progression, trivia claim |
| Count-up / XP fill | `meter_tick` | XP meter, reward count-ups |
| XP level / settle, level charge / up / milestone | `xp_level`, `xp_settle`, `level_charge`, `level_up`, `level_up_major` | XP + level-up |
| Card flip / pack whoosh | `whoosh` | Packs (legacy modes) |
| Trivia select / correct / incorrect / countdown / ladder step | `trivia_*`, `countdown_tick` | Trivia run + 1v1 trivia |
| Community Voting raise / lower | `vote_raise` / `vote_lower` | CommunityVotingScreen |
| Wall of Fame opens | `wall_enter` | WallScreen |
| 1v1 turn, match found, versus, join, ready, opponent reels, reveal, clash, matchup win/loss, total lock | `h2h_*`, `player_reveal`, `reel_land` | 1v1 screens (round wins now use `h2h_row_win` instead of a separate synth) |
| Home basketball tap | `ball_bounce` | TradeUpHome |
| Rivals opens (clap + basketball slam, on the burst) | `rivals_open` | RivalsScreen |

## Removed

25 files in `public/sounds/` (ui-tap/confirm/back/secondary, place-click, spin-click, slot-place,
ticket-print/release, cash-register, success-*, reject, reveal, card-flip, keep-lock, pack-*,
wheel-stop/tick, ball-bounce), `public/audio/h2h/victory.mp3` + `defeat.mp3`, every inline Web
Audio synth in `gameAudio.ts` / `h2hEmojiSound.ts`, and `lib/tradeup/digitalWheelSound.ts`.

Duplicate playback fixed: Shop tab switch (tap + perks tray → one nav tick), 1v1 trivia win
(results win + trivia win → one win).

## Runtime behaviour

- Shared bus → limiter (−1.5 dB threshold) so stacked cues never clip.
- Per-cue cooldown drops double handlers; per-cue choke + per-group voice caps limit overlap.
- Late playback is dropped (`maxLateMs`), never queued.
- Whole palette is decoded at app start (routine UI first), so first use plays on the frame.
- SFX mute and saved SFX volume apply to every cue and the wheel; volume 0 is now silent
  (the old 0.15 floor is gone). Device volume is never touched.
- Unsaved SFX volume now correctly defaults to 55% (previously `Number(null)` read as 0 and was
  masked by the floor).

## Balance (browser measurement, master 100%)

K-weighted max momentary loudness, 400 ms window, as played (runtime gain applied). Old values
are the replaced files at their old gains. Estimates of perceived level — not a substitute for ears.

| Cue | New LUFS-M | Old equivalent |
|---|---:|---:|
| Wheel loop (unchanged) | −50 | −50 |
| nav_tick | −47 | −41 (shared UI tap) |
| ui_tap / menu_close | −45 / −44.5 | −41 |
| menu_open | −43 | −41 |
| jersey_tap | −45 | −44 (place click) |
| player_select | −44.2 | −44 (place click) |
| reroll | −44 | −40 (spin click) |
| confirm / spin_press | −39.5 | −41 / −40 |
| ball_bounce | −40 | −27 |
| result_win | −30 | −20 (cash register, clipped at +1.2 dBFS) |

Hottest runtime peak: −19.5 dBFS (result_win). Every overlap pair in the generator report stays
under 0 dBFS at file level. One-number trim against the wheel: `PALETTE_TRIM_DB` (currently 0).

## Audition (dev only)

`npm run dev`, then open `http://localhost:3000/dev/sounds`. Every cue by action label, ten
sequences (menus, Classic draft with the wheel, perks, evaluation win/loss, rewards + level up,
trivia, 1v1, account, rapid taps), wheel loop toggle, SFX volume / mute (the real saved
settings), "Measure loudness + peaks", and a missing-asset warning. Release builds and the
Capacitor export serve 404 for this route.

## Still needs the iPhone

- Listening approval of every cue and of the balance against the wheel (Kevin).
- Absolute loudness in WKWebView (the old 1.5–1.6× native boost on eval/1v1 was dropped for one
  uniform balance — confirm nothing is too quiet on device).
- First-tap latency after cold launch and after background → foreground.
- Silent switch / AVAudioSession behaviour, mute + volume persistence across app restarts.
