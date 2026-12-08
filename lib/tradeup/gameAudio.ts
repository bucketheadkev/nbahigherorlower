/**
 * Ballion SFX — intentionally sparse.
 * Sound plays ONLY for:
 *  1) Team/era wheel spin (bundled Pixabay spin sample)
 *  2) Final total settle (cash register)
 *  3) $1B / major result stingers
 * All other game events are silent (haptics handle feedback).
 */

import { getAudioSettings, setSfxMuted, setSfxVolume } from './audioSettings';
import { unlockH2HReactionAudio } from './h2hEmojiSound';
import { playDigitalWheelLock } from './digitalWheelSound';

/** Team + Era reel duration (initial spin and every Team/Era reroll). */
/** Classic team/era spinner — ~2s with natural accel/decel in the reel. */
export const WHEEL_SPIN_DURATION_MS = 2000;

export type GameSoundEvent =
  | 'ui_hover'
  | 'ui_press'
  | 'ui_back'
  | 'card_lift'
  | 'card_flip'
  | 'card_land'
  | 'reveal_standard'
  | 'reveal_hidden_s'
  | 'keep'
  | 'keep_lock'
  | 'credit_reward'
  | 'credit_spend'
  | 'trade_open'
  | 'trade_complete'
  | 'market_reroll'
  | 'lineup_complete'
  | 'match_go'
  | 'matchmaking'
  | 'opponent_found'
  | 'opponent_reveal'
  | 'match_calc'
  | 'battle_round_appear'
  | 'battle_charge'
  | 'battle_lunge'
  | 'battle_slap'
  | 'battle_knockout'
  | 'battle_counter'
  | 'battle_round_win'
  | 'battle_round_loss'
  | 'victory'
  | 'perfect_sweep'
  | 'defeat'
  | 'trophy_gain'
  | 'trophy_loss'
  | 'rank_up'
  | 'rank_down'
  | 'accept'
  | 'reject'
  | 'unlock'
  | 'collect'
  | 'bank_coin'
  | 'ticket_print'
  | 'ticket_ding'
  | 'ticket_tear'
  | 'slot_place'
  | 'ui_confirm'
  | 'ui_secondary'
  | 'billion_celebration'
  | 'results_celebration';

type SoundId =
  | 'ticket_print'
  | 'ticket_release'
  | 'wheel_spin'
  | 'wheel_stop'
  | 'spin_click'
  | 'place_click'
  | 'ui_tap'
  | 'ui_confirm_click'
  | 'ui_back_click'
  | 'ball_bounce'
  | 'success_peak'
  | 'success_soft'
  | 'results_cheer'
  | 'cash_register'
  | 'billion_celebration'
  | 'defeat'
  | PackSoundId;

/** Franchise pack opening (Pixabay; see public/sounds/CREDITS.txt). */
export type PackSoundId = 'pack_appear' | 'pack_tap' | 'pack_riser' | 'pack_whoosh' | 'pack_goat';

type SoundDef = {
  path: string;
  volume: number;
  debounceMs: number;
  loop?: boolean;
  /** Hard-stop playback after this many ms (peaceful stingers ≤2s). */
  maxPlayMs?: number;
};

export const TICKET_PRINT_SOUND_PATH = '/sounds/ticket-print.mp3';
/** Pixabay: film-special-effects-spin-232536 (victorabdo). */
export const WHEEL_SPIN_SOUND_PATH = '/sounds/wheel-spin.mp3';
/** Pixabay: film-special-effects-cash-register-1-481216 (ksjsbwuil). */
export const CASH_REGISTER_SOUND_PATH = '/sounds/cash-register.mp3';
/** Pixabay: digital-click-3-513897 (ksjsbwuil). Only on SPIN, Reroll Team and Reroll Era. */
export const SPIN_CLICK_SOUND_PATH = '/sounds/spin-click.wav';
/** The click file peaks about twice as loud as the spin sample. */
const SPIN_CLICK_VOLUME = 0.35;
/** Pixabay: click-21156 (666herohero). In-game only: picking a player, placing or moving him. */
export const PLACE_CLICK_SOUND_PATH = '/sounds/place-click.mp3';
const PLACE_CLICK_VOLUME = 0.5;

/**
 * Wheel spin loudness.
 * Baseline (pre-quiet) was 0.42; web + native GainNode use 0.42 * 0.55 ≈ 0.23.
 * iOS must NEVER use HTMLAudioElement for this sample — WKWebView ignores
 * element.volume, so the HTML fallback was blasting at full device level.
 * Do not re-add a native GainNode attenuator: that made the spinner inaudible.
 */
const WHEEL_SPIN_VOLUME_BASE = 0.42;
const WHEEL_SPIN_VOLUME = WHEEL_SPIN_VOLUME_BASE * 0.55;

/*
 * Loudness targets (QC): one-shots sit in a ~0.34–0.60 band, with ui_tap (0.48) as the reference.
 * Defeat and pack stingers were hotter than the tap by 1.2–1.7×; pulled toward mid range.
 */
const SOUND_DEFS: Record<SoundId, SoundDef> = {
  ticket_print: {
    path: TICKET_PRINT_SOUND_PATH,
    volume: 0.32,
    debounceMs: 0,
    loop: true,
  },
  ticket_release: { path: '/sounds/ticket-release.mp3', volume: 0.34, debounceMs: 120 },
  wheel_spin: {
    path: WHEEL_SPIN_SOUND_PATH,
    volume: WHEEL_SPIN_VOLUME,
    debounceMs: 0,
    loop: false,
  },
  wheel_stop: { path: '/sounds/wheel-stop.mp3', volume: 0.36, debounceMs: 140 },
  spin_click: { path: SPIN_CLICK_SOUND_PATH, volume: SPIN_CLICK_VOLUME, debounceMs: 0 },
  place_click: { path: PLACE_CLICK_SOUND_PATH, volume: PLACE_CLICK_VOLUME, debounceMs: 0 },
  /** Home / modes UI tap — shared click for PLAY, CHOOSE MODE, and mode picks. */
  ui_tap: { path: '/sounds/ui-tap.mp3', volume: 0.48, debounceMs: 40 },
  /** Menu / account dialogs: primary confirm and dismiss/back. */
  ui_confirm_click: { path: '/sounds/ui-confirm.mp3', volume: 0.46, debounceMs: 40 },
  ui_back_click: { path: '/sounds/ui-back.mp3', volume: 0.4, debounceMs: 40 },
  /** Freesound #319785 "Basketball 3" (zmobie, CC0). Home ball dribble. */
  ball_bounce: { path: '/sounds/ball-bounce.wav', volume: 0.62, debounceMs: 0 },
  success_peak: { path: '/sounds/success-peak.mp3', volume: 0.34, debounceMs: 400 },
  success_soft: { path: '/sounds/success-soft.mp3', volume: 0.4, debounceMs: 400, maxPlayMs: 1800 },
  /** Legacy alias — final total uses cash_register. */
  results_cheer: {
    path: CASH_REGISTER_SOUND_PATH,
    volume: 0.48,
    debounceMs: 800,
  },
  cash_register: {
    path: CASH_REGISTER_SOUND_PATH,
    volume: 0.48,
    debounceMs: 800,
  },
  billion_celebration: {
    path: '/sounds/success-rich.mp3',
    volume: 0.46,
    debounceMs: 600,
  },
  // reject.mp3 is a ~130ms blip — keep as a click layer; the audible sting is synthesized.
  defeat: { path: '/sounds/reject.mp3', volume: 0.72, debounceMs: 400 },
  pack_appear: { path: '/sounds/pack-appear.mp3', volume: 0.44, debounceMs: 300 },
  pack_tap: { path: '/sounds/pack-tap.mp3', volume: 0.5, debounceMs: 150 },
  pack_riser: { path: '/sounds/pack-riser.mp3', volume: 0.52, debounceMs: 150 },
  pack_whoosh: { path: '/sounds/pack-whoosh.mp3', volume: 0.52, debounceMs: 150 },
  pack_goat: { path: '/sounds/pack-goat.mp3', volume: 0.52, debounceMs: 600 },
};

/**
 * Where each pack sound actually starts (its files open with silence), in seconds. The riser's
 * impact lands PACK_RISER_PEAK_MS after its trimmed start.
 */
const PACK_TRIM: Record<PackSoundId, number> = {
  pack_appear: 0.03,
  pack_tap: 0.08,
  pack_riser: 0.2,
  pack_whoosh: 0.28,
  pack_goat: 0,
};
export const PACK_RISER_PEAK_MS = 1600;

/** Only major moments map to audio. Everything else is intentionally silent. */
const EVENT_TO_SOUND: Partial<Record<GameSoundEvent, SoundId>> = {
  perfect_sweep: 'billion_celebration',
  billion_celebration: 'billion_celebration',
  results_celebration: 'cash_register',
  victory: 'success_peak',
  defeat: 'defeat',
};

let ctx: AudioContext | null = null;
let unlocked = false;
const players = new Map<SoundId, HTMLAudioElement>();
const lastPlayed = new Map<string, number>();
let preloaded = false;
let wheelSpinToken = 0;
let wheelSpinStopTimer = 0;
/** Set when a spin sample actually starts, so a follow-up effect doesn't cut it. */
let wheelSpinArmedAt = 0;
/** Decoded wheel sample — GainNode volume works on iOS (unlike element.volume). */
let wheelSpinBuffer: AudioBuffer | null = null;
let wheelSpinBufferPromise: Promise<AudioBuffer | null> | null = null;
let wheelSpinSource: AudioBufferSourceNode | null = null;
let wheelSpinGain: GainNode | null = null;
let cashRegisterBuffer: AudioBuffer | null = null;
let cashRegisterBufferPromise: Promise<AudioBuffer | null> | null = null;
let cashRegisterSource: AudioBufferSourceNode | null = null;
let cashRegisterGain: GainNode | null = null;
let cashRegisterToken = 0;
/** Decoded short UI samples (clicks), keyed by sound id. */
const clickBuffers = new Map<SoundId, AudioBuffer>();
const clickBufferPromises = new Map<SoundId, Promise<AudioBuffer | null>>();
/**
 * Capacitor WKWebView: element.volume is ignored, but MediaElementSourceNode + GainNode
 * does honour loudness. Wire once per element (createMediaElementSource is one-shot).
 */
let wheelMediaWired = false;
let wheelMediaGain: GainNode | null = null;

