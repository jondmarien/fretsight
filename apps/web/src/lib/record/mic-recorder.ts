import { createStore, type ReadableStore } from "../store.ts";
import { levelOf, pickRecordingType } from "./level.ts";
import { type MicProblem, openMicrophone, problemFrom } from "./microphone.ts";

export type MicState =
  | { status: "idle" }
  | { status: "asking" }
  | { status: "recording"; startedAt: number }
  | { status: "done"; blob: Blob; url: string; durationMs: number }
  | { status: "problem"; problem: MicProblem };

interface Holder {
  mic: MicState;
}

/** One take at a time. */
export class MicRecorder {
  readonly #store = createStore<Holder>({ mic: { status: "idle" } });
  readonly #maxMs: number;
  #stream: MediaStream | null = null;
  #recorder: MediaRecorder | null = null;
  #context: AudioContext | null = null;
  #analyser: AnalyserNode | null = null;
  #samples = new Float32Array(2048);
  #limit: ReturnType<typeof setTimeout> | undefined;
  #disposed = false;

  constructor(maxMs: number) {
    this.#maxMs = maxMs;
  }

  get state(): ReadableStore<Holder> {
    return this.#store;
  }

  /** 0 to 1, for a meter. Read it once per frame. */
  get level(): number {
    if (!this.#analyser) return 0;
    this.#analyser.getFloatTimeDomainData(this.#samples);
    return levelOf(this.#samples);
  }

  async start(): Promise<void> {
    const { status } = this.#store.get().mic;
    if (status === "asking" || status === "recording") return;
    this.#forgetTake();
    if (typeof MediaRecorder === "undefined")
      return this.#set({ status: "problem", problem: "unsupported" });

    this.#set({ status: "asking" });
    try {
      const stream = await openMicrophone();
      this.#stream = stream;
      if (this.#disposed) return this.#release();
      this.#record(stream);
    } catch (error) {
      this.#release();
      this.#set({ status: "problem", problem: problemFrom(error) });
    }
  }

  stop(): void {
    if (this.#recorder?.state === "recording") this.#recorder.stop();
  }

  /** Throws the take away. */
  reset(): void {
    this.#forgetTake();
    this.#set({ status: "idle" });
  }

  dispose(): void {
    this.#disposed = true;
    this.stop();
    this.#release();
    this.#forgetTake();
  }

  #record(stream: MediaStream): void {
    this.#context = new AudioContext();
    this.#analyser = this.#context.createAnalyser();
    this.#analyser.fftSize = this.#samples.length;
    this.#context.createMediaStreamSource(stream).connect(this.#analyser);

    const type = pickRecordingType((candidate) => MediaRecorder.isTypeSupported(candidate));
    const recorder = new MediaRecorder(stream, {
      ...(type ? { mimeType: type } : {}),
      audioBitsPerSecond: 192_000,
    });
    const chunks: Blob[] = [];
    const startedAt = performance.now();
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    });
    recorder.addEventListener("stop", () => {
      const durationMs = performance.now() - startedAt;
      this.#release();
      if (this.#disposed) return;
      const blob = new Blob(chunks, { type: recorder.mimeType || type || "audio/webm" });
      if (blob.size === 0) return this.#set({ status: "problem", problem: "failed" });
      this.#set({ status: "done", blob, url: URL.createObjectURL(blob), durationMs });
    });
    recorder.addEventListener("error", () => {
      this.#release();
      this.#set({ status: "problem", problem: "failed" });
    });
    this.#recorder = recorder;
    recorder.start(1000);
    this.#limit = setTimeout(() => this.stop(), this.#maxMs);
    this.#set({ status: "recording", startedAt });
  }

  #release(): void {
    clearTimeout(this.#limit);
    for (const track of this.#stream?.getTracks() ?? []) track.stop();
    void this.#context?.close();
    this.#stream = null;
    this.#context = null;
    this.#analyser = null;
    this.#recorder = null;
  }

  #forgetTake(): void {
    const { mic } = this.#store.get();
    if (mic.status === "done") URL.revokeObjectURL(mic.url);
  }

  #set(mic: MicState): void {
    if (!this.#disposed) this.#store.patch({ mic });
  }
}
