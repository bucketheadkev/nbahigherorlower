'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getAudioSettings } from '@/lib/tradeup/audioSettings';
import { CARD_SEAT_MS, FINAL_COUNT_MS, FIRST_CARD_MS, STEP_GAP_MS } from '@/lib/tradeup/evalCurve';
import {
  getMissingSoundCues,
  playAccountSuccessSound,
  playCue,
  playErrorSound,
  playFinalTotalSettleSound,
  playH2HClashSound,
  playH2HCountTick,
  playH2HMatchFoundSound,
  playH2HRowWinSound,
  playH2HTotalLockSound,
  playH2HVersusSound,
  playJerseyTapSound,
  playLevelChargeSound,
  playLevelUpSound,
  playMenuOpenSound,
  playNavTickSound,
  playPerkActivateSound,
  playPerksTraySound,
  playPlayerSelectSound,
  playRerollSound,
  playResultsDefeatSound,
  playResultsVictorySound,
  playCoinDepositSound,
  playRewardAppearSound,
  playRewardClaimSound,
  playSpinPressSound,
  playTriviaCorrectSound,
  playTriviaCountdownSound,
  playTriviaIncorrectSound,
  playTriviaSelectSound,
  playUiBackSound,
  playUiConfirmSound,
  playUiTapSound,
  playReelFinalLockSound,
  playReelLockSound,
  playXpFillTick,
  playXpLevelPing,
  playXpSettle,
  setGameSfxMuted,
  setGameSfxVolume,
  startWheelSpinSound,
  stopWheelSpinSound,
  unlockGameAudio,
  WHEEL_SPIN_DURATION_MS,
  playArenaRollSound,
  playBillionTeamSound,
  playCardSeatSound,
  playFinalCountSound,
  playShortTeamSound,
} from '@/lib/tradeup/gameAudio';
import { FIRST_REEL_MS } from '@/lib/tradeup/spinCurve';
import {
  PALETTE_FILE_OFFSET_DB,
  PALETTE_TRIM_DB,
  SOUND_CUE_IDS,
  SOUND_CUES,
  soundCueUrl,
  WHEEL_SPIN_SOUND_PATH,
  type SoundCue,
  type SoundGroup,
} from '@/lib/tradeup/soundPalette';

/** Runtime wheel gain at master 1 (mirrors WHEEL_SPIN_VOLUME in gameAudio). */
const WHEEL_RUNTIME_DB = 20 * Math.log10(0.42 * 0.55);

type Step = [atMs: number, fn: () => void];