/** Resolve `/sounds/...` against the Capacitor document base (not a bare root guess). */
function resolveSoundUrl(path: string): string {
  if (typeof window === 'undefined') return path;
  try {
    return new URL(path, document.baseURI).href;
  } catch {
    return path;
  }
}

/** Phone browsers block HTMLAudioElement.play() once the tap's task has ended. */
function isPhoneBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod|Android/i.test(ua)) return true;
  return navigator.maxTouchPoints > 1 && /Macintosh/i.test(ua);
}

/** True only while this call is still inside the tap that unlocked audio. */
function isUserGesture(): boolean {
  try {
    return navigator.userActivation?.isActive === true;
  } catch {
    return false;
  }
}

let graphPrimed = false;

/**
 * iOS drops HTMLAudioElement.play() that starts after a tap's task ends
 * (reroll begins in useEffect). A running AudioContext can start a decoded
 * buffer without a new gesture — prime it during the tap, without playing a sample.
 */
function primeAudioContext(audio: AudioContext): void {
  if (audio.state === 'suspended') void audio.resume();
  if (graphPrimed || audio.state !== 'running') return;
  graphPrimed = true;
  try {
    const gain = audio.createGain();
    gain.gain.value = 0;
    const osc = audio.createOscillator();
    osc.frequency.value = 1;
    osc.connect(gain);
    gain.connect(audio.destination);
    const t = audio.currentTime;
    osc.start(t);
    osc.stop(t + 0.02);
  } catch {
    /* ignore */
  }
}

function fitSpinRate(naturalSec: number, targetMs: number): number {
  if (!Number.isFinite(naturalSec) || naturalSec <= 0.05) return 1;
  const fitted = naturalSec / (targetMs / 1000);
  // Extreme rates chipmunk or drop the start on iPhone Safari.
  return fitted >= 0.85 && fitted <= 1.2 ? fitted : 1;
}

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    ctx = new AudioContext();
  }
  return ctx;
}

function masterScale(): number {
  const { sfxVolume, sfxMuted } = getAudioSettings();
  if (sfxMuted) return 0;
  return Math.min(1, Math.max(0.15, sfxVolume));
}

function wheelSpinGainValue(): number {
  return Math.min(1, Math.max(0, WHEEL_SPIN_VOLUME * masterScale()));
}

function stopWheelSpinBufferSource(): void {
  if (wheelSpinSource) {
    try {
      wheelSpinSource.stop();
    } catch {
      /* already stopped */
    }
    try {
      wheelSpinSource.disconnect();
    } catch {
      /* ignore */
    }
    wheelSpinSource = null;
  }
  if (wheelSpinGain) {
    try {
      wheelSpinGain.disconnect();
    } catch {
      /* ignore */
    }
    wheelSpinGain = null;
  }
}

function ensureWheelSpinBuffer(): Promise<AudioBuffer | null> {
  if (wheelSpinBuffer) return Promise.resolve(wheelSpinBuffer);
  if (wheelSpinBufferPromise) return wheelSpinBufferPromise;

  const audio = getCtx();
  if (!audio) return Promise.resolve(null);

  wheelSpinBufferPromise = (async () => {
    try {
      const res = await fetch(resolveSoundUrl(WHEEL_SPIN_SOUND_PATH));
      if (!res.ok) {
        wheelSpinBufferPromise = null;
        return null;
      }
      const raw = await res.arrayBuffer();
      // decodeAudioData may detach the buffer — copy first.
      const copy = raw.slice(0);
      const decoded = await audio.decodeAudioData(copy);
      wheelSpinBuffer = decoded;
      return decoded;
    } catch {
      wheelSpinBufferPromise = null;
      return null;
    }
  })();

  return wheelSpinBufferPromise;
}

function ensureClickBuffer(id: SoundId): Promise<AudioBuffer | null> {
  const ready = clickBuffers.get(id);
  if (ready) return Promise.resolve(ready);
  const pending = clickBufferPromises.get(id);
  if (pending) return pending;

  const audio = getCtx();
  if (!audio) return Promise.resolve(null);

  const promise = (async () => {
    try {
      const res = await fetch(resolveSoundUrl(SOUND_DEFS[id].path));
      if (!res.ok) {
        clickBufferPromises.delete(id);
        return null;
      }
      const raw = await res.arrayBuffer();
      const decoded = await audio.decodeAudioData(raw.slice(0));
      clickBuffers.set(id, decoded);
      return decoded;
    } catch {
      clickBufferPromises.delete(id);
      return null;
    }
  })();
  clickBufferPromises.set(id, promise);
  return promise;
}

/**
 * Play a short click from its decoded buffer (own GainNode, so it layers over other game audio
 * and honours the SFX volume on iOS). Before the buffer is warm, the element plays instead.
 */
function playClickBuffer(audio: AudioContext, id: SoundId, gainScale: number): boolean {
  const buf = clickBuffers.get(id);
  if (!buf || audio.state !== 'running') return false;
  const gain = audio.createGain();
  gain.gain.value = Math.min(1, SOUND_DEFS[id].volume * masterScale() * gainScale);
  gain.connect(audio.destination);
  const src = audio.createBufferSource();
  src.buffer = buf;
  src.connect(gain);
  src.onended = () => {
    try {
      src.disconnect();
      gain.disconnect();
    } catch {
      /* ignore */
    }
  };
  try {
    src.start(0);
    return true;
  } catch {
    return false;
  }
}

function playClick(id: SoundId, gainScale = 1): void {
  if (typeof window === 'undefined') return;
  if (getAudioSettings().sfxMuted) return;

  unlockGameAudio();
  void ensureClickBuffer(id);
  const audio = getCtx();
  const fire = () => {
    const ctx = getCtx();
    if (ctx && playClickBuffer(ctx, id, gainScale)) return;
    // Scaled synth fallbacks still need an audible tick when the buffer is cold.
    // On Capacitor, element.volume is ignored — keep gainScale at 1 for HTML only.
    if (gainScale < 1 && isNativeCapacitorShell()) {
      playSound(id, { force: true });
      return;
    }
    if (gainScale < 1) return;
    playSound(id, { force: true });
  };
  if (audio && (audio.state === 'suspended' || String(audio.state) === 'interrupted')) {
    void audio.resume().then(fire).catch(fire);
    return;
  }
  fire();
}

const packSources = new Set<AudioBufferSourceNode>();
const packElements = new Set<HTMLAudioElement>();

/** Decode the pack sounds ahead of the opening so each plays on its exact frame. */
export function preloadPackSounds(): void {
  (Object.keys(PACK_TRIM) as PackSoundId[]).forEach((id) => void ensureClickBuffer(id));
}

function startPackBuffer(audio: AudioContext, id: PackSoundId, buf: AudioBuffer, offsetSec: number): void {
  if (offsetSec >= buf.duration) return;
  const gain = audio.createGain();
  gain.gain.value = Math.min(1, SOUND_DEFS[id].volume * masterScale());
  gain.connect(audio.destination);
  const src = audio.createBufferSource();
  src.buffer = buf;
  src.connect(gain);
  packSources.add(src);
  src.onended = () => {
    packSources.delete(src);
    try {
      src.disconnect();
      gain.disconnect();
    } catch {
      /* ignore */
    }
  };
  try {
    src.start(0, offsetSec);
  } catch {
    packSources.delete(src);
  }
}

/** Last resort (no Web Audio): a plain element, still trimmed and still stoppable. */
function startPackElement(id: PackSoundId, offsetSec: number): void {
  const el = new Audio(resolveSoundUrl(SOUND_DEFS[id].path));
  el.volume = Math.min(1, SOUND_DEFS[id].volume * masterScale());
  const seek = () => {
    try {
      el.currentTime = offsetSec;
    } catch {
      /* seek before metadata */
    }
  };
  if (el.readyState >= 1) seek();
  else el.addEventListener('loadedmetadata', seek, { once: true });
  packElements.add(el);
  el.addEventListener('ended', () => packElements.delete(el), { once: true });
  void el.play().catch(() => packElements.delete(el));
}

/**
 * Play a pack-opening sound, skipping its leading silence (plus `skipMs` more, to join a sound
 * already in progress). Honours SFX mute. If the audio engine is still waking or the sample is
 * still decoding, it starts as soon as both are ready and skips the time it waited, so hits
 * stay on their beats. Stopped by stopPackSounds().
 */
export function playPackSound(id: PackSoundId, skipMs = 0): void {
  if (typeof window === 'undefined') return;
  if (getAudioSettings().sfxMuted) return;
  const audio = getCtx();
  const offset = PACK_TRIM[id] + Math.max(0, skipMs) / 1000;
  const buf = clickBuffers.get(id);
  if (audio && buf && audio.state === 'running') {
    startPackBuffer(audio, id, buf, offset);
    return;
  }
  if (!audio) {
    startPackElement(id, offset);
    return;
  }
  const askedAt = performance.now();
  const generation = packGeneration;
  void Promise.all([audio.state === 'running' ? Promise.resolve() : audio.resume().catch(() => {}), ensureClickBuffer(id)]).then(
    ([, ready]) => {
      if (generation !== packGeneration) return; // stopped while waiting
      const late = (performance.now() - askedAt) / 1000;
      if (ready && audio.state === 'running') startPackBuffer(audio, id, ready, offset + late);
      else startPackElement(id, offset + late);
    },
  );
}

let packGeneration = 0;

/** Leaving the opening cuts any riser or GOAT tail still playing (and anything about to start). */
export function stopPackSounds(): void {
  packGeneration += 1;
  packSources.forEach((src) => {
    try {
      src.stop();
    } catch {
      /* already ended */
    }
  });
  packSources.clear();
  packElements.forEach((el) => {
    try {
      el.pause();
    } catch {
      /* ignore */
    }
  });
  packElements.clear();
}

function canPlay(key: string, debounceMs: number): boolean {
  if (debounceMs <= 0) return true;
  const now = performance.now();
  const last = lastPlayed.get(key) ?? 0;
  if (now - last < debounceMs) return false;
  lastPlayed.set(key, now);
  return true;
}

function cashRegisterGainValue(): number {
  return Math.min(1, SOUND_DEFS.cash_register.volume * masterScale());
}

function stopCashRegisterBufferSource(): void {
  if (cashRegisterSource) {
    try {
      cashRegisterSource.stop();
    } catch {
      /* already stopped */
    }
    try {
      cashRegisterSource.disconnect();
    } catch {
      /* ignore */
    }
    cashRegisterSource = null;
  }
  if (cashRegisterGain) {
    try {
      cashRegisterGain.disconnect();
    } catch {
      /* ignore */
    }
    cashRegisterGain = null;
  }
}

