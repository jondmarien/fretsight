import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { unlink, utimes } from "node:fs/promises";
import { join } from "node:path";
import type { UserStorage, UserView } from "@fretsight/schema";
import { createHarness, demoSong, type Harness, readySong } from "./harness.ts";

let harness: Harness;
let admin: Awaited<ReturnType<Harness["client"]>>;
beforeEach(async () => {
  harness = await createHarness();
  // The first account is the admin, whose audio never expires.
  admin = await harness.client("admin@example.com");
});
afterEach(() => harness[Symbol.asyncDispose]());

const HOUR = 3_600_000;
const upload = "/api/songs/upload?promise=1";

/** Counts how much of it was read. */
const endlessBody = () => {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      sent += 65_536;
      controller.enqueue(new Uint8Array(65_536));
    },
  });
  return { body, sent: () => sent };
};

test("a body that says how large it is gets refused before a byte is read", async () => {
  const owner = await harness.client("a@example.com");
  const { body, sent } = endlessBody();
  const headers = { "content-length": String(harness.config.maxUploadBytes + 1) };
  const response = await owner.send("POST", upload, { body, headers });
  expect(response.status).toBe(413);
  expect(await response.json()).toMatchObject({ error: { code: "too_large" } });
  expect(sent()).toBeLessThanOrEqual(65_536);
  expect(await harness.mediaFiles()).toEqual([]);
});

test.each([undefined, "10", "-5", "NaN"])(
  "an endless body with Content-Length %p stops at the limit and leaves no file",
  async (length) => {
    const owner = await harness.client("a@example.com");
    const { body, sent } = endlessBody();
    const headers = length ? { "content-length": length } : {};
    const response = await owner.send("POST", upload, { body, headers });
    expect(response.status).toBe(413);
    expect(sent()).toBeLessThan(harness.config.maxUploadBytes + 5 * 65_536);
    expect(await harness.mediaFiles()).toEqual([]);
    expect(await (await owner.send("GET", "/api/songs")).json()).toEqual([]);
  },
);

test("a body shorter than it claimed is refused", async () => {
  const owner = await harness.client("a@example.com");
  const headers = { "content-length": "500" };
  const response = await owner.send("POST", upload, { body: "only this", headers });
  expect(response.status).toBe(400);
  expect(await harness.mediaFiles()).toEqual([]);
});

test("an empty upload is refused", async () => {
  const owner = await harness.client("a@example.com");
  expect((await owner.send("POST", upload)).status).toBe(400);
  expect((await owner.send("POST", upload, { body: "" })).status).toBe(400);
  expect(await harness.mediaFiles()).toEqual([]);
});

test.each([
  ["stalls", { idleMs: 50, totalMs: 60_000 }, 60_000],
  ["trickles forever", { idleMs: 10_000, totalMs: 150 }, 10],
])("an upload that %s is ended, and does not count as running afterwards", async (...args) => {
  const [, uploadTimeouts, gapMs] = args;
  await using slow = await createHarness({
    config: { maxActiveJobsPerUser: 1 },
    deps: { uploadTimeouts },
  });
  const owner = await slow.client("a@example.com");
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(new Uint8Array(1)),
    async pull(controller) {
      await Bun.sleep(Math.min(gapMs, 1000));
      if (!cancelled) controller.enqueue(new Uint8Array(1));
    },
    cancel: () => void (cancelled = true),
  });
  expect((await owner.send("POST", upload, { body })).status).toBe(408);
  expect(await slow.mediaFiles()).toEqual([]);
  expect((await owner.upload()).status).toBe("queued");
});

test("simultaneous uploads count against the limit before they finish", async () => {
  const owner = await harness.client("a@example.com");
  const pipes = Array.from({ length: 3 }, () => new TransformStream<Uint8Array, Uint8Array>());
  const running = pipes.map(({ readable }) => owner.send("POST", upload, { body: readable }));
  await Bun.sleep(20);
  expect((await owner.send("POST", upload, { body: "fourth" })).status).toBe(429);
  for (const { writable } of pipes) {
    const writer = writable.getWriter();
    await writer.write(Buffer.from("done"));
    await writer.close();
  }
  expect((await Promise.all(running)).map((response) => response.status)).toEqual([201, 201, 201]);
});