const SEQUENCES: { id: string; label: string; steps: Step[] }[] = [
  {
    id: 'menus',
    label: 'Menus — nav ×3, open, row tap, close, PLAY',
    steps: [
      [0, playNavTickSound],
      [380, playNavTickSound],
      [760, playNavTickSound],
      [1300, playMenuOpenSound],
      [1900, playUiTapSound],
      [2500, playUiBackSound],
      [3200, playUiConfirmSound],
    ],
  },
  {
    id: 'draft',
    label: 'Classic draft — SPIN + wheel, select, jersey, reroll',
    steps: [
      [0, () => { playSpinPressSound(); startWheelSpinSound(WHEEL_SPIN_DURATION_MS); }],
      [FIRST_REEL_MS, playReelLockSound],
      [WHEEL_SPIN_DURATION_MS, playReelFinalLockSound],
      [WHEEL_SPIN_DURATION_MS + 900, playPlayerSelectSound],
      [WHEEL_SPIN_DURATION_MS + 1500, playJerseyTapSound],
      [WHEEL_SPIN_DURATION_MS + 2300, () => { playRerollSound(); startWheelSpinSound(WHEEL_SPIN_DURATION_MS); }],
      [2 * WHEEL_SPIN_DURATION_MS + 2300, playReelFinalLockSound],
    ],
  },
  {
    id: 'lineup',
    label: 'Five picks — select, place ×5, then pick a jersey up and move it',
    steps: [
      ...Array.from({ length: 5 }, (_, i): Step[] => [[i * 1500, playPlayerSelectSound], [i * 1500 + 600, playJerseyTapSound]]).flat(),
      [8200, playJerseyTapSound],
      [8900, playJerseyTapSound],
    ],
  },
  {
    id: 'perks',
    label: 'Perks — tray open, activate, tray close',
    steps: [
      [0, () => playPerksTraySound(true)],
      [700, playPerkActivateSound],
      [1700, () => playPerksTraySound(false)],
    ],
  },
  {
    id: 'eval-win',
    label: 'Evaluation → $1B win',
    steps: [
      [0, playArenaRollSound],
      ...[0, 1, 2, 3].map((i): [number, () => void] => [FIRST_CARD_MS + i * STEP_GAP_MS, () => playCardSeatSound(i)]),
      [FIRST_CARD_MS + 4 * STEP_GAP_MS, playFinalCountSound],
      [FIRST_CARD_MS + 4 * STEP_GAP_MS + CARD_SEAT_MS + FINAL_COUNT_MS, () => playBillionTeamSound()],
    ],
  },
  {
    id: 'eval-loss',
    label: 'Evaluation → short of $1B',
    steps: [
      [0, () => playCardSeatSound(3)],
      [STEP_GAP_MS, playFinalCountSound],
      [STEP_GAP_MS + CARD_SEAT_MS + FINAL_COUNT_MS, playShortTeamSound],
    ],
  },
  {
    id: 'coins',
    label: 'Coins landing in the coin balance',
    steps: [[0, playCoinDepositSound]],
  },
  {
    id: 'rewards',
    label: 'Rewards + XP + level up',
    steps: [
      [0, playRewardAppearSound],
      [700, () => playRewardClaimSound('coins')],
      [1400, () => playXpFillTick(0)],
      [1480, () => playXpFillTick(1)],
      [1560, () => playXpFillTick(2)],
      [1640, () => playXpFillTick(3)],
      [1720, playXpLevelPing],
      [2100, playLevelChargeSound],
      [3220, () => playLevelUpSound(false)],
      [4600, playXpSettle],
      [5400, () => playLevelUpSound(true)],
      [6900, () => playRewardClaimSound('icon')],
    ],
  },
  {
    id: 'trivia',
    label: 'Trivia — countdown, select, correct, incorrect',
    steps: [
      [0, playTriviaCountdownSound],
      [1000, playTriviaCountdownSound],
      [2000, playTriviaSelectSound],
      [2350, playTriviaCorrectSound],
      [3400, playTriviaSelectSound],
      [3750, playTriviaIncorrectSound],
    ],
  },
  {
    id: 'h2h',
    label: '1v1 — match found, versus, row win/loss, count, total',
    steps: [
      [0, playH2HMatchFoundSound],
      [1100, playH2HVersusSound],
      [2400, playH2HClashSound],
      [2900, () => playH2HRowWinSound(true)],
      [3700, () => playH2HRowWinSound(false)],
      [4400, () => playH2HCountTick(0)],
      [4600, () => playH2HCountTick(1)],
      [4800, () => playH2HCountTick(2)],
      [5300, () => playH2HTotalLockSound(true)],
      [6300, playResultsVictorySound],
    ],
  },
  {
    id: 'account',
    label: 'Account — success, gentle error',
    steps: [
      [0, playAccountSuccessSound],
      [1100, playErrorSound],
    ],
  },
  {
    id: 'rapid',
    label: 'Rapid taps — nav ×10 @ 45 ms, jersey ×6 @ 70 ms (dedupe / choke)',
    steps: [
      ...Array.from({ length: 10 }, (_, i): Step => [i * 45, playNavTickSound]),
      ...Array.from({ length: 6 }, (_, i): Step => [900 + i * 70, playJerseyTapSound]),
    ],
  },
];

const GROUP_ORDER: SoundGroup[] = ['ui', 'draft', 'tick', 'coins', 'event', 'celebration'];

type Measure = { lufs: number; peakDb: number; durationMs: number; runtimeLufs: number };

function cueRuntimeDb(cue: SoundCue): number {
  return PALETTE_TRIM_DB - PALETTE_FILE_OFFSET_DB + SOUND_CUES[cue].gainDb;
}

