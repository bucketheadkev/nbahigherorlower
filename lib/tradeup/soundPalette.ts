/**
 * 1B Run sound palette — the single map from game action → effect file + balance.
 *
 * The launch intro (splash_*) is rendered by `scripts/generate-intro-sound.mjs`, the four Home tiles, the Shop tap and Bank money by
 * `scripts/generate-home-tile-sounds.mjs`; both use `scripts/sound-engine.mjs`.
 * Every other effect except the 1v1 emoji reaction clips, the Team / Era spin included, is rendered by `scripts/generate-sound-palette.mjs` (original DSP, no
 * third-party samples). Files are loudness-balanced per class at render time and carry a shared
 * +PALETTE_FILE_OFFSET_DB so they use the full 16-bit range; the runtime removes it.
 *
 * One action = one cue everywhere: e.g. every bottom-nav / tab switch is `nav_tick`, every
 * mode pick / Save is `confirm`, every sheet open is `menu_open`.
 */

/** Shared offset baked into every palette file (printed by the generator). */
export const PALETTE_FILE_OFFSET_DB = 16.36;

/**
 * Whole-palette trim against the preserved wheel loop. Raise/lower this one number to move every
 * effect together without disturbing their balance.
 */
export const PALETTE_TRIM_DB = 0;

/**
 * Uniform linear loudness for every in-game SFX path (palette cues, wheel, H2H reactions).
 * 1.0 leaves headroom so stacked cues do not clip when device volume is high.
 * Do not use this for per-cue balance — use gainDb / trim instead.
 */
export const GLOBAL_SFX_GAIN = 1;

/** Choke groups: at most `maxVoices` overlap; the oldest fades out when a new one starts. */
export const SOUND_GROUPS = {
  ui: { maxVoices: 2 },
  draft: { maxVoices: 2 },
  tick: { maxVoices: 2 },
  event: { maxVoices: 3 },
  /** Falling coins ring over each other, so they get their own room and never cut another sound short. */
  coins: { maxVoices: 8 },
  celebration: { maxVoices: 2 },
} as const;
export type SoundGroup = keyof typeof SOUND_GROUPS;

export type SoundCueDef = {
  /** Plain-language action label (audition panel). */
  label: string;
  group: SoundGroup;
  /** Per-cue trim on top of the rendered balance (dB). Keep near 0 — balance lives in the render. */
  gainDb: number;
  /** Repeats of the same cue inside this window are dropped (double pointer/click handlers). */
  cooldownMs: number;
  /** A new start of this cue fades out its previous voice instead of stacking. */
  chokeSelf: boolean;
  /** Drop the cue rather than play it this late (first use while decoding / waking audio). */
  maxLateMs: number;
};

const ui = (label: string, gainDb = 0): SoundCueDef => ({
  label, group: 'ui', gainDb, cooldownMs: 90, chokeSelf: true, maxLateMs: 160,
});
const draft = (label: string, gainDb = 0): SoundCueDef => ({
  label, group: 'draft', gainDb, cooldownMs: 90, chokeSelf: true, maxLateMs: 160,
});
const tick = (label: string, cooldownMs = 28): SoundCueDef => ({
  label, group: 'tick', gainDb: 0, cooldownMs, chokeSelf: true, maxLateMs: 80,
});
const event = (label: string, cooldownMs = 120): SoundCueDef => ({
  label, group: 'event', gainDb: 0, cooldownMs, chokeSelf: true, maxLateMs: 400,
});
const clink = (label: string): SoundCueDef => ({
  label, group: 'coins', gainDb: 0, cooldownMs: 0, chokeSelf: false, maxLateMs: 60,
});
const celebration = (label: string): SoundCueDef => ({
  label, group: 'celebration', gainDb: 0, cooldownMs: 600, chokeSelf: true, maxLateMs: 600,
});