test("running uploads and unfinished songs count together, before anything is sent", async () => {
  const owner = await harness.client("a@example.com");
  await owner.upload("One");
  await owner.upload("Two");
  const pipe = new TransformStream<Uint8Array, Uint8Array>();
  const running = owner.send("POST", upload, { body: pipe.readable });
  await Bun.sleep(20);
  const { body, sent } = endlessBody();
  expect((await owner.send("POST", upload, { body })).status).toBe(429);
  expect(sent()).toBeLessThanOrEqual(65_536);
  const writer = pipe.writable.getWriter();
  await writer.write(Buffer.from("done"));
  await writer.close();
  expect((await running).status).toBe(201);
});

test("what the client says about the file never reaches the disk or a browser", async () => {
  const owner = await harness.client("a@example.com");
  const query = new URLSearchParams({ title: "../../evil.html", source: "upload" });
  await owner.send("POST", `${upload}&${query}`, {
    body: "<script>alert(1)</script>",
    headers: { "content-type": "text/html", "content-disposition": "filename=../../evil.sh" },
  });
  const files = await harness.mediaFiles();
  expect(files).toHaveLength(1);
  expect(files[0]).toMatch(/^[0-9a-f]{32}\.src$/);
  const lease = await harness.worker.lease();
  const source = await harness.worker.job(lease, "GET", "source");
  expect(source.headers.get("content-type")).toBe("application/octet-stream");
});

test("tracks support ranges and are never cached", async () => {
  const { owner, id } = await readySong(harness);
  const get = (range?: string, extra = {}) =>
    owner.send("GET", `/api/songs/${id}/tracks/original`, {
      headers: { ...(range ? { range } : {}), ...extra },
    });

  const full = await get();
  expect([full.status, await full.text()]).toEqual([200, "0123456789"]);
  expect(full.headers.get("content-type")).toBe("audio/mp4");
  expect(full.headers.get("accept-ranges")).toBe("bytes");
  expect(full.headers.get("cache-control")).toBe("private, no-store");
  expect(full.headers.get("x-content-type-options")).toBe("nosniff");

  const part = await get("bytes=2-4");
  expect([part.status, await part.text()]).toEqual([206, "234"]);
  expect(part.headers.get("content-range")).toBe("bytes 2-4/10");
  expect(part.headers.get("content-length")).toBe("3");

  const past = await get("bytes=10-");
  expect([past.status, past.headers.get("content-range")]).toEqual([416, "bytes */10"]);
  const conditional = await get("bytes=2-4", { "if-range": '"something"' });
  expect([conditional.status, await conditional.text()]).toEqual([200, "0123456789"]);
});

test("unknown track kinds and tracks that do not exist are 404", async () => {
  const { owner, id } = await readySong(harness);
  for (const kind of ["instrumental", "nope", "..%2f..%2ffretsight.db", "original%00"])
    expect((await owner.send("GET", `/api/songs/${id}/tracks/${kind}`)).status).toBe(404);
});

test("audio expires but the analysis stays, and new audio brings the tracks back", async () => {
  const { owner, id } = await readySong(harness);
  harness.advance(harness.config.mediaTtlHours * HOUR - 1000);
  await harness.sweep();
  expect((await owner.song(id)).tracks).toHaveLength(2);

  harness.advance(2000);
  await harness.sweep();
  const expired = await owner.song(id);
  expect(expired).toMatchObject({ status: "ready", tracks: [], mediaExpiresAt: null });
  expect(expired.analysis).not.toBeNull();
  expect(await harness.mediaFiles()).toEqual([]);
  expect((await owner.send("GET", `/api/songs/${id}/tracks/original`)).status).toBe(404);

  await owner.send("PUT", `/api/songs/${id}/audio?promise=1`, { body: "again" });
  const lease = await harness.worker.lease();
  await harness.worker.track(lease, "original", "again");
  await harness.worker.complete(lease, null);
  expect((await owner.song(id)).tracks).toHaveLength(1);
});