/** BS.1770 K-weighted max momentary loudness (400 ms window, 100 ms hop) + sample peak. */
async function measureUrl(url: string): Promise<{ lufs: number; peakDb: number; durationMs: number }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status}`);
  const raw = await res.arrayBuffer();
  const probe = new OfflineAudioContext(1, 1, 48000);
  const decoded = await probe.decodeAudioData(raw);
  const sr = decoded.sampleRate;
  const win = Math.round(sr * 0.4);
  const len = Math.max(decoded.length, win);
  const off = new OfflineAudioContext(1, len, sr);
  const src = off.createBufferSource();
  src.buffer = decoded;
  const hp = off.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 38;
  hp.Q.value = 0.5;
  const shelf = off.createBiquadFilter();
  shelf.type = 'highshelf';
  shelf.frequency.value = 1681;
  shelf.gain.value = 4;
  src.connect(hp).connect(shelf).connect(off.destination);
  src.start();
  const rendered = (await off.startRendering()).getChannelData(0);

  let peak = 0;
  for (let c = 0; c < decoded.numberOfChannels; c += 1) {
    const ch = decoded.getChannelData(c);
    for (let i = 0; i < ch.length; i += 1) peak = Math.max(peak, Math.abs(ch[i]!));
  }
  const hop = Math.round(sr * 0.1);
  let best = 0;
  for (let start = 0; start + win <= rendered.length; start += hop) {
    let sum = 0;
    for (let i = start; i < start + win; i += 1) sum += rendered[i]! * rendered[i]!;
    best = Math.max(best, sum / win);
  }
  return {
    lufs: best > 0 ? -0.691 + 10 * Math.log10(best) : -Infinity,
    peakDb: peak > 0 ? 20 * Math.log10(peak) : -Infinity,
    durationMs: Math.round((decoded.length / sr) * 1000),
  };
}

const fmt = (n: number, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : '—');

export function SoundAudition() {
  const [volume, setVolume] = useState(0.55);
  const [muted, setMuted] = useState(false);
  const [wheelOn, setWheelOn] = useState(false);
  const [missing, setMissing] = useState<SoundCue[]>([]);
  const [measures, setMeasures] = useState<Partial<Record<SoundCue | 'wheel', Measure>>>({});
  const [measuring, setMeasuring] = useState(false);
  const [running, setRunning] = useState<string | null>(null);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    document.documentElement.classList.remove('oneb-booting');
    const s = getAudioSettings();
    setVolume(s.sfxVolume);
    setMuted(s.sfxMuted);
    const id = window.setInterval(() => setMissing(getMissingSoundCues()), 1000);
    return () => {
      window.clearInterval(id);
      timers.current.forEach((t) => window.clearTimeout(t));
      stopWheelSpinSound();
    };
  }, []);

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  const runSequence = useCallback((id: string, steps: Step[]) => {
    unlockGameAudio();
    clearTimers();
    setRunning(id);
    const end = Math.max(...steps.map(([at]) => at)) + 1200;
    for (const [at, fn] of steps) timers.current.push(window.setTimeout(fn, at));
    timers.current.push(window.setTimeout(() => setRunning(null), end));
  }, []);

  const toggleWheel = () => {
    unlockGameAudio();
    if (wheelOn) {
      clearTimers();
      stopWheelSpinSound();
      setWheelOn(false);
      return;
    }
    setWheelOn(true);
    const loop = () => {
      startWheelSpinSound(WHEEL_SPIN_DURATION_MS);
      timers.current.push(window.setTimeout(loop, WHEEL_SPIN_DURATION_MS + 250));
    };
    loop();
  };

  const measureAll = async () => {
    setMeasuring(true);
    const out: Partial<Record<SoundCue | 'wheel', Measure>> = {};
    try {
      const w = await measureUrl(WHEEL_SPIN_SOUND_PATH);
      out.wheel = { ...w, runtimeLufs: w.lufs + WHEEL_RUNTIME_DB };
    } catch {
      /* reported as missing */
    }
    for (const cue of SOUND_CUE_IDS) {
      try {
        const m = await measureUrl(soundCueUrl(cue));
        out[cue] = { ...m, runtimeLufs: m.lufs + cueRuntimeDb(cue) };
      } catch {
        /* reported as missing */
      }
      setMeasures({ ...out });
    }
    setMeasuring(false);
    (window as unknown as { __soundMeasures?: unknown }).__soundMeasures = out;
  };

  const wheelLufs = measures.wheel?.runtimeLufs ?? NaN;

  return (
    <div className="sa">
      <style>{CSS}</style>
      <header className="sa__head">
        <h1>Sound audition <span>dev only</span></h1>
        <p>
          Plays through the game&apos;s own engine at the saved SFX setting (mute, volume, cooldowns, choke
          groups, limiter). Changing the slider here changes the saved game setting.
        </p>
        <div className="sa__controls">
          <label>
            SFX volume {Math.round(volume * 100)}%
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={volume}
              onChange={(e) => {
                const v = Number(e.target.value);
                setVolume(v);
                setGameSfxVolume(v);
              }}
            />
          </label>
          <label className="sa__check">
            <input
              type="checkbox"
              checked={muted}
              onChange={(e) => {
                setMuted(e.target.checked);
                setGameSfxMuted(e.target.checked);
              }}
            />
            Mute SFX
          </label>
          <button type="button" className={wheelOn ? 'is-on' : ''} onClick={toggleWheel}>
            {wheelOn ? 'Stop wheel loop' : 'Loop the spin'}
          </button>
        </div>
        {missing.length ? (
          <p className="sa__warn">Missing / undecodable: {missing.join(', ')}</p>
        ) : null}
      </header>

      <section>
        <h2>Sequences</h2>
        <div className="sa__grid">
          {SEQUENCES.map((s) => (
            <button
              key={s.id}
              type="button"
              className={running === s.id ? 'is-on' : ''}
              onClick={() => runSequence(s.id, s.steps)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </section>

      <section>
        <h2>
          Every cue{' '}
          <button type="button" className="sa__small" disabled={measuring} onClick={() => void measureAll()}>
            {measuring ? 'Measuring…' : 'Measure loudness + peaks'}
          </button>
        </h2>
        {measures.wheel ? (
          <p className="sa__note">
            Wheel loop at runtime: {fmt(wheelLufs)} LUFS-M (max momentary, master 100%). Δ column = cue minus
            wheel. K-weighted momentary loudness — an estimate of perceived level, not a substitute for
            listening on the iPhone.
          </p>
        ) : null}
        {GROUP_ORDER.map((group) => (
          <div key={group} className="sa__group">
            <h3>{group}</h3>
            <table>
              <tbody>
                {SOUND_CUE_IDS.filter((c) => SOUND_CUES[c].group === group).map((cue) => {
                  const m = measures[cue];
                  return (
                    <tr key={cue}>
                      <td>
                        <button
                          type="button"
                          onClick={() => {
                            unlockGameAudio();
                            playCue(cue, { force: true });
                          }}
                        >
                          ▶
                        </button>
                      </td>
                      <td>
                        <strong>{SOUND_CUES[cue].label}</strong>
                        <code>{cue}</code>
                      </td>
                      <td>{m ? `${m.durationMs} ms` : ''}</td>
                      <td>{m ? `${fmt(m.runtimeLufs)} LUFS` : ''}</td>
                      <td>{m && Number.isFinite(wheelLufs) ? `Δ ${fmt(m.runtimeLufs - wheelLufs)}` : ''}</td>
                      <td>{m ? `file peak ${fmt(m.peakDb)} dBFS` : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </section>
    </div>
  );
}

const CSS = `
.sa{position:fixed;inset:0;z-index:20000;overflow:auto;background:#010814;color:#e8eefb;
  font:14px/1.4 Avenir Next,Avenir,system-ui,sans-serif;padding:20px 16px 80px}
