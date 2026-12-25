import { afterEach, beforeEach, expect, test } from "bun:test";
import type { AstraStatus, UserView } from "@fretsight/schema";
import { eq } from "drizzle-orm";
import { AstraError } from "../src/astra/errors.ts";
import { placeNotes } from "../src/astra/interpret/evidence.ts";
import { type Account, Ledger } from "../src/astra/ledger.ts";
import { type AstraRequest, OpenAiClient } from "../src/astra/openai.ts";
import { toNanos } from "../src/astra/prices.ts";
import { astraCall, song } from "../src/db/schema.ts";
import { evidence, note, reply } from "./astra-samples.ts";
import { answer, COACH_USAGE_USD, FakeOpenAi, refusal, USAGE_USD } from "./fake-openai.ts";
import { type Client, createHarness, demoSong, type Harness, readySong } from "./harness.ts";

// Attempts to spend more than allowed, somebody else's money, or money nobody wants spent any more.

const SERVER_KEY = "sk-server-0123456789abcdefghijklmnopqrstuv";
const OWN_KEY = "sk-own-0123456789abcdefghijklmnopqrstuvwxyz";
const usd = toNanos;

let openai: FakeOpenAi;
let harness: Harness;
let admin: Client;
beforeEach(async () => {
  openai = new FakeOpenAi();
  harness = await createHarness({
    config: { openaiApiKey: SERVER_KEY },
    deps: { openAiFetcher: openai.fetch },
  });
  admin = await harness.client("admin@example.com");
});
afterEach(() => harness[Symbol.asyncDispose]());

const calls = () => harness.db.select().from(astraCall).all();
const total = (): number =>
  calls().reduce((sum, { cost, reserved }) => sum + (cost ?? reserved), 0) / 1e9;
const question = { revision: 1, arrangement: "original", message: "Hi", history: [] };
const ask = (client: Client, id: string, range: object | null = { startBar: 1, endBar: 3 }) =>
  client.json("POST", `/api/songs/${id}/coach`, { ...question, range });
const coaching = (bars: object[] = []) =>
  answer({ onTopic: true, text: "Hello.", summary: null, bars, chords: [] });
/** Impossible to play, so it is sent back for a correction. */
const badBar = { bar: 2, beats: ["0+4 6:1 1:9"] };

const setShared = async (email: string, sharedAstra: boolean): Promise<void> => {
  const users = (await (await admin.send("GET", "/api/users")).json()) as UserView[];
  const id = users.find((item) => item.email === email)?.id;
  expect((await admin.json("PATCH", `/api/users/${id}`, { sharedAstra })).status).toBe(200);
};

/** Enough for sixteen requests, of which four run at a time. */
const long = evidence({
  beats: 4000,
  notes: Array.from({ length: 8000 }, (_, i) => note(i * 250, 45 + (i % 20), 0.9)),
});
const analyze = async (client: Client) => {
  const { id } = await client.upload();
  const lease = await harness.worker.lease(["analyze"]);
  const interpret = () => harness.worker.job(lease, "POST", "interpret", JSON.stringify(long));
  return { id, lease, interpret };
};
/** An answer for whichever passage was asked about, after `first` ran for the very first one. */
const passages = (first: () => Promise<unknown>): void => {
  openai.next(
    ...Array.from(
      { length: 16 },
      (_, i) => async (request: { body: { input: { content: string }[] } }) => {
        // Everything that is sent at once has gone out by the time the attack happens.
        await Bun.sleep(i === 0 ? 10 : 40);
        if (i === 0) await first();
        const beat = /passage only, beats (\d+)/.exec(
          request.body.input.at(-1)?.content ?? "",
        )?.[1];
        return answer(reply({ chords: [`${beat} G`] }));
      },
    ),
  );
};

test("money added to a December call in January counts against December's cap", () => {
  let time = Date.UTC(2026, 11, 31, 23, 59);
  const ledger = new Ledger(harness.db, () => time);
  const account: Account = { userId: null, payer: "server", cap: usd(1) };
  ledger.reserve(account, "interpret", usd(0.5));
  const late = ledger.reserve(account, "coach", usd(0.4));
  time += 120_000;
  expect(() => late.grow(usd(0.4))).toThrow(AstraError);
  late.grow(usd(0.1));
  // January is untouched by all of this.
  ledger.reserve(account, "coach", usd(1));
  time -= 120_000;
  expect(() => ledger.reserve(account, "coach", 1)).toThrow(AstraError);
});

test("setting the clock back does not bring any money back", () => {
  let time = Date.UTC(2027, 0, 1, 0, 1);
  const ledger = new Ledger(harness.db, () => time);
  const account: Account = { userId: null, payer: "server", cap: usd(1) };
  ledger.reserve(account, "coach", usd(1));
  for (const back of [60_000, 3_600_000, 40 * 86_400_000]) {
    time -= back;
    expect(() => ledger.reserve(account, "coach", 1)).toThrow(AstraError);
  }
});

test("many people at once cannot pass the server's budget together", async () => {
  harness.config.astraMonthlyBudgetUsd = 0.25;
  const people = await Promise.all(
    ["b", "c", "d", "e", "f"].map(async (name) => {
      const client = await harness.client(`${name}@example.com`);
      await setShared(`${name}@example.com`, true);
      return client;
    }),
  );
  const songs: string[] = [];
  for (const client of people) {
    songs.push((await client.upload()).id);
    await harness.worker.finishAnalysis();
  }
  let worst = 0;
  openai.next(
    ...people.map(() => async () => {
      await Bun.sleep(20);
      worst = Math.max(worst, total());
      return coaching();
    }),
  );
  const replies = await Promise.all(people.map((client, i) => ask(client, songs[i] ?? "")));
  const codes = new Set(replies.map(({ status }) => status));
  expect(codes).toEqual(new Set([200, 402]));
  expect(worst).toBeLessThanOrEqual(0.25);
});

