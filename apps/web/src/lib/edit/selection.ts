/** What someone picked to change. */
export type Selection =
  | { type: "chord"; chordId: string }
  | { type: "note"; noteId: string }
  | { type: "beat"; beatId: string };
