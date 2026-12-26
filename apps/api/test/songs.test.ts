import { afterEach, beforeEach, expect, test } from "bun:test";
import type { RearrangeRequest, SongAnalysis } from "@fretsight/schema";
import { ApiErrorSchema, SongDetailSchema } from "@fretsight/schema";
import * as schema from "../src/db/schema.ts";
import { createHarness, demoSong, type Harness, readySong } from "./harness.ts";

let harness: Harness;
beforeEach(async () => {
  harness = await createHarness();
});
afterEach(() => harness[Symbol.asyncDispose]());

const setTitle = (title: string) => ({ type: "setMeta", title, artist: "Someone" });

test("an upload goes from queued to processing to ready", async () => {
  const owner = await harness.client("a@example.com");
  const created = await owner.upload("  Tape\u0007 7 ");
  expect(created).toMatchObject({
    title: "Tape 7",
    status: "queued",
    source: "upload",
    revision: 0,
    analysis: null,
    tracks: [],
    job: { kind: "analyze", stage: "queued", progress: 0 },
  });

  const lease = await harness.worker.lease();
  expect(lease).toMatchObject({ kind: "analyze", title: "Tape 7", source: { type: "file" } });
  const source = await harness.worker.job(lease, "GET", "source");
  expect(await source.text()).toBe("source audio");
  await harness.worker.progress(lease, 0.4);
  expect(await owner.song(created.id)).toMatchObject({
    status: "processing",
    job: { stage: "chords", progress: 0.4 },
  });

  await harness.worker.track(lease, "original", "track");
  expect((await owner.song(created.id)).tracks).toEqual([]);
  expect((await harness.worker.complete(lease, demoSong())).status).toBe(204);

  const ready = SongDetailSchema.parse(await owner.song(created.id));
  expect(ready).toMatchObject({ status: "ready", revision: 1, job: null, title: "Tape 7" });
  expect(ready.analysis?.title).toBe("Tape 7");
  expect(ready.artist).toBe(demoSong().artist);
  expect(ready.tracks.map((track) => track.kind)).toEqual(["original"]);
  // The uploaded file has done its work; only the track is left.
  expect(await harness.mediaFiles()).toHaveLength(1);
});

test("the list has summaries without the analysis, newest first", async () => {
  const { owner, id } = await readySong(harness);
  harness.advance(1000);
  const second = await owner.upload("Second");
  const list = (await (await owner.send("GET", "/api/songs")).json()) as Record<string, unknown>[];
  expect(list.map((song) => song.id)).toEqual([second.id, id]);
  expect(list[0]?.job).toMatchObject({ kind: "analyze" });
  expect(list[1]).not.toHaveProperty("analysis");
});

test("edits apply once per revision, and a stale one gets the current revision back", async () => {
  const { owner, id } = await readySong(harness);
  const edit = (revision: number, title: string) =>
    owner.json("PATCH", `/api/songs/${id}`, { revision, edits: [setTitle(title)] });

  const first = await edit(1, "Better title");
  expect(first.status).toBe(200);
  expect(await first.json()).toMatchObject({ revision: 2, title: "Better title" });

  const stale = await edit(1, "Lost update");
  expect(stale.status).toBe(409);
  // Through the shared schema, because that is how the web app reads it.
  expect(ApiErrorSchema.parse(await stale.json())).toMatchObject({
    error: { code: "conflict" },
    revision: 2,
  });
  expect(await owner.song(id)).toMatchObject({
    title: "Better title",
    artist: "Someone",
    analysis: { title: "Better title", artist: "Someone" },
  });
});

test("of several simultaneous edits to one revision, one wins", async () => {
  const { owner, id } = await readySong(harness);
  const responses = await Promise.all(
    ["A", "B", "C", "D"].map((title) =>
      owner.json("PATCH", `/api/songs/${id}`, { revision: 1, edits: [setTitle(title)] }),
    ),
  );
  expect(responses.map((response) => response.status).toSorted()).toEqual([200, 409, 409, 409]);
  expect((await owner.song(id)).revision).toBe(2);
});

test("a bad edit changes nothing", async () => {
  const { owner, id } = await readySong(harness);
  const before = await owner.song(id);
  for (const edits of [
    [],
    [{ type: "dropTables" }],
    [setTitle("")],
    [setTitle("ok"), { type: "setChord", chordId: "missing", symbol: "G" }],
    [{ type: "setChord", chordId: before.analysis?.chords[0]?.id, symbol: "<script>" }],
  ]) {
    const response = await owner.json("PATCH", `/api/songs/${id}`, { revision: 1, edits });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "invalid_request" } });
  }
  const garbage = await owner.send("PATCH", `/api/songs/${id}`, {
    headers: { "content-type": "application/json" },
    body: "{",
  });
  expect(garbage.status).toBe(400);
  expect(await owner.song(id)).toEqual(before);
});

