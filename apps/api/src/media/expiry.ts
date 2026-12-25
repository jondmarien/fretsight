import { and, eq, exists, isNotNull, or } from "drizzle-orm";
import type { Tx } from "../db/client.ts";
import { song, track, user } from "../db/schema.ts";

const HOUR_MS = 3_600_000;

/** When audio that arrives now has to go. Null for owners whose audio is kept. */
export function mediaExpiry(tx: Tx, ownerId: string, now: number, ttlHours: number): number | null {
  const owner = tx
    .select({ role: user.role, keepAudio: user.keepAudio })
    .from(user)
    .where(eq(user.id, ownerId))
    .get();
  return owner?.role === "admin" || owner?.keepAudio ? null : now + ttlHours * HOUR_MS;
}

/**
 * Counts for the songs there are as well. Without this switch they get the full time from now on, or
 * the next sweep would delete everything that is older.
 */
export function setKeepAudio(
  tx: Tx,
  userId: string,
  keepAudio: boolean,
  now: number,
  ttlHours: number,
): void {
  tx.update(user).set({ keepAudio }).where(eq(user.id, userId)).run();
  const tracks = tx.select({ id: track.songId }).from(track).where(eq(track.songId, song.id));
  tx.update(song)
    .set({ mediaExpiresAt: mediaExpiry(tx, userId, now, ttlHours) })
    .where(and(eq(song.ownerId, userId), or(isNotNull(song.sourceFile), exists(tracks))))
    .run();
}
