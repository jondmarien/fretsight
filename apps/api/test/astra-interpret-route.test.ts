import { afterEach, beforeEach, expect, test } from "bun:test";
import { InterpretationSchema, type Lease, SongDetailSchema } from "@fretsight/schema";
import { eq } from "drizzle-orm";
import { astraCall, astraSettings, user } from "../src/db/schema.ts";
import { evidence, note, reply } from "./astra-samples.ts";
import { answer, FakeOpenAi, refusal, USAGE_USD } from "./fake-openai.ts";
import {
  type Client,
  createHarness,
  demoSong,
  giveKey,
  type Harness,
  OWN_KEY,
  readySong,
} from "./harness.ts";

const sample = evidence({
  beats: 8,
  notes: [note(0, 48, 0.9), note(0, 60, 0.5), note(500, 52, 0.9), note(1000, 55, 0.9)],
});

let openai: FakeOpenAi;
let harness: Harness;
let owner: Client;
beforeEach(async () => {
  openai = new FakeOpenAi();
  harness = await createHarness({
    deps: { openAiFetcher: openai.fetch },
  });
  owner = await harness.client("owner@example.com");
  giveKey(harness, "owner@example.com");
});
afterEach(() => harness[Symbol.asyncDispose]());

const interpret = (lease: Lease, body: unknown = sample) =>
  harness.worker.job(lease, "POST", "interpret", JSON.stringify(body));
const start = async (client = owner, title = "My song") => {
  const { id } = await client.upload(title);
  return { id, lease: await harness.worker.lease(["analyze"]) };
};
const good = () => answer(reply({ falseNotes: [0], tips: ["Keep the bass going."] }));

test("the worker gets the interpretation, and the song remembers what it cost", async () => {
  const { id, lease } = await start(owner, "Porch Light");
  openai.next(good());
  const response = await interpret(lease);
  expect(response.status).toBe(200);
  expect(InterpretationSchema.parse(await response.json())).toEqual({
    chords: [{ startBeat: 0, symbol: "G" }],
    falseNotes: [1],
    sections: [],
    tuningHint: null,
    style: null,
  });
  await harness.worker.complete(lease, demoSong());
  expect(SongDetailSchema.parse(await owner.song(id)).astra).toEqual({
    outcome: "used",
    costUsd: USAGE_USD,
    tips: ["Keep the bass going."],
  });
  expect(openai.sent[0]?.key).toBe(OWN_KEY);
  expect(openai.sent[0]?.body.input[1]?.content).toContain('title: "Porch Light"');
  const usage = await owner.send("GET", "/api/astra");
  expect(await usage.json()).toMatchObject({ spentUsd: USAGE_USD, problem: null });
});

test("without a key nothing is asked and nothing is recorded", async () => {
  const member = await harness.client("member@example.com");
  const { id, lease } = await start(member);
  expect((await interpret(lease)).status).toBe(204);
  expect(openai.sent).toEqual([]);
  expect((await member.song(id)).astra).toBeNull();
});

test.each<[string, () => Response | Error, number]>([
  ["OpenAI is down", () => refusal(400, "bad_request"), 0],
  ["the answer is nonsense", () => answer("certainly!"), USAGE_USD],
  ["the answer names notes that do not exist", () => answer(reply({ falseNotes: [7] })), USAGE_USD],
])("when %s the worker goes on without", async (_, next, costUsd) => {
  const { id, lease } = await start();
  openai.next(next());
  const response = await interpret(lease);
  expect(response.status).toBe(204);
  expect(await response.text()).toBe("");
  expect((await owner.song(id)).astra).toEqual({ outcome: "failed", costUsd, tips: [] });
  // The job itself is fine.
  expect((await harness.worker.complete(lease, demoSong())).status).toBe(204);
});

test("a rejected key is a problem to report until a call works again", async () => {
  const { id, lease } = await start();
  openai.next(refusal(401, "invalid_api_key"));
  expect((await interpret(lease)).status).toBe(204);
  expect(openai.sent.map((request) => request.key)).toEqual([OWN_KEY]);
  expect((await owner.song(id)).astra?.outcome).toBe("failed");
  const status = async () => (await owner.send("GET", "/api/astra")).json();
  expect(await status()).toMatchObject({ source: "own", problem: "key_rejected" });

  // The problem is over once a call works.
  const second = await start();
  openai.next(good());
  await interpret(second.lease);
  expect(await status()).toMatchObject({ source: "own", problem: null });
});

