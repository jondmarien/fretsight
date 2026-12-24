import { and, eq, isNotNull, lte, notExists } from "drizzle-orm";
import { type Db, writeTransaction } from "../db/client.ts";
import { job, song, stagedTrack, track } from "../db/schema.ts";
import type { JobService } from "../jobs/service.ts";
import { errorFields, type Logger } from "../log.ts";
import { DEFAULT_TIMEOUTS, type MediaStore } from "./store.ts";

const SWEEP_EVERY_MS = 60_000;
/** Must be longer than the longest upload, whose file has no row until it is complete. */
const ORPHAN_AGE_MS = 2 * DEFAULT_TIMEOUTS.totalMs;

interface SweepDeps {
  db: Db;
  store: MediaStore;
  jobs: JobService;
  now: () => number;
}

export async function sweep({ db, store, jobs, now }: SweepDeps): Promise<void> {
  jobs.reclaimExpired();
  await store.remove(expireMedia(db, now()));
  await store.remove(await findOrphans(db, store, now()));
}

/** Forgets audio past its time to live. The analysis stays. Songs with a running job wait. */
function expireMedia(db: Db, now: number): string[] {
  return writeTransaction(db, (tx) => {
    const running = tx.select({ id: job.id }).from(job).where(eq(job.songId, song.id));
    const expired = tx
      .select({ id: song.id, sourceFile: song.sourceFile })
      .from(song)
      .where(and(lte(song.mediaExpiresAt, now), notExists(running)))
      .all();
    return expired.flatMap(({ id, sourceFile }) => {
      const tracks = tx.delete(track).where(eq(track.songId, id)).returning().all();
      tx.update(song)
        .set({ sourceFile: null, mediaExpiresAt: null, updatedAt: now })
        .where(eq(song.id, id))
        .run();
      return [...tracks.map((row) => row.file), ...(sourceFile ? [sourceFile] : [])];
    });
  });
}

/** Leftovers of crashes, and files Windows would not let us delete at the time. */
async function findOrphans(db: Db, store: MediaStore, now: number): Promise<string[]> {
  // Listed before the database is read, so a file that gains its row in between is not mistaken.
  const files = await store.list();
  const rows = [
    ...db.select({ file: track.file }).from(track).all(),
    ...db.select({ file: stagedTrack.file }).from(stagedTrack).all(),
    ...db.select({ file: song.sourceFile }).from(song).where(isNotNull(song.sourceFile)).all(),
  ];
  const used = new Set(rows.map((row) => row.file));
  return files
    .filter(({ name, modifiedAt }) => !used.has(name) && now - modifiedAt > ORPHAN_AGE_MS)
    .map(({ name }) => name);
}

/** Sweeps now and then every minute, one at a time. Returns a function that stops it. */
export function startSweeper(deps: SweepDeps, log: Logger): () => void {
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await sweep(deps);
    } catch (error) {
      log.error("sweep failed", errorFields(error));
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(() => void run(), SWEEP_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