function ensureCashRegisterBuffer(): Promise<AudioBuffer | null> {
  if (cashRegisterBuffer) return Promise.resolve(cashRegisterBuffer);
  if (cashRegisterBufferPromise) return cashRegisterBufferPromise;

  const audio = getCtx();
  if (!audio) return Promise.resolve(null);

  cashRegisterBufferPromise = (async () => {
    try {
      if (audio.state === 'suspended') {
        try {
          await audio.resume();
        } catch {
          /* decode can still succeed */
        }
      }
      const res = await fetch(resolveSoundUrl(CASH_REGISTER_SOUND_PATH));
      if (!res.ok) {
        cashRegisterBufferPromise = null;
        return null;
      }
      const raw = await res.arrayBuffer();
      const copy = raw.slice(0);
      const decoded = await audio.decodeAudioData(copy);
      cashRegisterBuffer = decoded;
      return decoded;
    } catch {
      cashRegisterBufferPromise = null;
      return null;
    }
  })();

  return cashRegisterBufferPromise;
}

function startCashRegisterBuffer(buf: AudioBuffer): boolean {
  const audio = getCtx();
  if (!audio) return false;

  stopCashRegisterBufferSource();
  const gain = audio.createGain();
  gain.gain.value = cashRegisterGainValue();
  gain.connect(audio.destination);
  cashRegisterGain = gain;

  const src = audio.createBufferSource();
  src.buffer = buf;
  src.connect(gain);
  cashRegisterSource = src;
  try {
    src.start(0);
  } catch {
    stopCashRegisterBufferSource();
    return false;
  }
  src.onended = () => {
    if (cashRegisterSource === src) stopCashRegisterBufferSource();
  };
  return true;
}

/**
 * Resume a suspended AudioContext after backgrounding / app switch.
 * Safe to call often — never re-decodes samples.
 */
export function resumeGameAudio(): void {
  if (typeof window === 'undefined') return;
  const audio = getCtx();
  if (!audio) return;
  if (audio.state !== 'suspended' && String(audio.state) !== 'interrupted') {
    if (unlocked && audio.state === 'running') {
      graphPrimed = false;
      primeAudioContext(audio);
    }
    return;
  }
  void audio
    .resume()
    .then(() => {
      // iOS may need a silent kick after a long background so buffer sources start again.
      const ctx = getCtx();
      if (unlocked && ctx?.state === 'running') {
        graphPrimed = false;
        primeAudioContext(ctx);
        // Keep decoded spin / click buffers warm — after interrupt iOS can drop the graph.
        void ensureWheelSpinBuffer();
        void ensureClickBuffer('spin_click');
        void ensureClickBuffer('place_click');
        void ensureClickBuffer('ui_tap');
        void ensureCashRegisterBuffer();
      }
    })
    .catch(() => undefined);
}

/** Resume audio on a tap without decoding samples — that hitch was delaying navigation. */
export function installPhoneAudioUnlock(): () => void {
  if (typeof document === 'undefined') return () => {};
  const onPointerDown = () => {
    const audio = getCtx();
    if (!audio) return;
    unlocked = true;
    if (audio.state === 'suspended' || String(audio.state) === 'interrupted') void audio.resume();
  };
  const wakeMotion = () => {
    void import('gsap')
      .then(({ gsap }) => {
        gsap.ticker.wake();
      })
      .catch(() => undefined);
  };
  const sleepMotion = () => {
    void import('gsap')
      .then(({ gsap }) => {
        gsap.ticker.sleep();
      })
      .catch(() => undefined);
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') {
      resumeGameAudio();
      wakeMotion();
    } else {
      sleepMotion();
    }
  };
  const onPageShow = () => {
    resumeGameAudio();
    wakeMotion();
  };
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('pageshow', onPageShow);

  let removeApp: (() => void) | undefined;
  if (isNativeCapacitorShell()) {
    void import('@capacitor/app')
      .then(({ App }) =>
        App.addListener('appStateChange', ({ isActive }) => {
          if (isActive) {
            resumeGameAudio();
            wakeMotion();
          } else {
            sleepMotion();
          }
        }),
      )
      .then((handle) => {
        if (handle) removeApp = () => void handle.remove();
      })
      .catch(() => undefined);
  }

  return () => {
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('pageshow', onPageShow);
    removeApp?.();
  };
}

export function unlockGameAudio(): void {
  const audio = getCtx();
  if (!audio) return;

  // After the first unlock, only resume a suspended context — never re-kick
  // buffer fetches / H2H decode on every nav tap (that was the Shop/Coins hitch).
  if (unlocked) {
    if (audio.state === 'suspended' || String(audio.state) === 'interrupted') void audio.resume();
    return;
  }

  unlocked = true;
  primeAudioContext(audio);
  void ensureWheelSpinBuffer();
  void ensureCashRegisterBuffer();
  void ensureClickBuffer('spin_click');
  void ensureClickBuffer('place_click');
  void ensureClickBuffer('ui_tap');
  void ensureClickBuffer('ball_bounce');
  void ensureClickBuffer('ui_confirm_click');
  void ensureClickBuffer('ui_back_click');
  void ensureClickBuffer('success_soft');
  // Do not call element.load() here. Every spin used to reload the sample
  // immediately before play(), which aborts the tap on iPhone Safari so the
  // spin is silent or starts late. Preload warms the file once.
  unlockH2HReactionAudio();
}

export function syncAudioSettings(): void {
  if (wheelSpinGain) {
    wheelSpinGain.gain.value = wheelSpinGainValue();
  }
  players.forEach((el, id) => {
    const def = SOUND_DEFS[id];
    el.volume = Math.min(1, def.volume * masterScale());
    el.muted = false;
  });
}

export function setGameSfxMuted(muted: boolean): void {
  setSfxMuted(muted);
  syncAudioSettings();
}

export function setGameSfxVolume(volume: number): void {
  setSfxVolume(volume);
  syncAudioSettings();
}

function ensurePlayer(id: SoundId): HTMLAudioElement | null {
  if (typeof window === 'undefined') return null;
  const existing = players.get(id);
  if (existing) return existing;

  const def = SOUND_DEFS[id];
  const el = new Audio(resolveSoundUrl(def.path));
  el.preload = 'auto';
  el.loop = Boolean(def.loop);
  el.muted = false;
  el.volume = Math.min(1, def.volume * masterScale());
  players.set(id, el);
  return el;
}

function playSound(id: SoundId, opts?: { force?: boolean }): void {
  if (typeof window === 'undefined') return;
  const { sfxMuted } = getAudioSettings();
  if (sfxMuted) return;

  const def = SOUND_DEFS[id];
  if (!opts?.force && !canPlay(id, def.debounceMs)) return;

  unlockGameAudio();
  const el = ensurePlayer(id);
  if (!el) return;

  el.muted = false;
  el.loop = Boolean(def.loop);
  el.volume = Math.min(1, def.volume * masterScale());
  // Seeking before metadata resets the element and delays the start on mobile Safari.
  if (el.readyState >= 1) {
    try {
      el.currentTime = 0;
    } catch {
      /* seek may fail before metadata */
    }
  }

  const result = el.play();
  if (result && typeof result.then === 'function') {
    result.catch(() => {
      /* autoplay / unlock failures are silent — never reload, that aborts the tap */
    });
  }

  if (def.maxPlayMs && def.maxPlayMs > 0 && !def.loop) {
    window.setTimeout(() => {
      const current = players.get(id);
      if (!current || current !== el) return;
      try {
        current.pause();
        current.currentTime = 0;
      } catch {
        /* ignore */
      }
    }, def.maxPlayMs);
  }
}

function stopSound(id: SoundId): void {
  const el = players.get(id);
  if (!el) return;
  try {
    el.pause();
    el.currentTime = 0;
  } catch {
    /* ignore */
  }
}

/**
 * Preload only the sparse major-moment library.
 * Never call from a navigation click handler — creating + .load()ing every
 * HTMLAudioElement in one sync loop freezes the main thread (Shop/Coins hitch).
 * Prefer schedulePreloadGameAudio() so idle time owns the work.
 */
export function preloadGameAudio(): void {
  if (typeof window === 'undefined' || preloaded) return;
  unlockGameAudio();
  (Object.keys(SOUND_DEFS) as SoundId[]).forEach((id) => {
    const el = ensurePlayer(id);
    // Reloading an element that already has data aborts a play that is about to start.
    if (el && el.readyState === 0) el.load();
  });
  preloaded = true;
}

/** Idle-time audio warm — safe to call from taps; never blocks the paint. */
export function schedulePreloadGameAudio(): void {
  if (typeof window === 'undefined' || preloaded) return;
  const run = () => {
    try {
      preloadGameAudio();
    } catch {
      /* ignore */
    }
  };
  const ric = (
    window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    }
  ).requestIdleCallback;
  if (typeof ric === 'function') {
    ric(run, { timeout: 1800 });
  } else {
    window.setTimeout(run, 0);
  }
}

export function preloadTicketPrintSound(): void {
  for (const id of ['ticket_print', 'ticket_release', 'wheel_spin', 'wheel_stop', 'cash_register', 'spin_click'] as const) {
    const el = ensurePlayer(id);
    if (el && el.readyState === 0) el.load();
  }
  void ensureWheelSpinBuffer();
  void ensureClickBuffer('spin_click');
}

function clearWheelSpinStopTimer(): void {
  if (wheelSpinStopTimer) {
    window.clearTimeout(wheelSpinStopTimer);
    wheelSpinStopTimer = 0;
  }
}

function wheelSpinIsLive(): boolean {
  if (wheelSpinSource) return true;
  const el = players.get('wheel_spin');
  return Boolean(el && !el.paused);
}

/**
 * Start a decoded spin immediately. Must not wait on resume() — that promise
 * resolves after the tap, and iPhone Safari then drops the start.
 */
function startWheelSpinBufferNow(buf: AudioBuffer, targetMs: number, token: number): boolean {
  const audio = getCtx();
  if (!audio || audio.state !== 'running') return false;

  stopWheelSpinBufferSource();
  const gain = audio.createGain();
  gain.gain.value = wheelSpinGainValue();
  gain.connect(audio.destination);
  wheelSpinGain = gain;

  const src = audio.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = fitSpinRate(buf.duration, targetMs);
  src.connect(gain);
  wheelSpinSource = src;
  try {
    src.start(0);
  } catch {
    stopWheelSpinBufferSource();
    return false;
  }

  clearWheelSpinStopTimer();
  wheelSpinStopTimer = window.setTimeout(() => {
    if (token !== wheelSpinToken) return;
    stopWheelSpinBufferSource();
  }, targetMs + 80);
  src.onended = () => {
    if (wheelSpinSource === src) stopWheelSpinBufferSource();
  };
  return true;
}