describe("kept audio", () => {
  const beyond = () => harness.advance(harness.config.mediaTtlHours * HOUR + 1000);
  const setKept = async (email: string, keepAudio: boolean): Promise<UserView> => {
    const users = (await (await admin.send("GET", "/api/users")).json()) as UserView[];
    const id = users.find((user) => user.email === email)?.id;
    const response = await admin.json("PATCH", `/api/users/${id}`, { keepAudio });
    expect(response.status).toBe(200);
    return (await response.json()) as UserView;
  };

  test("the admin's never expires", async () => {
    const { id } = await admin.upload();
    expect((await admin.song(id)).mediaExpiresAt).toBeNull();
    await harness.worker.finishAnalysis();
    beyond();
    await harness.sweep();
    const song = await admin.song(id);
    expect([song.mediaExpiresAt, song.tracks.length]).toEqual([null, 2]);
  });

  test("the switch counts for songs there are and for new ones, and only for that person", async () => {
    const kept = await readySong(harness, "kept@example.com");
    const other = await readySong(harness, "other@example.com");
    expect(await setKept("kept@example.com", true)).toMatchObject({
      email: "kept@example.com",
      admin: false,
      keepAudio: true,
    });
    const later = await kept.owner.upload();
    await harness.worker.finishAnalysis();
    beyond();
    await harness.sweep();
    expect((await kept.owner.song(kept.id)).tracks).toHaveLength(2);
    expect((await kept.owner.song(later.id)).tracks).toHaveLength(2);
    expect((await other.owner.song(other.id)).tracks).toEqual([]);
  });

  test("switching it off gives old songs the full time again, not a deletion at once", async () => {
    const { owner, id } = await readySong(harness, "kept@example.com");
    await setKept("kept@example.com", true);
    beyond();
    await setKept("kept@example.com", false);
    await harness.sweep();
    expect((await owner.song(id)).tracks).toHaveLength(2);
    beyond();
    await harness.sweep();
    expect((await owner.song(id)).tracks).toEqual([]);
  });

  test("a song without audio gets no expiry date from the switch", async () => {
    const { owner, id } = await readySong(harness, "kept@example.com");
    beyond();
    await harness.sweep();
    await setKept("kept@example.com", true);
    await setKept("kept@example.com", false);
    expect((await owner.song(id)).mediaExpiresAt).toBeNull();
  });

  test("nobody but the admin can switch it, and the admin's own stays on", async () => {
    const member = await harness.client("member@example.com");
    const users = (await (await admin.send("GET", "/api/users")).json()) as UserView[];
    const [adminId, memberId] = users.map((user) => user.id);
    const change = { keepAudio: true };
    expect((await member.json("PATCH", `/api/users/${memberId}`, change)).status).toBe(403);
    await member.json("POST", "/api/auth/update-user", change);
    const off = await admin.json("PATCH", `/api/users/${adminId}`, { keepAudio: false });
    expect(off.status).toBe(400);
    const after = (await (await admin.send("GET", "/api/users")).json()) as UserView[];
    expect(after.map((user) => user.keepAudio)).toEqual([true, false]);
  });
});

