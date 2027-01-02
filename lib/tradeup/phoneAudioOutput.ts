/**
 * Phone output stays at unity. A previous 1.5× boost plus stacked limiters
 * clipped at high device volume and could sound quieter or crushed at 100%.
 */
export function phoneAudioBoost(): number {
  return 1;
}

const outputs = new WeakMap<BaseAudioContext, GainNode>();

/** Shared destination. Headroom is kept in the cue mix; this path does not boost. */
export function gameAudioOutput(audio: AudioContext): AudioNode {
  const existing = outputs.get(audio);
  if (existing) return existing;
  const gain = audio.createGain();
  gain.gain.value = 1;
  gain.connect(audio.destination);
  outputs.set(audio, gain);
  return gain;
}