/**
 * Route the wheel HTML element through Web Audio GainNode (volume works on
 * Capacitor WKWebView). createMediaElementSource may only run once per element.
 */
function ensureWheelMediaGraph(audio: AudioContext, el: HTMLAudioElement): GainNode | null {
  if (wheelMediaWired && wheelMediaGain) {
    wheelMediaGain.gain.value = wheelSpinGainValue();
    return wheelMediaGain;
  }
  try {
    const src = audio.createMediaElementSource(el);
    const gain = audio.createGain();
    gain.gain.value = wheelSpinGainValue();
    src.connect(gain);
    gain.connect(audio.destination);
    wheelMediaGain = gain;
    wheelMediaWired = true;
    return gain;
  } catch {
    return null;
  }
}

/**
 * HTML fallback for the same tap. Never calls load() — that aborts play() on
 * mobile Safari and the retry happens after the gesture is gone.
 * On Capacitor, always wire MediaElementSource so loudness matches the website
 * (raw element.volume is ignored and used to blast at full device level).
 */
function startElementWheelSpin(targetMs: number, token: number, opts?: { throughGraph?: boolean }): void {
  const el = ensurePlayer('wheel_spin');
  if (!el) return;
  const throughGraph = Boolean(opts?.throughGraph);
  const audio = throughGraph ? getCtx() : null;
  if (throughGraph) {
    if (!audio || audio.state !== 'running') return;
    if (!ensureWheelMediaGraph(audio, el)) return;
    // GainNode owns loudness — leave element at unity.
    el.volume = 1;
  } else {
    el.volume = wheelSpinGainValue();
  }

  el.loop = false;
  el.muted = false;
  const applyRate = () => {
    el.playbackRate = fitSpinRate(el.duration, targetMs);
  };
  if (el.readyState >= 1) {
    applyRate();
    try {
      el.currentTime = 0;
    } catch {
      /* seek may fail before metadata */
    }
  } else {
    el.addEventListener('loadedmetadata', applyRate, { once: true });
  }

  const result = el.play();
  if (result && typeof result.catch === 'function') {
    result.catch(() => {
      if (token !== wheelSpinToken || !wheelSpinBuffer) return;
      startWheelSpinBufferNow(wheelSpinBuffer, targetMs, token);
    });
  }

  clearWheelSpinStopTimer();
  wheelSpinStopTimer = window.setTimeout(() => {
    if (token !== wheelSpinToken) return;
    stopSound('wheel_spin');
    try {
      el.playbackRate = 1;
    } catch {
      /* ignore */
    }
  }, targetMs + 80);
}

function isNativeCapacitorShell(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const cap = (
      window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }
    ).Capacitor;
    return Boolean(cap?.isNativePlatform?.());
  } catch {
    return false;
  }
}

/**
 * Play the bundled wheel-spin sample once, rate-fitted so it ends with the reel
 * (default 2940 ms). Stops any prior spin before starting — no overlap.
 * Prefer decoded buffer + GainNode. On Capacitor, if the buffer isn't warm yet,
 * play the HTML element through MediaElementSourceNode + GainNode in this tap
 * (raw element.volume is ignored / used to blast — never do that).
 */
export function startWheelSpinSound(
  expectedDurationMs: number = WHEEL_SPIN_DURATION_MS,
): void {
  if (typeof window === 'undefined') return;
  const { sfxMuted } = getAudioSettings();
  if (sfxMuted) return;

  // Reroll arms this in the tap, then the reel effect / remount calls it again.
  // Always bail in that window — even if play() is still starting (paused) —
  // so we never stopWheelSpinSound() and kill the gesture start.
  if (performance.now() - wheelSpinArmedAt < 700) return;

  unlockGameAudio();
  stopWheelSpinSound();

  // Claim this spin immediately so a follow-up beginSpin in the same gesture
  // (or right after remount) cannot abort a pending HTMLAudioElement.play().
  wheelSpinArmedAt = performance.now();

  const token = wheelSpinToken;
  const targetMs = Math.max(80, expectedDurationMs);
  const gesture = isUserGesture();
  const nativeShell = isNativeCapacitorShell();

  const tryStartBuffer = (): boolean => {
    const ctxNow = getCtx();
    if (!wheelSpinBuffer || ctxNow?.state !== 'running') return false;
    return startWheelSpinBufferNow(wheelSpinBuffer, targetMs, token);
  };

  if (tryStartBuffer()) {
    return;
  }

  const armNativeElement = (): void => {
    if (token !== wheelSpinToken) return;
    if (tryStartBuffer()) return;
    if (wheelSpinIsLive()) return;
    startElementWheelSpin(targetMs, token, { throughGraph: true });
  };

  if (nativeShell) {
    const ctxNow = getCtx();
    if (ctxNow && (ctxNow.state === 'suspended' || String(ctxNow.state) === 'interrupted')) {
      void ctxNow
        .resume()
        .then(() => {
          graphPrimed = false;
          const live = getCtx();
          if (live?.state === 'running') primeAudioContext(live);
          armNativeElement();
        })
        .catch(() => undefined);
    } else {
      armNativeElement();
    }
  } else if (gesture || !isPhoneBrowser()) {
    startElementWheelSpin(targetMs, token);
  }

  // Warm / upgrade to the buffer path for consistent follow-up spins.
  void (async () => {
    if (token !== wheelSpinToken) return;
    const ctxNow = getCtx();
    if (!ctxNow) return;
    if (ctxNow.state === 'suspended' || String(ctxNow.state) === 'interrupted') {
      try {
        await ctxNow.resume();
      } catch {
        return;
      }
    }
    if (token !== wheelSpinToken) return;
    if (ctxNow.state === 'running') {
      graphPrimed = false;
      primeAudioContext(ctxNow);
    }
    const buf = wheelSpinBuffer ?? (await ensureWheelSpinBuffer());
    if (!buf || token !== wheelSpinToken) return;
    const live = getCtx();
    if (!live || live.state !== 'running') return;
    // Native already playing via MediaElementSource — don't restart mid-spin.
    if (nativeShell && wheelSpinIsLive()) return;
    if (wheelSpinSource) return;
    if (!nativeShell && wheelSpinIsLive()) return;
    if (startWheelSpinBufferNow(buf, targetMs, token)) {
      stopSound('wheel_spin');
    }
  })();
}

/** Digital click for the SPIN, Reroll Team and Reroll Era presses. Call from the tap. */
export function playSpinClickSound(): void {
  playClick('spin_click');
}

let spinLaunchNoise: AudioBuffer | null = null;

/**
 * Arena SPIN press (Classic + 1V1): a hardwood slam, a motor rev that launches the reels and an
 * arena chime ringing off the rafters, synthesized so it fires with no decode delay. Falls back to
 * the click until audio is running. Call from the tap.
 *
 * iOS WKWebView: AudioContext often starts `suspended` and `resume()` is async — never gate the
 * synth on a synchronous state check after a fire-and-forget resume (that skipped the launch and
 * sometimes left only a missed HTML fallback).
 */
export function playSpinLaunchSound(): void {
  if (typeof window === 'undefined') return;
  if (getAudioSettings().sfxMuted) return;
  unlockGameAudio();
  void ensureClickBuffer('spin_click');
  void ensureWheelSpinBuffer();
  const audio = getCtx();

  const fire = () => {
    const ctx = getCtx();
    if (!ctx || ctx.state !== 'running') {
      playClick('spin_click');
      return;
    }
    playSpinLaunchSoundNow(ctx);
  };

  if (!audio) {
    playClick('spin_click');
    return;
  }
  if (audio.state === 'suspended') {
    // Immediate click in the gesture, then synth once resume lands.
    playClick('spin_click');
    void audio.resume().then(fire).catch(() => undefined);
    return;
  }
  fire();
}

function playSpinLaunchSoundNow(audio: AudioContext): void {
  const scale = masterScale();
  const t0 = audio.currentTime + 0.005;
  const out = audio.createGain();
  out.gain.value = Math.min(1, 0.62 * scale);
  const comp = audio.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 4;
  out.connect(comp);
  comp.connect(audio.destination);

  if (!spinLaunchNoise) {
    const len = Math.floor(audio.sampleRate * 0.5);
    spinLaunchNoise = audio.createBuffer(1, len, audio.sampleRate);
    const ch = spinLaunchNoise.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
  }

  // Hardwood slam: a short body drop under a bright snap.
  const slam = audio.createOscillator();
  const slamAmp = audio.createGain();
  slam.type = 'sine';
  slam.frequency.setValueAtTime(118, t0);
  slam.frequency.exponentialRampToValueAtTime(38, t0 + 0.16);
  slamAmp.gain.setValueAtTime(0.0001, t0);
  slamAmp.gain.exponentialRampToValueAtTime(1, t0 + 0.004);
  slamAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
  slam.connect(slamAmp);
  slamAmp.connect(out);
  slam.start(t0);
  slam.stop(t0 + 0.22);

  const snap = audio.createBufferSource();
  snap.buffer = spinLaunchNoise;
  const snapHp = audio.createBiquadFilter();
  snapHp.type = 'highpass';
  snapHp.frequency.value = 2600;
  const snapAmp = audio.createGain();
  snapAmp.gain.setValueAtTime(0.0001, t0);
  snapAmp.gain.exponentialRampToValueAtTime(0.5, t0 + 0.002);
  snapAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.045);
  snap.connect(snapHp);
  snapHp.connect(snapAmp);
  snapAmp.connect(out);
  snap.start(t0, 0.1);
  snap.stop(t0 + 0.05);

  // Motor rev: two detuned saws gliding up through an opening filter as the reels launch.
  const revLp = audio.createBiquadFilter();
  revLp.type = 'lowpass';
  revLp.Q.value = 6;
  revLp.frequency.setValueAtTime(420, t0);
  revLp.frequency.exponentialRampToValueAtTime(3800, t0 + 0.3);
  revLp.frequency.exponentialRampToValueAtTime(900, t0 + 0.46);
  const revAmp = audio.createGain();
  revAmp.gain.setValueAtTime(0.0001, t0);
  revAmp.gain.exponentialRampToValueAtTime(0.16, t0 + 0.08);
  revAmp.gain.setValueAtTime(0.16, t0 + 0.24);
  revAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.46);
  revLp.connect(revAmp);
  revAmp.connect(out);
  [-9, 9].forEach((cents) => {
    const osc = audio.createOscillator();
    osc.type = 'sawtooth';
    osc.detune.value = cents;
    osc.frequency.setValueAtTime(92, t0);
    osc.frequency.exponentialRampToValueAtTime(370, t0 + 0.32);
    osc.connect(revLp);
    osc.start(t0);
    osc.stop(t0 + 0.48);
  });

  // Arena chime: a quick rising major arpeggio that rings off the rafters.
  const echo = audio.createDelay(0.5);
  echo.delayTime.value = 0.13;
  const echoFb = audio.createGain();
  echoFb.gain.value = 0.32;
  const echoLp = audio.createBiquadFilter();
  echoLp.type = 'lowpass';
  echoLp.frequency.value = 3200;
  const echoOut = audio.createGain();
  echoOut.gain.value = 0.45;
  echo.connect(echoLp);
  echoLp.connect(echoFb);
  echoFb.connect(echo);
  echoLp.connect(echoOut);
  echoOut.connect(out);
  [1318.51, 1661.22, 1975.53].forEach((freq, i) => {
    const at = t0 + 0.07 + i * 0.055;
    const amp = audio.createGain();
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.exponentialRampToValueAtTime(i === 2 ? 0.2 : 0.14, at + 0.006);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + (i === 2 ? 0.55 : 0.3));
    amp.connect(out);
    amp.connect(echo);
    (['triangle', 'sine'] as const).forEach((type, j) => {
      const osc = audio.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(freq * (j === 0 ? 1 : 2), at);
      const voice = audio.createGain();
      voice.gain.value = j === 0 ? 1 : 0.28;
      osc.connect(voice);
      voice.connect(amp);
      osc.start(at);
      osc.stop(at + 0.6);
    });
  });

  window.setTimeout(() => {
    try {
      echoFb.disconnect();
      out.disconnect();
      comp.disconnect();
    } catch {
      /* ignore */
    }
  }, 1400);
}

