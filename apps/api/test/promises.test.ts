import { afterEach, beforeEach, expect, test } from "bun:test";
import { UPLOAD_PROMISE } from "@fretsight/schema";
import { eq } from "drizzle-orm";
import { uploadPromise, user } from "../src/db/schema.ts";
import { type Client, createHarness, type Harness, VIDEO_ID } from "./harness.ts";

const DAY = 24 * 60 * 60 * 1000;
const link = { url: `https://youtu.be/${VIDEO_ID}` };
const promise = UPLOAD_PROMISE.version;

let harness: Harness;
let owner: Client;
beforeEach(async () => {
  harness = await createHarness();
  owner = await harness.client("owner@example.com");
});
afterEach(() => harness[Symbol.asyncDispose]());

const kept = () => harness.db.select().from(uploadPromise).all();
const refusal = async (response: Response): Promise<[number, string]> => [
  response.status,
  ((await response.json()) as { error: { code: string } }).error.code,
];

test("no song and no recording is taken without the promise, and no file is kept", async () => {
  const { id } = await owner.upload();
  await harness.worker.finishAnalysis();
  const before = { files: await harness.mediaFiles(), promises: kept().length };
  // The second one is a text that does not exist, such as from a page of another version.
  for (const query of ["", `promise=${promise + 1}`, "promise=yes"]) {
    const upload = await owner.send("POST", `/api/songs/upload?title=A&${query}`, { body: "abc" });
    const audio = await owner.send("PUT", `/api/songs/${id}/audio?${query}`, { body: "abc" });
    for (const response of [upload, audio])
      expect(await refusal(response)).toEqual([400, "promise_needed"]);
  }
  for (const given of [{}, { promise: true }, { promise: promise + 1 }]) {
    const response = await owner.json("POST", "/api/songs/youtube", { ...link, ...given });
    expect(await refusal(response)).toEqual([400, "promise_needed"]);
  }
  expect(await (await owner.send("GET", "/api/songs")).json()).toHaveLength(1);
  expect({ files: await harness.mediaFiles(), promises: kept().length }).toEqual(before);
});

test("each song and each new recording is kept with its own date", async () => {
  const { id } = await owner.upload("Porch Light");
  await harness.worker.finishAnalysis();
  harness.advance(DAY);
  await owner.send("PUT", `/api/songs/${id}/audio?promise=${promise}`, { body: "again" });
  await owner.json("POST", "/api/songs/youtube", { ...link, promise });

  const rows = kept().toSorted((a, b) => a.createdAt - b.createdAt);
  expect(rows).toMatchObject([
    { songId: id, title: "Porch Light", version: promise, songDeletedAt: null },
    { songId: id, version: promise },
    { title: "Porch Light (Live)", version: promise },
  ]);
  expect((rows[1]?.createdAt ?? 0) - (rows[0]?.createdAt ?? 0)).toBeGreaterThanOrEqual(DAY);
});

test("a promise outlives its song by a year, because a complaint can come later", async () => {
  const gone = await owner.upload("Gone");
  const here = await owner.upload("Still here");
  await owner.send("DELETE", `/api/songs/${gone.id}`);
  harness.advance(364 * DAY);
  await harness.sweep();
  expect(kept().map(({ title }) => title)).toContainValues(["Gone", "Still here"]);
  harness.advance(2 * DAY);
  await harness.sweep();
  expect(kept().map(({ songId }) => songId)).toEqual([here.id]);
});

test("a refused upload leaves no promise behind, and an account takes its promises along", async () => {
  await owner.upload();
  harness.config.maxActiveJobsPerUser = 1;
  const refused = await owner.send("POST", `/api/songs/upload?promise=${promise}`, { body: "x" });
  expect(refused.status).toBe(429);
  expect(kept()).toHaveLength(1);
  harness.db.delete(user).where(eq(user.email, "owner@example.com")).run();
  expect(kept()).toEqual([]);
});
