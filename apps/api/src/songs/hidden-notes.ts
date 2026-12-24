import type { SongAnalysis, TabNote } from "@fretsight/schema";

/**
 * A note of the original arrangement that the current tuning and capo cannot play as it was heard.
 * Kept beside the song, so that trying a high capo and going back loses nothing.
 */
export interface HiddenNote {
  beatId: string;
  /** With the pitch it should have, at the song's current transposition. */
  note: TabNote;
  /** The octave it was moved to. Null = left out of the tab. */
  shown: number | null;
}

const originalOf = (song: SongAnalysis) => song.arrangements.find((a) => a.id === "original");

/**
 * The notes that did not make it through a rearrangement, or only an octave away. `earlier` are the
 * ones hidden before it: some may not have fitted into `before`, when the player had filled the beat.
 */
export function findHiddenNotes(
  before: SongAnalysis,
  after: SongAnalysis,
  earlier: HiddenNote[] | null = null,
): HiddenNote[] {
  const shift = after.transpose - before.transpose;
  const beats = new Map(
    originalOf(before)?.bars.flatMap((bar) => bar.beats.map((beat) => [beat.id, beat])),
  );
  const squeezedOut = (earlier ?? [])
    .filter(({ beatId, note, shown }) => {
      const beat = beats.get(beatId);
      return shown === null && beat && !beat.notes.some(({ id }) => id === note.id);
    })
    .map((entry) => ({ ...entry, note: { ...entry.note, midi: entry.note.midi + shift } }))
    .filter(({ note }) => note.midi >= 0 && note.midi <= 127);
  const shown = new Map<string, number>();
  for (const bar of originalOf(after)?.bars ?? [])
    for (const beat of bar.beats) for (const note of beat.notes) shown.set(note.id, note.midi);

  const lost = (originalOf(before)?.bars ?? []).flatMap((bar) =>
    bar.beats.flatMap((beat) =>
      beat.notes.flatMap((note) => {
        const wanted = note.midi + shift;
        const actual = shown.get(note.id) ?? null;
        const isHidden = actual !== wanted && wanted >= 0 && wanted <= 127;
        return isHidden
          ? [{ beatId: beat.id, note: { ...note, midi: wanted }, shown: actual }]
          : [];
      }),
    ),
  );
  return [...lost, ...squeezedOut];
}

/**
 * The song with its hidden notes back, as input for the next rearrangement. Their strings and frets
 * are left over from an earlier setup, so this is not a valid song. What the player did since wins: a
 * moved note that was changed or deleted stays that way, and replaced bars keep only their new notes.
 */
export function restoreHiddenNotes(song: SongAnalysis, hidden: HiddenNote[] | null): SongAnalysis {
  if (!hidden?.length) return song;
  const byBeat = Map.groupBy(hidden, ({ beatId }) => beatId);
  return {
    ...song,
    arrangements: song.arrangements.map((arrangement) =>
      arrangement.id !== "original"
        ? arrangement
        : {
            ...arrangement,
            bars: arrangement.bars.map((bar) => ({
              ...bar,
              beats: bar.beats.map((beat) => {
                const here = byBeat.get(beat.id);
                if (!here) return beat;
                const moved = new Map(here.map((entry) => [entry.note.id, entry]));
                const notes = beat.notes.map((note) => {
                  const entry = moved.get(note.id);
                  return entry?.shown === note.midi ? { ...note, midi: entry.note.midi } : note;
                });
                const missing = here.filter(({ shown }) => shown === null).map(({ note }) => note);
                // Six strings: notes the player added meanwhile come first.
                return { ...beat, notes: [...notes, ...missing].slice(0, 6) };
              }),
            })),
          },
    ),
  };
}