describe("audio storage", () => {
  const storage = async (): Promise<UserStorage[]> =>
    (await (await admin.send("GET", "/api/storage")).json()) as UserStorage[];
  const remove = (id: string) => admin.send("DELETE", `/api/storage/${id}`);

  test("shows the admin what the audio of each person takes", async () => {
    const anna = await readySong(harness, "anna@example.com");
    const { id: waiting } = await admin.upload("Waiting", "12345");
    const users = await storage();
    expect(users).toHaveLength(2);
    const songs = users.flatMap((user) => user.songs);
    // "0123456789" and "guitar-bytes", see `finishAnalysis`.
    expect(songs.find((song) => song.id === anna.id)?.bytes).toBe(22);
    expect(songs.find((song) => song.id === waiting)).toMatchObject({ title: "Waiting", bytes: 5 });
  });

  test("the admin deletes only the audio, and the owner is told until there is new audio", async () => {
    const { owner, id } = await readySong(harness, "anna@example.com");
    const other = await readySong(harness, "ben@example.com");
    const before = await owner.song(id);
    expect(before.audioRemoved).toBe(false);
    expect((await remove(id)).status).toBe(204);

    const after = await owner.song(id);
    expect(after).toMatchObject({ status: "ready", tracks: [], audioRemoved: true });
    expect(after.analysis).toEqual(before.analysis);
    expect(after.revision).toBe(before.revision);
    expect((await owner.send("GET", `/api/songs/${id}/tracks/original`)).status).toBe(404);
    expect(await harness.mediaFiles()).toHaveLength(2);
    expect((await other.owner.song(other.id)).tracks).toHaveLength(2);
    expect((await storage()).flatMap((user) => user.songs.map((song) => song.id))).toEqual([
      other.id,
    ]);

    await owner.send("PUT", `/api/songs/${id}/audio?promise=1`, { body: "again" });
    const lease = await harness.worker.lease();
    await harness.worker.track(lease, "original", "again");
    await harness.worker.complete(lease, null);
    expect(await owner.song(id)).toMatchObject({ audioRemoved: false, tracks: [{}] });
  });

  test("audio that expired is not said to be deleted by the admin", async () => {
    const { owner, id } = await readySong(harness, "anna@example.com");
    harness.advance(harness.config.mediaTtlHours * HOUR + 1000);
    await harness.sweep();
    expect((await remove(id)).status).toBe(204);
    expect((await owner.song(id)).audioRemoved).toBe(false);
  });

  test("a song that is being worked on keeps its audio", async () => {
    const owner = await harness.client("anna@example.com");
    const { id } = await owner.upload();
    expect((await remove(id)).status).toBe(409);
    await harness.worker.lease();
    expect((await remove(id)).status).toBe(409);
    expect(await harness.mediaFiles()).toHaveLength(1);
  });

  test("is only for the admin", async () => {
    const { id } = await readySong(harness, "anna@example.com");
    const ben = await harness.client("ben@example.com");
    expect((await ben.send("GET", "/api/storage")).status).toBe(403);
    expect((await ben.send("DELETE", `/api/storage/${id}`)).status).toBe(403);
    expect((await harness.request("/api/storage")).status).toBe(401);
    expect((await remove("nothing")).status).toBe(404);
    expect(await harness.mediaFiles()).toHaveLength(2);
  });
});