.sa h1{font-size:22px;margin:0 0 6px}.sa h1 span{font-size:11px;color:#ff8a3d;letter-spacing:.08em;text-transform:uppercase;margin-left:8px}
.sa h2{font-size:16px;margin:22px 0 10px;display:flex;gap:12px;align-items:center}
.sa h3{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#7f93b8;margin:16px 0 6px}
.sa p{margin:0 0 10px;color:#a9b7d3;max-width:760px}
.sa button{background:#0e1d3a;color:#e8eefb;border:1px solid #233a66;border-radius:10px;padding:10px 12px;cursor:pointer;text-align:left}
.sa button:hover{border-color:#3d64a8}.sa button.is-on{border-color:#ff8a3d;color:#ffb47f}
.sa__small{padding:6px 10px!important;font-size:12px}
.sa__controls{display:flex;flex-wrap:wrap;gap:14px;align-items:center;margin-top:10px}
.sa__controls label{display:flex;gap:8px;align-items:center}
.sa__warn{color:#ff8d8d!important}.sa__note{font-size:12px}
.sa__grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:8px}
.sa table{border-collapse:collapse;width:100%;max-width:980px}
.sa td{padding:4px 8px;border-bottom:1px solid #12223f;vertical-align:middle;font-variant-numeric:tabular-nums;white-space:nowrap}
.sa td:nth-child(2){white-space:normal}.sa td button{padding:6px 12px}
.sa code{display:block;font-size:11px;color:#6f83a8}
`;
