import { z } from "zod";

/*
 * What somebody practises, on every device they use:
 *
 *   GET    /api/songs/{id}/practice                 -> Practice
 *   POST   /api/songs/{id}/practice                 PracticeReport, now and then while playing
 *   POST   /api/songs/{id}/practice/loops           LoopDraft -> SavedLoop
 *   PATCH  /api/songs/{id}/practice/loops/{loopId}  LoopName -> SavedLoop
 *   DELETE /api/songs/{id}/practice/loops/{loopId}
 *   GET    /api/practice?today=2026-12-25           -> PracticeLog
 */

export const MAX_SAVED_LOOPS = 50;
/** How many days the log has, today included. */
export const PRACTICE_LOG_DAYS = 28;
/** Browsers report about twice a minute, so more in one report is a mistake. */
export const MAX_REPORT_MS = 10 * 60_000;

/** Whole bars, counted from 0. `endBar` is not part of it, like in sections. */
const range = { startBar: z.int().min(0), endBar: z.int().min(1) };
const isRange = ({ startBar, endBar }: { startBar: number; endBar: number }): boolean =>
  endBar > startBar;
const NameSchema = z.string().trim().min(1).max(60);
export const PracticeDaySchema = z.iso.date();

export const LoopDraftSchema = z
  .strictObject({ name: NameSchema, ...range })
  .refine(isRange, "A loop needs at least one bar.");
export const LoopNameSchema = z.strictObject({ name: NameSchema });
export const SavedLoopSchema = z.object({ id: z.string(), name: z.string(), ...range });

/** Where somebody stopped. */
export const PracticePlaceSchema = z.strictObject({
  positionMs: z.number().min(0).max(86_400_000),
  /** Speed as a share of the recording's own. */
  rate: z.number().min(0.5).max(1.25),
  loop: z.strictObject(range).refine(isRange).nullable(),
});
export const PracticeSchema = z.object({
  /** In the order of the song. */
  loops: z.array(SavedLoopSchema),
  /** Null when this song has not been practised yet. */
  place: PracticePlaceSchema.nullable(),
});
export const PracticeReportSchema = z.strictObject({
  place: PracticePlaceSchema,
  /** Time since the last report, on the player's own calendar day. Null when only the place moved. */
  played: z
    .strictObject({
      /** The same when a report is sent again, because nobody knows whether the first one arrived. */
      id: z.uuid(),
      day: PracticeDaySchema,
      ms: z.int().min(1).max(MAX_REPORT_MS),
    })
    .nullable(),
});

export const PracticeLogSchema = z.object({
  /** Only days with practice, oldest first. */
  days: z.array(z.object({ day: PracticeDaySchema, ms: z.int() })),
  /** Longest first. Songs that were deleted share one entry without id and title. */
  songs: z.array(
    z.object({ songId: z.string().nullable(), title: z.string().nullable(), ms: z.int() }),
  ),
});

export type LoopDraft = z.infer<typeof LoopDraftSchema>;
export type SavedLoop = z.infer<typeof SavedLoopSchema>;
export type PracticePlace = z.infer<typeof PracticePlaceSchema>;
export type Practice = z.infer<typeof PracticeSchema>;
export type PracticeReport = z.infer<typeof PracticeReportSchema>;
export type PracticeLog = z.infer<typeof PracticeLogSchema>;