/**
 * In-game placement click: picking a player from the list, placing him on a jersey, or moving /
 * swapping him to another jersey. Never for menus or navigation. Call from the tap.
 */
export function playPlaceClickSound(): void {
  playClick('place_click');
}

/**
 * Shared menu click outside the Classic run (Home, tab bar, Shop, menu, account, modes): the same
 * sample as closing Settings. Call from the tap.
 */
export function playUiTapSound(): void {
  playClick('ui_back_click');
}

/** Menu / account primary action (Save, Log In, Create Account, Confirm). Call from the tap. */
export function playUiConfirmSound(): void {
  playClick('ui_back_click');
}

/** UI taps inside the Classic run (perk buttons) keep the original tap. Call from the tap. */
export function playClassicTapSound(): void {
  playClick('ui_tap');
}

/** Menu / account dismiss (Cancel, Back, Close). Call from the tap. */
export function playUiBackSound(): void {
  playClick('ui_back_click');
}

/** Account action completed (signed in, account created, signed out, name saved). */
export function playAccountSuccessSound(): void {
  playClick('success_soft', 0.9);
}

/** Real hardwood basketball bounce — Home ball taps. Call from the tap. */
export function playBallBounceSound(gain = 1): void {
  playClick('ball_bounce', gain);
}

/** Decode the UI tap sample ahead of Shop / nav so the first press is never silent. */
export function warmUiTapSound(): void {
  if (typeof window === 'undefined') return;
  unlockGameAudio();
  void ensureClickBuffer('ui_back_click');
  const el = ensurePlayer('ui_back_click');
  if (el && el.readyState === 0) el.load();
}

/** Stop team/era spin audio (leave screen / new spin / unmount). */
export function stopWheelSpinSound(): void {
  wheelSpinToken += 1;
  clearWheelSpinStopTimer();
  stopWheelSpinBufferSource();
  const el = players.get('wheel_spin');
  stopSound('wheel_spin');
  if (el) {
    try {
      el.playbackRate = 1;
    } catch {
      /* ignore */
    }
  }
}

/**
 * Start thermal printer + wheel spin sample.
 * Call synchronously from the Print / Reroll user gesture on iOS.
 */
export function startTicketSpinHum(): void {
  playSound('ticket_print', { force: true });
  startWheelSpinSound(WHEEL_SPIN_DURATION_MS);
}

/** Stop continuous machine loops (print + wheel). */
export function stopTicketSpinHum(_fadeMs = 160): void {
  stopSound('ticket_print');
  stopWheelSpinSound();
}

/** Soft paper release when the ticket finishes feeding. */
export function playTicketReleaseSound(): void {
  playSound('ticket_release');
}

/** Haptic-only on purpose: wheel-tick.mp3 would dual-fire over the continuous wheel_spin sample. */
export function playWheelTickSound(): void {
  /* intentionally silent */
}

/**
 * Mechanical stop for non–team/era reels (prize wheels, name reels).
 * Team/era spins use the fitted Pixabay sample only — no extra lock chime.
 */
export function playWheelStopSound(): void {
  playDigitalWheelLock();
}

/** Decode the cash-register sample before the total finishes counting. */
export function warmFinalTotalSettleSound(): void {
  if (typeof window === 'undefined') return;
  unlockGameAudio();
  const el = ensurePlayer('cash_register');
  if (el && el.readyState === 0) el.load();
  void ensureCashRegisterBuffer();
}

/** Final combined total settle — once per reveal. */
export function playFinalTotalSettleSound(): void {
  if (typeof window === 'undefined') return;
  const { sfxMuted } = getAudioSettings();
  if (sfxMuted) return;

  const existing = ensurePlayer('cash_register');
  if (cashRegisterSource || (existing && !existing.paused && existing.currentTime > 0.05)) {
    return;
  }

  unlockGameAudio();
  const token = ++cashRegisterToken;
  stopSound('cash_register');
  stopCashRegisterBufferSource();

  const audio = getCtx();
  if (cashRegisterBuffer && audio?.state === 'running') {
    if (startCashRegisterBuffer(cashRegisterBuffer)) return;
  }

  const playBuffer = (buf: AudioBuffer) => {
    if (token !== cashRegisterToken) return;
    const ctxNow = getCtx();
    if (!ctxNow) return;
    if (ctxNow.state === 'running') {
      startCashRegisterBuffer(buf);
      return;
    }
    void ctxNow.resume().then(() => {
      if (token !== cashRegisterToken) return;
      startCashRegisterBuffer(buf);
    }).catch(() => {
      /* blocked */
    });
  };

  const el = ensurePlayer('cash_register');
  if (el) {
    el.muted = false;
    el.loop = false;
    el.volume = cashRegisterGainValue();
    if (el.readyState >= 1) {
      try {
        el.currentTime = 0;
      } catch {
        /* seek may fail before metadata */
      }
    }
    const started = el.play();
    if (started && typeof started.then === 'function') {
      void started.catch(() => {
        void ensureCashRegisterBuffer().then((buf) => {
          if (buf) playBuffer(buf);
        });
      });
      return;
    }
  }

  void ensureCashRegisterBuffer().then((buf) => {
    if (buf) playBuffer(buf);
  });
}

/** Decode the Classic results stingers ahead of the reveal so each lands on its frame. */
export function warmResultsRevealSounds(): void {
  if (typeof window === 'undefined') return;
  warmFinalTotalSettleSound();
  void ensureClickBuffer('place_click');
  unlockGameAudio();
}

let audioKeepAlive: { osc: OscillatorNode; gain: GainNode } | null = null;

/**
 * Keep AudioContext running across timer-driven Classic reveal cues on iOS WKWebView
 * (it otherwise suspends between the last pick tap and the first row chime).
 */
export function holdGameAudioAlive(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  unlockGameAudio();
  let cancelled = false;

  const arm = (ctx: AudioContext) => {
    if (cancelled || audioKeepAlive || ctx.state !== 'running') return;
    try {
      const gain = ctx.createGain();
      gain.gain.value = 0.00008;
      const osc = ctx.createOscillator();
      osc.frequency.value = 20;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      audioKeepAlive = { osc, gain };
    } catch {
      audioKeepAlive = null;
    }
  };

  const audio = getCtx();
  if (!audio) return () => undefined;
  if (audio.state === 'suspended' || String(audio.state) === 'interrupted') {
    void audio
      .resume()
      .then(() => {
        const ctx = getCtx();
        if (ctx) arm(ctx);
      })
      .catch(() => undefined);
  } else {
    arm(audio);
  }
  return () => {
    cancelled = true;
    if (!audioKeepAlive) return;
    try {
      audioKeepAlive.osc.stop();
    } catch {
      /* ignore */
    }
    try {
      audioKeepAlive.osc.disconnect();
      audioKeepAlive.gain.disconnect();
    } catch {
      /* ignore */
    }
    audioKeepAlive = null;
  };
}

/**
 * Keep Web Audio alive across Classic’s camera-pan delay before evaluation.
 * Call from the fifth-seat tap (user gesture). iOS WKWebView otherwise suspends the
 * context before timer-driven row / settle SFX fire, so the reveal goes silent.
 */
export function primeGameAudioForDelayedSfx(holdMs = 3200): void {
  if (typeof window === 'undefined') return;
  if (getAudioSettings().sfxMuted) return;
  warmResultsRevealSounds();
  const audio = getCtx();
  if (!audio) return;

  const hold = () => {
    const ctx = getCtx();
    if (!ctx || ctx.state !== 'running') return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.00001;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const t = ctx.currentTime;
      osc.start(t);
      osc.stop(t + Math.max(0.2, holdMs / 1000));
      osc.onended = () => {
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {
          /* ignore */
        }
      };
    } catch {
      /* ignore */
    }
  };

  if (audio.state === 'suspended') {
    void audio.resume().then(hold).catch(() => undefined);
    return;
  }
  hold();
}

/* ---------- Classic evaluation suite ----------
   Synthesized on the running AudioContext (nothing waits on a decode or a fresh tap): a warm
   electric-piano voice over sub hits, through a short room, all in D major so the transition,
   the row steps, the $1B bloom and the miss belong together. */

type EvalCue = { audio: AudioContext; bus: GainNode; now: number };

