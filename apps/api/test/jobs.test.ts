import { afterEach, beforeEach, expect, test } from "bun:test";
import { demoSong, createHarness, type Harness, readySong, VIDEO_ID } from "./harness.ts";

let harness: Harness;
beforeEach(async () => {
  harness = await createHarness();
});
afterEach(() => harness[Symbol.asyncDispose]());

const LEASE_MS = 60_000;

test("a lease has a deadline that progress reports push back", async () => {
  const owner = await harness.client("a@example.com");
  await owner.upload();
  const lease = await harness.worker.lease();
  expect(lease).toMatchObject({ leaseSeconds: 60, attempt: 1, maxDurationMs: 900_000 });
  for (let i = 0; i < 3; i++) {
    harness.advance(LEASE_MS - 5000);
    expect((await harness.worker.progress(lease)).status).toBe(204);
  }
  expect(await harness.worker.tryLease()).toBeNull();
});

test("an expired lease is dead even before another worker takes the job", async () => {
  const owner = await harness.client("a@example.com");
  const { id } = await owner.upload();
  const lease = await harness.worker.lease();
  harness.advance(LEASE_MS + 1);
  expect((await harness.worker.complete(lease, demoSong())).status).toBe(409);
  expect((await owner.song(id)).analysis).toBeNull();
});

test("a stale token can do nothing once the job has been leased again", async () => {
  const owner = await harness.client("a@example.com");
  const { id } = await owner.upload();
  const stale = await harness.worker.lease();
  await harness.worker.track(stale, "original", "from the first attempt");
  harness.advance(LEASE_MS + 1);
  const current = await harness.worker.lease();
  expect(current).toMatchObject({ jobId: stale.jobId, attempt: 2 });
  expect(current.leaseToken).not.toBe(stale.leaseToken);
  const files = await harness.mediaFiles();

  const { worker } = harness;
  for (const attempt of [
    () => worker.progress(stale),
    () => worker.job(stale, "GET", "source"),
    () => worker.track(stale, "original", "late"),
    () => worker.complete(stale, demoSong()),
    () => worker.fail(stale, "analysis_failed"),
  ])
    expect((await attempt()).status).toBe(409);
  expect(await harness.mediaFiles()).toEqual(files);
  expect((await owner.song(id)).status).toBe("processing");
  expect((await worker.complete(current, demoSong())).status).toBe(204);
  // Nothing of the first attempt was published.
  expect((await owner.song(id)).tracks).toEqual([]);
});

test("another job's lease token does not work", async () => {
  const owner = await harness.client("a@example.com");
  await owner.upload("One");
  await owner.upload("Two");
  const one = await harness.worker.lease();
  const two = await harness.worker.lease();
  const mixed = { ...one, leaseToken: two.leaseToken };
  expect((await harness.worker.progress(mixed)).status).toBe(409);
  expect((await harness.worker.progress({ ...one, leaseToken: "" })).status).toBe(409);
  expect((await harness.worker.progress({ ...one, jobId: "nope" })).status).toBe(409);
});

test("many workers asking at once never get the same job", async () => {
  const owner = await harness.client("a@example.com");
  for (const title of ["A", "B", "C"]) await owner.upload(title);
  const leases = await Promise.all(Array.from({ length: 12 }, () => harness.worker.tryLease()));
  const ids = leases.flatMap((lease) => (lease ? [lease.jobId] : []));
  expect(ids).toHaveLength(3);
  expect(new Set(ids).size).toBe(3);
});

test("a job that keeps losing its worker fails after three attempts", async () => {
  const owner = await harness.client("a@example.com");
  const { id } = await owner.upload();
  for (const attempt of [1, 2, 3]) {
    expect((await harness.worker.lease()).attempt).toBe(attempt);
    harness.advance(LEASE_MS + 1);
  }
  // The sweeper notices, so this does not depend on a worker coming back.
  await harness.sweep();
  expect(await owner.song(id)).toMatchObject({
    status: "failed",
    error: { code: "worker_lost" },
    job: null,
  });
  expect(await harness.worker.tryLease()).toBeNull();
});