const request: RearrangeRequest = { tuning: demoSong().tuning, capo: 0, transpose: 0 };
const rearranged = (analysis: SongAnalysis | undefined): SongAnalysis => {
  if (!analysis) throw new Error("The lease has no analysis");
  return { ...analysis, syncOffsetMs: 77 };
};

test("text with half an emoji is refused, because the worker could not read it", async () => {
  const { owner, id } = await readySong(harness);
  const broken = "half \ud83d";
  const edits = [setTitle(broken)];
  const { tuning } = request;
  for (const response of [
    await owner.json("PATCH", `/api/songs/${id}`, { revision: 1, edits }),
    await owner.json("POST", `/api/songs/${id}/rearrange`, {
      revision: 1,
      ...request,
      tuning: { ...tuning, name: broken },
    }),
  ]) {
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "invalid_request" } });
  }
  expect(await owner.song(id)).toMatchObject({ revision: 1, job: null });
  const whole = [setTitle("whole 😀")];
  const accepted = await owner.json("PATCH", `/api/songs/${id}`, { revision: 1, edits: whole });
  expect(await accepted.json()).toMatchObject({ title: "whole 😀" });
});

test("a long title is not cut through the middle of an emoji", async () => {
  const owner = await harness.client("a@example.com");
  const { title } = await owner.upload(`${"x".repeat(199)}😀 and more`);
  expect(title).toBe("x".repeat(199));
});

test("the largest bar replacement the contract allows for sixteenth notes is accepted", async () => {
  // Undoing an accepted coach proposal sends all of its old bars back.
  const { owner, id } = await readySong(harness);
  const { analysis } = await owner.song(id);
  if (!analysis) throw new Error("No analysis");
  const long: SongAnalysis = {
    ...analysis,
    sections: [],
    chords: [],
    syncPoints: [0, 64].map((bar) => ({
      barIndex: Math.min(bar, 63),
      position: bar === 0 ? 0 : 1,
      ms: bar * 2000,
    })),
    bars: Array.from({ length: 64 }, (_, index) => ({
      index,
      startMs: index * 2000,
      endMs: (index + 1) * 2000,
      beatsMs: [0, 1, 2, 3].map((beat) => index * 2000 + beat * 500),
      numerator: 4,
      denominator: 4,
      filler: false,
    })),
    arrangements: analysis.arrangements.map((arrangement) => ({
      ...arrangement,
      bars: Array.from({ length: 64 }, (_, index) => ({ index, beats: [] })),
    })),
  };
  harness.db.update(schema.song).set({ analysis: long }).run();
  const { tuning, capo } = analysis;
  const bars = Array.from({ length: 64 }, (_, index) => ({
    index,
    beats: Array.from({ length: 16 }, (_, beat) => ({
      id: `beat-${index}-${beat}`,
      tick: beat * 240,
      durationTicks: 240,
      strum: "down",
      notes: tuning.strings.map((open, i) => ({
        id: `note-${index}-${beat}-${i}`,
        string: i + 1,
        fret: 0,
        midi: open + capo,
        confidence: 1,
        finger: null,
        technique: null,
        letRing: false,
        edited: false,
      })),
    })),
  }));
  const edits = [{ type: "replaceBars", arrangement: "original", startBar: 0, bars }];
  const response = await owner.json("PATCH", `/api/songs/${id}`, { revision: 1, edits });
  expect(response.status).toBe(200);
  const { arrangements } = SongDetailSchema.parse(await response.json()).analysis ?? {};
  expect(arrangements?.[0]?.bars[63]?.beats).toHaveLength(16);
});

test("rearrange keeps the song ready and starts from the edited analysis", async () => {
  const { owner, id } = await readySong(harness);
  await owner.json("PATCH", `/api/songs/${id}`, { revision: 1, edits: [setTitle("Edited")] });
  const response = await owner.json("POST", `/api/songs/${id}/rearrange`, {
    revision: 2,
    ...request,
  });
  expect(response.status).toBe(202);
  expect(await response.json()).toMatchObject({ status: "ready", job: { kind: "rearrange" } });

  const lease = await harness.worker.lease(["rearrange"]);
  expect(lease).toMatchObject({ source: null, rearrange: { request } });
  expect(lease.rearrange?.analysis.title).toBe("Edited");
  await harness.worker.complete(lease, rearranged(lease.rearrange?.analysis));
  const song = await owner.song(id);
  expect(song).toMatchObject({ status: "ready", revision: 3, job: null });
  expect(song.analysis?.syncOffsetMs).toBe(77);
  expect(song.tracks).toHaveLength(2);
});

