import type { ClickSink } from "./metronome.ts";

const CLICK_S = 0.045;

/** Short woodblock-like clicks. The context is created on first use, inside a user gesture. */
export function createClickSink(): ClickSink & { close(): void } {
  let context: AudioContext | null = null;
  const pending = new Set<OscillatorNode>();
  const audio = (): AudioContext => (context ??= new AudioContext({ latencyHint: "interactive" }));

  return {
    now: () => audio().currentTime,
    async resume() {
      if (audio().state !== "running") await audio().resume();
    },
    click(at, accent) {
      const ctx = audio();
      const start = Math.max(at, ctx.currentTime);
      const tone = ctx.createOscillator();
      const level = ctx.createGain();
      tone.type = "triangle";
      tone.frequency.setValueAtTime(accent ? 1760 : 1175, start);
      tone.frequency.exponentialRampToValueAtTime(accent ? 1175 : 880, start + CLICK_S);
      level.gain.setValueAtTime(0, start);
      level.gain.linearRampToValueAtTime(accent ? 0.7 : 0.42, start + 0.001);
      level.gain.exponentialRampToValueAtTime(0.0001, start + CLICK_S);
      tone.connect(level).connect(ctx.destination);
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
    close() {
      void context?.close();
      context = null;
    },
  };
}
