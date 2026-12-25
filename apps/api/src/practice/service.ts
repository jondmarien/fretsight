import {
  type LoopDraft,
  MAX_SAVED_LOOPS,
  type Practice,
  PRACTICE_LOG_DAYS,
  type PracticeLog,
  type PracticeReport,
  type SavedLoop,
} from "@fretsight/schema";
import { and, asc, between, count, desc, eq, sql, sum } from "drizzle-orm";
import { type Db, type Tx, writeTransaction } from "../db/client.ts";
import { practiceLoop, practicePlace, practiceTime, song } from "../db/schema.ts";
import { HttpError, notFound } from "../errors.ts";

const DAY_MS = 86_400_000;

const LOOP = {
  id: practiceLoop.id,
  name: practiceLoop.name,
  startBar: practiceLoop.startBar,
  endBar: practiceLoop.endBar,
};

/** `day` moved by whole days. */
const dayAfter = (day: string, days: number): string =>
  new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);

/** Loops, the last place in a song, and time played. Everything belongs to the owner of the song. */
export class PracticeService {
  constructor(private readonly deps: { db: Db; now: () => number }) {}

  get(ownerId: string, songId: string): Practice {
    return this.deps.db.transaction((tx) => {
      this.#assertOwned(tx, ownerId, songId);
      const loops = tx
        .select(LOOP)
        .from(practiceLoop)
        .where(eq(practiceLoop.songId, songId))
        .orderBy(asc(practiceLoop.startBar), asc(practiceLoop.endBar), asc(practiceLoop.createdAt))
        .all();
      const row = tx.select().from(practicePlace).where(eq(practicePlace.songId, songId)).get();
      return { loops, place: row?.place ?? null };
    });
  }

  saveLoop(ownerId: string, songId: string, draft: LoopDraft): SavedLoop {
    return writeTransaction(this.deps.db, (tx) => {
      const { bars } = this.#assertOwned(tx, ownerId, songId);
      if (draft.endBar > bars)
        throw new HttpError(400, "invalid_request", "The song does not have these bars.");
      const [{ saved } = { saved: 0 }] = tx
        .select({ saved: count() })
        .from(practiceLoop)
        .where(eq(practiceLoop.songId, songId))
        .all();
      if (saved >= MAX_SAVED_LOOPS)
        throw new HttpError(
          409,
          "conflict",
          `A song can have ${MAX_SAVED_LOOPS} saved loops. Delete one first.`,
        );
      const loop = { id: crypto.randomUUID(), ...draft };
      tx.insert(practiceLoop)
        .values({ ...loop, songId, createdAt: this.deps.now() })
        .run();
      return loop;
    });
  }

  renameLoop(ownerId: string, songId: string, loopId: string, name: string): SavedLoop {
    return writeTransaction(this.deps.db, (tx) => {
      this.#assertOwned(tx, ownerId, songId);
      const loop = tx
        .update(practiceLoop)
        .set({ name })
        .where(and(eq(practiceLoop.id, loopId), eq(practiceLoop.songId, songId)))
        .returning(LOOP)
        .get();
      if (!loop) throw notFound();
      return loop;
    });
  }

  deleteLoop(ownerId: string, songId: string, loopId: string): void {
    writeTransaction(this.deps.db, (tx) => {
      this.#assertOwned(tx, ownerId, songId);
      const gone = tx
        .delete(practiceLoop)
        .where(and(eq(practiceLoop.id, loopId), eq(practiceLoop.songId, songId)))
        .returning({ id: practiceLoop.id })
        .get();
      if (!gone) throw notFound();
    });
  }

  report(ownerId: string, songId: string, { place, played }: PracticeReport): void {
    if (played) this.#assertNear(played.day);
    writeTransaction(this.deps.db, (tx) => {
      this.#assertOwned(tx, ownerId, songId);
      const now = { place, updatedAt: this.deps.now() };
      tx.insert(practicePlace)
        .values({ songId, ...now })
        .onConflictDoUpdate({ target: practicePlace.songId, set: now })
        .run();
      if (!played) return;
      const [{ today } = { today: null }] = tx
        .select({ today: sum(practiceTime.ms).mapWith(Number) })
        .from(practiceTime)
        .where(and(eq(practiceTime.userId, ownerId), eq(practiceTime.day, played.day)))
        .all();
      // Two devices can play at once, but a day does not get longer from it.
      const ms = Math.min(played.ms, DAY_MS - (today ?? 0));
      if (ms <= 0) return;
      tx.insert(practiceTime)
        .values({ id: crypto.randomUUID(), userId: ownerId, day: played.day, songId, ms })
        .onConflictDoUpdate({
          target: [practiceTime.userId, practiceTime.day, practiceTime.songId],
          set: { ms: sql`${practiceTime.ms} + ${ms}` },
        })
        .run();
    });
  }

  log(userId: string, today: string): PracticeLog {
    this.#assertNear(today);
    const { db } = this.deps;
    const total = sum(practiceTime.ms).mapWith(Number);
    const recent = and(
      eq(practiceTime.userId, userId),
      between(practiceTime.day, dayAfter(today, 1 - PRACTICE_LOG_DAYS), today),
    );
    return {
      days: db
        .select({ day: practiceTime.day, ms: total })
        .from(practiceTime)
        .where(recent)
        .groupBy(practiceTime.day)
        .orderBy(asc(practiceTime.day))
        .all(),
      songs: db
        .select({ songId: practiceTime.songId, title: song.title, ms: total })
        .from(practiceTime)
        .leftJoin(song, eq(song.id, practiceTime.songId))
        .where(recent)
        .groupBy(practiceTime.songId)
        .orderBy(desc(total), asc(song.title))
        .all(),
    };
  }

  /** The day comes from the browser, because only that knows the time zone. */
  #assertNear(day: string): void {
    const start = Date.parse(day);
    const today = Math.floor(this.deps.now() / DAY_MS) * DAY_MS;
    if (Math.abs(start - today) > DAY_MS)
      throw new HttpError(400, "invalid_request", "The date is not today's. Check your clock.");
  }

  #assertOwned(tx: Tx, ownerId: string, songId: string): { bars: number } {
    const row = tx
      .select({ bars: sql<number>`coalesce(json_array_length(${song.analysis}, '$.bars'), 0)` })
      .from(song)
      .where(and(eq(song.id, songId), eq(song.ownerId, ownerId)))
      .get();
    if (!row) throw notFound();
    return row;
  }
}