/** Runs `build` on a running context with a dry + room bus and tears the graph down after `ms`. */
function evalCue(level: number, ms: number, wet: number, build: (c: EvalCue) => void, onUnavailable?: () => void): void {
  if (typeof window === 'undefined' || getAudioSettings().sfxMuted) return;
  unlockGameAudio();
  const audio = getCtx();
  if (!audio) {
    onUnavailable?.();
    return;
  }
  const fire = () => {
    const ctx = getCtx();
    if (!ctx || ctx.state !== 'running') {
      onUnavailable?.();
      return;
    }
    /* keep graph hot across staggered evaluation timers on WKWebView */
    primeAudioContext(ctx);
    const nativeBoost = isNativeCapacitorShell() ? 1.6 : 1;
    const out = ctx.createGain();
    out.gain.value = level * masterScale() * nativeBoost;
    out.connect(ctx.destination);
    const bus = ctx.createGain();
    bus.connect(out);
    const nodes: AudioNode[] = [out, bus];
    if (wet > 0) {
      // Sub energy stays dry so the room never muddies the hits.
      const send = ctx.createBiquadFilter();
      send.type = 'highpass';
      send.frequency.value = 260;
      const sendGain = ctx.createGain();
      sendGain.gain.value = wet;
      bus.connect(send).connect(sendGain);
      nodes.push(send, sendGain);
      [0.083, 0.131, 0.197].forEach((time, i) => {
        const delay = ctx.createDelay(0.4);
        delay.delayTime.value = time;
        const damp = ctx.createBiquadFilter();
        damp.type = 'lowpass';
        damp.frequency.value = 2600 - i * 500;
        const feedback = ctx.createGain();
        feedback.gain.value = 0.38 - i * 0.05;
        sendGain.connect(delay);
        delay.connect(damp);
        damp.connect(feedback);
        feedback.connect(delay);
        damp.connect(out);
        nodes.push(delay, damp, feedback);
      });
    }
    build({ audio: ctx, bus, now: ctx.currentTime });
    window.setTimeout(() => {
      nodes.forEach((node) => {
        try {
          node.disconnect();
        } catch {
          /* ignore */
        }
      });
    }, ms);
  };
  if (audio.state === 'suspended') {
    void audio.resume().then(fire).catch(() => onUnavailable?.());
    return;
  }
  fire();
}

/** Electric-piano key: an FM tine attack that mellows into a pure fundamental. */
function evalKey(c: EvalCue, hz: number, at: number, decay: number, peak: number, bright = 1): void {
  const { audio, bus } = c;
  const t = c.now + at;
  const carrier = audio.createOscillator();
  carrier.type = 'sine';
  carrier.frequency.value = hz;
  const mod = audio.createOscillator();
  mod.type = 'sine';
  mod.frequency.value = hz;
  const depth = audio.createGain();
  depth.gain.setValueAtTime(hz * 1.4 * bright, t);
  depth.gain.exponentialRampToValueAtTime(Math.max(1, hz * 0.06), t + Math.min(0.5, decay * 0.5));
  mod.connect(depth).connect(carrier.frequency);
  const tine = audio.createOscillator();
  tine.type = 'sine';
  tine.frequency.value = hz * 4.02;
  const tineGain = audio.createGain();
  tineGain.gain.setValueAtTime(0.0001, t);
  tineGain.gain.exponentialRampToValueAtTime(0.22 * bright, t + 0.003);
  tineGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
  const amp = audio.createGain();
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(peak, t + 0.005);
  amp.gain.exponentialRampToValueAtTime(peak * 0.4, t + 0.12);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  carrier.connect(amp);
  tine.connect(tineGain).connect(amp);
  amp.connect(bus);
  const end = t + decay + 0.05;
  [carrier, mod, tine].forEach((osc) => {
    osc.start(t);
    osc.stop(end);
  });
}

/** A pitched drop: sub thumps, booms, and the xenon ping of a flash. */
function evalDrop(c: EvalCue, at: number, fromHz: number, toHz: number, dur: number, peak: number): void {
  const t = c.now + at;
  const osc = c.audio.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(fromHz, t);
  osc.frequency.exponentialRampToValueAtTime(toHz, t + dur * 0.7);
  const g = c.audio.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(c.bus);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

/** Filtered noise: clicks, air, cymbals and risers (`attack` near `dur` makes a swell). */
function evalNoise(
  c: EvalCue,
  at: number,
  dur: number,
  peak: number,
  type: BiquadFilterType,
  hz: number,
  q = 0.7,
  toHz?: number,
  decay = true,
  attack = 0.003,
): void {
  const t = c.now + at;
  const src = c.audio.createBufferSource();
  src.buffer = noiseBuffer(c.audio, dur, decay);
  const filter = c.audio.createBiquadFilter();
  filter.type = type;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(hz, t);
  if (toHz) filter.frequency.exponentialRampToValueAtTime(toHz, t + dur);
  const g = c.audio.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(filter).connect(g).connect(c.bus);
  src.start(t);
  src.stop(t + dur + 0.02);
}

/** Detuned saw pair through a sweeping low-pass; `droop` bends the pitch over the note. */
function evalPad(
  c: EvalCue,
  hz: number,
  at: number,
  attack: number,
  dur: number,
  peak: number,
  cutFrom: number,
  cutPeak: number,
  cutEnd: number,
  droop = 1,
): void {
  const { audio, bus } = c;
  const t = c.now + at;
  const filter = audio.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = 0.9;
  filter.frequency.setValueAtTime(cutFrom, t);
  filter.frequency.exponentialRampToValueAtTime(cutPeak, t + attack + 0.2);
  filter.frequency.exponentialRampToValueAtTime(cutEnd, t + dur);
  const g = audio.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  filter.connect(g).connect(bus);
  [-7, 7].forEach((cents) => {
    const osc = audio.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(hz, t);
    if (droop !== 1) osc.frequency.exponentialRampToValueAtTime(hz * droop, t + dur);
    osc.detune.value = cents;
    osc.connect(filter);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  });
}

/** D major 9, one chord tone per row (PG → C), so the five reveals climb. */
const ROW_NOTES_HZ = [293.66, 369.99, 440, 554.37, 659.25];

/**
 * Fifth pick → evaluation, timed to .cr-pan (1.38s): shutter and flash, the house lights cut,
 * then the Final Five slate (position pips tick in, a riser lifts into the shutter opening).
 */
export function playEvalCameraFlashSound(): void {
  evalCue(0.3, 3400, 0.2, (c) => {
    // Shutter: blade click, mirror slap, second curtain.
    evalNoise(c, 0, 0.014, 0.8, 'bandpass', 4200, 2.2);
    evalNoise(c, 0.004, 0.035, 0.5, 'bandpass', 1100, 1.3);
    evalNoise(c, 0.048, 0.016, 0.55, 'bandpass', 3400, 2.2);
    // Xenon pop.
    evalNoise(c, 0.006, 0.16, 0.5, 'highpass', 2400);
    evalDrop(c, 0.006, 3400, 1100, 0.09, 0.1);
    // Lights out: the breaker clunks and the rig powers down.
    evalDrop(c, 0.27, 92, 32, 0.55, 1);
    evalNoise(c, 0.27, 0.14, 0.45, 'lowpass', 420, 0.8);
    evalPad(c, 110, 0.28, 0.01, 0.85, 0.08, 700, 700, 120, 0.4);
    // The slate: pips light in, then the lift into the shutter.
    [0.84, 0.9, 0.96, 1.02, 1.08].forEach((at, i) => evalKey(c, ROW_NOTES_HZ[i]! * 2, at, 0.32, 0.11, 0.5));
    evalNoise(c, 0.62, 0.76, 0.22, 'bandpass', 380, 1.1, 3600, false, 0.7);
    evalNoise(c, 1.36, 0.36, 0.3, 'highpass', 900, 0.7, 4200);
    evalDrop(c, 1.38, 70, 38, 0.4, 0.55);
  });
}

/** Under $1B: a soft low hit, a falling minor third, and a D minor chord that sags and fades. */
export function playResultsDefeatSound(): void {
  evalCue(0.24, 3600, 0.26, (c) => {
    evalDrop(c, 0, 120, 42, 0.55, 0.8);
    evalNoise(c, 0, 0.2, 0.3, 'lowpass', 600, 0.7);
    evalKey(c, 440, 0.02, 0.8, 0.32, 0.5);
    evalKey(c, 349.23, 0.24, 1.5, 0.34, 0.5);
    [146.83, 174.61, 220].forEach((hz) => evalPad(c, hz, 0.22, 0.1, 1.8, 0.08, 900, 1300, 260, 0.97));
  });
}

/** One player row landing: a sub tap and a short air lift under the row's chord tone. */
export function playResultsRowSound(index: number): void {
  const last = index >= 4;
  evalCue(
    last ? 0.2 : 0.16,
    2600,
    0.22,
    (c) => {
      const hz = ROW_NOTES_HZ[Math.min(index, ROW_NOTES_HZ.length - 1)]!;
      evalDrop(c, 0, 160, 50, 0.2, 0.7);
      evalNoise(c, 0, 0.05, 0.16, 'highpass', 5200);
      evalNoise(c, 0, 0.16, 0.12, 'bandpass', 1400, 0.9, 4200);
      evalKey(c, hz, 0.012, last ? 1.6 : 0.95, 0.55);
      evalKey(c, hz * 2, 0.012, last ? 1 : 0.5, 0.12, 0.6);
      if (last) {
        evalKey(c, 440, 0.02, 1.5, 0.28, 0.7);
        evalKey(c, 293.66, 0.03, 1.6, 0.3, 0.7);
      }
    },
    () => playClick('place_click', 0.7),
  );
}

/**
 * The held beat before the fifth row: a low D that pulses faster as its filter opens, under
 * rising air, over `holdMs`. Returns a stop that cuts it the instant the row lands (or skips).
 */
export function playResultsSuspenseSound(holdMs: number): () => void {
  const noop = () => {};
  if (typeof window === 'undefined' || getAudioSettings().sfxMuted) return noop;
  const audio = getCtx();
  if (!audio || audio.state !== 'running') return noop;
  const now = audio.currentTime;
  const dur = Math.max(0.2, holdMs / 1000);
  const nativeBoost = isNativeCapacitorShell() ? 1.6 : 1;

  const out = audio.createGain();
  out.gain.setValueAtTime(0.0001, now);
  out.gain.exponentialRampToValueAtTime(0.16 * masterScale() * nativeBoost, now + dur);
  out.connect(audio.destination);

  const pulse = audio.createGain();
  pulse.gain.value = 0.55;
  pulse.connect(out);
  const lfo = audio.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.setValueAtTime(3, now);
  lfo.frequency.exponentialRampToValueAtTime(9, now + dur);
  const lfoDepth = audio.createGain();
  lfoDepth.gain.value = 0.45;
  lfo.connect(lfoDepth).connect(pulse.gain);

  const filter = audio.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = 2;
  filter.frequency.setValueAtTime(180, now);
  filter.frequency.exponentialRampToValueAtTime(1400, now + dur);
  filter.connect(pulse);

  const sources: AudioScheduledSourceNode[] = [lfo];
  [73.42, 73.71, 146.83].forEach((hz, i) => {
    const osc = audio.createOscillator();
    osc.type = i < 2 ? 'sawtooth' : 'triangle';
    osc.frequency.value = hz;
    osc.connect(filter);
    sources.push(osc);
  });

  const air = audio.createBufferSource();
  air.buffer = noiseBuffer(audio, dur + 0.3, false);
  const band = audio.createBiquadFilter();
  band.type = 'bandpass';
  band.Q.value = 3;
  band.frequency.setValueAtTime(500, now);
  band.frequency.exponentialRampToValueAtTime(3200, now + dur);
  const airGain = audio.createGain();
  airGain.gain.value = 0.35;
  air.connect(band).connect(airGain).connect(out);
  sources.push(air);

  sources.forEach((src) => src.start(now));
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    const t = audio.currentTime;
    out.gain.cancelScheduledValues(t);
    out.gain.setValueAtTime(Math.max(0.0001, out.gain.value), t);
    out.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    sources.forEach((src) => src.stop(t + 0.08));
    window.setTimeout(() => {
      try {
        out.disconnect();
      } catch {
        /* ignore */
      }
    }, 200);
  };
  window.setTimeout(stop, holdMs + 400);
  return stop;
}