test("a retryable failure is tried three times, any other once", async () => {
  const owner = await harness.client("a@example.com");
  const flaky = await owner.upload();
  for (const status of ["queued", "queued", "failed"]) {
    await harness.worker.fail(await harness.worker.lease(), "internal", true);
    expect((await owner.song(flaky.id)).status).toBe(status as "queued" | "failed");
  }
  const broken = await owner.upload();
  await harness.worker.fail(await harness.worker.lease(), "unsupported_media", false);
  expect(await owner.song(broken.id)).toMatchObject({
    status: "failed",
    error: { code: "unsupported_media" },
  });
});

test.each(["youtube_blocked", "youtube_unavailable", "ytdlp_disabled"])(
  "%s asks for a file, and the file is then used instead of YouTube",
  async (code) => {
    const owner = await harness.client("a@example.com");
    const url = `https://youtu.be/${VIDEO_ID}`;
    const created = await owner.json("POST", "/api/songs/youtube", { url, promise: 1 });
    const { id } = (await created.json()) as { id: string };
    await harness.worker.fail(await harness.worker.lease(), code);
    expect(await owner.song(id)).toMatchObject({
      status: "needs_audio",
      error: { code },
      job: null,
      youtube: { videoId: VIDEO_ID },
    });
    await owner.send("PUT", `/api/songs/${id}/audio?promise=1`, { body: "from my disk" });
    const lease = await harness.worker.lease();
    expect(lease).toMatchObject({ kind: "analyze", source: { type: "file" } });
  },
);

test("a worker that finishes after the song was deleted is told to stop and leaves no files", async () => {
  const owner = await harness.client("a@example.com");
  const { id } = await owner.upload();
  const lease = await harness.worker.lease();
  await harness.worker.track(lease, "guitar", "staged");

  // The delete lands while this track is still arriving.
  const body = new TransformStream<Uint8Array, Uint8Array>();
  const writer = body.writable.getWriter();
  const upload = harness.worker.job(lease, "PUT", "tracks/original", body.readable);
  await writer.write(Buffer.from("first half"));
  expect((await owner.send("DELETE", `/api/songs/${id}`)).status).toBe(204);
  await writer.write(Buffer.from("second half"));
  await writer.close();

  expect((await upload).status).toBe(409);
  expect((await harness.worker.complete(lease, demoSong())).status).toBe(409);
  expect((await harness.worker.fail(lease, "internal")).status).toBe(409);
  expect(await harness.mediaFiles()).toEqual([]);
  expect(await (await owner.send("GET", "/api/songs")).json()).toEqual([]);
});

test("results that break the contract are refused and change nothing", async () => {
  const owner = await harness.client("a@example.com");
  const { id } = await owner.upload();
  const lease = await harness.worker.lease();
  const wrongPitch = demoSong();
  const note = wrongPitch.arrangements[0]?.bars.flatMap((bar) => bar.beats)[0]?.notes[0];
  if (note) note.midi += 1;
  const extraField = { ...demoSong(), ownerId: "x" };
  for (const analysis of [null, wrongPitch, extraField, {} as never])
    expect((await harness.worker.complete(lease, analysis)).status).toBe(400);
  expect(await owner.song(id)).toMatchObject({ status: "processing", analysis: null });
  expect((await harness.worker.complete(lease, demoSong())).status).toBe(204);
});

test("only known track kinds are accepted, and not for a rearrange", async () => {
  const owner = await harness.client("a@example.com");
  const { id } = await owner.upload();
  const lease = await harness.worker.lease();
  for (const kind of ["drums", "..%2f..%2fx", "ORIGINAL"])
    expect((await harness.worker.track(lease, kind, "x")).status).toBe(404);
  await harness.worker.track(lease, "original", "x");
  await harness.worker.complete(lease, demoSong());
  const { tuning } = demoSong();
  const body = { revision: 1, tuning, capo: 0, transpose: 0 };
  await owner.json("POST", `/api/songs/${id}/rearrange`, body);
  const light = await harness.worker.lease();
  expect((await harness.worker.track(light, "original", "x")).status).toBe(400);
  expect(await harness.mediaFiles()).toHaveLength(1);
});

test("workers only get the kinds they ask for", async () => {
  const owner = await harness.client("a@example.com");
  await owner.upload();
  expect(await harness.worker.tryLease(["rearrange"])).toBeNull();
  expect((await harness.worker.lease(["analyze"])).kind).toBe("analyze");
});

