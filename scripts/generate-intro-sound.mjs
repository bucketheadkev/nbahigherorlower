/**
 * Launch intro score — original DSP, stereo, no samples and no melody. Low air, weight and a big dark
 * room: the ball rushes in, winds up, and hits Home's floor. Timed by lib/tradeup/introClock.ts.
 *
 * Run: node scripts/generate-intro-sound.mjs
 * Output: public/sounds/palette/splash_signature.wav, splash_handoff.wav
 */
import { INTRO_MARKS, INTRO_THROW, introSpinSpeed, introSpinTurns, introThrowSpin } from '../lib/tradeup/introClock.ts';
import { air, bed, boom, env, hall, master, slap, smooth, stereo, TAU, write } from './sound-engine.mjs';

const s = (ms) => ms / 1000;

/* ---------- the score ---------- */

{
  const M = INTRO_MARKS;
  const b = stereo(4.6);
  const enter = s(M.enter), arrive = s(M.arrive), lock = s(M.logoLock), go = s(M.handoff);
  /* If Home needs a moment longer the bed sinks away under the spinning ball instead of stopping. */
  const out = (t) => 1 - smooth(go - 0.05, go + 1.6, t);

  /* The building before anything moves, opening as the ball winds up. */
  bed(b, {
    t0: 0, dur: 4.6, notes: [[55, 0.3], [82.4, 0.17], [110, 0.09]],
    level: (t) => smooth(0, 0.9, t) * (0.5 + 0.5 * smooth(s(M.windFrom), s(M.windTo), t)) * out(t),
    open: (t) => 120 + 420 * smooth(s(M.windFrom), go, t) ** 1.6,
  });
  /* The ball crosses from the left: a rush of low air that passes and settles in the middle. */
  const pass = arrive - enter;
  air(b, {
    t0: enter - 0.1, dur: pass + 0.7,
    f: (t) => 170 + 900 * Math.exp(-(((t - 0.52) / 0.3) ** 2)),
    level: (t) => 0.62 * Math.exp(-(((t - 0.56) / 0.27) ** 2)),
    pan: (t) => -0.95 + 0.95 * smooth(0.1, 0.95, t), low: 0.5,
  });
  /* The spin: air chopped by the ball itself, two beats a turn, circling the listener. */
  air(b, {
    t0: 0.5, dur: 4,
    f: (t) => 150 + 190 * introSpinSpeed(t + 0.5),
    level: (t) => {
      const at = t + 0.5, v = introSpinSpeed(at) / 6.5;
      const beat = 0.5 + 0.5 * Math.cos(TAU * 2 * introSpinTurns(at));
      return 0.5 * v ** 1.25 * (0.25 + 0.75 * beat ** 2) * smooth(0.5, 1.1, at) * out(at);
    },
    pan: (t) => 0.5 * Math.sin(TAU * introSpinTurns(t + 0.5)), low: 0.45,
  });
  /* Wordmark: a door closing somewhere very large. */
  air(b, { t0: lock - 0.36, dur: 0.37, f: (t) => 240 + 1500 * (t / 0.36) ** 2, level: (t) => 0.3 * smooth(0, 0.35, t) ** 2, low: 0.3 });
  boom(b, { t0: lock, from: 124, to: 49, fall: 0.045, tau: 0.2, a: 0.62 });
  slap(b, { t0: lock, a: 0.42, f: 1100, tau: 0.016 });

  write('splash_signature', master(hall(b, { seconds: 2.4, wet: 0.5 }), { target: -16, fade: 0.8 }));
}

{
  const T = INTRO_THROW;
  const b = stereo(3.4);
  const surge = s(T.surge), hit = s(T.contact);
  const spin = (t) => introThrowSpin(0, introSpinSpeed(9), t);

  /* It comes at you, then it is gone: a breath in, and a fall. */
  air(b, {
    t0: 0, dur: hit + 0.02,
    f: (t) => (t < surge ? 320 + 1500 * (t / surge) ** 1.6 : 1820 * (260 / 1820) ** ((t - surge) / (hit - surge))),
    level: (t) => 0.85 * smooth(0, surge, t) ** 1.4 * (1 - 0.45 * smooth(surge, hit - 0.05, t)) * (1 - smooth(hit - 0.05, hit, t)) * (0.72 + 0.28 * Math.cos(TAU * 2 * spin(t).turns)),
    pan: (t) => 0.35 * Math.sin(TAU * spin(t).turns) * (1 - smooth(surge, hit, t)), low: 0.4,
  });
  bed(b, { t0: 0, dur: hit, notes: [[55, 0.26], [82.4, 0.15]], level: (t) => smooth(0, 0.12, t) * (1 - smooth(hit - 0.09, hit - 0.01, t)), open: (t) => 280 + 500 * smooth(0, hit, t) });

  /* Contact. */
  slap(b, { t0: hit, a: 0.95, f: 2300, tau: 0.013 });
  boom(b, { t0: hit, from: 190, to: 58, fall: 0.028, tau: 0.13, a: 0.85, drive: 3 });
  boom(b, { t0: hit, from: 82, to: 41, fall: 0.09, tau: 0.42, a: 0.7, drive: 1.8, attack: 0.004 });
  air(b, { t0: hit, dur: 1.6, f: (t) => 110 + 700 * Math.exp(-t / 0.12), level: (t) => 0.5 * env(t, 0.004, 0.22), low: 0.8, q: 0.6 });
  /* The ball settling. Same floor, much less of it. */
  [[T.bounce2, 0.26], [T.bounce3, 0.11]].forEach(([ms, a]) => {
    slap(b, { t0: s(ms), a: a * 0.7, f: 900, tau: 0.01 });
    boom(b, { t0: s(ms), from: 150, to: 72, fall: 0.022, tau: 0.055, a, drive: 1.6 });
  });
  /* The arena is there when the hit clears. */
  bed(b, { t0: hit, dur: 2.6, notes: [[55, 0.26], [82.4, 0.16], [110, 0.1], [164.8, 0.035]], level: (t) => env(t, 0.22, 0.62), open: (t) => 520 * Math.exp(-t / 1.1) + 110 });

  write('splash_handoff', master(hall(b, { seconds: 2.6, wet: 0.55 }), { target: -12.5, fade: 0.9 }));
}