/**
 * The team crossed $1B: a sub boom and crack, a D major chord that opens wide under a cymbal
 * bloom, a bell run up the chord, then a second lift as the sheen crosses the number.
 */
export function playResultsVictorySound(): void {
  evalCue(0.3, 5400, 0.3, (c) => {
    evalDrop(c, 0, 110, 32, 0.9, 1);
    evalNoise(c, 0, 0.3, 0.5, 'highpass', 1600);
    evalNoise(c, 0, 0.09, 0.4, 'bandpass', 800, 0.8);
    evalNoise(c, 0.01, 2.6, 0.16, 'highpass', 6500, 0.7, undefined, true, 0.02);
    [73.42, 146.83, 220, 293.66, 369.99, 440, 659.25].forEach((hz, i) =>
      evalPad(c, hz, 0.02, 0.04, 3.2, i < 2 ? 0.14 : 0.075, 280, 4800, 900),
    );
    [587.33, 739.99, 880, 1174.66, 1479.98, 1760].forEach((hz, i) => evalKey(c, hz, 0.12 + i * 0.07, 1.4, 0.2, 0.8));
    evalNoise(c, 0.25, 0.9, 0.12, 'bandpass', 1200, 0.8, 7000, false, 0.8);
    evalKey(c, 2349.32, 0.95, 1.8, 0.14, 0.5);
    evalKey(c, 1174.66, 0.95, 2, 0.16, 0.5);
  });
}

/** Stop cash-register / results stinger when leaving the reveal screen. */
export function stopFinalTotalSettleSound(): void {
  cashRegisterToken += 1;
  stopCashRegisterBufferSource();
  stopSound('cash_register');
  stopSound('results_cheer');
}

/** Roster slot place — haptic-only. */
export function playSlotPlaceSound(): void {
  /* intentionally silent */
}

/** Soft synthesized cue for $1B Trivia Run (respects sfx mute / volume). */
function playTriviaTone(opts: {
  freqs: number[];
  duration: number;
  type?: OscillatorType;
  level?: number;
  sweepTo?: number;
}): void {
  if (typeof window === 'undefined' || getAudioSettings().sfxMuted) return;
  unlockGameAudio();
  const audio = getCtx();
  if (!audio) return;
  const fire = () => {
    const ctx = getCtx();
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const level = (opts.level ?? 0.12) * masterScale();
    const out = ctx.createGain();
    out.gain.value = level;
    out.connect(ctx.destination);
    opts.freqs.forEach((hz, i) => {
      const osc = ctx.createOscillator();
      osc.type = opts.type ?? 'sine';
      osc.frequency.setValueAtTime(hz, now);
      if (opts.sweepTo) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, opts.sweepTo), now + opts.duration);
      }
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(i === 0 ? 1 : 0.35, now + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);
      osc.connect(g).connect(out);
      osc.start(now);
      osc.stop(now + opts.duration + 0.02);
    });
    window.setTimeout(() => {
      try {
        out.disconnect();
      } catch {
        /* ignore */
      }
    }, Math.ceil(opts.duration * 1000) + 80);
  };
  if (audio.state === 'suspended' || String(audio.state) === 'interrupted') {
    void audio.resume().then(fire).catch(() => undefined);
    return;
  }
  fire();
}

export function playTriviaSelectSound(): void {
  playTriviaTone({ freqs: [520, 780], duration: 0.12, level: 0.09 });
}

export function playTriviaCorrectSound(): void {
  playTriviaTone({ freqs: [523, 659, 784], duration: 0.38, level: 0.14 });
}

export function playTriviaIncorrectSound(): void {
  playTriviaTone({ freqs: [220, 165], duration: 0.32, type: 'triangle', level: 0.11, sweepTo: 110 });
}

export function playTriviaMilestoneSound(step: number): void {
  const base = 440 + Math.min(9, Math.max(0, step)) * 28;
  playTriviaTone({ freqs: [base, base * 1.5], duration: 0.28, level: 0.12 });
}

export function playTriviaCountdownSound(): void {
  playTriviaTone({ freqs: [880], duration: 0.08, level: 0.07 });
}

export function playTriviaVictorySound(): void {
  playTriviaTone({ freqs: [523, 659, 784, 1046], duration: 0.7, level: 0.16 });
}

export function playTriviaClaimSound(): void {
  playTriviaTone({ freqs: [660, 990], duration: 0.22, level: 0.11 });
}

/** Level-up sequence: the XP bar charging toward the next level. */
export function playLevelChargeSound(): void {
  playPackSound('pack_riser');
}

/** Level-up impact. Milestone levels land with the GOAT stinger. */
export function playLevelUpSound(major: boolean): void {
  playPackSound('pack_whoosh');
  if (major) {
    playPackSound('pack_goat');
  } else {
    playClick('success_peak');
  }
  playTriviaTone({ freqs: [784, 1175, 1568], duration: 0.9, level: 0.07 });
}

/** A reward card rises in. */
export function playRewardAppearSound(): void {
  playPackSound('pack_appear');
}

/** Claim tap: coins ring up, Bank money rings the register, icons get the shine. */
export function playRewardClaimSound(kind: 'coins' | 'bank' | 'icon'): void {
  if (kind === 'bank') {
    playClick('cash_register', 0.85);
  } else if (kind === 'icon') {
    playClick('billion_celebration');
  } else {
    playClick('success_soft', 0.9);
  }
  playTriviaTone({ freqs: [1046, 1568, 2093], duration: 0.42, level: 0.06 });
}

/** One coin tick during a count-up. */
export function playRewardTickSound(step: number): void {
  const hz = 880 + Math.min(12, Math.max(0, step)) * 40;
  playTriviaTone({ freqs: [hz], duration: 0.05, level: 0.035 });
}

export function warmProgressionSounds(): void {
  for (const id of ['pack_riser', 'pack_whoosh', 'pack_goat', 'pack_appear', 'success_peak', 'success_soft', 'cash_register', 'billion_celebration'] as const) {
    void ensureClickBuffer(id);
  }
}

/** XP meter filling: a soft rising tick (step 0–12). */
export function playXpFillTick(step: number): void {
  const hz = 660 + Math.min(12, Math.max(0, step)) * 55;
  playTriviaTone({ freqs: [hz], duration: 0.045, level: 0.028 });
}

/** XP meter tops out a level: a bright two-note ping. */
export function playXpLevelPing(): void {
  playClick('success_soft', 0.7);
  playTriviaTone({ freqs: [1046, 1568], duration: 0.32, level: 0.06 });
}

/** Wall of Fame opens: a soft, airy fifth — quiet enough to sit under the tab tap. */
export function playWallEnterSound(): void {
  playTriviaTone({ freqs: [659, 988], duration: 0.5, level: 0.026 });
}

/** Tap a Wall of Fame plate: one clean high tick. */
export function playWallTapSound(): void {
  playTriviaTone({ freqs: [1319], duration: 0.07, level: 0.02 });
}

/** XP meter settles on its final value. */
export function playXpSettle(): void {
  playTriviaTone({ freqs: [784, 1175], duration: 0.22, level: 0.04 });
}

/** Perks tray opening / folding: a short filtered glide up or down. */
export function playPerksTraySound(open: boolean): void {
  playTriviaTone({
    freqs: open ? [392, 784] : [784, 392],
    duration: 0.16,
    type: 'triangle',
    level: 0.07,
    sweepTo: open ? 880 : 330,
  });
}

