"""From detected beats, chords and notes to something a guitarist can read. Pure Python and numpy.

The pipeline needs two entry points:

- `score.build_score(grid, chords, notes, duration_ms, interpretation=None) -> Score`: every
  musical field of a `SongAnalysis` for a new song.
- `rearrange.rearrange(song, request) -> SongAnalysis`: the same song in another tuning, capo or
  key.

The other modules are the steps behind them and can be used on their own.
"""
