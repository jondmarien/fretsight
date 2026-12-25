import { expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { openDatabase } from "../src/db/client.ts";
import { runMigrations } from "../src/db/migrate.ts";
import * as schema from "../src/db/schema.ts";
import { createInvite } from "../src/invites.ts";

async function withFolder(use: (folder: string) => Promise<void>): Promise<void> {
  const folder = await mkdtemp(join(tmpdir(), "fretsight-db-"));
  try {
    await use(folder);
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}

/** Waits for all of them first: on Windows a running one would keep the folder from being deleted. */
async function expectSuccess(runs: Bun.Subprocess<"ignore", "pipe" | "ignore", "pipe">[]) {
  const results = await Promise.all(
    runs.map(async (run) => {
      const errors = await new Response(run.stderr).text();
      return (await run.exited) === 0 ? "" : errors;
    }),
  );
  expect(results).toEqual(runs.map(() => ""));
}

test("programs started at the same time on a new data folder all get a working database", async () => {
  // `bun scripts/start.ts` and the first `invite` are easily started within the same second.
  await withFolder(async (folder) => {
    const cli = join(import.meta.dir, "..", "src", "cli.ts");
    for (let round = 0; round < 4; round++) {
      const env = { ...process.env, DATA_DIR: join(folder, String(round)) };
      const runs = Array.from({ length: 6 }, () =>
        Bun.spawn([process.execPath, "--no-env-file", cli, "invite"], {
          env,
          stdout: "pipe",
          stderr: "pipe",
        }),
      );
      await expectSuccess(runs);
    }
  });
}, 60_000);

test("a new database can be opened by several programs at the same moment", async () => {
  await withFolder(async (folder) => {
    const script = join(import.meta.dir, "open-together.ts");
    const startAt = String(Date.now() + 1500);
    const runs = Array.from({ length: 4 }, () =>
      Bun.spawn([process.execPath, "--no-env-file", script, folder, startAt, "30"], {
        stdout: "ignore",
        stderr: "pipe",
      }),
    );
    await expectSuccess(runs);
  });
}, 60_000);

test("an upgrade keeps the audio of the admin from now on, and nobody else's", async () => {
  await withFolder(async (folder) => {
    const { db, close } = openDatabase(":memory:");
    try {
      // The migrations as they were before audio could be kept.
      const current = join(import.meta.dir, "..", "drizzle");
      const before = join(folder, "drizzle");
      await cp(current, before, { recursive: true });
      const journal = join(before, "meta", "_journal.json");
      const { entries, ...rest } = (await Bun.file(journal).json()) as {
        entries: { tag: string }[];
      };
      const old = entries.slice(
        0,
        entries.findIndex(({ tag }) => tag === "0003_keep_audio"),
      );
      expect(old).toHaveLength(3);
      await Bun.write(journal, JSON.stringify({ ...rest, entries: old }));
      runMigrations(db, before);
      for (const role of ["admin", "member"]) {
        db.run(sql`INSERT INTO invite VALUES (${role}, ${role}, 0, 0)`);
        db.run(sql`INSERT INTO user (id, name, email, created_at, updated_at, role, invite_id)
          VALUES (${role}, ${role}, ${role}, 0, 0, ${role}, ${role})`);
        db.run(sql`INSERT INTO song (id, owner_id, title, status, source, media_expires_at,
          created_at, updated_at) VALUES (${role}, ${role}, ${role}, 'ready', 'upload', 5, 0, 0)`);
      }

      runMigrations(db, current);
      const songs = db.select().from(schema.song).all();
      expect(songs.map(({ id, mediaExpiresAt }) => [id, mediaExpiresAt])).toEqual([
        ["admin", null],
        ["member", 5],
      ]);
      expect(db.select().from(schema.user).all()).toMatchObject([
        { keepAudio: false },
        { keepAudio: false },
      ]);
    } finally {
      close();
    }
  });
});

test("a migration that rebuilds a table does not delete the rows that point at it", async () => {
  await withFolder(async (folder) => {
    const { db, close } = openDatabase(":memory:");
    try {
      runMigrations(db);
      createInvite(db, 0);
      const inviteId = db.select().from(schema.invite).get()?.id ?? "";
      const at = new Date(0);
      const person = { id: "u", name: "A", email: "a@example.com", createdAt: at, updatedAt: at };
      db.insert(schema.user)
        .values({ ...person, inviteId })
        .run();
      db.insert(schema.song)
        .values({
          id: "s",
          ownerId: "u",
          title: "A",
          status: "ready",
          source: "upload",
          createdAt: 0,
          updatedAt: 0,
        })
        .run();

      // What drizzle-kit writes when a column of `user` changes.
      const next = join(folder, "drizzle");
      await mkdir(join(next, "meta"), { recursive: true });
      const when = Date.now() + 1000;
      const entry = { idx: 0, version: "6", when, tag: "0000_rebuild", breakpoints: true };
      await Bun.write(
        join(next, "meta", "_journal.json"),
        JSON.stringify({ version: "7", dialect: "sqlite", entries: [entry] }),
      );
      await Bun.write(
        join(next, "0000_rebuild.sql"),
        [
          "PRAGMA foreign_keys=OFF;",
          "CREATE TABLE `__new_user` AS SELECT * FROM `user`;",
          "DROP TABLE `user`;",
          "ALTER TABLE `__new_user` RENAME TO `user`;",
          "PRAGMA foreign_keys=ON;",
        ].join("--> statement-breakpoint\n"),
      );
      runMigrations(db, next);
      expect(db.select().from(schema.song).all()).toHaveLength(1);
      expect(() =>
        db.insert(schema.share).values({ songId: "x", tokenHash: "h", createdAt: 0 }).run(),
      ).toThrow();
    } finally {
      close();
    }
  });
});
