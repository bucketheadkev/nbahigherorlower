import { isNativeApp } from '@/lib/platform/isNativeApp';

/** Uniform output boost for the native app and phone browsers. */
export function phoneAudioBoost(): number {
  if (typeof window === 'undefined') return 1;
  if (isNativeApp()) return 1.5;
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod|Android/i.test(ua)) return 1.5;
  if (navigator.maxTouchPoints > 1 && /Macintosh/i.test(ua)) return 1.5;
  return 1;
}

const outputs = new WeakMap<BaseAudioContext, GainNode>();

/** Final output shared by every audible sound in an audio context. Phone boost is limited so stacked peaks cannot clip. */
export function gameAudioOutput(audio: AudioContext): AudioNode {
  const boost = phoneAudioBoost();
  if (boost === 1) return audio.destination;
  const existing = outputs.get(audio);
  if (existing) return existing;
  const gain = audio.createGain();
  gain.gain.value = boost;
  const limiter = audio.createDynamicsCompressor();
  limiter.threshold.value = -1.2;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.08;
  gain.connect(limiter);
  limiter.connect(audio.destination);
  outputs.set(audio, gain);
  return gain;
}
