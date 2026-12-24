/** A plucked string, ready to be played at the given speed to be exactly in tune. */
export interface Pluck {
  samples: Float32Array<ArrayBuffer>;
  /** The string is a whole number of samples long, so it comes out slightly off. This corrects it. */
  playbackRate: number;
}

const SECONDS = 2.2;
const DAMPING = 0.9965;

export const frequencyOf = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

/**
 * Karplus and Strong's plucked string: a burst of noise runs around a loop as long as one vibration
 * and loses its edge on every lap, like a real string. Nothing to download, nothing to license.
 */
export function pluckString(midi: number, sampleRate: number): Pluck {
  const frequency = frequencyOf(midi);
  // Averaging two neighbours delays the sound by half a sample.
  const length = Math.max(2, Math.round(sampleRate / frequency - 0.5));
  const samples = new Float32Array(Math.ceil(sampleRate * SECONDS));
  const random = noise(midi);
  let previous = 0;
  for (let i = 0; i < length; i++) {
    // Softened, because a finger is rounder than a click.
    previous = samples[i] = 0.55 * random() + 0.45 * previous;
  }
  const mean = samples.subarray(0, length).reduce((sum, value) => sum + value, 0) / length;
  for (let i = 0; i < length; i++) samples[i]! -= mean;
  for (let i = length; i < samples.length; i++) {
    const a = samples[i - length] ?? 0;
    const b = samples[i - length - 1] ?? samples[length - 1] ?? 0;
    samples[i] = DAMPING * 0.5 * (a + b);
  }
  return { samples, playbackRate: (frequency * (length + 0.5)) / sampleRate };
}

/** The same noise every time, so that a note always sounds like itself. From -1 to 1. */
function noise(seed: number): () => number {
  let state = (seed + 1) * 7919;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return (state / 2_147_483_647) * 2 - 1;
  };
}
