import type { Edit, SongAnalysis } from "@fretsight/schema";
import { applyEdits, EditError } from "@fretsight/score";
import { RequestError } from "../api/errors.ts";
import { createStore, type ReadableStore, type Store } from "../store.ts";
import { inverseOf } from "./inverse.ts";

/** What the server holds: the song at one revision. */
export interface SavedSong {
  song: SongAnalysis;
  revision: number;
}

export type EditProblem =
  /** Someone else changed the song first. `edits` were not saved and can be tried again. */
  | { kind: "conflict"; edits: Edit[] }
  /** The change makes no sense on this song, e.g. two notes on one string. Nothing was sent. */
  | { kind: "rejected"; message: string }
  /** The server could not be reached or refused. The edits are kept and can be sent again. */
  | { kind: "unsaved"; error: unknown };

export interface EditState extends SavedSong {
  saving: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** What `undo` and `redo` would act on, as it was given to `submit`. */
  nextUndo: readonly Edit[] | null;
  nextRedo: readonly Edit[] | null;
  problem: EditProblem | null;
}

export interface EditQueueDeps {
  save(revision: number, edits: Edit[]): Promise<SavedSong>;
  /** Fetches the newest saved song after a conflict. */
  reload(): Promise<SavedSong>;
}

interface HistoryEntry {
  undo: Edit[];
  redo: Edit[];
}

const MAX_BATCH = 100;
/** The server refuses requests over 256 KB. */
const MAX_BATCH_LENGTH = 200 * 1024;
const MAX_HISTORY = 200;

/**
 * Shows edits at once and saves them in order, one request at a time. Whatever is made while a
 * request is running travels together in the next one.
 */
export class EditQueue {
  readonly #deps: EditQueueDeps;
  readonly #store: Store<EditState>;
  #saved: SavedSong;
  #inFlight: Edit[] = [];
  #waiting: Edit[] = [];
  #undo: HistoryEntry[] = [];
  #redo: HistoryEntry[] = [];