test("a waiting lease request is answered as soon as a job arrives", async () => {
  await using patient = await createHarness({ deps: { leasePollMs: 20_000 } });
  const owner = await patient.client("a@example.com");
  const start = performance.now();
  const waiting = patient.worker.lease();
  await Bun.sleep(20);
  await owner.upload();
  expect((await waiting).kind).toBe("analyze");
  expect(performance.now() - start).toBeLessThan(5000);
});

test("a worker that hung up while waiting does not swallow the next job", async () => {
  await using patient = await createHarness({ deps: { leasePollMs: 20_000 } });
  const owner = await patient.client("a@example.com");
  const hangUp = new AbortController();
  const gone = patient.request("/worker/v1/lease", {
    method: "POST",
    headers: { authorization: `Bearer ${patient.config.workerToken}` },
    body: JSON.stringify({ worker: "gone", kinds: ["analyze"] }),
    signal: hangUp.signal,
  });
  await Bun.sleep(20);
  hangUp.abort();
  await gone;
  await owner.upload();
  expect(await patient.worker.lease()).toMatchObject({ kind: "analyze", attempt: 1 });
});

test("closing the signal ends waiting lease requests, so the server can stop", async () => {
  await using patient = await createHarness({ deps: { leasePollMs: 20_000 } });
  const waiting = patient.worker.tryLease();
  await Bun.sleep(20);
  patient.signal.close();
  expect(await waiting).toBeNull();
});

test("jobs are handed out oldest first", async () => {
  const owner = await harness.client("a@example.com");
  for (const title of ["First", "Second", "Third"]) {
    await owner.upload(title);
    harness.advance(1000);
  }
  // Losing its worker does not send a song to the back of the queue.
  await harness.worker.fail(await harness.worker.lease(), "internal", true);
  const titles = [];
  for (let i = 0; i < 3; i++) titles.push((await harness.worker.lease()).title);
  expect(titles).toEqual(["First", "Second", "Third"]);
});

test("downloading the source and sending a track both renew the lease", async () => {
  const owner = await harness.client("a@example.com");
  await owner.upload();
  const lease = await harness.worker.lease();
  for (const step of [
    () => harness.worker.job(lease, "GET", "source"),
    () => harness.worker.track(lease, "original", "x"),
    () => harness.worker.job(lease, "GET", "source"),
  ]) {
    harness.advance(LEASE_MS - 5000);
    expect((await step()).ok).toBe(true);
  }
});

test("the lease is good for a full minute from the start of a track, and again from its end", async () => {
  const owner = await harness.client("a@example.com");
  await owner.upload();
  const lease = await harness.worker.lease();
  harness.advance(LEASE_MS - 5000);
  const body = new TransformStream<Uint8Array, Uint8Array>();
  const writer = body.writable.getWriter();
  const sending = harness.worker.job(lease, "PUT", "tracks/original", body.readable);
  await writer.write(Buffer.from("half"));
  harness.advance(LEASE_MS - 5000);
  await writer.close();
  expect((await sending).status).toBe(204);
  harness.advance(LEASE_MS - 5000);
  expect((await harness.worker.complete(lease, demoSong())).status).toBe(204);
});

test("a track larger than the longest song could need is refused and not kept", async () => {
  await using short = await createHarness({ config: { maxDurationMs: 1000 } });
  const owner = await short.client("a@example.com");
  await owner.upload();
  const lease = await short.worker.lease();
  const response = await short.worker.track(lease, "original", "x".repeat(2 * 1024 * 1024));
  expect(response.status).toBe(413);
  expect(await short.mediaFiles()).toHaveLength(1);
});

test("a rearrange that has to be redone wakes a waiting worker", async () => {
  await using patient = await createHarness({ deps: { leasePollMs: 20_000 } });
  const { owner, id } = await readySong(patient);
  const { tuning } = demoSong();
  const path = `/api/songs/${id}`;
  await owner.json("POST", `${path}/rearrange`, { revision: 1, tuning, capo: 0, transpose: 0 });
  const old = await patient.worker.lease(["rearrange"]);
  const edits = [{ type: "setSyncOffset", ms: 5 }];
  await owner.json("PATCH", path, { revision: 1, edits });
  const waiting = patient.worker.lease(["rearrange"]);
  await Bun.sleep(20);
  const start = performance.now();
  await patient.worker.complete(old, old.rearrange?.analysis ?? null);
  expect((await waiting).jobId).toBe(old.jobId);
  expect(performance.now() - start).toBeLessThan(2000);
});
