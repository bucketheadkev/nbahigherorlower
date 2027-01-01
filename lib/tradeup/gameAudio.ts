/**
 * Ballion SFX engine.
 *
 *  - The continuous team/era wheel loop keeps its bundled Pixabay sample and its iOS-safe
 *    playback path (decoded buffer + GainNode, MediaElementSource fallback on Capacitor).
 *  - Every other effect is a semantic cue from `soundPalette.ts`, played from a decoded buffer
 *    through its own GainNode into one shared bus with a safety limiter.
 */

import { AUDIO_DIAG_BUILD_ID, AUDIO_DIAG_ENABLED } from './audioDiagEnabled';
import { getAudioSettings, setSfxMuted, setSfxVolume } from './audioSettings';
import { gameAudioOutput, phoneAudioBoost } from './phoneAudioOutput';
import { loadBundledSoundBytes } from './bundledSoundBytes';
import { unlockH2HReactionAudio } from './h2hEmojiSound';
import { SPIN_MS } from './spinCurve';
import {
  GLOBAL_SFX_GAIN,
  PALETTE_FILE_OFFSET_DB,
  PALETTE_TRIM_DB,
  SOUND_CUES,
  SOUND_CUE_IDS,
  SOUND_GROUPS,
  SOUND_WARM_FIRST,
  WHEEL_SPIN_SOUND_PATH,
  soundCueUrl,
  type SoundCue,
  type SoundGroup,
} from './soundPalette';

export { WHEEL_SPIN_SOUND_PATH };
export type { SoundCue };

/** Opt-in audio diagnostic events. Production callers never pass `__diag`. */
export type AudioDiagPlayEvent = {
  phase:
    | 'enter'
    | 'skip'
    | 'sync_start'
    | 'element_fallback'
    | 'async_schedule'
    | 'async_start'
    | 'async_drop';
  reason?: string;
  lateMs?: number;
  maxLateMs?: number;
  resumeMs?: number;
  contextState?: string;
  bufferCached?: boolean;
  bypassLate?: boolean;
};

/** Team + Era reel duration (initial spin and every Team/Era reroll). */
/** Classic team/era spinner — ~2s with natural accel/decel in the reel. */
export const WHEEL_SPIN_DURATION_MS = SPIN_MS;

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

/** Franchise / Dynasty pack opening beats, mapped onto the palette. */
export type PackSoundId = 'pack_appear' | 'pack_tap' | 'pack_riser' | 'pack_whoosh' | 'pack_goat';

const PACK_CUE: Record<PackSoundId, SoundCue> = {
  pack_appear: 'reward_appear',
  pack_tap: 'confirm',
  pack_riser: 'level_charge',
  pack_whoosh: 'whoosh',
  pack_goat: 'level_up_major',
};
/** The level/pack charge swells into its impact this long after it starts. */
export const PACK_RISER_PEAK_MS = 1100;

/**
 * Wheel spin loudness.
 * Baseline (pre-quiet) was 0.42; web + native GainNode use 0.42 * 0.55 ≈ 0.23.
 * iOS must NEVER use HTMLAudioElement for this sample — WKWebView ignores
 * element.volume, so the HTML fallback was blasting at full device level.
 * Do not re-add a native GainNode attenuator: that made the spinner inaudible.
 */
const WHEEL_SPIN_VOLUME_BASE = 0.42;
const WHEEL_SPIN_VOLUME = WHEEL_SPIN_VOLUME_BASE * 0.55;

/** Only major moments map from the legacy event names. */
const EVENT_TO_CUE: Partial<Record<GameSoundEvent, SoundCue>> = {
  perfect_sweep: 'result_win',
  billion_celebration: 'result_win',
  results_celebration: 'total_settle',
  victory: 'result_win',
  defeat: 'result_loss',
};

let ctx: AudioContext | null = null;
let unlocked = false;
let wheelEl: HTMLAudioElement | null = null;
let wheelSpinToken = 0;
let wheelSpinStopTimer = 0;
/** Set when a spin sample actually starts, so a follow-up effect doesn't cut it. */
let wheelSpinArmedAt = 0;
/** Decoded wheel sample — GainNode volume works on iOS (unlike element.volume). */
let wheelSpinBuffer: AudioBuffer | null = null;
let wheelSpinBufferPromise: Promise<AudioBuffer | null> | null = null;
let wheelSpinSource: AudioBufferSourceNode | null = null;
let wheelSpinGain: GainNode | null = null;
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

let graphPrimed = false;
/** Near-silent oscillator that keeps the context from idling out while the tab is visible. */
let sessionKeepAlive: { osc: OscillatorNode; gain: GainNode } | null = null;
let resumeWatchdogId: number | null = null;
let ctxStateHooked = false;

/**
 * iOS drops HTMLAudioElement.play() that starts after a tap's task ends
 * (reroll begins in useEffect). A running AudioContext can start a decoded
 * buffer without a new gesture — prime it during the tap, without playing a sample.
 */
function primeAudioContext(audio: AudioContext): void {
  if (audio.state === 'suspended' || String(audio.state) === 'interrupted') void audio.resume();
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

function stopSessionKeepAlive(): void {
  if (!sessionKeepAlive) return;
  try {
    sessionKeepAlive.osc.stop();
  } catch {
    /* ignore */
  }
  try {
    sessionKeepAlive.osc.disconnect();
    sessionKeepAlive.gain.disconnect();
  } catch {
    /* ignore */
  }
  sessionKeepAlive = null;
}

/** Tiny inaudible tone — browsers/WKWebView are less eager to suspend a "live" graph. */
function startSessionKeepAlive(): void {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  if (!unlocked) return;
  const audio = getCtx();
  if (!audio || audio.state !== 'running') return;
  if (sessionKeepAlive) return;
  try {
    const gain = audio.createGain();
    gain.gain.value = 0.00005;
    const osc = audio.createOscillator();
    osc.frequency.value = 20;
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start();
    sessionKeepAlive = { osc, gain };
  } catch {
    sessionKeepAlive = null;
  }
}

function hookAudioContextState(audio: AudioContext): void {
  if (ctxStateHooked) return;
  ctxStateHooked = true;
  try {
    audio.addEventListener('statechange', () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        if (audio.state !== 'running') stopSessionKeepAlive();
        return;
      }
      if (audio.state === 'running') {
        startSessionKeepAlive();
        return;
      }
      // Suspended/interrupted while the game tab is still visible — pull it back up.
      if (audio.state === 'suspended' || String(audio.state) === 'interrupted') {
        stopSessionKeepAlive();
        void ensureGameAudioRunning();
      }
    });
  } catch {
    /* ignore */
  }
}

/**
 * Make sure the shared AudioContext is running. Retries once on the next frame
 * after backgrounding / other-tab interruptions so SFX don't stay dead until a reload.
 */
export function ensureGameAudioRunning(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  const audio = getCtx();
  if (!audio) return Promise.resolve(false);
  hookAudioContextState(audio);

  const finishOk = () => {
    graphPrimed = false;
    primeAudioContext(audio);
    startSessionKeepAlive();
    return true;
  };

  if (audio.state === 'running') {
    startSessionKeepAlive();
    return Promise.resolve(true);
  }

  const tryResume = () =>
    audio
      .resume()
      .then(() => audio.state === 'running')
      .catch(() => false);

  return tryResume().then((ok) => {
    if (ok) return finishOk();
    return new Promise<boolean>((resolve) => {
      window.requestAnimationFrame(() => {
        void tryResume().then((ok2) => {
          if (ok2) {
            resolve(finishOk());
            return;
          }
          // Last chance after a short beat (Chrome sometimes needs it post-tab-switch).
          window.setTimeout(() => {
            void tryResume().then((ok3) => resolve(ok3 ? finishOk() : false));
          }, 120);
        });
      });
    });
  });
}

function startResumeWatchdog(): void {
  if (typeof window === 'undefined' || resumeWatchdogId != null) return;
  resumeWatchdogId = window.setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    if (!unlocked) return;
    const audio = getCtx();
    if (!audio) return;
    if (audio.state === 'suspended' || String(audio.state) === 'interrupted') {
      void ensureGameAudioRunning();
    } else if (audio.state === 'running' && !sessionKeepAlive) {
      startSessionKeepAlive();
    }
  }, 1500);
}

function stopResumeWatchdog(): void {
  if (resumeWatchdogId == null) return;
  window.clearInterval(resumeWatchdogId);
  resumeWatchdogId = null;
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
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    hookAudioContextState(ctx);
  }
  return ctx;
}