  constructor(saved: SavedSong, deps: EditQueueDeps) {
    this.#deps = deps;
    this.#saved = saved;
    this.#store = createStore<EditState>({
      ...saved,
      saving: false,
      canUndo: false,
      canRedo: false,
      nextUndo: null,
      nextRedo: null,
      problem: null,
    });
  }

  get state(): ReadableStore<EditState> {
    return this.#store;
  }

  get hasUnsaved(): boolean {
    return this.#inFlight.length + this.#waiting.length > 0;
  }

  /** Resolves once everything is saved. False when a save failed and someone has to decide. */
  settled(): Promise<boolean> {
    const outcome = (): boolean | null => {
      if (!this.hasUnsaved) return true;
      return this.#store.get().problem?.kind === "unsaved" ? false : null;
    };
    const now = outcome();
    if (now !== null) return Promise.resolve(now);
    return new Promise((resolve) => {
      const stop = this.#store.subscribe(() => {
        const result = outcome();
        if (result === null) return;
        stop();
        resolve(result);
      });
    });
  }

  /** Returns false when the edit is not possible on this song. */
  submit(edits: Edit[]): boolean {
    const undo = this.#inverse(edits);
    if (!undo || !this.#apply(edits)) return false;
    const last = this.#undo.at(-1);
    // A run of sync nudges is one decision, so one undo takes all of it back.
    if (last && isSyncOnly(edits) && isSyncOnly(last.redo)) last.redo = edits;
    else this.#undo.push({ undo, redo: edits });
    if (this.#undo.length > MAX_HISTORY) this.#undo.shift();
    this.#redo = [];
    this.#publish();
    return true;
  }

  undo(): void {
    this.#step(this.#undo, this.#redo, "undo");
  }

  redo(): void {
    this.#step(this.#redo, this.#undo, "redo");
  }

  /** New data from polling or a finished job. Local changes stay on top of it when they fit. */
  receive(saved: SavedSong): void {
    if (saved.revision <= this.#saved.revision) return;
    if (this.hasUnsaved) return; // The save that is under way will find out and report it.
    this.#replaceSaved(saved);
    this.#clearHistory();
    this.#publish();
  }

  /** After a conflict: puts the lost edits on top of the newer song. After a failure: sends again. */
  retry(): void {
    const { problem } = this.#store.get();
    this.#store.patch({ problem: null });
    if (problem?.kind === "conflict") this.submit(problem.edits);
    else void this.#flush();
  }

  /** Accepts the saved version and forgets edits that could not be saved. */
  dismiss(): void {
    const { problem } = this.#store.get();
    if (problem?.kind === "unsaved") {
      this.#waiting = [];
      this.#clearHistory();
      this.#store.patch({ song: this.#saved.song });
    }
    this.#store.patch({ problem: null });
    this.#publish();
  }

  #step(from: HistoryEntry[], to: HistoryEntry[], direction: "undo" | "redo"): void {
    const entry = from.pop();
    if (!entry) return;
    if (this.#apply(entry[direction])) to.push(entry);
    this.#publish();
  }

  #inverse(edits: Edit[]): Edit[] | null {
    try {
      return inverseOf(this.#store.get().song, edits);
    } catch (error) {
      this.#reject(error);
      return null;
    }
  }

  #apply(edits: Edit[]): boolean {
    let song: SongAnalysis;
    try {
      song = applyEdits(this.#store.get().song, edits);
    } catch (error) {
      this.#reject(error);
      return false;
    }
    if (isSyncOnly(edits) && isSyncOnly(this.#waiting.slice(-1))) this.#waiting.pop();
    this.#waiting.push(...edits);
    const { problem } = this.#store.get();
    this.#store.patch({ song, problem: problem?.kind === "unsaved" ? problem : null });
    void this.#flush();
    return true;
  }

  #reject(error: unknown): void {
    if (!(error instanceof EditError)) throw error;
    this.#store.patch({ problem: { kind: "rejected", message: error.message } });
  }

  async #flush(): Promise<void> {
    if (this.#inFlight.length > 0 || this.#waiting.length === 0) return;
    if (this.#store.get().problem?.kind === "unsaved") return;
    this.#inFlight = this.#waiting.splice(0, batchSize(this.#waiting));
    this.#store.patch({ saving: true });
    try {
      const saved = await this.#deps.save(this.#saved.revision, this.#inFlight);
      this.#inFlight = [];
      this.#replaceSaved(saved);
    } catch (error) {
      await this.#onSaveFailed(error);
    }
    this.#store.patch({ saving: false });
    void this.#flush();
  }

  async #onSaveFailed(error: unknown): Promise<void> {
    const lost = [...this.#inFlight, ...this.#waiting];
    if (!(error instanceof RequestError) || error.code !== "conflict") {
      this.#inFlight = [];
      this.#waiting = lost;
      this.#store.patch({ problem: { kind: "unsaved", error } });
      return;
    }
    try {
      const latest = await this.#deps.reload();
      this.#inFlight = [];
      this.#waiting = [];
      this.#clearHistory();
      this.#replaceSaved(latest);
      this.#store.patch({ problem: { kind: "conflict", edits: lost }, ...this.#historyFlags() });
    } catch (reloadError) {
      this.#inFlight = [];
      this.#waiting = lost;
      this.#store.patch({ problem: { kind: "unsaved", error: reloadError } });
    }
  }

  /** Rebuilds what is on screen: the saved song plus everything not saved yet. */
  #replaceSaved(saved: SavedSong): void {
    this.#saved = saved;
    let song: SongAnalysis;
    try {
      song = applyEdits(saved.song, this.#waiting);
    } catch {
      // Only possible when the server changed the song in the same step. The next save reports it.
      song = this.#store.get().song;
    }
    this.#store.patch({ song, revision: saved.revision });
  }

  #clearHistory(): void {
    this.#undo = [];
    this.#redo = [];
  }

  #historyFlags(): Pick<EditState, "canUndo" | "canRedo" | "nextUndo" | "nextRedo"> {
    const nextUndo = this.#undo.at(-1)?.redo ?? null;
    const nextRedo = this.#redo.at(-1)?.redo ?? null;
    return { canUndo: nextUndo !== null, canRedo: nextRedo !== null, nextUndo, nextRedo };
  }

  #publish(): void {
    this.#store.patch(this.#historyFlags());
  }
}

/** How many of these edits fit into one request. At least one, however large. */
function batchSize(edits: Edit[]): number {
  let length = 0;
  const tooMany = edits.findIndex((edit, i) => {
    length += JSON.stringify(edit).length;
    return i >= MAX_BATCH || (i > 0 && length > MAX_BATCH_LENGTH);
  });
  return tooMany === -1 ? edits.length : tooMany;
}

const isSyncOnly = (edits: Edit[]): boolean =>
  edits.length === 1 && edits[0]?.type === "setSyncOffset";