export const SOUND_CUES = {
  // Navigation + menus (Home, Shop, Leaderboard, Wall of Fame, Settings, Account, every mode hub)
  nav_tick: ui('Bottom nav / tab switch'),
  ui_tap: ui('Secondary button / list row tap'),
  menu_open: ui('Settings / menu / sheet open'),
  menu_close: ui('Menu close / back / cancel (short dry tick)'),
  confirm: ui('Mode pick / primary confirm'),
  home_play: { ...event('Home: PLAY'), maxLateMs: 160 },
  home_modes: ui('Home: MODES'),
  home_bounty: ui('Home: Bounty (deep punch, steel lock-in)'),
  home_daily: ui('Home: Daily (two bright notes with a bubbly bounce)'),
  pro_open: ui('Pro, everywhere it is tapped (deep pulse, steel latch, soft air)'),
  home_no_ads: ui('Home: No Ads (airy swipe, digital snap)'),
  shop_tap: ui('Shop: any box or buy button (soft click, glass pop)'),
  success: event('Account action complete (signed in, saved)'),
  error: ui('Unavailable action / invalid move'),

  // Classic + 1v1 draft (same draft UI in both)
  spin_press: draft('SPIN press (the spin follows)'),
  reel_lock: event('First of two reels locks'),
  reel_lock_final: event('Last reel locks, board set'),
  reroll: draft('Reroll team / era'),
  jersey_tap: draft('Jersey tap (cloth snap, soft thump, small click)'),
  player_select: draft('Player selection'),
  reel_land: event('Reel lands (prize reels, opponent reels)'),

  // Perks
  perk_tray_open: ui('Perks tray open'),
  perk_tray_close: ui('Perks tray close'),
  perk_activate: event('Perk activated'),

  // Evaluation + results (Classic; 1v1 and trivia share the win/loss)
  ec_roll: event('Classic evaluation: the arena turns over'),
  ec_step_0: event('Classic evaluation: PG seats, wheels run'),
  ec_step_1: event('Classic evaluation: SG seats, wheels run'),
  ec_step_2: event('Classic evaluation: SF seats, wheels run'),
  ec_step_3: event('Classic evaluation: PF seats, wheels run'),
  ec_final: event('Classic evaluation: C seats, the long count'),
  ec_billion: celebration('Classic evaluation: $999,999,999, rollover, the 1 slams in'),
  ec_short: celebration('Classic evaluation: the wheels lock short of $1B'),
  ev_pick_0: event('1v1 / Bounty results: row 1'),
  ev_pick_1: event('1v1 / Bounty results: row 2'),
  ev_pick_2: event('1v1 / Bounty results: row 3'),
  ev_pick_3: event('1v1 / Bounty results: row 4'),
  ev_pick_4: event('1v1 / Bounty results: row 5'),
  ev_hold: event('Results: one place left, everything waits'),
  ev_climb: event('1v1 results: the last row counts'),
  ev_billion: celebration('Rivals: season rewards claimed'),
  ev_short: celebration('Bounty: short of the target'),
  ev_xp_tick: tick('Classic evaluation: XP ribbon tick'),
  ev_xp_level: event('Classic evaluation: XP ribbon fills a level'),
  ev_xp_land: event('Classic evaluation: XP ribbon settles'),
  eval_suspense: event('1v1 results count'),
  result_win: celebration('Result: 1v1 win / trivia win'),
  result_loss: celebration('Result: 1v1 loss / trivia loss'),
  total_settle: event('A total lands (team value, pot)', 600),
  bank_cash: event('Bank money earned or claimed (banknote riffle, stack lands, gold rises)', 600),

  // Rewards, XP, levels
  reward_appear: event('Reward card appears'),
  reward_claim: event('Reward claim chime'),
  // Coins landing in the coin pill: one clink per coin, rising with the balance, then the ching on the last.
  coin_clink_0: clink('Coin lands in the coin balance (coin 1)'),
  coin_clink_1: clink('Coin lands in the coin balance (coin 2)'),
  coin_clink_2: clink('Coin lands in the coin balance (coin 3)'),
  coin_clink_3: clink('Coin lands in the coin balance (coin 4)'),
  coin_ching: { ...event('Last coin lands in the coin balance'), maxLateMs: 160 },
  reward_claim_icon: event('Claim profile icon'),
  meter_tick: tick('Count-up / XP fill tick'),
  xp_level: event('XP bar tops out a level'),
  xp_settle: event('XP meter settles'),
  level_charge: event('Level-up charge'),
  level_up: celebration('Level up'),
  level_up_major: celebration('Milestone level up'),
  whoosh: event('Card flip / pack whoosh'),
  /** Basketball through the net (Half-Court make). */
  net_swish: event('Half-Court net swish', 80),
  /** Premium make reward sting (after swish, with the reveal). */
  shot_achieve: event('Half-Court make achievement', 400),

  // Trivia, voting, Wall of Fame
  trivia_select: ui('Trivia answer select'),
  trivia_correct: event('Trivia correct'),
  trivia_incorrect: event('Trivia incorrect'),
  countdown_tick: tick('Countdown tick (trivia, 1v1 clock)', 250),
  trivia_milestone: event('Trivia ladder settle (soft, after correct)'),
  vote_raise: event('Community Voting: raise'),
  vote_lower: event('Community Voting: lower'),
  wall_enter: event('Wall of Fame opens'),

  // 1v1
  h2h_turn_mine: event('1v1: your turn'),
  h2h_turn_opp: event('1v1: opponent’s turn'),
  h2h_match_found: event('1v1: match found'),
  h2h_versus: event('1v1: versus intro'),
  h2h_join: event('1v1 lobby: player joined'),
  h2h_ready: event('1v1 lobby: ready'),
  player_reveal: event('Opponent pick revealed'),
  h2h_opp_reel: event('1v1: opponent reels spinning'),
  h2h_clash: event('1v1 results: matchup clash'),
  h2h_row_win: event('1v1 results: you take the matchup', 60),
  h2h_row_loss: event('1v1 results: they take the matchup', 60),
  h2h_total_win: event('1v1 results: your total locks (ahead)'),
  h2h_total_loss: event('1v1 results: your total locks (behind)'),

  // Rivals. Locked to the burst: dropped rather than heard after it.
  rivals_open: { ...event('Rivals opens: clap + basketball slam on the burst'), maxLateMs: 90 },

  // Franchise
  fran_title: celebration('Franchise: world champions'),
  fran_series_1: event('Franchise: first round won'),
  fran_series_2: event('Franchise: conference semifinals won'),
  fran_series_3: event('Franchise: conference won'),
  fran_spin: event('Franchise draft: the drum turns (air, soft ticks)'),
  fran_land: event('Franchise draft: the team lands'),
  fran_select: ui('Franchise draft: a player is chosen'),
  fran_sign: event('Franchise draft: a player signs (pen, stamp, brass)'),
  fran_game_win: event('Franchise: one game won'),
  fran_game_loss: event('Franchise: one game lost'),

  // Home
  bank_collect: { ...event('Home: the +$ drops into Bank money', 600), maxLateMs: 160 },
  ball_bounce: { ...ui('Home basketball tap'), cooldownMs: 40, chokeSelf: false },

  // Settings sheet only (gear button + everything inside Settings)
  settings_open: ui('Settings open (gear)'),
  settings_tap: ui('Settings row / button tap'),
  settings_close: ui('Settings close / back / cancel (short dry tick)'),
  settings_confirm: ui('Settings primary confirm (save, sign out, delete)'),

  // Launch intro
  splash_signature: {
    ...celebration('Intro score: ball rushes in, winds up, wordmark'),
    cooldownMs: 5000,
    maxLateMs: 2000,
  },
  splash_handoff: {
    ...celebration('Intro: the throw, the hit on Home, two settling bounces'),
    cooldownMs: 5000,
    maxLateMs: 500,
  },
} as const satisfies Record<string, SoundCueDef>;