/** Saved SFX volume (0–1), or 0 when muted. Never touches the device volume. */
function masterScale(): number {
  const { sfxVolume, sfxMuted } = getAudioSettings();
  if (sfxMuted) return 0;
  return Math.min(1, Math.max(0, sfxVolume)) * GLOBAL_SFX_GAIN;
}

function wheelSpinGainValue(): number {
  return Math.min(1, Math.max(0, WHEEL_SPIN_VOLUME * masterScale()));
}

function wheelSpinElementVolume(): number {
  return Math.min(1, wheelSpinGainValue() * phoneAudioBoost());
}

/* ---------- palette cue engine ---------- */

const cueBuffers = new Map<SoundCue, AudioBuffer>();
const cueJobs = new Map<SoundCue, Promise<AudioBuffer | null>>();
const cueLastAt = new Map<SoundCue, number>();
const cueElements = new Map<SoundCue, HTMLAudioElement>();
const missingCues = new Set<SoundCue>();

type Voice = { cue: SoundCue; group: SoundGroup; stop: (fadeMs?: number) => void; ended: boolean };
const liveVoices: Voice[] = [];

let sfxBus: GainNode | null = null;

/** Shared bus: every cue → limiter → speakers, so stacked effects can't clip. */
function getSfxBus(audio: AudioContext): AudioNode {
  if (sfxBus) return sfxBus;
  const bus = audio.createGain();
  const limiter = audio.createDynamicsCompressor();
  limiter.threshold.value = -1.5;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.1;
  bus.connect(limiter);
  limiter.connect(gameAudioOutput(audio));
  sfxBus = bus;
  return bus;
}

function cueGain(cue: SoundCue, scale = 1): number {
  const db = PALETTE_TRIM_DB - PALETTE_FILE_OFFSET_DB + SOUND_CUES[cue].gainDb;
  return Math.pow(10, db / 20) * masterScale() * scale;
}

function ensureCueBuffer(cue: SoundCue): Promise<AudioBuffer | null> {
  const ready = cueBuffers.get(cue);
  if (ready) return Promise.resolve(ready);
  const pending = cueJobs.get(cue);
  if (pending) return pending;
  const audio = getCtx();
  if (!audio) return Promise.resolve(null);
  const job = (async () => {
    try {
      const loaded = await loadBundledSoundBytes(resolveSoundUrl(soundCueUrl(cue)));
      if (!loaded.usable || !loaded.bytes) {
        missingCues.add(cue);
        cueJobs.delete(cue);
        return null;
      }
      // decodeAudioData may detach the buffer — copy first (same as wheel).
      const decoded = await audio.decodeAudioData(loaded.bytes.slice(0));
      cueBuffers.set(cue, decoded);
      missingCues.delete(cue);
      return decoded;
    } catch {
      missingCues.add(cue);
      cueJobs.delete(cue);
      return null;
    }
  })();
  cueJobs.set(cue, job);
  return job;
}

let paletteWarmStarted = false;

/**
 * Decode the whole palette in idle time (routine UI first) so the first tap of every action
 * plays on the frame. Safe before a gesture: decoding works on a suspended context.
 */
export function warmSoundPalette(): void {
  if (typeof window === 'undefined' || paletteWarmStarted) return;
  paletteWarmStarted = true;
  const order = [...SOUND_WARM_FIRST, ...SOUND_CUE_IDS.filter((id) => !SOUND_WARM_FIRST.includes(id))];
  const ric = (
    window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }
  ).requestIdleCallback;
  const idle = (fn: () => void) => (typeof ric === 'function' ? ric(fn, { timeout: 600 }) : window.setTimeout(fn, 16));
  let i = 0;
  const next = () => {
    const cue = order[i++];
    if (!cue) return;
    void ensureCueBuffer(cue).finally(() => idle(next));
  };
  idle(next);
}

/** Missing / undecodable palette files (dev audition + diagnostics). */
export function getMissingSoundCues(): SoundCue[] {
  return [...missingCues];
}

function retireVoice(v: Voice): void {
  v.ended = true;
  const i = liveVoices.indexOf(v);
  if (i >= 0) liveVoices.splice(i, 1);
}

/** Make room: fade the previous voice of this cue, and the oldest voices over the group cap. */
function chokeFor(cue: SoundCue, group: SoundGroup): void {
  if (SOUND_CUES[cue].chokeSelf) {
    liveVoices.filter((v) => v.cue === cue).forEach((v) => v.stop(25));
  }
  const inGroup = liveVoices.filter((v) => v.group === group);
  const over = inGroup.length - (SOUND_GROUPS[group].maxVoices - 1);
  for (let k = 0; k < over; k += 1) inGroup[k]?.stop(40);
}

function startCueBuffer(
  audio: AudioContext,
  cue: SoundCue,
  buf: AudioBuffer,
  opts: { gain?: number; rate?: number; offsetSec?: number; delaySec?: number },
): Voice | null {
  const def = SOUND_CUES[cue];
  const offset = Math.max(0, opts.offsetSec ?? 0);
  if (offset >= buf.duration) return null;
  chokeFor(cue, def.group);
  const gain = audio.createGain();
  gain.gain.value = cueGain(cue, opts.gain);
  gain.connect(getSfxBus(audio));
  const src = audio.createBufferSource();
  src.buffer = buf;
  if (opts.rate && opts.rate !== 1) src.playbackRate.value = opts.rate;
  src.connect(gain);
  const voice: Voice = {
    cue,
    group: def.group,
    ended: false,
    stop: (fadeMs = 30) => {
      if (voice.ended) return;
      const t = audio.currentTime;
      try {
        gain.gain.cancelScheduledValues(t);
        gain.gain.setValueAtTime(gain.gain.value, t);
        gain.gain.linearRampToValueAtTime(0, t + fadeMs / 1000);
        src.stop(t + fadeMs / 1000 + 0.01);
      } catch {
        /* already stopped */
      }
      retireVoice(voice);
    },
  };
  src.onended = () => {
    retireVoice(voice);
    try {
      src.disconnect();
      gain.disconnect();
    } catch {
      /* ignore */
    }
  };
  try {
    src.start(opts.delaySec ? audio.currentTime + opts.delaySec : 0, offset);
  } catch {
    return null;
  }
  liveVoices.push(voice);
  return voice;
}

/** Web-only cold-start fallback (element.volume is ignored on Capacitor, so never there). */
function startCueElement(cue: SoundCue, scale: number): void {
  let el = cueElements.get(cue);
  if (!el) {
    el = new Audio(resolveSoundUrl(soundCueUrl(cue)));
    el.preload = 'auto';
    cueElements.set(cue, el);
  }
  el.volume = Math.min(1, cueGain(cue, scale) * phoneAudioBoost());
  try {
    if (el.readyState >= 1) el.currentTime = 0;
  } catch {
    /* seek before metadata */
  }
  void el.play().catch(() => undefined);
}

export type CueHandle = { stop: (fadeMs?: number) => void };
const NOOP_HANDLE: CueHandle = { stop: () => undefined };

/**
 * Play a palette cue. Call from the tap for instant feedback. Respects SFX mute / volume,
 * drops repeats inside the cue's cooldown, chokes overlaps, and never plays stale (late) audio.
 *
 * `__diag` is ignored unless NEXT_PUBLIC_AUDIO_DIAG=1 (opt-in Capacitor diagnostic build).
 */
