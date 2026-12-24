import type { Edit, SongAnalysis } from "@fretsight/schema";
import { applyEdits } from "@fretsight/score";
import { beforeEach, describe, expect, test } from "bun:test";
import { RequestError } from "../src/lib/api/errors.ts";
import { EditQueue, type SavedSong } from "../src/lib/edit/edit-queue.ts";
import { demoSong } from "./demo-song.ts";
import { settle } from "./fake-media.ts";

/** A server that applies edits for real, one request at a time, when told to answer. */
class FakeServer {
  saved: SavedSong = { song: demoSong(), revision: 4 };
  requests: { revision: number; edits: Edit[] }[] = [];
  #answer: (() => void)[] = [];
  failWith: RequestError | null = null;

  save = async (revision: number, edits: Edit[]): Promise<SavedSong> => {
    this.requests.push({ revision, edits });
    await new Promise<void>((resolve) => this.#answer.push(resolve));
    if (this.failWith) throw this.failWith;
    if (revision !== this.saved.revision) throw new RequestError("conflict", 409, "stale");
    this.saved = { song: applyEdits(this.saved.song, edits), revision: revision + 1 };
    return this.saved;
  };
  reload = async (): Promise<SavedSong> => this.saved;

  async answer(): Promise<void> {
    this.#answer.shift()?.();
    await settle();
  }
  /** Someone else edits the song. */
  changeElsewhere(edit: Edit): void {
    this.saved = {
      song: applyEdits(this.saved.song, [edit]),
      revision: this.saved.revision + 1,
    };
  }
}

let server: FakeServer;
let queue: EditQueue;
const view = () => queue.state.get();
const chord = (song: SongAnalysis, id = "c-1") => song.chords.find((c) => c.id === id);
const setChord = (symbol: string, chordId = "c-1"): Edit => ({ type: "setChord", chordId, symbol });
const nudge = (ms: number): Edit => ({ type: "setSyncOffset", ms });

beforeEach(() => {
  server = new FakeServer();
  queue = new EditQueue(server.saved, server);
});

describe("saving", () => {
  test("shows an edit before the server has answered", async () => {
    expect(queue.submit([setChord("Am")])).toBe(true);
    expect(chord(view().song)?.symbol).toBe("Am");
    expect(view()).toMatchObject({ saving: true, revision: 4 });
    await server.answer();
    expect(view()).toMatchObject({ saving: false, revision: 5, problem: null });
    expect(chord(server.saved.song)?.symbol).toBe("Am");
  });

  test("edits made meanwhile go out together, against the new revision", async () => {
    queue.submit([setChord("Am")]);
    queue.submit([setChord("Em", "c-2")]);
    queue.submit([setChord("G", "c-3")]);
    expect(server.requests).toHaveLength(1);
    await server.answer();
    expect(server.requests[1]?.revision).toBe(5);
    expect(server.requests[1]?.edits).toHaveLength(2);
    expect(chord(view().song, "c-3")?.symbol).toBe("G");
    await server.answer();
    expect(view()).toMatchObject({ saving: false, revision: 6 });
  });

  test("a burst of sync nudges is sent as its final value", async () => {
    for (const ms of [10, 20, 30, 40]) queue.submit([nudge(ms)]);
    await server.answer();
    expect(server.requests[1]?.edits).toEqual([nudge(40)]);
  });
});

describe("undo and redo", () => {
  test("undo puts the old chord back, on screen and on the server", async () => {
    const before = chord(view().song)?.symbol;
    queue.submit([setChord("Am")]);
    await server.answer();
    queue.undo();
    expect(chord(view().song)?.symbol).toBe(before);
    await server.answer();
    expect(chord(server.saved.song)?.symbol).toBe(before);
    expect(view()).toMatchObject({ canUndo: false, canRedo: true });
    queue.redo();
    expect(chord(view().song)?.symbol).toBe("Am");
  });

  test("covers moving, adding and deleting notes", () => {
    const original = view().song.arrangements.find((a) => a.id === "original");
    const beat = original?.bars.flatMap((b) => b.beats).find((b) => b.notes.length === 1);
    const note = beat?.notes[0];
    if (!beat || !note) throw new Error("the fixture has no single note");
    const at = { arrangement: "original", beatId: beat.id } as const;
    const free = note.string === 6 ? 5 : 6;
    const places = () =>
      view()
        .song.arrangements.find((a) => a.id === "original")
        ?.bars.flatMap((b) => b.beats)
        .find((b) => b.id === beat.id)
        ?.notes.map((n) => [n.id, n.string, n.fret])
        .sort();
    const start = places();

    queue.submit([{ ...at, type: "addNote", noteId: "new", string: free, fret: 3 }]);
    queue.submit([
      { type: "setNote", arrangement: "original", noteId: "new", string: free, fret: 5 },
    ]);
    queue.submit([{ type: "deleteNote", arrangement: "original", noteId: note.id }]);
    expect(places()).toEqual([["new", free, 5]]);
    queue.undo();
    queue.undo();
    queue.undo();
    expect(places()).toEqual(start);
  });

  test("a run of nudges is undone in one go", () => {
    for (const ms of [10, 20, 30]) queue.submit([nudge(ms)]);
    queue.undo();
    expect(view().song.syncOffsetMs).toBe(0);
    expect(view().canUndo).toBe(false);
  });
});

describe("when things go wrong", () => {
  test("an impossible edit is explained and never sent", () => {
    const bar = view().song.arrangements[0]?.bars.find((b) =>
      b.beats.some((x) => x.notes.length > 1),
    );
    const beat = bar?.beats.find((b) => b.notes.length > 1);
    const [first, second] = beat?.notes ?? [];
    if (!first || !second) throw new Error("the fixture has no chord");
    const ok = queue.submit([
      {
        type: "setNote",
        arrangement: view().song.arrangements[0]?.id ?? "original",
        noteId: first.id,
        string: second.string,
        fret: 2,
      },
    ]);
    expect(ok).toBe(false);
    expect(view().problem?.kind).toBe("rejected");
    expect(server.requests).toHaveLength(0);
    expect(view().canUndo).toBe(false);
  });

  test("a conflict loads the newer song and offers the lost edit again", async () => {
    server.changeElsewhere(setChord("Dm", "c-2"));
    queue.submit([setChord("Am")]);
    await server.answer();
    expect(view()).toMatchObject({ revision: 5, saving: false, canUndo: false });
    expect(view().problem).toEqual({ kind: "conflict", edits: [setChord("Am")] });
    expect(chord(view().song, "c-2")?.symbol).toBe("Dm");
    expect(chord(view().song)?.symbol).not.toBe("Am");

    queue.retry();
    await server.answer();
    expect(chord(server.saved.song)?.symbol).toBe("Am");
    expect(chord(server.saved.song, "c-2")?.symbol).toBe("Dm");
    expect(view().problem).toBeNull();
  });

  test("without a connection the edit stays on screen until it can be sent", async () => {
    server.failWith = new RequestError("offline", 0, "down");
    queue.submit([setChord("Am")]);
    await server.answer();
    expect(view().problem?.kind).toBe("unsaved");
    expect(chord(view().song)?.symbol).toBe("Am");
    expect(queue.hasUnsaved).toBe(true);

    queue.submit([setChord("Em", "c-2")]);
    expect(server.requests).toHaveLength(1);

    server.failWith = null;
    queue.retry();
    await server.answer();
    expect(chord(server.saved.song)?.symbol).toBe("Am");
    expect(chord(server.saved.song, "c-2")?.symbol).toBe("Em");
    expect(view()).toMatchObject({ problem: null, saving: false });
  });

  test("giving up on unsaved edits goes back to the saved song", async () => {
    const before = chord(view().song)?.symbol;
    server.failWith = new RequestError("internal", 500, "broken");
    queue.submit([setChord("Am")]);
    await server.answer();
    queue.dismiss();
    expect(chord(view().song)?.symbol).toBe(before);
    expect(view()).toMatchObject({ problem: null, canUndo: false });
    expect(queue.hasUnsaved).toBe(false);
  });
});

test("a finished rearrange replaces the song and clears the history", async () => {
  queue.submit([setChord("Am")]);
  await server.answer();
  queue.receive({ song: { ...demoSong(), capo: 0, title: "New" }, revision: 9 });
  expect(view()).toMatchObject({ revision: 9, canUndo: false });
  expect(view().song.title).toBe("New");
});

test("older data from a slow poll is ignored", async () => {
  queue.submit([setChord("Am")]);
  await server.answer();
  queue.receive({ song: demoSong(), revision: 4 });
  expect(chord(view().song)?.symbol).toBe("Am");
});
