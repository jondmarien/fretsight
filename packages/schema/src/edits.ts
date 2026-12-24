import { z } from "zod";
import {
  ArrangementIdSchema,
  CapoSchema,
  ChordShapeSchema,
  ChordSymbolSchema,
  MAX_FRET,
  TuningSchema,
  TabBarSchema,
} from "./song.ts";

const id = z.string().min(1).max(64);

/** Edits applied synchronously by the pure `applyEdits` in `@fretsight/score`, on client and server. */
export const EditSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("setMeta"),
    title: z.string().trim().min(1).max(200),
    artist: z.string().trim().max(200).nullable(),
  }),
  z.strictObject({
    type: z.literal("setChord"),
    chordId: id,
    symbol: ChordSymbolSchema,
    /** Undo brings the old diagram back with this. It is dropped when it does not fit the symbol. */
    shape: ChordShapeSchema.nullable().optional(),
  }),
  /** Change fret and/or string. Pitch follows from the position. */
  z.strictObject({
    type: z.literal("setNote"),
    arrangement: ArrangementIdSchema,
    noteId: id,
    string: z.int().min(1).max(6),
    fret: z.int().min(0).max(MAX_FRET),
  }),
  z.strictObject({
    type: z.literal("addNote"),
    arrangement: ArrangementIdSchema,
    beatId: id,
    noteId: id,
    string: z.int().min(1).max(6),
    fret: z.int().min(0).max(MAX_FRET),
  }),
  z.strictObject({ type: z.literal("deleteNote"), arrangement: ArrangementIdSchema, noteId: id }),
  z.strictObject({ type: z.literal("setSyncOffset"), ms: z.number().min(-10_000).max(10_000) }),
  /**
   * Swap whole bars of one arrangement. `bars[i].index` must be `startBar + i`. Used by accepted
   * coach proposals, and as its own inverse for undo.
   */
  z.strictObject({
    type: z.literal("replaceBars"),
    arrangement: ArrangementIdSchema,
    startBar: z.int().min(0),
    bars: z.array(TabBarSchema).min(1).max(64),
  }),
  z.strictObject({
    type: z.literal("renameSection"),
    sectionId: id,
    name: z.string().trim().min(1).max(60),
  }),
]);
export type Edit = z.infer<typeof EditSchema>;

/** Needs new fingerings, so it runs as a `rearrange` job in the worker. */
export const RearrangeRequestSchema = z.strictObject({
  tuning: TuningSchema,
  capo: CapoSchema,
  /** Absolute transpose from the recording, not a delta. */
  transpose: z.int().min(-12).max(12),
});
export type RearrangeRequest = z.infer<typeof RearrangeRequestSchema>;