test("when the admin takes the server's key away, a song under way stops using it", async () => {
  harness.config.astraMonthlyBudgetUsd = 100;
  const ben = await harness.client("ben@example.com");
  await setShared("ben@example.com", true);
  const { id, interpret } = await analyze(ben);
  passages(() => setShared("ben@example.com", false));
  expect((await interpret()).status).toBe(204);
  expect(openai.sent).toHaveLength(4);
  expect((await ben.song(id)).astra).toMatchObject({ outcome: "failed" });
});

test("a key deleted during a question is not used for the correction", async () => {
  const { owner, id } = await readySong(harness, "ben@example.com");
  await owner.json("PUT", "/api/astra/key", { key: OWN_KEY });
  openai.next(async () => {
    await owner.send("DELETE", "/api/astra/key");
    return coaching([badBar]);
  });
  // The first answer is paid for and still worth reading.
  const response = await ask(owner, id);
  expect(await response.json()).toMatchObject({ proposal: null, costUsd: COACH_USAGE_USD });
  expect(openai.sent).toHaveLength(1);
});

test("a cap lowered during a question holds for its second try", async () => {
  const { owner, id } = await readySong(harness, "ben@example.com");
  await owner.json("PUT", "/api/astra/key", { key: OWN_KEY });
  // $0.35 is gone already, so the lowest cap there is has room for one try, but not for two.
  openai.next(answer("nothing useful", { input_tokens: 0, output_tokens: 35_000 }));
  await ask(owner, id, null);
  openai.next(async () => {
    await owner.json("PATCH", "/api/astra", { capUsd: 0.5 });
    return refusal(503, "server_is_overloaded", { "retry-after": "0" });
  });
  expect((await ask(owner, id, null)).status).toBe(402);
  expect(openai.sent).toHaveLength(2);
  const status = (await (await owner.send("GET", "/api/astra")).json()) as AstraStatus;
  expect(status.spentUsd).toBeLessThanOrEqual(0.5);
});

test.each<[string, (id: string) => Promise<unknown>]>([
  ["deleted", (id) => admin.send("DELETE", `/api/songs/${id}`)],
  ["whose worker went silent", () => Promise.resolve(harness.advance(61_000))],
])("a song %s sends nothing more", async (_, happen) => {
  harness.config.astraMonthlyBudgetUsd = 100;
  const { id, interpret } = await analyze(admin);
  passages(() => happen(id));
  expect((await interpret()).status).toBe(409);
  expect(openai.sent).toHaveLength(4);
});

test("what a lost attempt cost still shows on the song", async () => {
  harness.config.astraMonthlyBudgetUsd = 100;
  const first = await analyze(admin);
  passages(() => Promise.resolve(harness.advance(61_000)));
  await first.interpret();
  expect((await admin.song(first.id)).astra?.costUsd).toBeCloseTo(4 * USAGE_USD, 9);
  expect(total()).toBeCloseTo(4 * USAGE_USD, 9);
});

test("a request that OpenAI gave up on may have been billed", async () => {
  const { owner, id } = await readySong(harness, "ben@example.com");
  await owner.json("PUT", "/api/astra/key", { key: OWN_KEY });
  openai.next(refusal(408, "request_timeout"));
  expect((await ask(owner, id)).status).toBe(424);
  expect(total()).toBeGreaterThan(0);
});

test("a song far too large for one question is refused without being sent or billed", async () => {
  const { owner, id } = await readySong(harness, "ben@example.com");
  await owner.json("PUT", "/api/astra/key", { key: OWN_KEY });
  const huge = demoSong();
  const [chord] = huge.chords;
  if (!chord) throw new Error("No chord");
  huge.chords = Array.from({ length: 8000 }, (_, i) => ({
    ...chord,
    id: `c${i}`,
    symbol: "C#m7b5(add11)/G#",
  }));
  huge.title = "é".repeat(200);
  harness.db.update(song).set({ analysis: huge }).where(eq(song.id, id)).run();
  expect((await ask(owner, id)).ok).toBe(false);
  expect(openai.sent).toEqual([]);
  expect(total()).toBe(0);
});

test("an answer that starts and then stalls is given up in time and counted in full", async () => {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () =>
      new Response(
        new ReadableStream({
          start: (controller) => controller.enqueue(new TextEncoder().encode('{"status":')),
        }),
      ),
  });
  try {
    const client = new OpenAiClient((_, init) => fetch(server.url, init));
    const request: AstraRequest = {
      model: "gpt-6.3-astra",
      effort: "low",
      messages: [{ role: "user", content: "x" }],
      format: { name: "x", schema: {} },
      maxOutputTokens: 10,
    };
    const start = performance.now();
    const attempt = await client.send("sk-made-up", request, 300);
    expect(attempt).toMatchObject({ ok: false, code: "astra_failed", billed: "unknown" });
    expect(performance.now() - start).toBeLessThan(3000);
  } finally {
    await server.stop(true);
  }
});

test("measurements made to be slow do not hold up everybody else", () => {
  // Every note overlaps every other one, and none is louder than the ones that are compared last.
  const dense = evidence({
    beats: 8000,
    notes: Array.from({ length: 12_000 }, (_, i) => note(0, 40 + (i % 40), 1 - i / 12_000, 9000)),
  });
  const start = performance.now();
  expect(placeNotes(dense)).toHaveLength(12_000);
  expect(performance.now() - start).toBeLessThan(700);
});