test("a key that cannot be decrypted is a problem to report", async () => {
  harness.db.update(astraSettings).set({ sealedKey: "v1.AAAA" }).run();
  const { id, lease } = await start();
  expect((await interpret(lease)).status).toBe(204);
  expect(openai.sent).toEqual([]);
  expect((await owner.song(id)).astra?.outcome).toBe("failed");
  expect(await (await owner.send("GET", "/api/astra")).json()).toMatchObject({
    source: "own",
    problem: "key_rejected",
  });
});

test("one user's sealed key does not work in another user's row", async () => {
  const thief = await harness.client("thief@example.com");
  const { sealedKey } = harness.db.select().from(astraSettings).get() ?? {};
  const row = harness.db.select().from(user).where(eq(user.email, "thief@example.com")).get();
  harness.db
    .insert(astraSettings)
    .values({ userId: row?.id ?? "", sealedKey: sealedKey ?? null, keyHint: "wxyz" })
    .run();
  const { lease } = await start(thief);
  expect((await interpret(lease)).status).toBe(204);
  expect(openai.sent).toEqual([]);
});

test("a song that could pass the cap is not sent, and says so", async () => {
  await owner.json("PATCH", "/api/astra", { capUsd: 5 });
  const userId = harness.db.select().from(user).get()?.id ?? null;
  harness.db
    .insert(astraCall)
    .values({
      id: "earlier",
      userId,
      payer: "own",
      purpose: "interpret",
      reserved: 4_990_000_000,
      createdAt: harness.now(),
    })
    .run();
  const { id, lease } = await start();
  expect((await interpret(lease)).status).toBe(204);
  expect(openai.sent).toEqual([]);
  expect((await owner.song(id)).astra).toEqual({ outcome: "over_cap", costUsd: 0, tips: [] });
  const status = await owner.send("GET", "/api/astra");
  expect(await status.json()).toMatchObject({ problem: "over_cap" });
  // In a new month the cap starts again, so the old problem is over.
  harness.db
    .update(astraSettings)
    .set({ problemAt: Date.UTC(2020, 0, 1) })
    .run();
  const later = await owner.send("GET", "/api/astra");
  expect(await later.json()).toMatchObject({ problem: null });
});

test("one attempt can ask once, and a later attempt adds to the bill", async () => {
  const { id, lease } = await start();
  openai.next(good(), good());
  expect((await interpret(lease)).status).toBe(200);
  expect((await interpret(lease)).status).toBe(204);
  expect(openai.sent).toHaveLength(1);
  expect((await owner.song(id)).astra?.outcome).toBe("used");

  await harness.worker.fail(lease, "worker_lost", true);
  const again = await harness.worker.lease(["analyze"]);
  // Slightly different measurements, so the first answer does not fit them.
  const measuredAgain = { ...sample, durationMs: sample.durationMs + 1 };
  expect((await interpret(again, measuredAgain)).status).toBe(200);
  expect((await owner.song(id)).astra?.costUsd).toBeCloseTo(2 * USAGE_USD, 9);
});

test("a new analysis forgets what Astra did for the last one", async () => {
  const { id, lease } = await start();
  openai.next(good());
  await interpret(lease);
  await harness.worker.fail(lease, "analysis_failed");
  expect((await owner.song(id)).astra?.outcome).toBe("used");
  expect((await owner.send("POST", `/api/songs/${id}/retry`)).status).toBe(200);
  expect((await owner.song(id)).astra).toBeNull();
});

