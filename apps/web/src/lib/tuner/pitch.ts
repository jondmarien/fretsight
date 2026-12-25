/** Wide enough for every tuning we offer. A custom one can go further. */
const LOWEST_HZ = 50;
const HIGHEST_HZ = 1000;
/** Room for a string that is far out of tune: five semitones. */
const DETUNED = 2 ** (5 / 12);

export interface PitchRange {
  lowestHz: number;
  highestHz: number;
  /** How many samples to listen to. A power of two, with a few waves of the lowest pitch. */
  samples: number;
}

/** Where the strings of a tuning can be, given as MIDI notes. */
export function rangeFor(strings: readonly number[], sampleRate: number): PitchRange {
  const hz = strings.map((midi) => 440 * 2 ** ((midi - 69) / 12));
  const lowestHz = Math.min(LOWEST_HZ, Math.min(...hz) / DETUNED);
  const highestHz = Math.max(HIGHEST_HZ, Math.max(...hz) * DETUNED);
  return { lowestHz, highestHz, samples: 2 ** Math.ceil(Math.log2((3 * sampleRate) / lowestHz)) };
}
/** How far from a perfect repeat a sound may be and still count as a note. From the YIN paper. */
const THRESHOLD = 0.15;

/**
 * The pitch of one string in Hz, or null when there is no clear note. This is YIN (de Cheveigné and
 * Kawahara, 2002): find the shortest shift after which the sound repeats itself.
 *
 * Measured on 488 single notes of real guitar recordings (GuitarSet): half within 4 cents of the
 * published pitch and 90% within 11, as good as the `pitchy` library.
 */
export function pitchOf(
  samples: Float32Array,
  sampleRate: number,
  { lowestHz, highestHz }: Pick<PitchRange, "lowestHz" | "highestHz">,
): number | null {
  const longest = Math.ceil(sampleRate / lowestHz);
  const count = samples.length - longest;
  const at = (i: number): number => samples[i] as number;
  const differences = new Float32Array(longest + 1).fill(1);
  let sum = 0;
  for (let shift = 1; shift <= longest; shift++) {
    let difference = 0;
    for (let i = 0; i < count; i++) difference += (at(i) - at(i + shift)) ** 2;
    sum += difference;
    // Compared with the average so far, or the shortest shifts would always win.
    if (sum > 0) differences[shift] = (difference * shift) / sum;
  }

  const of = (shift: number): number => differences[shift] as number;
  let shift = Math.floor(sampleRate / highestHz);
  while (shift < longest && of(shift) >= THRESHOLD) shift++;
  if (shift >= longest) return null;
  while (shift + 1 < longest && of(shift + 1) < of(shift)) shift++;
  // The true repeat lies between two samples: take the bottom of a parabola through three of them.
  const [before, here, after] = [of(shift - 1), of(shift), of(shift + 1)];
  const bend = before - 2 * here + after;
  return sampleRate / (shift + (bend > 0 ? (before - after) / (2 * bend) : 0));
}
