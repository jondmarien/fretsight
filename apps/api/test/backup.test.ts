import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdtemp, open, readdir, readlink, rm, stat, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { createBackup, restoreBackup } from "../src/backup.ts";
import { openDatabase } from "../src/db/client.ts";
import * as schema from "../src/db/schema.ts";
import { completion, FakeEndpoint } from "./fake-endpoint.ts";
import { cookiesOf, createHarness, type Harness, ORIGIN, PASSWORD, readySong } from "./harness.ts";

const DAY = 24 * 3_600_000;
const ADMIN = "admin@example.com";
const MEMBER = "member@example.com";

let folder: string;
let dataDir: string;
let app: Harness | undefined;

/** Starts the app on the data folder, like after a restart. */
async function start(): Promise<Harness> {
  app = await createHarness({ dataDir });
  return app;
}
async function stop(): Promise<void> {
  await app?.[Symbol.asyncDispose]();
  app = undefined;
}

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "fretsight-backup-"));
  dataDir = join(folder, "data");
  await Bun.write(join(dataDir, "media", "notes.txt"), "not ours");
});
afterEach(async () => {
  await stop();
  await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

/** What this process still has open in the data folder. Windows would refuse to move such a file. */
async function openFiles(): Promise<string[]> {
  if (process.platform !== "linux") return [];
  const all = await readdir("/proc/self/fd");
  const paths = await Promise.all(all.map((fd) => readlink(`/proc/self/fd/${fd}`).catch(() => "")));
  return paths.filter((path) => path.startsWith(dataDir));
}

const backup = (options: { audio?: boolean; now?: number } = {}) =>
  createBackup({
    dataDir,
    into: join(folder, "backups"),
    audio: options.audio ?? true,
    now: options.now ?? Date.now(),
  });
const restore = (from: string, now = Date.now()) => restoreBackup({ dataDir, from, now });

async function signIn(harness: Harness, email: string): Promise<string> {
  const response = await harness.request("/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  expect(response.status).toBe(200);
  return cookiesOf(response);
}

const as = (harness: Harness, cookie: string, path: string): Promise<Response> =>
  harness.request(path, { headers: { cookie } });

test("everything comes back: accounts, edits and audio, and what was there is kept aside", async () => {
  const before = await start();
  const { owner, id } = await readySong(before, ADMIN);
  const { revision } = await owner.song(id);
  const edits = [{ type: "setMeta", title: "Harbour", artist: "Ann" }];
  const edited = await owner.json("PATCH", `/api/songs/${id}`, { revision, edits });
  expect(edited.status).toBe(200);

  // The server is running and has the database open.
  const made = await backup();
  expect(made).toMatchObject({ accounts: 1, songs: 1, files: 2, bytes: 22 });
  await owner.send("DELETE", `/api/songs/${id}`);
  await owner.upload("Made after the backup");
  await stop();

  const restored = await restore(made.folder);
  expect(restored).toMatchObject({ accounts: 1, songs: 1, files: 2 });
  const after = await start();
  expect((await as(after, owner.cookie, "/api/songs")).status).toBe(401);
  const cookie = await signIn(after, ADMIN);
  const songs = (await (await as(after, cookie, "/api/songs")).json()) as { title: string }[];
  expect(songs.map(({ title }) => title)).toEqual(["Harbour"]);
  const track = await as(after, cookie, `/api/songs/${id}/tracks/original`);
  expect(await track.text()).toBe("0123456789");

  const aside = openDatabase(join(restored.replaced!, "fretsight.db"));
  try {
    const titles = aside.db.select({ title: schema.song.title }).from(schema.song).all();
    expect(titles).toEqual([{ title: "Made after the backup" }]);
  } finally {
    aside.close();
  }
  expect(await readdir(join(restored.replaced!, "media"))).toContain("notes.txt");
  expect((await readdir(dataDir)).filter((name) => name.startsWith("."))).toEqual([]);
});

test("two restores in the same second keep both of the folders they replace", async () => {
  await readySong(await start(), ADMIN);
  const now = Date.now();
  const made = await backup();
  await stop();
  const first = await restore(made.folder, now);
  const second = await restore(made.folder, now);
  expect(second.replaced).toBe(`${first.replaced}-2`);
  for (const { replaced } of [first, second])
    expect(await Bun.file(join(replaced!, "fretsight.db")).exists()).toBe(true);
});

test("a backup moves to a new computer", async () => {
  await readySong(await start(), ADMIN);
  const made = await backup();
  await stop();
  dataDir = join(folder, "somewhere", "new");
  expect(await restore(made.folder)).toMatchObject({ replaced: null, songs: 1 });
  await signIn(await start(), ADMIN);
});

test("a backup holds no way into the accounts, and only its owner can open the folder", async () => {
  await readySong(await start(), ADMIN);
  const { token } = app!.db.select().from(schema.session).get()!;
  const made = await backup();
  const file = await Bun.file(join(made.folder, "fretsight.db")).bytes();
  expect(Buffer.from(file).includes(token)).toBe(false);
  expect(app!.db.select().from(schema.session).all()).toHaveLength(1);
  if (process.platform !== "win32") expect((await stat(made.folder)).mode & 0o077).toBe(0);
});

test("without audio, songs ask for the recording again", async () => {
  const { owner, id } = await readySong(await start(), ADMIN);
  const made = await backup({ audio: false });
  expect(made).toMatchObject({ songs: 1, files: 0, bytes: 0 });
  // The live data is not touched.
  expect((await owner.song(id)).tracks).toHaveLength(2);
  await stop();
  await restore(made.folder);

  const after = await start();
  const cookie = await signIn(after, ADMIN);
  const song = (await (await as(after, cookie, `/api/songs/${id}`)).json()) as object;
  expect(song).toMatchObject({ status: "ready", tracks: [], audioRemoved: false });
  const attached = await after.request(`/api/songs/${id}/audio?promise=1`, {
    method: "PUT",
    headers: { cookie, origin: ORIGIN },
    body: "again",
  });
  expect(attached.status).toBe(200);
});

test("audio that expires gets the time it had left, however old the backup is", async () => {
  await start();
  await app!.client(ADMIN);
  const { id } = await readySong(app!, MEMBER);
  const made = await backup();
  await stop();
  await restore(made.folder, Date.now() + 100 * DAY);

  const after = await start();
  const files = async () => (await after.mediaFiles()).length;
  after.advance(100 * DAY + DAY);
  await after.sweep();
  expect(await files()).toBe(2);
  expect(after.db.select().from(schema.track).all()).toHaveLength(2);
  after.advance(7 * DAY);
  await after.sweep();
  expect(await files()).toBe(0);
  expect(after.db.select().from(schema.song).get()).toMatchObject({ id, status: "ready" });
});

test("a song that was being worked on starts again right away", async () => {
  const before = await start();
  const owner = await before.client(ADMIN);
  const { id } = await owner.upload();
  const lease = await before.worker.lease();
  await before.worker.track(lease, "original", "half done");
  const made = await backup();
  expect(made.files).toBe(1);
  await stop();
  await restore(made.folder);

  const after = await start();
  expect(after.db.select().from(schema.stagedTrack).all()).toEqual([]);
  await after.worker.finishAnalysis();
  const cookie = await signIn(after, ADMIN);
  expect(await (await as(after, cookie, `/api/songs/${id}`)).json()).toMatchObject({
    status: "ready",
  });
});

test("audio that vanished does not stop a backup", async () => {
  const { owner, id } = await readySong(await start(), ADMIN);
  const gone = app!.db.select().from(schema.track).all()[0]!;
  await unlink(join(dataDir, "media", gone.file));
  const made = await backup();
  expect(made.files).toBe(1);
  await owner.send("DELETE", `/api/songs/${id}`);
  await stop();
  await restore(made.folder);
  const { db } = await start();
  expect(db.select().from(schema.track).all()).toHaveLength(1);
});

// A pipe holds the copying up at a known place, and Windows has none.
test.skipIf(process.platform === "win32")(
  "a song that is finished during a backup is in it, with its tab and its audio",
  async () => {
    const { owner } = await readySong(await start(), ADMIN);
    const { file } = app!.db.select().from(schema.track).all()[0]!;
    const pipe = join(dataDir, "media", file);
    await unlink(pipe);
    expect(Bun.spawnSync(["mkfifo", pipe]).success).toBe(true);
    const { id } = await owner.upload("Only take");

    const making = backup();
    const writer = await open(pipe, "w");
    // The backup has its copy of the database now. This deletes the recording that is named in it.
    await app!.worker.finishAnalysis();
    await writer.writeFile("0123456789");
    await writer.close();
    const made = await making;
    expect(made).toMatchObject({ songs: 2, files: 4 });
    expect(await readdir(join(made.folder, "media"))).toHaveLength(4);
    expect((await readdir(made.folder)).toSorted()).toEqual([
      "backup.json",
      "fretsight.db",
      "media",
    ]);
    await stop();
    await restore(made.folder);

    const after = await start();
    const cookie = await signIn(after, ADMIN);
    const song = (await (await as(after, cookie, `/api/songs/${id}`)).json()) as object;
    expect(song).toMatchObject({ status: "ready", audioRemoved: false });
    expect(await (await as(after, cookie, `/api/songs/${id}/tracks/original`)).text()).toBe(
      "0123456789",
    );
  },
);

test("an own AI comes back, and its key still opens", async () => {
  const ai = new FakeEndpoint();
  const open = async (): Promise<Harness> => {
    app = await createHarness({
      dataDir,
      config: { publicServer: false },
      deps: { endpointFetcher: ai.fetch },
    });
    return app;
  };
  const { owner, id } = await readySong(await open(), ADMIN);
  const endpoint = { url: "http://localhost:11434/v1", model: "small:4b", checkSongs: true };
  await owner.json("PUT", "/api/astra/endpoint", { ...endpoint, key: "house-key" });
  const made = await backup();
  await owner.send("DELETE", "/api/astra/endpoint");
  await stop();
  await restore(made.folder);

  const after = await open();
  const cookie = await signIn(after, ADMIN);
  const status = (await (await as(after, cookie, "/api/astra")).json()) as object;
  expect(status).toMatchObject({ source: "endpoint", endpoint: { ...endpoint, hasKey: true } });
  ai.next(completion({ onTopic: true, text: "Hello.", summary: null, bars: [], chords: [] }));
  const answer = await after.request(`/api/songs/${id}/coach`, {
    method: "POST",
    headers: { cookie, origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({
      revision: 1,
      arrangement: "original",
      message: "Hi",
      range: null,
      history: [],
    }),
  });
  expect(answer.status).toBe(200);
  expect(ai.sent[0]?.key).toBe("Bearer house-key");
});

describe("what Astra has cost survives a restore, because OpenAI bills it all the same", () => {
  const call = (id: string, userId: string | null, cost: number | null) =>
    app!.db
      .insert(schema.astraCall)
      .values({ id, userId, payer: "server", purpose: "coach", reserved: 9, cost, createdAt: 1 })
      .run();
  const calls = () =>
    app!.db
      .select({
        id: schema.astraCall.id,
        user: schema.astraCall.userId,
        cost: schema.astraCall.cost,
      })
      .from(schema.astraCall)
      .orderBy(schema.astraCall.id)
      .all();

  test("calls made and finished since the backup are kept", async () => {
    await (await start()).client(ADMIN);
    const { id: admin } = app!.db.select().from(schema.user).get()!;
    call("a-open", admin, null);
    const made = await backup();
    app!.db.update(schema.astraCall).set({ cost: 3, settledAt: 2 }).run();
    call("b-later", admin, 4);
    // This account is not in the backup. OpenAI bills the call all the same.
    await app!.client(MEMBER);
    const member = app!.db
      .select()
      .from(schema.user)
      .all()
      .find(({ id }) => id !== admin)!;
    call("c-member", member.id, 5);
    await stop();
    expect((await restore(made.folder)).spendingKept).toBe(true);
    expect(await openFiles()).toEqual([]);
    await start();
    expect(calls()).toEqual([
      { id: "a-open", user: admin, cost: 3 },
      { id: "b-later", user: admin, cost: 4 },
      { id: "c-member", user: null, cost: 5 },
    ]);
  });

  test("a damaged database does not stop the restore, which then says so", async () => {
    await (await start()).client(ADMIN);
    call("a", null, 1);
    const made = await backup();
    await stop();
    await Bun.write(join(dataDir, "fretsight.db"), "not a database".repeat(100));
    expect((await restore(made.folder)).spendingKept).toBe(false);
    await start();
    expect(calls()).toEqual([{ id: "a", user: null, cost: 1 }]);
  });
});

describe("a restore that cannot work changes nothing", () => {
  let made: string;
  const manifestOf = (at: string) => join(at, "backup.json");
  const change = async (fields: object): Promise<void> => {
    const manifest = (await Bun.file(manifestOf(made)).json()) as object;
    await Bun.write(manifestOf(made), JSON.stringify({ ...manifest, ...fields }));
  };
  beforeEach(async () => {
    const { owner } = await readySong(await start(), ADMIN);
    made = (await backup()).folder;
    await owner.upload("Newer");
  });
  const refuses = async (message: string): Promise<void> => {
    await stop();
    const before = (await readdir(dataDir)).toSorted();
    await expect(restore(made)).rejects.toThrow(message);
    expect((await readdir(dataDir)).toSorted()).toEqual(before);
    const { db } = await start();
    expect(db.select().from(schema.song).all()).toHaveLength(2);
  };

  test("while the server is running", async () => {
    await expect(restore(made)).rejects.toThrow("still running");
    expect(app!.db.select().from(schema.song).all()).toHaveLength(2);
    expect((await readdir(dataDir)).filter((name) => name.includes("restor"))).toEqual([]);
  });
  test("from a folder that is not a backup", async () => {
    await unlink(manifestOf(made));
    await refuses("not a Plucksight backup");
  });
  test("with a damaged list", async () => {
    await Bun.write(manifestOf(made), '{"format": 1, "med');
    await refuses("is damaged");
  });
  test("with a damaged database", async () => {
    const file = join(made, "fretsight.db");
    const bytes = await Bun.file(file).bytes();
    bytes[bytes.length >> 1]! ^= 1;
    await Bun.write(file, bytes);
    await refuses("is damaged");
  });
  test("with audio missing", async () => {
    const [first] = await readdir(join(made, "media"));
    await unlink(join(made, "media", first!));
    await refuses("is missing");
  });
  test("with names that lead out of the folder", async () => {
    await change({ media: [{ name: "../../../.env", sha256: "0".repeat(64) }] });
    await refuses("is damaged");
  });
  test("from a newer version, by its list", async () => {
    await change({ format: 2 });
    await refuses("newer version");
  });
  test("from a newer version, by its database", async () => {
    const file = join(made, "fretsight.db");
    const { db, close } = openDatabase(file);
    db.run(sql`INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('x', 9999999999999)`);
    close();
    const sha256 = new Bun.CryptoHasher("sha256")
      .update(await Bun.file(file).bytes())
      .digest("hex");
    await change({ database: { sha256 } });
    await refuses("newer version");
  });
});

// Root may write anywhere, and Windows has no such permissions.
test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "a backup that fails leaves nothing that looks like one",
  async () => {
    await readySong(await start(), ADMIN);
    const { file } = app!.db.select().from(schema.track).all()[0]!;
    await chmod(join(dataDir, "media", file), 0);
    await expect(backup()).rejects.toThrow();
    expect(await readdir(join(folder, "backups"))).toEqual([]);
  },
);