export function playCue(
  cue: SoundCue,
  opts: {
    gain?: number;
    rate?: number;
    offsetSec?: number;
    /** Start this much later, on the audio clock. */
    delaySec?: number;
    force?: boolean;
    /** Picture-locked cue: if audio wakes late, join in progress instead of starting behind. */
    joinLate?: boolean;
    __diag?: { bypassLate?: boolean; onEvent?: (ev: AudioDiagPlayEvent) => void };
  } = {},
): CueHandle {
  const diag = AUDIO_DIAG_ENABLED ? opts.__diag : undefined;
  const emit = (ev: AudioDiagPlayEvent) => {
    if (!diag?.onEvent) return;
    try {
      diag.onEvent(ev);
    } catch {
      /* never break playback for diagnostics */
    }
  };

  if (typeof window === 'undefined') {
    emit({ phase: 'skip', reason: 'ssr' });
    return NOOP_HANDLE;
  }
  if (masterScale() <= 0) {
    emit({ phase: 'skip', reason: 'master_silent_or_muted' });
    return NOOP_HANDLE;
  }
  const def = SOUND_CUES[cue];
  const now = performance.now();
  if (!opts.force && now - (cueLastAt.get(cue) ?? -1e9) < def.cooldownMs) {
    emit({ phase: 'skip', reason: 'cooldown' });
    return NOOP_HANDLE;
  }
  cueLastAt.set(cue, now);
  emit({
    phase: 'enter',
    maxLateMs: def.maxLateMs,
    bufferCached: cueBuffers.has(cue),
    bypassLate: Boolean(diag?.bypassLate),
  });

  unlockGameAudio();
  const audio = getCtx();
  if (!audio) {
    emit({ phase: 'skip', reason: 'no_audio_context' });
    return NOOP_HANDLE;
  }

  const buf = cueBuffers.get(cue);
  if (buf && audio.state === 'running') {
    emit({
      phase: 'sync_start',
      contextState: audio.state,
      bufferCached: true,
      maxLateMs: def.maxLateMs,
    });
    const v = startCueBuffer(audio, cue, buf, opts);
    if (!v) emit({ phase: 'skip', reason: 'sync_start_failed' });
    return v ?? NOOP_HANDLE;
  }

  // Cold buffer or waking context: start as soon as both are ready, unless that is too late.
  if (!buf && !isNativeCapacitorShell() && isUserGesture() && audio.state !== 'running') {
    emit({
      phase: 'element_fallback',
      contextState: audio.state,
      bufferCached: false,
      maxLateMs: def.maxLateMs,
    });
    startCueElement(cue, opts.gain ?? 1);
    void ensureCueBuffer(cue);
    void ensureGameAudioRunning();
    return NOOP_HANDLE;
  }
  let handle: Voice | null = null;
  let cancelled = false;
  const resumeStarted = performance.now();
  const wake = ensureGameAudioRunning();
  emit({
    phase: 'async_schedule',
    contextState: audio.state,
    bufferCached: Boolean(buf),
    maxLateMs: def.maxLateMs,
  });
  void Promise.all([wake, ensureCueBuffer(cue)]).then(([running, ready]) => {
    const resumeMs = performance.now() - resumeStarted;
    const lateMs = performance.now() - now;
    if (cancelled) {
      emit({ phase: 'async_drop', reason: 'cancelled', lateMs, maxLateMs: def.maxLateMs, resumeMs });
      return;
    }
    if (!ready) {
      emit({
        phase: 'async_drop',
        reason: 'decode_failed_or_missing',
        lateMs,
        maxLateMs: def.maxLateMs,
        resumeMs,
        contextState: audio.state,
      });
      return;
    }
    if (!running || audio.state !== 'running') {
      emit({
        phase: 'async_drop',
        reason: 'context_not_running_after_resume',
        lateMs,
        maxLateMs: def.maxLateMs,
        resumeMs,
        contextState: audio.state,
      });
      return;
    }
    const bypassLate = Boolean(diag?.bypassLate);
    if (!bypassLate && lateMs > def.maxLateMs) {
      emit({
        phase: 'async_drop',
        reason: 'maxLateMs',
        lateMs,
        maxLateMs: def.maxLateMs,
        resumeMs,
        contextState: audio.state,
        bypassLate: false,
      });
      return;
    }
    emit({
      phase: 'async_start',
      lateMs,
      maxLateMs: def.maxLateMs,
      resumeMs,
      contextState: audio.state,
      bufferCached: true,
      bypassLate,
      reason: bypassLate && lateMs > def.maxLateMs ? 'late_bypass' : undefined,
    });
    handle = startCueBuffer(
      audio,
      cue,
      ready,
      opts.joinLate ? { ...opts, offsetSec: (opts.offsetSec ?? 0) + lateMs / 1000 } : opts,
    );
    if (!handle) {
      emit({ phase: 'skip', reason: 'async_start_failed', lateMs, maxLateMs: def.maxLateMs, resumeMs });
    }
  });
  return {
    stop: (fadeMs) => {
      cancelled = true;
      handle?.stop(fadeMs);
    },
  };
}

/** Stop every live voice of these cues. */
function stopCues(cues: readonly SoundCue[], fadeMs = 60): void {
  liveVoices.filter((v) => cues.includes(v.cue)).forEach((v) => v.stop(fadeMs));
}

/* ---------- wheel loop (preserved sample + iOS-safe path) ---------- */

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
      // Same bundled loader as the palette (Capacitor status-0 + XHR fallback).
      // HTMLAudioElement fallback in startWheelSpinSound is unchanged.
      const loaded = await loadBundledSoundBytes(resolveSoundUrl(WHEEL_SPIN_SOUND_PATH));
      if (!loaded.usable || !loaded.bytes) {
        wheelSpinBufferPromise = null;
        return null;
      }
      // decodeAudioData may detach the buffer — copy first.
      const decoded = await audio.decodeAudioData(loaded.bytes.slice(0));
      wheelSpinBuffer = decoded;
      return decoded;
    } catch {
      wheelSpinBufferPromise = null;
      return null;
    }
  })();

  return wheelSpinBufferPromise;
}

function ensureWheelElement(): HTMLAudioElement | null {
  if (typeof window === 'undefined') return null;
  if (wheelEl) return wheelEl;
  const el = new Audio(resolveSoundUrl(WHEEL_SPIN_SOUND_PATH));
  el.preload = 'auto';
  el.loop = false;
  el.muted = false;
  el.volume = wheelSpinElementVolume();
  wheelEl = el;
  return el;
}

function stopWheelElement(): void {
  if (!wheelEl) return;
  try {
    wheelEl.pause();
    wheelEl.currentTime = 0;
  } catch {
    /* ignore */
  }
}

/**
 * Resume a suspended AudioContext after backgrounding / other-tab interruptions.
 * Safe to call often — never re-decodes samples unless the graph came back dead.
 */
export function resumeGameAudio(): void {
  if (typeof window === 'undefined') return;
  void ensureGameAudioRunning().then((ok) => {
    if (!ok || !unlocked) return;
    // Keep decoded buffers warm — after interrupt iOS can drop the graph.
    void ensureWheelSpinBuffer();
    SOUND_WARM_FIRST.forEach((cue) => void ensureCueBuffer(cue));
  });
}