test("the lease decides: wrong token, wrong kind of job, and a song deleted meanwhile", async () => {
  const { id, lease } = await start();
  expect((await interpret({ ...lease, leaseToken: "wrong" })).status).toBe(409);
  expect(
    (await harness.worker.send("POST", `/jobs/${lease.jobId}/interpret`, { token: "x" })).status,
  ).toBe(401);
  expect(openai.sent).toEqual([]);

  openai.next(async () => {
    await owner.send("DELETE", `/api/songs/${id}`);
    return good();
  });
  expect((await interpret(lease)).status).toBe(409);
  // It was still paid for.
  expect(harness.db.select().from(astraCall).all()).toMatchObject([{ cost: USAGE_USD * 1e9 }]);

  const ready = await readySong(harness, "second@example.com");
  await ready.owner.json("POST", `/api/songs/${ready.id}/rearrange`, {
    revision: 1,
    tuning: demoSong().tuning,
    capo: 0,
    transpose: 0,
  });
  const rearrange = await harness.worker.lease(["rearrange"]);
  expect((await interpret(rearrange)).status).toBe(400);
});

test.each<[string, object]>([
  ["beats that do not rise", { beatsMs: [0, 500, 500] }],
  ["a downbeat past the last beat", { downbeats: [8] }],
  ["an unknown field", { extra: 1 }],
])("measurements with %s are refused before any money is spent", async (_, change) => {
  const { lease } = await start();
  expect((await interpret(lease, { ...sample, ...change })).status).toBe(400);
  expect(openai.sent).toEqual([]);
});

test("a song without beats or notes is not worth a call", async () => {
  const { id, lease } = await start();
  expect((await interpret(lease, evidence({ beats: 0 }))).status).toBe(204);
  expect(openai.sent).toEqual([]);
  expect((await owner.song(id)).astra).toBeNull();
});

test("a failed passage stops the ones that have not been sent, and all sent ones are billed", async () => {
  const long = evidence({
    beats: 4000,
    notes: Array.from({ length: 8000 }, (_, i) => note(i * 250, 45 + (i % 20), 0.9)),
  });
  const { id, lease } = await start();
  openai.next(
    answer("nonsense"),
    ...Array.from({ length: 3 }, () => () => Bun.sleep(20).then(() => answer(reply()))),
  );
  expect((await interpret(lease, long)).status).toBe(204);
  expect(openai.sent).toHaveLength(4);
  expect((await owner.song(id)).astra?.costUsd).toBeCloseTo(4 * USAGE_USD, 9);
});

test("the largest measurements the contract allows fit through the door", async () => {
  const largest = evidence({
    beats: 8000,
    notes: Array.from({ length: 12_000 }, (_, i) => note(i * 333.333333333, 60, 0.123456789012)),
    chords: Array.from({ length: 4000 }, (_, i) => ({
      startMs: i * 1000.123456789,
      endMs: i * 1000.123456789 + 1000,
      symbol: "C#m7b5(add11)/G#",
      confidence: 0.123456789012,
    })),
  });
  const { lease } = await start(await harness.client("member@example.com"));
  expect((await interpret(lease, largest)).status).toBe(204);
});

test("neither the title, the notes, the tips nor the keys reach the log", async () => {
  const { lease } = await start(owner, "Very private title");
  openai.next(good());
  await interpret(lease);
  const log = harness.logs.join("\n");
  expect(log).toContain("astra call");
  for (const secret of ["Very private", "Keep the bass", OWN_KEY, "C3 C4", "secrets-key"])
    expect(log).not.toContain(secret);
});

test("a recording has no way in: only measurements are accepted", async () => {
  const { lease } = await start();
  const form = new FormData();
  form.set("evidence", JSON.stringify(sample));
  form.set("recording", new Blob([new Uint8Array(4000)]));
  expect((await harness.worker.job(lease, "POST", "interpret", form)).status).toBe(400);
  expect(openai.sent).toEqual([]);

  openai.next(good());
  expect((await interpret(lease)).status).toBe(200);
  // Text only, in every message.
  for (const { content } of openai.sent[0]?.body.input ?? []) expect(content).toBeString();
});

test("a retry with the same evidence gets the same answer without paying again", async () => {
  const { id, lease } = await start();
  openai.next(good());
  const first = await (await interpret(lease)).json();
  await harness.worker.fail(lease, "worker_lost", true);

  const retry = await harness.worker.lease(["analyze"]);
  expect(await (await interpret(retry)).json()).toEqual(first);
  expect(openai.sent).toHaveLength(1);
  await harness.worker.complete(retry, demoSong());
  expect((await owner.song(id)).astra).toMatchObject({ outcome: "used", costUsd: USAGE_USD });
});
