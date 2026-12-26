import { PromisedSchema, type Promised } from "@fretsight/schema";
import { and, eq, isNull, lte } from "drizzle-orm";
import type { Db, Tx } from "../db/client.ts";
import { uploadPromise } from "../db/schema.ts";
import { HttpError } from "../errors.ts";

/** A complaint can still arrive after the song is gone. */
const KEPT_AFTER_DELETION_MS = 365 * 24 * 60 * 60 * 1000;

/** Call it before a file is received, so that nobody sends one only to be refused. */
export function requirePromise(given: unknown): Promised {
  const promised = PromisedSchema.safeParse(given);
  if (!promised.success)
    throw new HttpError(
      400,
      "promise_needed",
      "Confirm that you may use this recording. This is asked for every song.",
    );
  return promised.data;
}

export function recordPromise(
  tx: Tx,
  about: { userId: string; songId: string; title: string; version: Promised; now: number },
): void {
  const { now, ...values } = about;
  tx.insert(uploadPromise)
    .values({ id: crypto.randomUUID(), ...values, createdAt: now })
    .run();
}

export function noteSongDeleted(tx: Tx, songId: string, now: number): void {
  tx.update(uploadPromise)
    .set({ songDeletedAt: now })
    .where(and(eq(uploadPromise.songId, songId), isNull(uploadPromise.songDeletedAt)))
    .run();
}

export function forgetOldPromises(db: Db, now: number): void {
  db.delete(uploadPromise)
    .where(lte(uploadPromise.songDeletedAt, now - KEPT_AFTER_DELETION_MS))
    .run();
}
