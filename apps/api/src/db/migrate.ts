import { join } from "node:path";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type { Db } from "./client.ts";

const MIGRATIONS = join(import.meta.dir, "..", "..", "drizzle");

/** When the last migration this version knows was made. The database notes the same for each it has. */
export const newestMigration = (): number =>
  Math.max(...readMigrationFiles({ migrationsFolder: MIGRATIONS }).map((m) => m.folderMillis));

export function runMigrations(db: Db, folder = MIGRATIONS): void {
  // SQLite changes many things about a table by copying and dropping it, and the drop would cascade to
  // every row that points at it. The PRAGMA in the migration itself has no effect inside a transaction.
  db.run(sql`PRAGMA foreign_keys = OFF`);
  try {
    migrate(db, { migrationsFolder: folder });
  } catch {
    // The server and the command line may start together. The one that lost the race has rolled back and
    // now finds the work done. A migration that is really broken fails again.
    migrate(db, { migrationsFolder: folder });
  } finally {
    db.run(sql`PRAGMA foreign_keys = ON`);
  }
}