test("a rearrange that raced an edit is thrown away and done again on the new revision", async () => {
  const { owner, id } = await readySong(harness);
  await owner.json("POST", `/api/songs/${id}/rearrange`, { revision: 1, ...request });
  const old = await harness.worker.lease(["rearrange"]);
  await owner.json("PATCH", `/api/songs/${id}`, { revision: 1, edits: [setTitle("Kept")] });

  expect((await harness.worker.complete(old, rearranged(old.rearrange?.analysis))).status).toBe(
    204,
  );
  const between = await owner.song(id);
  expect(between).toMatchObject({ revision: 2, title: "Kept", job: { stage: "queued" } });
  expect(between.analysis?.syncOffsetMs).toBe(demoSong().syncOffsetMs);

  const again = await harness.worker.lease(["rearrange"]);
  expect(again).toMatchObject({ jobId: old.jobId, attempt: 1 });
  expect(again.rearrange?.analysis.title).toBe("Kept");
  await harness.worker.complete(again, rearranged(again.rearrange?.analysis));
  expect(await owner.song(id)).toMatchObject({ revision: 3, title: "Kept", job: null });
});

test("a newer rearrange replaces the one in progress", async () => {
  const { owner, id } = await readySong(harness);
  const start = (capo: number) =>
    owner.json("POST", `/api/songs/${id}/rearrange`, { revision: 1, ...request, capo });
  await start(1);
  const old = await harness.worker.lease();
  await start(2);
  expect((await harness.worker.progress(old)).status).toBe(409);
  expect((await harness.worker.complete(old, rearranged(old.rearrange?.analysis))).status).toBe(
    409,
  );
  expect((await harness.worker.lease()).rearrange?.request.capo).toBe(2);
});

test("rearrange refuses a stale revision and a song without an analysis", async () => {
  const { owner, id } = await readySong(harness);
  const body = { revision: 0, ...request };
  const stale = await owner.json("POST", `/api/songs/${id}/rearrange`, body);
  expect([stale.status, ApiErrorSchema.parse(await stale.json())]).toMatchObject([
    409,
    { revision: 1 },
  ]);
  const fresh = await owner.upload();
  const early = await owner.json("POST", `/api/songs/${fresh.id}/rearrange`, body);
  expect(early.status).toBe(409);
});

test("a failed rearrange leaves the song ready with an error", async () => {
  const { owner, id } = await readySong(harness);
  await owner.json("POST", `/api/songs/${id}/rearrange`, { revision: 1, ...request });
  await harness.worker.fail(await harness.worker.lease(), "analysis_failed");
  expect(await owner.song(id)).toMatchObject({
    status: "ready",
    revision: 1,
    job: null,
    error: { code: "analysis_failed" },
  });
});

test("trying another tuning clears the error of the last try", async () => {
  const { owner, id } = await readySong(harness);
  const start = () => owner.json("POST", `/api/songs/${id}/rearrange`, { revision: 1, ...request });
  await start();
  await harness.worker.fail(await harness.worker.lease(), "analysis_failed");
  expect(await (await start()).json()).toMatchObject({ error: null });
});

test("with two jobs on one song, the newest one is shown", async () => {
  const { owner, id } = await readySong(harness);
  await owner.json("POST", `/api/songs/${id}/rearrange`, { revision: 1, ...request });
  harness.advance(1000);
  await owner.send("PUT", `/api/songs/${id}/audio?promise=1`, { body: "new audio" });
  expect((await owner.song(id)).job?.kind).toBe("separate");
  harness.advance(1000);
  await owner.json("POST", `/api/songs/${id}/rearrange`, { revision: 1, ...request });
  expect((await owner.song(id)).job?.kind).toBe("rearrange");
});

test("a request far larger than any edit is refused", async () => {
  const { owner, id } = await readySong(harness);
  const edits = [setTitle("x".repeat(5 * 1024 * 1024))];
  const response = await owner.json("PATCH", `/api/songs/${id}`, { revision: 1, edits });
  expect(response.status).toBe(413);
});

