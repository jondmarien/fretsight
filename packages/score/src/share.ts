import type {
  Arrangement,
  ChordEvent,
  Section,
  SharedSong,
  SongAnalysis,
  TabBeat,
  TabNote,
  Tuning,
  TuningSuggestion,
} from "@fretsight/schema";

// Every object is rebuilt field by field, at every depth, so that a field added to the song later
// stays private until someone decides to share it here.

const tuning = (t: Tuning): Tuning => ({ id: t.id, name: t.name, strings: [...t.strings] });

const section = (s: Section): Section => ({
  id: s.id,
  name: s.name,
  startBar: s.startBar,
  endBar: s.endBar,
});

const chord = (c: ChordEvent): ChordEvent => ({
  id: c.id,
  bar: c.bar,
  tick: c.tick,
  durationTicks: c.durationTicks,
  symbol: c.symbol,
  confidence: c.confidence,
  shape: c.shape ? [...c.shape] : null,
  edited: c.edited,
});

const suggestion = (s: TuningSuggestion): TuningSuggestion => ({
  tuning: tuning(s.tuning),
  capo: s.capo,
  score: s.score,
  playable: s.playable,
  reasons: [...s.reasons],
  shapes: [...s.shapes],
});

const note = (n: TabNote): TabNote => ({
  id: n.id,
  string: n.string,
  fret: n.fret,
  midi: n.midi,
  confidence: n.confidence,
  finger: n.finger,
  technique: n.technique,
  letRing: n.letRing,
  edited: n.edited,
});

const beat = (b: TabBeat): TabBeat => ({
  id: b.id,
  tick: b.tick,
  durationTicks: b.durationTicks,
  notes: b.notes.map(note),
  strum: b.strum,
});

const arrangement = (a: Arrangement): Arrangement => ({
  id: a.id,
  name: a.name,
  bars: a.bars.map((bar) => ({ index: bar.index, beats: bar.beats.map(beat) })),
});

/** The public projection: no source, sync, timing, provenance or owner data. */
export function toSharedSong(song: SongAnalysis): SharedSong {
  return {
    title: song.title,
    artist: song.artist,
    key: song.key && { tonic: song.key.tonic, mode: song.key.mode },
    tempoBpm: song.tempoBpm,
    bars: song.bars.map((bar) => ({ numerator: bar.numerator, denominator: bar.denominator })),
    sections: song.sections.map(section),
    chords: song.chords.map(chord),
    tuning: tuning(song.tuning),
    capo: song.capo,
    suggestions: song.suggestions.map(suggestion),
    arrangements: song.arrangements.map(arrangement),
  };
}