describe("the limit for each person", () => {
  // One finished song takes 22 bytes, see `finishAnalysis`.
  const full = () => createHarness({ config: { maxAudioBytes: 22 } });
  const codeOf = async (response: Response) => [
    response.status,
    ((await response.json()) as { error?: { code: string } }).error?.code,
  ];

  test("no new audio once it is reached, but nothing is deleted and tabs still work", async () => {
    await using small = await full();
    await small.client("admin@example.com");
    const { owner, id } = await readySong(small, "anna@example.com");
    const files = await small.mediaFiles();
    const upload = await owner.send("POST", "/api/songs/upload?title=B&source=upload&promise=1", {
      body: "b",
    });
    expect(await codeOf(upload)).toEqual([409, "storage_full"]);
    const link = { url: "https://youtu.be/dQw4w9WgXcQ", promise: 1 };
    const fromYouTube = await owner.json("POST", "/api/songs/youtube", link);
    expect(await codeOf(fromYouTube)).toEqual([409, "storage_full"]);

    expect(await (await owner.send("GET", "/api/songs")).json()).toHaveLength(1);
    expect(await small.mediaFiles()).toEqual(files);
    const { analysis, revision } = await owner.song(id);
    const setup = { tuning: analysis!.tuning, capo: 1, transpose: 0, revision };
    expect((await owner.json("POST", `/api/songs/${id}/rearrange`, setup)).status).toBe(202);
  });

  test("counts for one person, and ends when there is room again", async () => {
    await using small = await full();
    const boss = await small.client("admin@example.com");
    const { owner, id } = await readySong(small, "anna@example.com");
    const ben = await small.client("ben@example.com");
    expect((await ben.upload()).status).toBe("queued");
    expect((await boss.send("DELETE", `/api/storage/${id}`)).status).toBe(204);
    expect((await owner.upload("Next")).status).toBe("queued");
  });

  test("a song may replace its own audio", async () => {
    await using small = await full();
    await small.client("admin@example.com");
    const { owner, id } = await readySong(small, "anna@example.com");
    expect(
      (await owner.send("PUT", `/api/songs/${id}/audio?promise=1`, { body: "new" })).status,
    ).toBe(200);
  });

  test("the admin has none", async () => {
    await using small = await full();
    const { owner } = await readySong(small, "admin@example.com");
    expect((await owner.upload("Next")).status).toBe("queued");
  });
});

test("audio of a song that is still waiting for a worker does not expire", async () => {
  const owner = await harness.client("a@example.com");
  await owner.upload();
  harness.advance(harness.config.mediaTtlHours * HOUR + 1000);
  await harness.sweep();
  const lease = await harness.worker.lease();
  expect((await harness.worker.job(lease, "GET", "source")).status).toBe(200);
});

test("a failed upload whose file has expired asks for the file on retry", async () => {
  const owner = await harness.client("a@example.com");
  const { id } = await owner.upload();
  await harness.worker.fail(await harness.worker.lease(), "analysis_failed");
  harness.advance(harness.config.mediaTtlHours * HOUR + 1000);
  await harness.sweep();
  const refused = await owner.send("POST", `/api/songs/${id}/retry`);
  expect([refused.status, await refused.json()]).toMatchObject([
    409,
    { error: { code: "audio_expired" } },
  ]);
  const attached = await owner.send("PUT", `/api/songs/${id}/audio?promise=1`, { body: "again" });
  expect(await attached.json()).toMatchObject({ status: "queued" });
});

test("files nothing points at are swept once they are old, others are left alone", async () => {
  await readySong(harness);
  const name = (digit: string) => `${digit.repeat(32)}.src`;
  for (const file of [name("a"), name("b"), "notes.txt"])
    await Bun.write(join(harness.mediaFolder, file), "x");
  const old = new Date(harness.now() - 3 * HOUR);
  for (const file of await harness.mediaFiles())
    if (file !== name("b")) await utimes(join(harness.mediaFolder, file), old, old);
  await harness.sweep();
  const left = await harness.mediaFiles();
  expect(left).toHaveLength(4);
  expect(left).toContain(name("b"));
  expect(left).toContain("notes.txt");
});

test("a file Windows keeps locked does not block deleting, and goes away later", async () => {
  let locked = true;
  let attempts = 0;
  await using windows = await createHarness({
    unlink: async (path) => {
      attempts++;
      if (locked) throw Object.assign(new Error("resource busy"), { code: "EBUSY" });
      await unlink(path);
    },
  });
  const { owner, id } = await readySong(windows);
  const before = await windows.mediaFiles();
  attempts = 0;
  expect((await owner.send("DELETE", `/api/songs/${id}`)).status).toBe(204);
  expect(attempts).toBeGreaterThan(2);
  expect((await owner.send("GET", `/api/songs/${id}/tracks/original`)).status).toBe(404);
  expect(await windows.mediaFiles()).toEqual(before);

  locked = false;
  windows.advance(2 * HOUR);
  await windows.sweep();
  expect(await windows.mediaFiles()).toEqual([]);
});