test("new audio for a ready song rebuilds only the tracks", async () => {
  const { owner, id } = await readySong(harness);
  const before = await owner.song(id);
  const response = await owner.send("PUT", `/api/songs/${id}/audio?promise=1`, {
    body: "new audio",
  });
  expect(await response.json()).toMatchObject({ status: "ready", job: { kind: "separate" } });
  harness.advance(1000);

  const lease = await harness.worker.lease();
  expect(lease.kind).toBe("separate");
  await harness.worker.track(lease, "guitarless", "new track");
  // Players keep the old set until the new one is complete.
  expect((await owner.song(id)).tracks).toEqual(before.tracks);
  expect((await harness.worker.complete(lease, demoSong())).status).toBe(400);
  expect((await harness.worker.complete(lease, null)).status).toBe(204);

  const after = await owner.song(id);
  expect(after.tracks.map((track) => track.kind)).toEqual(["guitarless"]);
  expect(after).toMatchObject({ revision: before.revision, analysis: before.analysis });
  expect(await harness.mediaFiles()).toHaveLength(1);
});

test("rebuilding the tracks without sending any is refused and keeps the old ones", async () => {
  const { owner, id } = await readySong(harness);
  const before = await owner.song(id);
  await owner.send("PUT", `/api/songs/${id}/audio?promise=1`, { body: "new audio" });
  const lease = await harness.worker.lease();
  expect((await harness.worker.complete(lease, null)).status).toBe(400);
  await harness.worker.fail(lease, "internal");
  expect(await owner.song(id)).toMatchObject({ status: "ready", tracks: before.tracks });
  expect(await (await owner.send("POST", `/api/songs/${id}/retry`)).json()).toMatchObject({
    job: { kind: "separate" },
  });
});

test("a tuning change that finishes does not hide why the audio failed meanwhile", async () => {
  const { owner, id } = await readySong(harness);
  await owner.send("PUT", `/api/songs/${id}/audio?promise=1`, { body: "new audio" });
  await owner.json("POST", `/api/songs/${id}/rearrange`, { revision: 1, ...request });
  const light = await harness.worker.lease(["rearrange"]);
  await harness.worker.fail(await harness.worker.lease(["separate"]), "unsupported_media");
  await harness.worker.complete(light, rearranged(light.rearrange?.analysis));
  expect(await owner.song(id)).toMatchObject({
    revision: 2,
    job: null,
    error: { code: "unsupported_media" },
  });
});

test("retry runs a failed song again, and only a failed one", async () => {
  const owner = await harness.client("a@example.com");
  const { id } = await owner.upload();
  const retry = () => owner.send("POST", `/api/songs/${id}/retry`);
  expect((await retry()).status).toBe(409);
  await harness.worker.fail(await harness.worker.lease(), "analysis_failed");
  expect(await owner.song(id)).toMatchObject({
    status: "failed",
    error: { code: "analysis_failed", message: "It did not work." },
  });
  expect(await (await retry()).json()).toMatchObject({ status: "queued", error: null });
  await harness.worker.finishAnalysis();
  expect((await retry()).status).toBe(409);
});

test("deleting a song removes its rows and files", async () => {
  const { owner, id } = await readySong(harness);
  await owner.send("PUT", `/api/songs/${id}/audio?promise=1`, { body: "more audio" });
  const lease = await harness.worker.lease();
  await harness.worker.track(lease, "original", "staged");
  expect(await harness.mediaFiles()).toHaveLength(4);

  expect((await owner.send("DELETE", `/api/songs/${id}`)).status).toBe(204);
  expect((await owner.send("GET", `/api/songs/${id}`)).status).toBe(404);
  expect(await harness.mediaFiles()).toEqual([]);
  for (const table of [schema.song, schema.track, schema.job, schema.stagedTrack, schema.share])
    expect(await harness.db.$count(table)).toBe(0);
});

test("active songs per user are limited, without holding back tuning changes", async () => {
  const { owner, id } = await readySong(harness);
  for (let i = 0; i < 3; i++) await owner.upload(`Song ${i}`);
  const refused = await owner.send("POST", "/api/songs/upload?promise=1", { body: "one too many" });
  expect(refused.status).toBe(429);
  expect(await harness.mediaFiles()).toHaveLength(5);
  const rearrange = await owner.json("POST", `/api/songs/${id}/rearrange`, {
    revision: 1,
    ...request,
  });
  expect(rearrange.status).toBe(202);
  const other = await harness.client("other@example.com");
  expect((await other.upload()).status).toBe("queued");
});