export type SoundCue = keyof typeof SOUND_CUES;

export const SOUND_CUE_IDS = Object.keys(SOUND_CUES) as SoundCue[];

export function soundCueUrl(cue: SoundCue): string {
  return `/sounds/palette/${cue}.wav`;
}

/** Decoded first, at app start, so routine feedback is never late on first use. */
export const SOUND_WARM_FIRST: readonly SoundCue[] = [
  'nav_tick', 'shop_tap', 'menu_open', 'menu_close', 'confirm', 'home_play', 'home_modes', 'error',
  'home_bounty', 'home_daily', 'pro_open', 'home_no_ads', 'shop_tap',
  'spin_press', 'reel_lock', 'reel_lock_final', 'reroll', 'jersey_tap', 'player_select', 'ball_bounce',
  'perk_tray_open', 'perk_tray_close', 'trivia_select', 'countdown_tick', 'meter_tick',
  'settings_open', 'settings_tap', 'settings_close', 'settings_confirm',
  'splash_signature', 'splash_handoff',
  'net_swish', 'shot_achieve', 'rivals_open',
  'coin_clink_0', 'coin_clink_1', 'coin_clink_2', 'coin_clink_3', 'coin_ching', 'bank_cash', 'bank_collect',
];

/** The Team / Era spin: ratchet clicks on the reels' own curve. Plays through its own iOS-safe path. */
export const WHEEL_SPIN_SOUND_PATH = '/sounds/reel-spin.wav';
