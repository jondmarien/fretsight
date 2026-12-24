import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import * as schema from "./schema.ts";

/** `file` is a path or `:memory:`. Call `close()` before deleting the file; Windows needs that. */
export function openDatabase(file: string) {
  const sqlite = new Database(file, { create: true, strict: true });
  // First, because switching to WAL needs a lock that another program may hold.
  sqlite.exec("PRAGMA busy_timeout = 5000");
  sqlite.exec("PRAGMA journal_mode = WAL");
  sqlite.exec("PRAGMA synchronous = NORMAL");
  sqlite.exec("PRAGMA foreign_keys = ON");
  // Overwrites deleted rows, so that a deleted API key is not left behind in the file.
  sqlite.exec("PRAGMA secure_delete = FAST");
  const db = drizzle({ client: sqlite, schema });
  return { db, close: () => sqlite.close(true) };
}

export type Db = ReturnType<typeof openDatabase>["db"];
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Takes the write lock up front, so what the callback reads cannot change before it writes.
 * The callback must be synchronous: bun:sqlite commits as soon as it returns.
 */
export const writeTransaction = <T>(db: Db, run: (tx: Tx) => T): T =>
  db.transaction(run, { behavior: "immediate" });
