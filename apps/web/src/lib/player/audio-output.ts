/** One audio device for every sound we make ourselves. Browsers allow only a few to be open. */
export interface AudioOutput {
  /** Opened on first use, which has to be inside a click or key press. */
  context(): AudioContext;
  /** Where every sound goes, so that one volume counts for all of them. */
  destination(): AudioNode;
  setVolume(volume: number): void;
  resume(): Promise<void>;
  close(): void;
}

export function createAudioOutput(): AudioOutput {
  let context: AudioContext | null = null;
  let master: GainNode | null = null;
  let volume = 1;
  const open = (): AudioContext => (context ??= new AudioContext({ latencyHint: "interactive" }));
  return {
    context: open,
    destination() {
      if (!master) {
        master = open().createGain();
        master.gain.value = volume;
        master.connect(open().destination);
      }
      return master;
    },
    setVolume(next) {
      volume = next;
      if (master) master.gain.value = next;
    },
    async resume() {
      if (open().state !== "running") await open().resume();
    },
    close() {
      void context?.close();
      context = null;
      master = null;
    },
  };
}
