import type { AudioOutput } from "./audio-output.ts";
import { type Pluck, pluckString } from "./pluck.ts";
import type { StringSink } from "./tab-sound.ts";

/** Quiet enough for six strings at once on top of a recording. */
const LEVEL = 0.34;
const RELEASE_S = 0.07;

/** A simple guitar for hearing a tab. */
export function createStringSink(output: AudioOutput): StringSink {
  const tones = new Map<number, { buffer: AudioBuffer; playbackRate: number }>();
  const pending = new Set<{ source: AudioBufferSourceNode; level: GainNode; at: number }>();

  const toneOf = (context: AudioContext, midi: number) => {
    const known = tones.get(midi);
    if (known) return known;
    const { samples, playbackRate }: Pluck = pluckString(midi, context.sampleRate);
    const buffer = context.createBuffer(1, samples.length, context.sampleRate);
    buffer.copyToChannel(samples, 0);
    const tone = { buffer, playbackRate };
    tones.set(midi, tone);
    return tone;
  };

  return {
    now: () => output.context().currentTime,
    pluck(at, midi, seconds) {
      const context = output.context();
      const { buffer, playbackRate } = toneOf(context, midi);
      const start = Math.max(at, context.currentTime);
      const end = start + Math.min(seconds, buffer.duration);
      const source = context.createBufferSource();
      const level = context.createGain();
      source.buffer = buffer;
      source.playbackRate.value = playbackRate;
      level.gain.setValueAtTime(LEVEL, start);
      level.gain.setValueAtTime(LEVEL, end);
      level.gain.linearRampToValueAtTime(0, end + RELEASE_S);
      source.connect(level).connect(output.destination());
      const voice = { source, level, at: start };
      source.onended = () => {
        pending.delete(voice);
        level.disconnect();
      };
      pending.add(voice);
      source.start(start);
      source.stop(end + RELEASE_S);
    },
    cancel() {
      if (pending.size === 0) return;
      const now = output.context().currentTime;
      for (const { source, level, at } of pending) {
        if (at > now) {
          source.onended = null;
          level.disconnect();
          continue;
        }
        // Cutting a sounding string off at once would click.
        level.gain.cancelScheduledValues(now);
        level.gain.setValueAtTime(LEVEL, now);
        level.gain.linearRampToValueAtTime(0, now + RELEASE_S);
        source.stop(now + RELEASE_S);
      }
      pending.clear();
    },
  };
}
