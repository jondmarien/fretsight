import { Database, SQLiteError } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { and, inArray, isNotNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { z } from "zod";
import { type Db, openDatabase, writeTransaction } from "./db/client.ts";
import { newestMigration, runMigrations } from "./db/migrate.ts";
import {
  astraCall,
  job,
  session,
  song,
  stagedTrack,
  track,
  user,
  verification,
} from "./db/schema.ts";
import { FILE_NAME } from "./media/store.ts";

/**
 * A backup is a plain folder: the database, the audio, and a list of both with checksums. The list is
 * written last and the folder gets its name after that, so half a backup is never taken for a whole one.
 */
/** The old name of the app, because every installation has its data under it. */
const DATABASE = "fretsight.db";
const MEDIA = "media";
const MANIFEST = "backup.json";
const FORMAT = 1;

const StoredFileSchema = z.object({
  name: z.string().regex(FILE_NAME),
  sha256: z.hex().length(64),
});
const ManifestSchema = z.object({
  format: z.int(),
  createdAt: z.int(),
  audio: z.boolean(),
  database: z.object({ sha256: z.hex().length(64) }),
  media: z.array(StoredFileSchema),
});
type Manifest = z.infer<typeof ManifestSchema>;

/** The message is for whoever runs the command. */
export class BackupError extends Error {
  override name = "BackupError";
}

export interface Summary {
  folder: string;
  accounts: number;
  songs: number;
  files: number;
  /** Bytes of audio. */
  bytes: number;
}

interface BackupOptions {
  dataDir: string;
  /** Gets a new folder for each backup. */
  into: string;
  audio: boolean;
  now: number;
}

/** Safe while the server is running. */
export async function createBackup(options: BackupOptions): Promise<Summary> {
  const { dataDir, into, audio, now } = options;
  const name = `plucksight-${stamp(now)}`;
  const target = join(into, name);
  if (existsSync(target)) throw new BackupError(`${target} is already there. Try again.`);
  const unfinished = join(into, `.${name}-${randomBytes(4).toString("hex")}.unfinished`);
  // It holds password hashes and everybody's songs, so nobody else on this computer may look inside.
  await mkdir(join(unfinished, MEDIA), { recursive: true, mode: 0o700 });
  try {
    const files = await copyData(dataDir, unfinished, audio);
    const media = [...files].map(([file, { sha256 }]) => ({ name: file, sha256 }));
    const bytes = [...files.values()].reduce((sum, file) => sum + file.bytes, 0);

    const copy = join(unfinished, DATABASE);
    const { db, close } = openDatabase(copy);
    let summary: Summary;
    try {
      forgetOtherFiles(db, new Set(files.keys()));
      // A stolen backup must not be a way into the accounts, nor bring back devices signed out since.
      db.delete(session).run();
      db.delete(verification).run();
      db.run(sql`VACUUM`);
      summary = { folder: target, ...count(db), files: media.length, bytes };
    } finally {
      close();
    }

    const database = { sha256: await hashOf(copy) };
    const manifest: Manifest = { format: FORMAT, createdAt: now, audio, database, media };
    await Bun.write(join(unfinished, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
    await moveWithRetries(unfinished, target);
    return summary;
  } catch (error) {
    await discard(unfinished);
    throw error;
  }
}

interface Copied {
  sha256: string;
  bytes: number;
}

/**
 * Copies the database, and then the audio it names. Copying takes a while, and a song that is finished
 * meanwhile swaps its recording for new files. So when a file is gone, the database is copied again, to
 * get what came instead. A file that is still missing then is really lost.
 */
async function copyData(
  dataDir: string,
  into: string,
  audio: boolean,
): Promise<Map<string, Copied>> {
  const copied = new Map<string, Copied>();
  const lost = new Set<string>();
  for (;;) {
    const named = await copyDatabase(dataDir, into);
    if (!audio) return copied;
    for (const file of copied.keys())
      if (!named.includes(file)) {
        await rm(join(into, MEDIA, file));
        copied.delete(file);
      }
    const lostBefore = lost.size;
    for (const file of named) {
      if (copied.has(file) || lost.has(file)) continue;
      const result = await copyAndHash(join(dataDir, MEDIA, file), join(into, MEDIA, file));
      if (result) copied.set(file, result);
      else lost.add(file);
    }
    if (lost.size === lostBefore) return copied;
  }
}

/** Returns the names of all audio files in it. */
async function copyDatabase(dataDir: string, into: string): Promise<string[]> {
  const copy = join(into, DATABASE);
  await rm(copy, { force: true });
  const live = openDatabase(join(dataDir, DATABASE));
  try {
    live.db.run(sql`VACUUM INTO ${copy}`);
  } finally {
    live.close();
  }
  const { db, close } = openDatabase(copy);
  try {
    runMigrations(db);
    return referencedFiles(db);
  } finally {
    close();
  }
}

export interface Restored extends Summary {
  /** Where the data that was there before is now. Null when there was none. */
  replaced: string | null;
  /** False when the database that was there could not be read, so its Astra spending is forgotten. */
  spendingKept: boolean;
  createdAt: number;
}

/**
 * Puts a backup in place of the current data. Everything is copied and checked first, and what was
 * there before is moved aside, never deleted. The server must not be running.
 */
export async function restoreBackup(options: {
  dataDir: string;
  from: string;
  now: number;
}): Promise<Restored> {
  const { dataDir, from, now } = options;
  const manifest = await readManifest(from);
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  assertNotInUse(dataDir);

  // In the data folder, so that putting it in place is only a change of names.
  const staged = join(dataDir, `.restoring-${randomBytes(4).toString("hex")}`);
  await mkdir(join(staged, MEDIA), { recursive: true, mode: 0o700 });
  try {
    await copyChecked(join(from, DATABASE), join(staged, DATABASE), manifest.database.sha256);
    let bytes = 0;
    for (const { name, sha256 } of manifest.media)
      bytes += await copyChecked(join(from, MEDIA, name), join(staged, MEDIA, name), sha256);
    const counts = prepareDatabase(join(staged, DATABASE), manifest, now);
    // Again, because copying can take minutes.
    assertNotInUse(dataDir);
    const spendingKept = keepSpending(join(dataDir, DATABASE), join(staged, DATABASE));
    const replaced = await swap(dataDir, staged, now);
    return {
      folder: dataDir,
      ...counts,
      files: manifest.media.length,
      bytes,
      replaced,
      spendingKept,
      createdAt: manifest.createdAt,
    };
  } finally {
    await discard(staged);
  }
}

async function readManifest(folder: string): Promise<Manifest> {
  const file = Bun.file(join(folder, MANIFEST));
  if (!(await file.exists()))
    throw new BackupError(`${folder} is not a Plucksight backup: it has no ${MANIFEST}.`);
  const result = ManifestSchema.safeParse(await file.json().catch(() => null));
  if (!result.success) throw new BackupError(`${MANIFEST} in this backup is damaged.`);
  if (result.data.format > FORMAT) throw tooNew();
  return result.data;
}

const tooNew = (): BackupError =>
  new BackupError("This backup was made by a newer version of Plucksight. Update first.");

/** Brings the copy up to date and makes up for the time since the backup. */
function prepareDatabase(
  file: string,
  manifest: Manifest,
  now: number,
): Pick<Summary, "accounts" | "songs"> {
  const { db, close } = openDatabase(file);
  try {
    // `db.get` would return this row as a list, whatever type it is told.
    const [row] = db.values<[number | null]>(sql`SELECT max(created_at) FROM __drizzle_migrations`);
    if ((row?.[0] ?? 0) > newestMigration()) throw tooNew();
    runMigrations(db);
    // Otherwise the server would delete audio of an old backup as expired in its first minute.
    const passed = Math.max(0, now - manifest.createdAt);
    db.update(song)
      .set({ mediaExpiresAt: sql`${song.mediaExpiresAt} + ${passed}` })
      .where(isNotNull(song.mediaExpiresAt))
      .run();
    // The workers that had these are long gone, and what they sent is not part of a backup.
    db.delete(stagedTrack).run();
    db.update(job)
      .set({ leaseHash: null, leaseExpiresAt: null, stage: "queued", progress: 0 })
      .run();
    return count(db);
  } finally {
    close();
  }
}

/**
 * Money spent since the backup stays spent. Without this, a restore would give the month's budget back,
 * and the bill could go over it. Returns false when the database there is too damaged to read.
 */
function keepSpending(current: string, restored: string): boolean {
  if (!existsSync(current)) return true;
  const calls = readSpending(current);
  if (!calls) return false;
  const { db, close } = openDatabase(restored);
  try {
    const users = new Set(
      db
        .select({ id: user.id })
        .from(user)
        .all()
        .map(({ id }) => id),
    );
    writeTransaction(db, (tx) => {
      for (const { userId, ...call } of calls)
        tx.insert(astraCall)
          .values({ ...call, userId: userId !== null && users.has(userId) ? userId : null })
          .onConflictDoUpdate({
            target: astraCall.id,
            // Whichever of the two saw the end of the call knows what it cost.
            set: {
              reserved: sql`max(${astraCall.reserved}, excluded.reserved)`,
              cost: sql`coalesce(excluded.cost, ${astraCall.cost})`,
              settledAt: sql`coalesce(excluded.settled_at, ${astraCall.settledAt})`,
            },
          })
          .run();
    });
    return true;
  } finally {
    close();
  }
}

function readSpending(file: string): (typeof astraCall.$inferSelect)[] | null {
  const sqlite = new Database(file, { readonly: true });
  try {
    return drizzle({ client: sqlite }).select().from(astraCall).all();
  } catch (error) {
    // Drizzle wraps what SQLite says.
    const cause = error instanceof Error && error.cause ? error.cause : error;
    if (cause instanceof SQLiteError) return null;
    throw error;
  } finally {
    // Without `true` the file stays open for a while, and Windows does not move an open file.
    sqlite.close(true);
  }
}

const count = (db: Db): Pick<Summary, "accounts" | "songs"> => ({
  accounts: db.select({ id: user.id }).from(user).all().length,
  songs: db.select({ id: song.id }).from(song).all().length,
});

function referencedFiles(db: Db): string[] {
  const rows = [
    ...db.select({ file: track.file }).from(track).all(),
    ...db.select({ file: song.sourceFile }).from(song).where(isNotNull(song.sourceFile)).all(),
  ];
  return [...new Set(rows.flatMap(({ file }) => file ?? []))];
}

/** Songs whose audio is not in the backup say so and ask for it, instead of failing to play. */
function forgetOtherFiles(db: Db, kept: ReadonlySet<string>): void {
  const missing = referencedFiles(db).filter((file) => !kept.has(file));
  // SQLite takes a limited number of values at once.
  for (let i = 0; i < missing.length; i += 500) {
    const files = missing.slice(i, i + 500);
    db.delete(track).where(inArray(track.file, files)).run();
    db.update(song).set({ sourceFile: null }).where(inArray(song.sourceFile, files)).run();
  }
  const hasTracks = sql`EXISTS (SELECT 1 FROM ${track} WHERE ${track.songId} = ${song.id})`;
  db.update(song)
    .set({ mediaExpiresAt: null })
    .where(and(sql`${song.sourceFile} IS NULL`, sql`NOT ${hasTracks}`))
    .run();
}

/**
 * SQLite only gives up its write-ahead log when nobody else has the database open. That finds a running
 * server on every system, also one in another container. It also leaves a single file to move.
 */
function assertNotInUse(dataDir: string): void {
  const file = join(dataDir, DATABASE);
  if (!existsSync(file)) return;
  const sqlite = new Database(file);
  try {
    sqlite.exec("PRAGMA busy_timeout = 1000");
    sqlite.query("PRAGMA journal_mode = DELETE").get();
  } catch (error) {
    if (error instanceof SQLiteError && error.code?.startsWith("SQLITE_BUSY"))
      throw new BackupError("Plucksight is still running. Stop it first, then restore.");
    // A damaged database is a good reason to restore one.
    if (!(error instanceof SQLiteError)) throw error;
  } finally {
    sqlite.close();
  }
}

/** Only changes names. If one of them fails, everything goes back to where it was. */
async function swap(dataDir: string, staged: string, now: number): Promise<string | null> {
  const parts = [DATABASE, `${DATABASE}-wal`, `${DATABASE}-shm`, MEDIA];
  const present = parts.filter((name) => existsSync(join(dataDir, name)));
  const aside = present.length > 0 ? await newFolder(dataDir, `before-restore-${stamp(now)}`) : "";
  const done: [from: string, to: string][] = [];
  const move = async (from: string, to: string): Promise<void> => {
    await moveWithRetries(from, to);
    done.push([from, to]);
  };
  try {
    for (const name of present) await move(join(dataDir, name), join(aside, name));
    for (const name of [MEDIA, DATABASE]) await move(join(staged, name), join(dataDir, name));
  } catch (error) {
    for (const [from, to] of done.toReversed()) await moveWithRetries(to, from);
    if (aside) await discard(aside);
    throw error;
  }
  return aside || null;
}

/** Adds a number when the name is taken, as by another restore in the same second. */
async function newFolder(parent: string, name: string): Promise<string> {
  for (let number = 1; ; number++) {
    const folder = join(parent, number === 1 ? name : `${name}-${number}`);
    try {
      await mkdir(folder, { mode: 0o700 });
      return folder;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}

/** Null when the file is gone. */
async function copyAndHash(from: string, to: string): Promise<Copied | null> {
  const source = await open(from).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!source) return null;
  const hasher = new Bun.CryptoHasher("sha256");
  let bytes = 0;
  try {
    const target = await open(to, "wx", 0o600);
    try {
      const buffer = Buffer.allocUnsafe(1024 * 1024);
      for (;;) {
        const { bytesRead } = await source.read(buffer, 0, buffer.length);
        if (bytesRead === 0) break;
        const chunk = buffer.subarray(0, bytesRead);
        hasher.update(chunk);
        await target.writeFile(chunk);
        bytes += bytesRead;
      }
    } finally {
      await target.close();
    }
  } finally {
    await source.close();
  }
  return { sha256: hasher.digest("hex"), bytes };
}

/** Checks what arrived, so this also notices a disk that fails while writing. */
async function copyChecked(from: string, to: string, sha256: string): Promise<number> {
  await copyFile(from, to).catch((error: NodeJS.ErrnoException) => {
    throw error.code === "ENOENT" ? new BackupError(`${from} is missing from this backup.`) : error;
  });
  if ((await hashOf(to)) !== sha256)
    throw new BackupError(`${from} is damaged. Nothing was changed. Try another backup.`);
  return Bun.file(to).size;
}

async function hashOf(path: string): Promise<string> {
  const hasher = new Bun.CryptoHasher("sha256");
  for await (const chunk of Bun.file(path).stream()) hasher.update(chunk);
  return hasher.digest("hex");
}

/** Windows refuses for a moment while a virus scanner looks at a new file. */
async function moveWithRetries(from: string, to: string): Promise<void> {
  for (const delay of [100, 300, 1000, null]) {
    try {
      return await rename(from, to);
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (delay === null || !["EBUSY", "EPERM", "EACCES"].includes(code ?? "")) throw error;
      await Bun.sleep(delay);
    }
  }
}

const discard = (folder: string): Promise<void> =>
  rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

/** `2026-12-25-073512`, in local time: it is for people, and sorts by itself. */
function stamp(at: number): string {
  const date = new Date(at);
  const two = (value: number): string => String(value).padStart(2, "0");
  const day = [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join("-");
  return `${day}-${[date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join("")}`;
}
