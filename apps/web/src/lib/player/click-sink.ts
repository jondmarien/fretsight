import type { AudioOutput } from "./audio-output.ts";
import type { ClickSink } from "./metronome.ts";

const CLICK_S = 0.045;

/** Short woodblock-like clicks. */
export function createClickSink(output: AudioOutput): ClickSink {
  const pending = new Set<OscillatorNode>();

  return {
    now: () => output.context().currentTime,
    click(at, accent) {
      const ctx = output.context();
      const start = Math.max(at, ctx.currentTime);
      const tone = ctx.createOscillator();
      const level = ctx.createGain();
      tone.type = "triangle";
      tone.frequency.setValueAtTime(accent ? 1760 : 1175, start);
      tone.frequency.exponentialRampToValueAtTime(accent ? 1175 : 880, start + CLICK_S);
      level.gain.setValueAtTime(0, start);
      level.gain.linearRampToValueAtTime(accent ? 0.7 : 0.42, start + 0.001);
      level.gain.exponentialRampToValueAtTime(0.0001, start + CLICK_S);
      tone.connect(level).connect(output.destination());
      tone.onended = () => {
        pending.delete(tone);
        level.disconnect();
      };
      pending.add(tone);
      tone.start(start);
      tone.stop(start + CLICK_S);
    },
    cancel() {
      for (const tone of pending) {
        tone.onended = null;
        tone.disconnect();
      }
      pending.clear();
    },
  };
}
