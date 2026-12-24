import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Lease, RearrangeRequest, SongAnalysis, TabNote } from "@fretsight/schema";
import { findHiddenNotes, restoreHiddenNotes } from "../src/songs/hidden-notes.ts";
import { type Client, createHarness, demoSong, type Harness, readySong } from "./harness.ts";

let harness: Harness;
let owner: Client;
let id: string;
beforeEach(async () => {
  harness = await createHarness();
  ({ owner, id } = await readySong(harness));
});
afterEach(() => harness[Symbol.asyncDispose]());

const originalNotes = (song: SongAnalysis | null | undefined): TabNote[] =>
  song?.arrangements
    .find((a) => a.id === "original")
    ?.bars.flatMap((bar) => bar.beats.flatMap((beat) => beat.notes)) ?? [];
const pitches = (song: SongAnalysis | null | undefined) =>
  new Map(originalNotes(song).map((note) => [note.id, note.midi]));

/** Moves everything to string 1 and up the capo, like a worker that cannot reach the low notes. */
function fingered(
  { request, analysis }: NonNullable<Lease["rearrange"]>,
  lost: string[],
): SongAnalysis {
  const shift = request.transpose - analysis.transpose;
  const place = (note: TabNote): TabNote => {
    let midi = note.midi + shift;
    for (;;) {
      const string = request.tuning.strings.findIndex(
        (open) => midi >= open + request.capo && midi <= open + request.capo + 24,
      );
      if (string >= 0) {
        const open = request.tuning.strings[string] ?? 0;
        return { ...note, midi, string: string + 1, fret: midi - open - request.capo };
      }
      midi += 12;
    }
  };
  return {
    ...analysis,
    ...request,
    arrangements: analysis.arrangements.map((a) => ({
      ...a,
      bars: a.bars.map((bar) => ({
        ...bar,
        beats: bar.beats.map((beat) => ({
          ...beat,
          // One note per beat keeps the strings free of clashes.
          notes: beat.notes
            .filter((n) => !lost.includes(n.id))
            .slice(0, 1)
            .map(place),
        })),
      })),
    })),
  };
}

async function retune(request: Partial<RearrangeRequest>, lost: string[] = []) {
  const { revision, analysis } = await owner.song(id);
  if (!analysis) throw new Error("not ready");
  const { tuning, capo, transpose } = analysis;
  const body = { tuning, capo, transpose, ...request, revision };
  await owner.json("POST", `/api/songs/${id}/rearrange`, body);
  const lease = await harness.worker.lease(["rearrange"]);
  if (!lease.rearrange) throw new Error("no rearrange input");
  await harness.worker.complete(lease, fingered(lease.rearrange, lost));
  return lease.rearrange.analysis;
}

test("a high capo and back loses no note and no octave", async () => {
  const before = pitches(demoSong());
  const [lost = ""] = before.keys();
  await retune({ capo: 11 }, [lost]);
  const high = pitches((await owner.song(id)).analysis);
  expect(high.has(lost)).toBe(false);
  expect([...high].some(([note, midi]) => midi !== before.get(note))).toBe(true);

  expect(pitches(await retune({ capo: 2 }))).toEqual(before);
});

test("hidden notes follow a transposition", async () => {
  const before = pitches(demoSong());
  await retune({ capo: 11, transpose: 3 });
  const input = pitches(await retune({ capo: 2, transpose: 3 }));
  expect(input).toEqual(new Map([...before].map(([note, midi]) => [note, midi + 3])));
});

test("what the player changed meanwhile is not undone", async () => {
  const before = pitches(demoSong());
  await retune({ capo: 11 });
  const { analysis, revision } = await owner.song(id);
  const moved = originalNotes(analysis).filter((note) => note.midi !== before.get(note.id));
  const [deleted, changed] = moved;
  if (!deleted || !changed) throw new Error("nothing moved");
  const edits = [
    { type: "deleteNote", arrangement: "original", noteId: deleted.id },
    {
      type: "setNote",
      arrangement: "original",
      noteId: changed.id,
      string: changed.string,
      fret: changed.fret + 1,
    },
  ];
  await owner.json("PATCH", `/api/songs/${id}`, { revision, edits });

  const input = pitches(await retune({ capo: 2 }));
  expect(input.has(deleted.id)).toBe(false);
  expect(input.get(changed.id)).toBe(changed.midi + 1);
});

test("a note that no longer fits into its beat is kept for later", () => {
  const song = demoSong();
  const beat = song.arrangements.find((a) => a.id === "original")?.bars[1]?.beats[0];
  const [bass] = beat?.notes ?? [];
  if (!beat || !bass) throw new Error("no notes");
  const hidden = [{ beatId: beat.id, note: bass, shown: null }];
  // The player filled all six strings while the bass was hidden.
  beat.notes = [1, 2, 3, 4, 5, 6].map((string) => ({ ...bass, id: `mine-${string}`, string }));

  const input = restoreHiddenNotes(song, hidden);
  expect(originalNotes(input).some((note) => note.id === bass.id)).toBe(false);
  const after = { ...input, transpose: song.transpose + 2 };
  expect(findHiddenNotes(input, after, hidden)).toContainEqual({
    beatId: beat.id,
    note: { ...bass, midi: bass.midi + 2 },
    shown: null,
  });
});