/** Perk switched on: a filtered power-up sweep with a sub hit, then a bright sparkle chord. */
export function playPerkActivateSound(): void {
  if (typeof window === 'undefined' || getAudioSettings().sfxMuted) return;
  unlockGameAudio();
  const audio = getCtx();
  if (!audio || audio.state !== 'running') return;
  const now = audio.currentTime;
  const out = audio.createGain();
  out.gain.value = 0.2 * masterScale();
  out.connect(audio.destination);

  const sweep = audio.createOscillator();
  const sweepFilter = audio.createBiquadFilter();
  const sweepGain = audio.createGain();
  sweep.type = 'sawtooth';
  sweep.frequency.setValueAtTime(140, now);
  sweep.frequency.exponentialRampToValueAtTime(980, now + 0.24);
  sweepFilter.type = 'lowpass';
  sweepFilter.Q.value = 7;
  sweepFilter.frequency.setValueAtTime(400, now);
  sweepFilter.frequency.exponentialRampToValueAtTime(5200, now + 0.24);
  sweepGain.gain.setValueAtTime(0.0001, now);
  sweepGain.gain.exponentialRampToValueAtTime(0.42, now + 0.05);
  sweepGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
  sweep.connect(sweepFilter).connect(sweepGain).connect(out);
  sweep.start(now);
  sweep.stop(now + 0.32);

  const hit = now + 0.22;
  const sub = audio.createOscillator();
  const subGain = audio.createGain();
  sub.type = 'sine';
  sub.frequency.setValueAtTime(120, hit);
  sub.frequency.exponentialRampToValueAtTime(48, hit + 0.2);
  subGain.gain.setValueAtTime(0.0001, hit);
  subGain.gain.exponentialRampToValueAtTime(0.9, hit + 0.008);
  subGain.gain.exponentialRampToValueAtTime(0.0001, hit + 0.24);
  sub.connect(subGain).connect(out);
  sub.start(hit);
  sub.stop(hit + 0.26);

  [1046.5, 1318.5, 1568, 2093].forEach((hz, i) => {
    const t = hit + i * 0.035;
    [-6, 6].forEach((cents) => {
      const osc = audio.createOscillator();
      const g = audio.createGain();
      osc.type = i === 3 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(hz, t);
      osc.detune.setValueAtTime(cents, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(i === 3 ? 0.12 : 0.22, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.62);
      osc.connect(g).connect(out);
      osc.start(t);
      osc.stop(t + 0.66);
    });
  });

  window.setTimeout(() => {
    try {
      out.disconnect();
    } catch {
      /* ignore */
    }
  }, 1100);
}

export function playVoteRaiseSound(): void {
  playTriviaTone({ freqs: [392, 588], duration: 0.3, level: 0.11, sweepTo: 784 });
}

export function playVoteLowerSound(): void {
  playTriviaTone({ freqs: [523, 392], duration: 0.3, type: 'triangle', level: 0.1, sweepTo: 262 });
}

/* ---------- 1V1 arena cues (synthesized; respect sfx mute / volume) ---------- */

function withRunningCtx(level: number, ms: number, build: (audio: AudioContext, out: GainNode, now: number) => void): void {
  if (typeof window === 'undefined' || getAudioSettings().sfxMuted) return;
  unlockGameAudio();
  const audio = getCtx();
  if (!audio) return;
  const fire = () => {
    const ctx = getCtx();
    if (!ctx || ctx.state !== 'running') return;
    const nativeBoost = isNativeCapacitorShell() ? 1.5 : 1;
    const out = ctx.createGain();
    out.gain.value = level * masterScale() * nativeBoost;
    out.connect(ctx.destination);
    build(ctx, out, ctx.currentTime);
    window.setTimeout(() => {
      try {
        out.disconnect();
      } catch {
        /* ignore */
      }
    }, ms);
  };
  if (audio.state === 'suspended') {
    void audio.resume().then(fire).catch(() => undefined);
    return;
  }
  fire();
}

function noiseBuffer(audio: AudioContext, seconds: number, decay = true): AudioBuffer {
  const buf = audio.createBuffer(1, Math.floor(audio.sampleRate * seconds), audio.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) {
    data[i] = (Math.random() * 2 - 1) * (decay ? 1 - i / data.length : 1);
  }
  return buf;
}

function tone(
  audio: AudioContext,
  out: AudioNode,
  hz: number,
  at: number,
  dur: number,
  peak: number,
  type: OscillatorType = 'sine',
  glideTo?: number,
): void {
  const osc = audio.createOscillator();
  const g = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(hz, at);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(g).connect(out);
  osc.start(at);
  osc.stop(at + dur + 0.02);
}

/** Your turn: bright two-step horn. Opponent's turn: a soft low drop. */
export function playH2HTurnSound(mine: boolean): void {
  withRunningCtx(mine ? 0.16 : 0.1, 900, (audio, out, now) => {
    if (mine) {
      [587.33, 880].forEach((hz, i) => {
        tone(audio, out, hz, now + i * 0.11, 0.34, 0.8, 'triangle');
        tone(audio, out, hz * 2, now + i * 0.11, 0.22, 0.18);
      });
    } else {
      tone(audio, out, 392, now, 0.3, 0.6, 'triangle', 294);
    }
  });
}

/** Clock tick in the last seconds of a turn. */
export function playH2HTickSound(urgent: boolean): void {
  withRunningCtx(urgent ? 0.13 : 0.07, 300, (audio, out, now) => {
    tone(audio, out, urgent ? 1568 : 1175, now, 0.06, 1, 'square');
  });
}

/** Matchmaking: opponent locked in — ascending stab. */
export function playH2HMatchFoundSound(): void {
  withRunningCtx(0.17, 1200, (audio, out, now) => {
    [523.25, 659.25, 783.99, 1046.5].forEach((hz, i) => {
      tone(audio, out, hz, now + i * 0.07, 0.5, 0.7, i === 3 ? 'triangle' : 'sine');
    });
  });
}

/** Versus slam: noise impact, sub drop and a metallic ring. */
export function playH2HVersusSound(): void {
  withRunningCtx(0.22, 1600, (audio, out, now) => {
    const slap = audio.createBufferSource();
    slap.buffer = noiseBuffer(audio, 0.4);
    const band = audio.createBiquadFilter();
    band.type = 'lowpass';
    band.frequency.setValueAtTime(5200, now);
    band.frequency.exponentialRampToValueAtTime(300, now + 0.4);
    const sg = audio.createGain();
    sg.gain.setValueAtTime(0.0001, now);
    sg.gain.exponentialRampToValueAtTime(0.9, now + 0.008);
    sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
    slap.connect(band).connect(sg).connect(out);
    slap.start(now);
    slap.stop(now + 0.42);
    tone(audio, out, 110, now, 0.6, 1, 'sine', 38);
    tone(audio, out, 1318.5, now + 0.02, 1.1, 0.16, 'triangle');
    tone(audio, out, 1975.5, now + 0.02, 0.9, 0.08);
  });
}

/** Opponent pick revealed: rising swish into a hit and a team-shine chord. */
export function playH2HRevealSound(): void {
  withRunningCtx(0.16, 1300, (audio, out, now) => {
    const air = audio.createBufferSource();
    air.buffer = noiseBuffer(audio, 0.36, false);
    const band = audio.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 1.6;
    band.frequency.setValueAtTime(500, now);
    band.frequency.exponentialRampToValueAtTime(6000, now + 0.32);
    const ag = audio.createGain();
    ag.gain.setValueAtTime(0.0001, now);
    ag.gain.exponentialRampToValueAtTime(0.55, now + 0.26);
    ag.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
    air.connect(band).connect(ag).connect(out);
    air.start(now);
    air.stop(now + 0.38);
    const hit = now + 0.3;
    tone(audio, out, 140, hit, 0.3, 0.9, 'sine', 52);
    [783.99, 987.77, 1174.66].forEach((hz, i) => tone(audio, out, hz, hit + i * 0.03, 0.7, 0.26));
  });
}

/** Results: one lineup's total locks in. */
export function playH2HTotalLockSound(win: boolean): void {
  withRunningCtx(0.18, 1400, (audio, out, now) => {
    tone(audio, out, win ? 98 : 82, now, 0.45, 1, 'sine', 45);
    const chord = win ? [523.25, 659.25, 783.99, 1046.5] : [440, 523.25, 659.25];
    chord.forEach((hz, i) => tone(audio, out, hz, now + 0.02 + i * 0.025, 0.9, 0.3, 'triangle'));
  });
}

/** Opponent's mini reels: a soft rattle that slows into a click as they land. */
export function playH2HOppSpinSound(ms = 1100): void {
  withRunningCtx(0.07, ms + 500, (audio, out, now) => {
    const span = ms / 1000;
    let t = 0;
    let gap = 0.045;
    while (t < span) {
      tone(audio, out, 2093, now + t, 0.025, 0.5, 'square');
      t += gap;
      gap *= 1.11;
    }
    tone(audio, out, 1318.5, now + span, 0.18, 0.9, 'triangle');
  });
}

/** Lobby: the other player arrived. */
export function playH2HJoinSound(): void {
  withRunningCtx(0.15, 900, (audio, out, now) => {
    [659.25, 987.77].forEach((hz, i) => {
      tone(audio, out, hz, now + i * 0.09, 0.42, 0.75, 'triangle');
    });
  });
}

/** Lobby: a player readied up. */
export function playH2HReadySound(mine: boolean): void {
  withRunningCtx(mine ? 0.14 : 0.1, 700, (audio, out, now) => {
    tone(audio, out, mine ? 784 : 659.25, now, 0.16, 0.8, 'triangle');
    tone(audio, out, mine ? 1174.66 : 987.77, now + 0.07, 0.28, 0.6, 'sine');
  });
}

/** Results: a positional matchup meets in the middle — swish into a hardwood thump. */
export function playH2HClashSound(): void {
  withRunningCtx(0.15, 900, (audio, out, now) => {
    const air = audio.createBufferSource();
    air.buffer = noiseBuffer(audio, 0.22, false);
    const band = audio.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 1.2;
    band.frequency.setValueAtTime(900, now);
    band.frequency.exponentialRampToValueAtTime(4200, now + 0.18);
    const ag = audio.createGain();
    ag.gain.setValueAtTime(0.0001, now);
    ag.gain.exponentialRampToValueAtTime(0.4, now + 0.15);
    ag.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    air.connect(band).connect(ag).connect(out);
    air.start(now);
    air.stop(now + 0.24);
    const hit = now + 0.17;
    tone(audio, out, 150, hit, 0.22, 1, 'sine', 58);
    tone(audio, out, 2637, hit, 0.05, 0.12, 'square');
  });
}

/** Results: who took the matchup — a bright lift for you, a muted drop for them. */
export function playH2HRowWinSound(mine: boolean): void {
  withRunningCtx(mine ? 0.12 : 0.07, 700, (audio, out, now) => {
    if (mine) {
      tone(audio, out, 987.77, now, 0.2, 0.7, 'triangle');
      tone(audio, out, 1318.5, now + 0.07, 0.32, 0.55, 'triangle');
    } else {
      tone(audio, out, 523.25, now, 0.26, 0.6, 'triangle', 440);
    }
  });
}

/** Results: a lineup total ticking up (one call per tick). */
export function playH2HCountTick(step: number): void {
  withRunningCtx(0.05, 200, (audio, out, now) => {
    tone(audio, out, 880 + Math.min(step, 24) * 22, now, 0.04, 0.7, 'square');
  });
}

export function playGameSound(
  event: GameSoundEvent,
  _options?: { withCreditReward?: boolean },
): void {
  if (typeof window === 'undefined') return;
  if (event === 'ticket_print') return;

  const id = EVENT_TO_SOUND[event];
  if (!id) return;
  playSound(id);
  void unlocked;
}
