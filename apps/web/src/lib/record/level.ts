/** Below this the room is silent for our purposes. */
const FLOOR_DB = -54;

/** Loudness of a block of samples as 0 to 1, spaced the way ears hear it. */
export function levelOf(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += (samples[i] as number) ** 2;
  const rms = Math.sqrt(sum / samples.length);
  if (rms === 0) return 0;
  const db = 20 * Math.log10(rms);
  return Math.min(1, Math.max(0, (db - FLOOR_DB) / -FLOOR_DB));
}

export type LevelHint = "quiet" | "good" | "loud";

export function hintFor(level: number): LevelHint {
  if (level < 0.35) return "quiet";
  return level > 0.92 ? "loud" : "good";
}

const RECORDING_TYPES = [
  "audio/webm;codecs=opus",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
  "audio/ogg;codecs=opus",
];

/** Safari records MP4, everyone else WebM. The server accepts all of them. */
export const pickRecordingType = (isSupported: (type: string) => boolean): string | null =>
  RECORDING_TYPES.find(isSupported) ?? null;
