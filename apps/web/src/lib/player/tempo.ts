/** The tempo that is heard at a speed, and how far that is from the song's own: `+4`, `−12`, or nothing. */
export function tempoAt(songBpm: number, rate: number): { bpm: number; change: string } {
  const bpm = Math.round(songBpm * rate);
  const off = bpm - Math.round(songBpm);
  return { bpm, change: off === 0 ? "" : `${off > 0 ? "+" : "−"}${Math.abs(off)}` };
}