/** Resume audio on a tap without decoding samples — that hitch was delaying navigation. */
export function installPhoneAudioUnlock(): () => void {
  if (typeof document === 'undefined') return () => {};
  const kick = () => {
    unlocked = true;
    void ensureGameAudioRunning();
    startResumeWatchdog();
  };
  const onPointerDown = () => {
    kick();
  };
  const onKeyDown = () => {
    kick();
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
      startResumeWatchdog();
      wakeMotion();
    } else {
      stopSessionKeepAlive();
      stopResumeWatchdog();
      sleepMotion();
    }
  };
  const onPageShow = () => {
    resumeGameAudio();
    startResumeWatchdog();
    wakeMotion();
  };
  const onFocus = () => {
    resumeGameAudio();
    startResumeWatchdog();
    wakeMotion();
  };
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('touchstart', onPointerDown, { capture: true, passive: true });
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('pageshow', onPageShow);
  window.addEventListener('focus', onFocus);
  warmSoundPalette();
  if (document.visibilityState === 'visible') startResumeWatchdog();

  let removeApp: (() => void) | undefined;
  if (isNativeCapacitorShell()) {
    void import('@capacitor/app')
      .then(({ App }) =>
        App.addListener('appStateChange', ({ isActive }) => {
          if (isActive) {
            resumeGameAudio();
            startResumeWatchdog();
            wakeMotion();
          } else {
            stopSessionKeepAlive();
            stopResumeWatchdog();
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
    document.removeEventListener('touchstart', onPointerDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('pageshow', onPageShow);
    window.removeEventListener('focus', onFocus);
    stopSessionKeepAlive();
    stopResumeWatchdog();
    removeApp?.();
  };
}

export function unlockGameAudio(): void {
  const audio = getCtx();
  if (!audio) return;

  // After the first unlock, only resume a suspended context — never re-kick
  // buffer fetches / H2H decode on every nav tap (that was the Shop/Coins hitch).
  if (unlocked) {
    void ensureGameAudioRunning();
    return;
  }

  unlocked = true;
  hookAudioContextState(audio);
  primeAudioContext(audio);
  void ensureGameAudioRunning();
  startResumeWatchdog();
  void ensureWheelSpinBuffer();
  warmSoundPalette();
  // Do not call element.load() here. Every spin used to reload the sample
  // immediately before play(), which aborts the tap on iPhone Safari so the
  // spin is silent or starts late. Preload warms the file once.
  unlockH2HReactionAudio();
}

export function syncAudioSettings(): void {
  if (wheelSpinGain) {
    wheelSpinGain.gain.value = wheelSpinGainValue();
  }
  if (wheelMediaGain) {
    wheelMediaGain.gain.value = wheelSpinGainValue();
  }
  if (wheelEl && !wheelMediaWired) {
    wheelEl.volume = wheelSpinElementVolume();
  }
  if (masterScale() <= 0) {
    liveVoices.slice().forEach((v) => v.stop(20));
    stopWheelSpinSound();
  }
}

export function setGameSfxMuted(muted: boolean): void {
  setSfxMuted(muted);
  syncAudioSettings();
}

export function setGameSfxVolume(volume: number): void {
  setSfxVolume(volume);
  syncAudioSettings();
}

/**
 * Warm the wheel element + palette. Never call from a navigation click handler synchronously —
 * prefer schedulePreloadGameAudio() so idle time owns the work.
 */
export function preloadGameAudio(): void {
  if (typeof window === 'undefined') return;
  unlockGameAudio();
  const el = ensureWheelElement();
  // Reloading an element that already has data aborts a play that is about to start.
  if (el && el.readyState === 0) el.load();
  warmSoundPalette();
}

/** Idle-time audio warm — safe to call from taps; never blocks the paint. */
export function schedulePreloadGameAudio(): void {
  if (typeof window === 'undefined') return;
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

function clearWheelSpinStopTimer(): void {
  if (wheelSpinStopTimer) {
    window.clearTimeout(wheelSpinStopTimer);
    wheelSpinStopTimer = 0;
  }
}

function wheelSpinIsLive(): boolean {
  if (wheelSpinSource) return true;
  return Boolean(wheelEl && !wheelEl.paused);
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
  gain.connect(gameAudioOutput(audio));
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
    gain.connect(gameAudioOutput(audio));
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
  const el = ensureWheelElement();
  if (!el) return;
  const throughGraph = Boolean(opts?.throughGraph);
  const audio = throughGraph ? getCtx() : null;
  if (throughGraph) {
    if (!audio || audio.state !== 'running') return;
    if (!ensureWheelMediaGraph(audio, el)) return;
    // GainNode owns loudness — leave element at unity.
    el.volume = 1;
  } else {
    el.volume = wheelSpinElementVolume();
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
    stopWheelElement();
    try {
      el.playbackRate = 1;
    } catch {
      /* ignore */
    }
  }, targetMs + 80);
}

/**
 * Play the spin once. The file is exactly WHEEL_SPIN_DURATION_MS long and its clicks follow the
 * reels' own curve (lib/tradeup/spinCurve.ts). Stops any prior spin before starting — no overlap.
 * Prefer decoded buffer + GainNode. On Capacitor, if the buffer isn't warm yet,
 * play the HTML element through MediaElementSourceNode + GainNode in this tap
 * (raw element.volume is ignored / used to blast — never do that).
 */
export function startWheelSpinSound(
  expectedDurationMs: number = WHEEL_SPIN_DURATION_MS,
): void {
  if (typeof window === 'undefined') return;
  if (masterScale() <= 0) return;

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
      stopWheelElement();
    }
  })();
}

/** Stop team/era spin audio (leave screen / new spin / unmount). */
export function stopWheelSpinSound(): void {
  wheelSpinToken += 1;
  clearWheelSpinStopTimer();
  stopWheelSpinBufferSource();
  stopWheelElement();
  if (wheelEl) {
    try {
      wheelEl.playbackRate = 1;
    } catch {
      /* ignore */
    }
  }
}

/** Legacy prize reels: start the wheel loop. */
export function startTicketSpinHum(): void {
  startWheelSpinSound(WHEEL_SPIN_DURATION_MS);
}

export function stopTicketSpinHum(_fadeMs = 160): void {
  stopWheelSpinSound();
}

/** Haptic-only on purpose: a tick would dual-fire over the continuous wheel loop. */
export function playWheelTickSound(): void {
  /* intentionally silent */
}

/** A non–team/era reel lands (legacy prize reels). */
export function playWheelStopSound(): void {
  playCue('reel_land');
}

/* ---------- navigation + menus ---------- */

/** Bottom nav / Shop tabs / hub tab switches. Call from the tap. */
export function playNavTickSound(): void {
  playCue('nav_tick');
}

/** Secondary buttons and list rows (Home, Shop, menus, account, modes hubs). Call from the tap. */
export function playUiTapSound(): void {
  playCue('ui_tap');
}

/** Settings / menu / sheet / profile card opening. Call from the tap. */
export function playMenuOpenSound(): void {
  playCue('menu_open');
}

/** Home's PLAY: a glossy squish that sinks and springs back, under a bright upward snap. Call from the tap. */
export function playHomePlaySound(): void {
  playCue('home_play');
}

/** Home's MODES. Call from the tap. */
export function playHomeModesSound(): void {
  playCue('home_modes');
}

/** Home's Bounty, Daily and No Ads tiles, each with its own sound. Call from the tap. */
export function playHomeTileSound(tile: 'bounty' | 'daily' | 'no_ads'): void {
  playCue(`home_${tile}`);
}

/** Every button that opens Pro: Home, Shop and Player Hub. The only sound that tap makes. */
export function playProOpenSound(): void {
  playCue('pro_open');
}

/** Any Shop box, its price button, and the spend confirm. Call from the tap. */
export function playShopTapSound(): void {
  playCue('shop_tap');
}

/** Primary actions: mode picks, Save, Log In, Create, Confirm. Call from the tap. */
export function playUiConfirmSound(): void {
  playCue('confirm');
}

/** Close / Back / Cancel / dismiss. Call from the tap. */
export function playUiBackSound(): void {
  playCue('menu_close');
}

/** Launch splash score. `offsetSec` is how far the picture has already run, so both stay locked. */
export function playSplashSignatureSound(offsetSec = 0): void {
  playCue('splash_signature', { force: true, joinLate: true, offsetSec });
}

/** Brand leaves the splash and lands on Home. */
export function playSplashHandoffSound(): void {
  playCue('splash_handoff', { force: true, joinLate: true });
}

/** Prefetch the splash score during boot so the open is never late. */
export function warmSplashSounds(): void {
  void ensureCueBuffer('splash_signature');
  void ensureCueBuffer('splash_handoff');
}

/** Settings gear opens the Settings sheet. Call from the tap. */
export function playSettingsOpenSound(): void {
  playCue('settings_open');
}

/** Rows and secondary buttons inside Settings. Call from the tap. */
export function playSettingsTapSound(): void {
  playCue('settings_tap');
}

/** Settings close / back / cancel. Call from the tap. */
export function playSettingsCloseSound(): void {
  playCue('settings_close');
}

/** Settings primary actions: Save, Sign out, Delete. Call from the tap. */
export function playSettingsConfirmSound(): void {
  playCue('settings_confirm');
}

/** Unavailable action or invalid move — gentle, never an alarm. */
export function playErrorSound(): void {
  playCue('error');
}

/** Account action completed (signed in, account created, signed out, name saved). */
export function playAccountSuccessSound(): void {
  playCue('success');
}

/** Home basketball tap; `gain` follows how hard the ball was tapped. */
export function playBallBounceSound(gain = 1): void {
  playCue('ball_bounce', { gain: Math.min(1, Math.max(0.3, gain)) });
}

/** Decode routine UI cues ahead of Shop / nav so the first press is never late. */
export function warmUiTapSound(): void {
  if (typeof window === 'undefined') return;
  (['nav_tick', 'ui_tap', 'menu_open', 'menu_close', 'confirm'] as const).forEach((c) => void ensureCueBuffer(c));
}

/* ---------- Classic / 1v1 draft ---------- */

/** SPIN press: the cap bottoms out, and the spin starts right after. Call from the tap. */
export function playSpinPressSound(): void {
  playCue('spin_press');
}

/** The first of two reels drops into its notch. */
export function playReelLockSound(): void {
  playCue('reel_lock');
}

/** The last reel locks and the board is set. */
export function playReelFinalLockSound(): void {
  playCue('reel_lock_final');
}

/** Reroll Team / Reroll Era press. Call from the tap. */
export function playRerollSound(): void {
  playCue('reroll');
}

/** Picking a player from the rolled list. Call from the tap. */
export function playPlayerSelectSound(): void {
  playCue('player_select');
}

/** Every jersey tap: placing a pick, swapping, picking up, moving, cancelling or just touching it. Call from the tap. */
export function playJerseyTapSound(): void {
  playCue('jersey_tap');
}

/** Roster slot place — haptic-only (the jersey tap already sounded). */
export function playSlotPlaceSound(): void {
  /* intentionally silent */
}

/* ---------- pack openings (Franchise / Dynasty) ---------- */

const packVoices = new Set<CueHandle>();
let packGeneration = 0;

/** Decode the pack beats ahead of the opening so each plays on its exact frame. */
export function preloadPackSounds(): void {
  (Object.values(PACK_CUE)).forEach((cue) => void ensureCueBuffer(cue));
}

/** Play a pack beat; `skipMs` joins a beat already in progress. Stopped by stopPackSounds(). */
export function playPackSound(id: PackSoundId, skipMs = 0): void {
  const generation = packGeneration;
  const handle = playCue(PACK_CUE[id], { offsetSec: Math.max(0, skipMs) / 1000, force: true });
  if (generation !== packGeneration) {
    handle.stop(10);
    return;
  }
  packVoices.add(handle);
}

/** Leaving the opening cuts any riser or tail still playing. */
export function stopPackSounds(): void {
  packGeneration += 1;
  packVoices.forEach((h) => h.stop(60));
  packVoices.clear();
}

/* ---------- evaluation + results ---------- */

/** Decode the money-lands cue before the total finishes counting. */
export function warmFinalTotalSettleSound(): void {
  if (typeof window === 'undefined') return;
  unlockGameAudio();
  void ensureCueBuffer('total_settle');
}

/** A total lands: team value, pot. Once per reveal. Bank money has its own sound below. */
export function playFinalTotalSettleSound(): void {
  playCue('total_settle');
}

/** Bank money earned or claimed. The stack lands 160 ms in; `landed` skips most of the riffle when the cash has already arrived. */
export function playBankCashSound(landed = false): void {
  playCue('bank_cash', { offsetSec: landed ? 0.1 : 0 });
}

/** How far into the collect sound the money lands (s). Start it this much ahead of the picture. */
export const BANK_COLLECT_LAND = 0.14;

/** Money dropping into the Bank readout: Home, and the Rivals pill. */
export function playBankCollectSound(): void {
  playCue('bank_collect');
}

/** Stop the money-lands / results stingers when leaving the reveal screen. */
export function stopFinalTotalSettleSound(): void {
  stopCues(['total_settle', 'bank_cash', 'result_win', 'result_loss']);
}

const EVAL_PICK_CUES = ['ev_pick_0', 'ev_pick_1', 'ev_pick_2', 'ev_pick_3', 'ev_pick_4'] as const;
const EVAL_REVEAL_CUES = [...EVAL_PICK_CUES, 'ev_hold', 'ev_climb'] as const;
const CARD_SEAT_CUES = ['ec_step_0', 'ec_step_1', 'ec_step_2', 'ec_step_3'] as const;
const CLASSIC_REVEAL_CUES = ['ec_roll', ...CARD_SEAT_CUES, 'ec_final', 'ev_hold'] as const;

/** Decode the evaluation reveal before the first player lands. */
export function preloadEvaluationRevealSounds(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  unlockGameAudio();
  return Promise.all(EVAL_REVEAL_CUES.map((cue) => ensureCueBuffer(cue))).then(() => undefined);
}

/** Cut the evaluation reveal (skip, or the screen leaves). */
export function stopEvaluationRevealSounds(): void {
  stopCues(EVAL_REVEAL_CUES, 40);
}

/** Fade the evaluation outcome when the player moves on. */
export function stopEvaluationOutcomeSounds(): void {
  stopCues(['ev_billion', 'ev_short'], 220);
}

/** Cut the Classic count (skip, or the screen leaves). */
export function stopClassicRevealSounds(): void {
  stopCues(CLASSIC_REVEAL_CUES, 40);
}

/** Fade the Classic outcome when the player moves on. */
export function stopClassicOutcomeSounds(): void {
  stopCues(['ec_billion', 'ec_short'], 260);
}

const COIN_CLINKS = ['coin_clink_0', 'coin_clink_1', 'coin_clink_2', 'coin_clink_3'] as const;

/** Decode the Classic results cues ahead of the reveal so each lands on its frame. */
export function warmResultsRevealSounds(): void {
  if (typeof window === 'undefined') return;
  unlockGameAudio();
  void preloadEvaluationRevealSounds();
  (
    [
      ...CLASSIC_REVEAL_CUES,
      'ec_billion',
      'ec_short',
      'ev_xp_tick',
      'ev_xp_level',
      'ev_xp_land',
      'total_settle',
      'bank_cash',
      ...COIN_CLINKS,
      'coin_ching',
    ] as const
  ).forEach((c) => void ensureCueBuffer(c));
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
  if (masterScale() <= 0) return;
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

/** Classic evaluation, on the clock in evalCurve.ts: the arena turns over and locks. */
export function playArenaRollSound(): void {
  playCue('ec_roll');
}

/** A card hits its seat and the wheels run. */
export function playCardSeatSound(index: number): void {
  playCue(CARD_SEAT_CUES[Math.min(3, Math.max(0, index))]!);
}

/** The fifth card and the long count. It gives nothing away. */
export function playFinalCountSound(): void {
  playCue('ec_final');
}

/** Held at $999,999,999, the rollover, the slam and the celebration in one take; `fromMs` skips into it. */
export function playBillionTeamSound(fromMs = 0): void {
  playCue('ec_billion', { offsetSec: fromMs / 1000 });
}

/** The wheels lock short of $1B. */
export function playShortTeamSound(): void {
  playCue('ec_short');
}

/** One player lands in the light. Each seat climbs a step; only $1B resolves the line. */
export function playEvalPickSound(index: number): void {
  playCue(EVAL_PICK_CUES[Math.min(4, Math.max(0, index))]!);
}

/** One place left and the billion still open: a heartbeat in the dark. */
export function playEvalHoldSound(): () => void {
  const handle = playCue('ev_hold');
  return () => handle.stop(24);
}

/** The final count. Returns a stop for the frame it lands on. */
export function playEvalClimbSound(): () => void {
  const handle = playCue('ev_climb');
  return () => handle.stop(24);
}

/** The tenth digit lands. */
export function playEvalBillionSound(): void {
  playCue('ev_billion');
}

/** The count stops short; the rig shuts down and the ball gets away. */
export function playEvalShortSound(): void {
  playCue('ev_short');
}

/** Evaluation XP ribbon: fill tick, level filled, settled. */
export function playEvalXpTickSound(step: number): void {
  playCue('ev_xp_tick', { rate: Math.pow(2, Math.min(14, Math.max(0, step)) / 30) });
}
export function playEvalXpLevelSound(): void {
  playCue('ev_xp_level');
}
export function playEvalXpLandSound(): void {
  playCue('ev_xp_land');
}

/**
 * The 1v1 results count: a swell that peaks as `holdMs` ends.
 * Returns a stop that cuts it the instant the row lands (or the screen leaves).
 */
export function playResultsSuspenseSound(holdMs: number): () => void {
  const buf = cueBuffers.get('eval_suspense');
  const len = buf?.duration ?? 2.6;
  const offsetSec = Math.max(0, len - 0.2 - holdMs / 1000);
  const handle = playCue('eval_suspense', { offsetSec, force: true });
  const timer = window.setTimeout(() => handle.stop(80), holdMs + 400);
  return () => {
    window.clearTimeout(timer);
    handle.stop(60);
  };
}

/** 1v1 / trivia win. */
export function playResultsVictorySound(): void {
  playCue('result_win');
}

/** 1v1 / trivia loss — gentle, never punishing. */
export function playResultsDefeatSound(): void {
  playCue('result_loss');
}

/* ---------- trivia ---------- */

export function playTriviaSelectSound(): void {
  playCue('trivia_select');
}

export function playTriviaCorrectSound(): void {
  playCue('trivia_correct');
}

export function playTriviaIncorrectSound(): void {
  playCue('trivia_incorrect');
}

/** Soft ladder settle after a correct answer — no pitch climb (step kept for call-site compat). */
export function playTriviaMilestoneSound(_step?: number): void {
  playCue('trivia_milestone');
}

export function playTriviaCountdownSound(): void {
  playCue('countdown_tick');
}

export function playTriviaVictorySound(): void {
  playCue('result_win');
}

export function playTriviaClaimSound(): void {
  playCue('reward_claim');
}

/* ---------- rewards, XP, levels ---------- */

/** Level-up sequence: the XP ring charging toward the next level. */
export function playLevelChargeSound(): void {
  playCue('level_charge');
}

/** Level-up impact. Milestone levels get the longer bloom. */
export function playLevelUpSound(major: boolean): void {
  playCue(major ? 'level_up_major' : 'level_up');
}

/** A reward card rises in. */
export function playRewardAppearSound(): void {
  playCue('reward_appear');
}

/** Claim tap: coins chime, Bank money stacks, icons get the shine. */
export function playRewardClaimSound(kind: 'coins' | 'bank' | 'icon'): void {
  playCue(kind === 'bank' ? 'bank_cash' : kind === 'icon' ? 'reward_claim_icon' : 'reward_claim');
}

/** How far the clinks climb from the first coin to the last, in semitones. */
const COIN_CLIMB = 7;
let lastClink = -1;
let lastClinkAt = -1e9;

/**
 * A coin lands in the coin pill. Call for every coin with how many are in and how many are coming: each
 * is a different coin at its own moment, pitched by how full the balance is, and the last one rings out.
 */
export function playCoinLandSound(landed: number, total: number): void {
  if (landed >= total) {
    playCue('coin_ching');
    return;
  }
  // Two coins on one frame are one hit to the ear, only louder.
  const now = performance.now();
  if (now - lastClinkAt < 12) return;
  lastClinkAt = now;
  // Never the same coin twice running.
  lastClink = (lastClink + 1 + Math.floor(Math.random() * (COIN_CLINKS.length - 1))) % COIN_CLINKS.length;
  const full = total > 2 ? (landed - 1) / (total - 2) : 1;
  const semitones = COIN_CLIMB * full + (Math.random() - 0.5) * 0.5;
  playCue(COIN_CLINKS[lastClink]!, {
    rate: Math.pow(2, semitones / 12),
    gain: (0.78 + 0.22 * full) * (0.86 + Math.random() * 0.14),
    delaySec: landed === 1 ? 0 : Math.random() * 0.014,
  });
}

/** Coins added to the balance with no coins flying: the same deposit on its own. */
export function playCoinDepositSound(): void {
  if (typeof window === 'undefined') return;
  const total = 11;
  for (let i = 1; i <= total; i += 1) window.setTimeout(() => playCoinLandSound(i, total), (i - 1) * 46);
}

/** One tick of a count-up (step 0–12 climbs gently). */
export function playRewardTickSound(step: number): void {
  playMeterTick(step);
}

function playMeterTick(step: number): void {
  const s = Math.min(12, Math.max(0, step));
  playCue('meter_tick', { rate: Math.pow(2, s / 36) });
}

export function warmProgressionSounds(): void {
  (
    ['level_charge', 'level_up', 'level_up_major', 'reward_appear', 'reward_claim', 'reward_claim_icon', ...COIN_CLINKS, 'coin_ching', 'bank_cash', 'meter_tick', 'xp_level', 'xp_settle'] as const
  ).forEach((c) => void ensureCueBuffer(c));
}

/** XP meter filling: a soft rising tick (step 0–12). */
export function playXpFillTick(step: number): void {
  playMeterTick(step);
}

/** XP meter tops out a level. */
export function playXpLevelPing(): void {
  playCue('xp_level');
}

/** XP meter settles on its final value. */
export function playXpSettle(): void {
  playCue('xp_settle');
}

/** Wall of Fame opens. */
export function playWallEnterSound(): void {
  playCue('wall_enter');
}

/** Tap a Wall of Fame plate / run row — the same list-row tap as everywhere else. */
export function playWallTapSound(): void {
  playCue('ui_tap');
}

/* ---------- perks + voting ---------- */

/** Perks tray opening / folding. */
export function playPerksTraySound(open: boolean): void {
  playCue(open ? 'perk_tray_open' : 'perk_tray_close');
}

/** Perk switched on. */
export function playPerkActivateSound(): void {
  playCue('perk_activate');
}

export function playVoteRaiseSound(): void {
  playCue('vote_raise');
}

export function playVoteLowerSound(): void {
  playCue('vote_lower');
}

/* ---------- 1v1 ---------- */

/** Your turn: a confident two-step. Opponent's turn: a soft low drop. */
export function playH2HTurnSound(mine: boolean): void {
  playCue(mine ? 'h2h_turn_mine' : 'h2h_turn_opp');
}

/** Clock tick in the last seconds of a turn (urgent is a touch brighter, not louder). */
export function playH2HTickSound(urgent: boolean): void {
  playCue('countdown_tick', { rate: urgent ? 1.12 : 1 });
}

export function playH2HMatchFoundSound(): void {
  playCue('h2h_match_found');
}

export function playH2HVersusSound(): void {
  playCue('h2h_versus');
}

/** Opponent pick revealed. */
export function playH2HRevealSound(): void {
  // Under your own spin and picks: it plays while you are drafting.
  playCue('player_reveal', { gain: 0.5 });
}

/** Results: one lineup's total locks in. */
export function playH2HTotalLockSound(win: boolean): void {
  playCue(win ? 'h2h_total_win' : 'h2h_total_loss');
}

/**
 * Opponent's reels, faint and across the court: ratchet and both locks in one take on the spin's own clock.
 * `skipMs` joins a spin already under way. Returns a stop.
 */
export function playH2HOppSpinSound(skipMs = 0): () => void {
  const handle = playCue('h2h_opp_reel', { offsetSec: Math.max(0, skipMs) / 1000 });
  return () => handle.stop(60);
}

/** Opponent's board changed with no spin to show: one faint notch. */
export function playH2HOppLandSound(): void {
  playCue('reel_land', { gain: 0.18 });
}

/** Lobby: the other player arrived. */
export function playH2HJoinSound(): void {
  playCue('h2h_join');
}

/** Lobby: a player readied up. */
export function playH2HReadySound(mine: boolean): void {
  playCue('h2h_ready', { gain: mine ? 1 : 0.75 });
}

/** Results: a positional matchup meets in the middle. */
export function playH2HClashSound(): void {
  playCue('h2h_clash');
}

/** Rivals opens: a clap and a basketball slam. The hit is the first sample, so call it with the burst. */
export function playRivalsOpenSound(): void {
  playCue('rivals_open');
}

/** Franchise uses the same cues as the rest of the game. Nothing extra is decoded. */
export function warmFranchiseSounds(): void {}
/** Money leaving the fictional budget: the same confirm Shop uses when a price is paid. */
export function playFranchiseSpendSound(): void {
  playShopTapSound();
}
/** A series, or the season, going the player's way. */
export function playFranchiseSeriesSound(): void {
  playResultsVictorySound();
}
/** Returns a stop, for leaving the celebration early. The win cue is the one 1v1 and Trivia already use. */
export function playFranchiseTitleSound(): () => void {
  playResultsVictorySound();
  return () => {};
}

/** Results: who took the matchup. */
export function playH2HRowWinSound(mine: boolean): void {
  playCue(mine ? 'h2h_row_win' : 'h2h_row_loss');
}

/** Results: a lineup total ticking up (one call per tick). */
export function playH2HCountTick(step: number): void {
  playMeterTick(Math.round(step / 2));
}

export function playGameSound(
  event: GameSoundEvent,
  _options?: { withCreditReward?: boolean },
): void {
  if (typeof window === 'undefined') return;
  const cue = EVENT_TO_CUE[event];
  if (cue) playCue(cue);
}

/* ---------- Opt-in audio diagnostic (NEXT_PUBLIC_AUDIO_DIAG=1 only) ---------- */

export type AudioDiagPath = 'normal' | 'normal_after_preload' | 'direct' | 'bus' | 'bypass_late';

export type AudioDiagReport = {
  buildId: string;
  cue: SoundCue;
  path: AudioDiagPath;
  url: string;
  sfxMuted: boolean;
  sfxVolume: number;
  masterScale: number;
  cueGainDb: number;
  cueGainLinear: number;
  contextStateBefore: string;
  contextStateAfter: string;
  bufferCachedBefore: boolean;
  fetchStatus: number | null;
  fetchBytes: number | null;
  fetchOk: boolean | null;
  decodeOk: boolean | null;
  decodeError: string | null;
  loadMethod: string | null;
  signature: string | null;
  loadMs: number | null;
  resumeMs: number | null;
  lateMs: number | null;
  maxLateMs: number;
  lateDropWouldApply: boolean;
  lateDropBypassed: boolean;
  attempted: boolean;
  started: boolean;
  skipped: boolean;
  skipReason: string | null;
  events: AudioDiagPlayEvent[];
  note: string;
};

let diagGraphBusy = false;
let diagGraphStop: ((fadeMs?: number) => void) | null = null;

function diagDisabledReport(cue: SoundCue, path: AudioDiagPath): AudioDiagReport {
  return {
    buildId: AUDIO_DIAG_BUILD_ID,
    cue,
    path,
    url: soundCueUrl(cue),
    sfxMuted: true,
    sfxVolume: 0,
    masterScale: 0,
    cueGainDb: 0,
    cueGainLinear: 0,
    contextStateBefore: 'diag_disabled',
    contextStateAfter: 'diag_disabled',
    bufferCachedBefore: false,
    fetchStatus: null,
    fetchBytes: null,
    fetchOk: null,
    decodeOk: null,
    decodeError: null,
    loadMethod: null,
    signature: null,
    loadMs: null,
    resumeMs: null,
    lateMs: null,
    maxLateMs: SOUND_CUES[cue].maxLateMs,
    lateDropWouldApply: false,
    lateDropBypassed: false,
    attempted: false,
    started: false,
    skipped: true,
    skipReason: 'diag_disabled',
    events: [],
    note: 'NEXT_PUBLIC_AUDIO_DIAG is not 1 in this build.',
  };
}

/** Read-only snapshot for the diagnostic panel (no playback). */
export function getAudioDiagSnapshot(): {
  enabled: boolean;
  buildId: string;
  sfxMuted: boolean;
  sfxVolume: number;
  masterScale: number;
  contextState: string;
  nativeShell: boolean;
  missingCues: SoundCue[];
  cueGain: Record<'nav_tick' | 'confirm', { db: number; linear: number }>;
} {
  const settings = getAudioSettings();
  const audio = typeof window === 'undefined' ? null : getCtx();
  const gainFor = (cue: 'nav_tick' | 'confirm') => {
    const db = PALETTE_TRIM_DB - PALETTE_FILE_OFFSET_DB + SOUND_CUES[cue].gainDb;
    return { db, linear: Math.pow(10, db / 20) * masterScale() };
  };
  return {
    enabled: AUDIO_DIAG_ENABLED,
    buildId: AUDIO_DIAG_BUILD_ID,
    sfxMuted: settings.sfxMuted,
    sfxVolume: settings.sfxVolume,
    masterScale: masterScale(),
    contextState: audio?.state ?? 'none',
    nativeShell: isNativeCapacitorShell(),
    missingCues: getMissingSoundCues(),
    cueGain: { nav_tick: gainFor('nav_tick'), confirm: gainFor('confirm') },
  };
}

async function probeCueAsset(cue: SoundCue): Promise<{
  url: string;
  fetchStatus: number | null;
  fetchBytes: number | null;
  fetchOk: boolean | null;
  decodeOk: boolean | null;
  decodeError: string | null;
  loadMs: number | null;
  loadMethod?: string | null;
  signature?: string | null;
}> {
  const url = resolveSoundUrl(soundCueUrl(cue));
  const t0 = performance.now();
  const loaded = await loadBundledSoundBytes(url, { cache: 'no-store' });
  if (!loaded.usable || !loaded.bytes) {
    return {
      url: loaded.url,
      fetchStatus: loaded.status,
      fetchBytes: loaded.byteLength || null,
      fetchOk: false,
      decodeOk: false,
      decodeError: loaded.error ?? 'unusable_body',
      loadMs: performance.now() - t0,
      loadMethod: loaded.method,
      signature: loaded.signature,
    };
  }
  const audio = getCtx();
  if (!audio) {
    return {
      url: loaded.url,
      fetchStatus: loaded.status,
      fetchBytes: loaded.byteLength,
      fetchOk: true,
      decodeOk: false,
      decodeError: 'no_audio_context',
      loadMs: performance.now() - t0,
      loadMethod: loaded.method,
      signature: loaded.signature,
    };
  }
  try {
    await audio.decodeAudioData(loaded.bytes.slice(0));
    return {
      url: loaded.url,
      fetchStatus: loaded.status,
      fetchBytes: loaded.byteLength,
      fetchOk: true,
      decodeOk: true,
      decodeError: null,
      loadMs: performance.now() - t0,
      loadMethod: loaded.method,
      signature: loaded.signature,
    };
  } catch (err) {
    return {
      url: loaded.url,
      fetchStatus: loaded.status,
      fetchBytes: loaded.byteLength,
      fetchOk: true,
      decodeOk: false,
      decodeError: err instanceof Error ? err.message : String(err),
      loadMs: performance.now() - t0,
      loadMethod: loaded.method,
      signature: loaded.signature,
    };
  }
}

/**
 * Diagnostic play through the normal production `playCue` path (same gains, cooldowns,
 * late-drop, bus). Does not change saved settings or wheel audio.
 */
export async function audioDiagPlayNormal(
  cue: 'nav_tick' | 'confirm',
  opts: { preloadFirst?: boolean; bypassLate?: boolean } = {},
): Promise<AudioDiagReport> {
  if (!AUDIO_DIAG_ENABLED) {
    return diagDisabledReport(cue, opts.bypassLate ? 'bypass_late' : opts.preloadFirst ? 'normal_after_preload' : 'normal');
  }
  const path: AudioDiagPath = opts.bypassLate
    ? 'bypass_late'
    : opts.preloadFirst
      ? 'normal_after_preload'
      : 'normal';
  const settings = getAudioSettings();
  const audioBefore = getCtx();
  const bufferCachedBefore = cueBuffers.has(cue);
  const events: AudioDiagPlayEvent[] = [];
  const maxLateMs = SOUND_CUES[cue].maxLateMs;
  const gainDb = PALETTE_TRIM_DB - PALETTE_FILE_OFFSET_DB + SOUND_CUES[cue].gainDb;
  const cueGainLinear = Math.pow(10, gainDb / 20) * masterScale();

  // Probe asset independently so the panel shows fetch/decode even if playCue skips.
  const probe = await probeCueAsset(cue);

  if (opts.preloadFirst) {
    unlockGameAudio();
    await ensureCueBuffer(cue);
  }

  const contextStateBefore = getCtx()?.state ?? 'none';
  let started = false;
  let skipped = false;
  let skipReason: string | null = null;
  let lateMs: number | null = null;
  let resumeMs: number | null = null;
  let lateDropWouldApply = false;
  let lateDropBypassed = false;

  playCue(cue, {
    force: true,
    __diag: {
      bypassLate: Boolean(opts.bypassLate),
      onEvent: (ev) => {
        events.push(ev);
        if (typeof ev.lateMs === 'number') lateMs = ev.lateMs;
        if (typeof ev.resumeMs === 'number') resumeMs = ev.resumeMs;
        if (ev.phase === 'sync_start' || ev.phase === 'async_start' || ev.phase === 'element_fallback') {
          started = true;
        }
        if (ev.phase === 'skip' || ev.phase === 'async_drop') {
          skipped = true;
          skipReason = ev.reason ?? ev.phase;
        }
        if (ev.reason === 'maxLateMs') lateDropWouldApply = true;
        if (ev.bypassLate && typeof ev.lateMs === 'number' && ev.lateMs > maxLateMs) {
          lateDropBypassed = true;
          lateDropWouldApply = true;
        }
      },
    },
  });

  // Allow async start / drop to settle for cold decode.
  await new Promise((r) => setTimeout(r, Math.max(50, maxLateMs + 200)));

  // If only async_schedule fired and nothing else, treat as still pending / dropped silently.
  if (!started && !skipped && events.some((e) => e.phase === 'async_schedule')) {
    skipped = true;
    skipReason = skipReason ?? 'async_no_followup';
  }

  return {
    buildId: AUDIO_DIAG_BUILD_ID,
    cue,
    path,
    url: probe.url,
    sfxMuted: settings.sfxMuted,
    sfxVolume: settings.sfxVolume,
    masterScale: masterScale(),
    cueGainDb: gainDb,
    cueGainLinear,
    contextStateBefore,
    contextStateAfter: getCtx()?.state ?? 'none',
    bufferCachedBefore,
    fetchStatus: probe.fetchStatus,
    fetchBytes: probe.fetchBytes,
    fetchOk: probe.fetchOk,
    decodeOk: probe.decodeOk,
    decodeError: probe.decodeError,
    loadMethod: probe.loadMethod ?? null,
    signature: probe.signature ?? null,
    loadMs: probe.loadMs,
    resumeMs,
    lateMs,
    maxLateMs,
    lateDropWouldApply,
    lateDropBypassed,
    attempted: events.some((e) => e.phase === 'enter' || e.phase === 'async_schedule'),
    started,
    skipped: skipped && !started,
    skipReason: started ? null : skipReason,
    events,
    note: opts.bypassLate
      ? 'Normal playCue path with late-drop bypassed for this tap only.'
      : opts.preloadFirst
        ? 'Preloaded buffer, then normal playCue path.'
        : 'Normal production playCue path (unchanged gains / bus / late-drop).',
  };
}

/**
 * Play the same decoded cue at the same effective gain either straight to destination
 * or through the shared sfxBus/compressor. Sequential only — never overlaps A/B or wheel.
 */
export async function audioDiagPlayGraph(
  cue: 'nav_tick' | 'confirm',
  route: 'direct' | 'bus',
): Promise<AudioDiagReport> {
  if (!AUDIO_DIAG_ENABLED) return diagDisabledReport(cue, route);

  if (diagGraphBusy) {
    return {
      ...diagDisabledReport(cue, route),
      skipped: true,
      skipReason: 'diag_graph_busy',
      note: 'Wait for the previous direct/bus tap to finish (no overlapping A/B).',
      buildId: AUDIO_DIAG_BUILD_ID,
    };
  }

  const settings = getAudioSettings();
  const path: AudioDiagPath = route;
  const maxLateMs = SOUND_CUES[cue].maxLateMs;
  const gainDb = PALETTE_TRIM_DB - PALETTE_FILE_OFFSET_DB + SOUND_CUES[cue].gainDb;
  const linear = Math.pow(10, gainDb / 20) * masterScale();
  const contextStateBefore = getCtx()?.state ?? 'none';
  const bufferCachedBefore = cueBuffers.has(cue);
  const probe = await probeCueAsset(cue);

  if (masterScale() <= 0) {
    return {
      buildId: AUDIO_DIAG_BUILD_ID,
      cue,
      path,
      url: probe.url,
      sfxMuted: settings.sfxMuted,
      sfxVolume: settings.sfxVolume,
      masterScale: masterScale(),
      cueGainDb: gainDb,
      cueGainLinear: linear,
      contextStateBefore,
      contextStateAfter: getCtx()?.state ?? 'none',
      bufferCachedBefore,
      fetchStatus: probe.fetchStatus,
      fetchBytes: probe.fetchBytes,
      fetchOk: probe.fetchOk,
      decodeOk: probe.decodeOk,
      decodeError: probe.decodeError,
      loadMethod: probe.loadMethod ?? null,
      signature: probe.signature ?? null,
      loadMs: probe.loadMs,
      resumeMs: null,
      lateMs: null,
      maxLateMs,
      lateDropWouldApply: false,
      lateDropBypassed: false,
      attempted: false,
      started: false,
      skipped: true,
      skipReason: 'master_silent_or_muted',
      events: [],
      note: 'Muted or volume 0 — diagnostic does not override saved settings.',
    };
  }

  unlockGameAudio();
  const audio = getCtx();
  if (!audio) {
    return {
      ...diagDisabledReport(cue, path),
      skipReason: 'no_audio_context',
      fetchStatus: probe.fetchStatus,
      fetchBytes: probe.fetchBytes,
      fetchOk: probe.fetchOk,
      note: 'No AudioContext.',
    };
  }

  const resumeStarted = performance.now();
  if (audio.state !== 'running') {
    try {
      await audio.resume();
    } catch {
      /* reported below */
    }
  }
  const resumeMs = performance.now() - resumeStarted;

  const loadStarted = performance.now();
  const buf = (await ensureCueBuffer(cue)) ?? null;
  const loadMs = performance.now() - loadStarted;

  if (!buf || audio.state !== 'running') {
    return {
      buildId: AUDIO_DIAG_BUILD_ID,
      cue,
      path,
      url: probe.url,
      sfxMuted: settings.sfxMuted,
      sfxVolume: settings.sfxVolume,
      masterScale: masterScale(),
      cueGainDb: gainDb,
      cueGainLinear: linear,
      contextStateBefore,
      contextStateAfter: audio.state,
      bufferCachedBefore,
      fetchStatus: probe.fetchStatus,
      fetchBytes: probe.fetchBytes,
      fetchOk: probe.fetchOk,
      decodeOk: Boolean(buf),
      decodeError: buf ? null : probe.decodeError ?? 'ensureCueBuffer_failed',
      loadMethod: probe.loadMethod ?? null,
      signature: probe.signature ?? null,
      loadMs,
      resumeMs,
      lateMs: null,
      maxLateMs,
      lateDropWouldApply: false,
      lateDropBypassed: false,
      attempted: true,
      started: false,
      skipped: true,
      skipReason: !buf ? 'decode_failed_or_missing' : 'context_not_running_after_resume',
      events: [],
      note: `Graph ${route}: could not start.`,
    };
  }

  // Stop any prior diagnostic graph voice (no overlap).
  try {
    diagGraphStop?.(20);
  } catch {
    /* ignore */
  }
  diagGraphStop = null;

  diagGraphBusy = true;
  const gain = audio.createGain();
  gain.gain.value = linear;
  if (route === 'bus') {
    gain.connect(getSfxBus(audio));
  } else {
    gain.connect(gameAudioOutput(audio));
  }
  const src = audio.createBufferSource();
  src.buffer = buf;
  src.connect(gain);

  let stopped = false;
  const stop = (fadeMs = 30) => {
    if (stopped) return;
    stopped = true;
    const t = audio.currentTime;
    try {
      gain.gain.cancelScheduledValues(t);
      gain.gain.setValueAtTime(gain.gain.value, t);
      gain.gain.linearRampToValueAtTime(0, t + fadeMs / 1000);
      src.stop(t + fadeMs / 1000 + 0.01);
    } catch {
      /* ignore */
    }
  };
  diagGraphStop = stop;
  src.onended = () => {
    stop(0);
    diagGraphBusy = false;
    if (diagGraphStop === stop) diagGraphStop = null;
    try {
      src.disconnect();
      gain.disconnect();
    } catch {
      /* ignore */
    }
  };

  try {
    src.start(0);
  } catch {
    diagGraphBusy = false;
    diagGraphStop = null;
    return {
      buildId: AUDIO_DIAG_BUILD_ID,
      cue,
      path,
      url: probe.url,
      sfxMuted: settings.sfxMuted,
      sfxVolume: settings.sfxVolume,
      masterScale: masterScale(),
      cueGainDb: gainDb,
      cueGainLinear: linear,
      contextStateBefore,
      contextStateAfter: audio.state,
      bufferCachedBefore,
      fetchStatus: probe.fetchStatus,
      fetchBytes: probe.fetchBytes,
      fetchOk: probe.fetchOk,
      decodeOk: true,
      decodeError: null,
      loadMethod: probe.loadMethod ?? null,
      signature: probe.signature ?? null,
      loadMs,
      resumeMs,
      lateMs: null,
      maxLateMs,
      lateDropWouldApply: false,
      lateDropBypassed: false,
      attempted: true,
      started: false,
      skipped: true,
      skipReason: 'start_failed',
      events: [],
      note: `Graph ${route}: src.start failed.`,
    };
  }

  // Release busy after the buffer duration so the next A/B tap is sequential.
  window.setTimeout(() => {
    if (diagGraphStop === stop) {
      stop(20);
      diagGraphBusy = false;
      diagGraphStop = null;
    }
  }, Math.min(2500, Math.max(200, buf.duration * 1000 + 80)));

  return {
    buildId: AUDIO_DIAG_BUILD_ID,
    cue,
    path,
    url: probe.url,
    sfxMuted: settings.sfxMuted,
    sfxVolume: settings.sfxVolume,
    masterScale: masterScale(),
    cueGainDb: gainDb,
    cueGainLinear: linear,
    contextStateBefore,
    contextStateAfter: audio.state,
    bufferCachedBefore,
    fetchStatus: probe.fetchStatus,
    fetchBytes: probe.fetchBytes,
    fetchOk: probe.fetchOk,
    decodeOk: true,
    decodeError: null,
    loadMethod: probe.loadMethod ?? null,
    signature: probe.signature ?? null,
    loadMs,
    resumeMs,
    lateMs: null,
    maxLateMs,
    lateDropWouldApply: false,
    lateDropBypassed: false,
    attempted: true,
    started: true,
    skipped: false,
    skipReason: null,
    events: [],
    note:
      route === 'direct'
        ? 'Same decoded buffer + same gain → destination (bypasses sfxBus/compressor).'
        : 'Same decoded buffer + same gain → sfxBus → DynamicsCompressor → destination.',
  };
}