test("a short lock is waited out", async () => {
  let failures = 2;
  await using windows = await createHarness({
    unlink: async (path) => {
      if (failures-- > 0) throw Object.assign(new Error("in use"), { code: "EPERM" });
      await unlink(path);
    },
  });
  const owner = await windows.client("a@example.com");
  const { id } = await owner.upload();
  await owner.send("DELETE", `/api/songs/${id}`);
  expect(await windows.mediaFiles()).toEqual([]);
});

test("the store refuses names it did not make", () => {
  for (const name of ["../fretsight.db", "C:\\x.src", "", `${"a".repeat(32)}.src/../x`, "a.src"])
    expect(() => harness.store.file(name)).toThrow();
});

test("replacing a track within a job drops the first file", async () => {
  const owner = await harness.client("a@example.com");
  await owner.upload();
  const lease = await harness.worker.lease();
  await harness.worker.track(lease, "original", "first");
  await harness.worker.track(lease, "original", "second");
  expect(await harness.mediaFiles()).toHaveLength(2);
  await harness.worker.complete(lease, demoSong());
  expect(await harness.mediaFiles()).toHaveLength(1);
});

test("new tracks get the full time to live and a new address", async () => {
  const { owner, id } = await readySong(harness);
  const before = await owner.song(id);
  harness.advance((harness.config.mediaTtlHours - 1) * HOUR);
  await owner.send("PUT", `/api/songs/${id}/audio?promise=1`, { body: "again" });
  // Finishing late must not count against the tracks.
  harness.advance(HOUR / 2);
  const lease = await harness.worker.lease();
  await harness.worker.track(lease, "original", "new");
  await harness.worker.complete(lease, null);
  harness.advance((harness.config.mediaTtlHours - 0.25) * HOUR);
  await harness.sweep();
  const after = await owner.song(id);
  expect(after.tracks).toHaveLength(1);
  // The same address would leave a player on the audio it already has.
  expect(before.tracks.map((track) => track.url)).not.toContain(after.tracks[0]?.url);
});

test("of two files sent for one song at the same time, one is used and the other is not kept", async () => {
  const { owner, id } = await readySong(harness);
  const pipes = [0, 1].map(() => new TransformStream<Uint8Array, Uint8Array>());
  const sending = pipes.map(({ readable }) =>
    owner.send("PUT", `/api/songs/${id}/audio?promise=1`, { body: readable }),
  );
  await Bun.sleep(20);
  for (const { writable } of pipes) {
    const writer = writable.getWriter();
    await writer.write(Buffer.from("audio"));
    await writer.close();
  }
  const statuses = (await Promise.all(sending)).map((response) => response.status);
  expect(statuses.toSorted()).toEqual([200, 409]);
  expect(await harness.mediaFiles()).toHaveLength(3);
});

test("sending another file after a failure drops the first one", async () => {
  const owner = await harness.client("a@example.com");
  const { id } = await owner.upload();
  await harness.worker.fail(await harness.worker.lease(), "unsupported_media");
  expect(
    (await owner.send("PUT", `/api/songs/${id}/audio?promise=1`, { body: "better" })).status,
  ).toBe(200);
  expect(await harness.mediaFiles()).toHaveLength(1);
  const source = await harness.worker.job(await harness.worker.lease(), "GET", "source");
  expect(await source.text()).toBe("better");
});

test("audio for an existing song is refused before it is sent when too much is in progress", async () => {
  const { owner, id } = await readySong(harness);
  for (let i = 0; i < 3; i++) await owner.upload(`Song ${i}`);
  const { body, sent } = endlessBody();
  const refused = await owner.send("PUT", `/api/songs/${id}/audio?promise=1`, { body });
  expect([refused.status, await refused.json()]).toMatchObject([
    429,
    { error: { code: "too_many_jobs" } },
  ]);
  expect(sent()).toBeLessThanOrEqual(65_536);
});
