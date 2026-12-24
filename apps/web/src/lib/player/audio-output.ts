/** One audio device for every sound we make ourselves. Browsers allow only a few to be open. */
export interface AudioOutput {
  /** Opened on first use, which has to be inside a click or key press. */
  context(): AudioContext;
  resume(): Promise<void>;
  close(): void;
}

export function createAudioOutput(): AudioOutput {
  let context: AudioContext | null = null;
  const open = (): AudioContext => (context ??= new AudioContext({ latencyHint: "interactive" }));
  return {
    context: open,
    async resume() {
      if (open().state !== "running") await open().resume();
    },
    close() {
      void context?.close();
      context = null;
    },
  };
}
