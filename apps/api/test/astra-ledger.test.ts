import { afterEach, beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { AstraError } from "../src/astra/errors.ts";
import { type Account, Ledger } from "../src/astra/ledger.ts";
import { type AstraRequest, OpenAiClient } from "../src/astra/openai.ts";
import { PRICES, toNanos, usageCost } from "../src/astra/prices.ts";
import { runAstra, worstCost } from "../src/astra/session.ts";
import { astraCall, user } from "../src/db/schema.ts";
import { createLogger } from "../src/log.ts";
import { answer, FakeOpenAi, refusal, USAGE_USD } from "./fake-openai.ts";
import { createHarness, type Harness } from "./harness.ts";

const HOUR = 3_600_000;
let harness: Harness;
let time: number;
let ledger: Ledger;
let openai: FakeOpenAi;
let logs: string[];
let slept: number[];
const ids: string[] = [];

beforeEach(async () => {
  harness = await createHarness();
  time = Date.UTC(2026, 11, 24);
  ledger = new Ledger(harness.db, () => time);
  openai = new FakeOpenAi();
  logs = [];
  slept = [];
  for (const email of ["anna@example.com", "ben@example.com"]) await harness.signUp(email);
  ids.splice(
    0,
    2,
    ...harness.db
      .select({ id: user.id })
      .from(user)
      .all()
      .map(({ id }) => id),
  );
});
afterEach(() => harness[Symbol.asyncDispose]());

const account = (payer: "own" | "server", capUsd: number | null, person = 0): Account => ({
  userId: ids[person] ?? "",
  payer,
  cap: capUsd === null ? null : toNanos(capUsd),
});
const refused = (run: () => unknown): boolean => {
  try {
    run();
    return false;
  } catch (error) {
    if (error instanceof AstraError && error.code === "astra_over_cap") return true;
    throw error;
  }
};
const usd = toNanos;

const request: AstraRequest = {
  model: "gpt-6.3-astra",
  effort: "low",
  messages: [{ role: "user", content: "private words" }],
  format: { name: "x", schema: { type: "object" } },
  maxOutputTokens: 1000,
};
const run = (capUsd: number | null, reserve = worstCost(request), sent = request) =>
  runAstra(
    {
      client: new OpenAiClient(openai.fetch),
      ledger,
      log: createLogger((line) => void logs.push(line)),
      sleep: (ms) => Promise.resolve(void slept.push(ms)),
    },
    { ...account("own", capUsd), apiKey: "sk-the-key" },
    { purpose: "coach", reserve, totalMs: 60_000, callMs: 30_000 },
    async (session) => (await session.ask(sent)).text,
  );
const rows = () => harness.db.select().from(astraCall).all();

test("every kind of token has its own price", () => {
  expect(PRICES).toEqual({
    "gpt-6.3-astra": { input: 8, cacheWrite: 10, cachedInput: 0.4, output: 40 },
    "gpt-6.2-sol": { input: 2, cacheWrite: 2.5, cachedInput: 0.1, output: 10 },
  });
  const nothing = { inputTokens: 1_000_000, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 0 };
  const all = 1_000_000;
  expect(usageCost("gpt-6.3-astra", nothing)).toBe(usd(8));
  expect(usageCost("gpt-6.3-astra", { ...nothing, cacheWriteTokens: all })).toBe(usd(10));
  expect(usageCost("gpt-6.3-astra", { ...nothing, cachedTokens: all })).toBe(usd(0.4));
  expect(usageCost("gpt-6.2-sol", { ...nothing, outputTokens: all })).toBe(usd(12));
  // A real call of 2026-12-24, when all input was still written to the cache.
  const real = { inputTokens: 6379, cachedTokens: 0, cacheWriteTokens: 6376, outputTokens: 233 };
  expect(usageCost("gpt-6.3-astra", real)).toBe(usd(0.073104));
});

test("input that OpenAI did not write to its cache is billed at the plain price", async () => {
  const details = { cached_tokens: 0, cache_write_tokens: 0 };
  const plain = { input_tokens: 1000, input_tokens_details: details, output_tokens: 100 };
  openai.next(answer("hello", plain), answer("hello"));
  expect(await run(1)).toMatchObject({ ok: true, costUsd: 0.012 });
  // Without the details we count the most it can be.
  expect(await run(1)).toMatchObject({ ok: true, costUsd: USAGE_USD });
});

test("reservations count until they are settled, then the real cost does", () => {
  const anna = account("own", 1);
  const first = ledger.reserve(anna, "coach", usd(0.7));
  expect(refused(() => ledger.reserve(anna, "coach", usd(0.4)))).toBe(true);
  expect(ledger.spentBy(ids[0] ?? "")).toBe(usd(0.7));
  first.charge(usd(0.1));
  first.settle();
  expect(ledger.spentBy(ids[0] ?? "")).toBe(usd(0.1));
  // Exactly up to the cap is allowed, one billionth more is not.
  expect(refused(() => ledger.reserve(anna, "coach", usd(0.9) + 1))).toBe(true);
  ledger.reserve(anna, "coach", usd(0.9));
});

test("a reservation can grow up to the cap, and stays as it was when it cannot", () => {
  const work = ledger.reserve(account("own", 1), "coach", usd(0.6));
  expect(refused(() => work.grow(usd(0.5)))).toBe(true);
  expect(work.left).toBe(usd(0.6));
  work.grow(usd(0.4));
  expect(work.left).toBe(usd(1));
  expect(ledger.spentBy(ids[0] ?? "")).toBe(usd(1));
});

test("a call the server did not live to see the end of stays at its worst case", () => {
  ledger.reserve(account("server", 5), "interpret", usd(4));
  // After a restart there is a new ledger on the same database.
  const restarted = new Ledger(harness.db, () => time);
  expect(refused(() => restarted.reserve(account("server", 5), "coach", usd(1.5)))).toBe(true);
  expect(restarted.spentBy(ids[0] ?? "")).toBe(usd(4));
});

test("the server's budget is shared by everyone, and a personal cap is not", () => {
  ledger.reserve(account("server", 5, 0), "interpret", usd(4));
  expect(refused(() => ledger.reserve(account("server", 5, 1), "coach", usd(2)))).toBe(true);
  // Spending on the server's key does not eat into the cap for one's own key, nor does Ben's key.
  ledger.reserve(account("own", 1, 1), "coach", usd(1));
  ledger.reserve(account("own", 1, 0), "coach", usd(1));
  expect(ledger.spentBy(ids[0] ?? "")).toBe(usd(5));
  ledger.reserve(account("own", null, 0), "coach", usd(500));
});

test("deleting an account does not give the server's budget its money back", () => {
  ledger.reserve(account("server", 5, 1), "interpret", usd(4));
  harness.db
    .delete(user)
    .where(eq(user.id, ids[1] ?? ""))
    .run();
  expect(refused(() => ledger.reserve(account("server", 5, 0), "coach", usd(2)))).toBe(true);
});

test("a new month in UTC starts from zero", () => {
  const anna = account("own", 1);
  time = Date.UTC(2026, 11, 31, 23, 59);
  ledger.reserve(anna, "coach", usd(1));
  expect(refused(() => ledger.reserve(anna, "coach", 1))).toBe(true);
  time += HOUR;
  expect(ledger.spentBy(ids[0] ?? "")).toBe(0);
  ledger.reserve(anna, "coach", usd(1));
});

test("an answered call is billed by its usage", async () => {
  openai.next(answer("hello"));
  expect(await run(1)).toEqual({ ok: true, value: "hello", costUsd: USAGE_USD });
  expect(rows()).toMatchObject([{ cost: usd(USAGE_USD), reserved: worstCost(request) }]);
});

test("nothing is sent when the worst case does not fit", async () => {
  expect(await run(0.5, usd(0.6))).toEqual({ ok: false, code: "astra_over_cap", costUsd: 0 });
  expect(openai.sent).toEqual([]);
  expect(rows()).toEqual([]);
});

test("a request so long that it would be billed at double rates is not sent", async () => {
  const messages = [{ role: "user" as const, content: "é".repeat(150_000) }];
  const outcome = await run(null, usd(1), { ...request, messages });
  expect(outcome).toEqual({ ok: false, code: "astra_failed", costUsd: 0 });
  expect(openai.sent).toEqual([]);
});

test("many calls at once cannot pass the cap together", async () => {
  const worst = worstCost(request);
  openai.next(...Array.from({ length: 20 }, () => () => Bun.sleep(5).then(() => answer("ok"))));
  const outcomes = await Promise.all(Array.from({ length: 20 }, () => run((worst * 3.5) / 1e9)));
  expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(3);
  expect(openai.sent).toHaveLength(3);
});

test("a call without usage, and one that times out, cost their worst case", async () => {
  const worst = worstCost(request) / 1e9;
  openai.next(answer("hello", null));
  expect(await run(1)).toMatchObject({ ok: true, costUsd: worst });
  openai.next(new DOMException("too slow", "TimeoutError"));
  expect(await run(1)).toEqual({ ok: false, code: "astra_failed", costUsd: worst });
  expect(openai.sent).toHaveLength(2);
});

test("a request that never left this machine is free", async () => {
  openai.next(Object.assign(new TypeError("no network"), { code: "ENOTFOUND" }));
  expect(await run(1)).toEqual({ ok: false, code: "astra_failed", costUsd: 0 });
  expect(rows()).toMatchObject([{ cost: 0 }]);
});

test("a rate limit is tried once more, and only once", async () => {
  openai.next(refusal(429, "rate_limit_exceeded"), answer("hello"));
  expect(await run(1)).toMatchObject({ ok: true, costUsd: USAGE_USD });
  openai.next(refusal(429, "slow_down"), refusal(429, "slow_down"));
  expect(await run(1)).toEqual({ ok: false, code: "astra_failed", costUsd: 0 });
  expect(openai.sent).toHaveLength(4);
});

test("the provider's advice on retrying is followed", async () => {
  openai.next(refusal(429, "slow_down", { "retry-after": "7" }), answer("hello"));
  expect(await run(1)).toMatchObject({ ok: true });
  expect(slept).toEqual([7000]);
  // An hour is longer than anybody waits here.
  openai.next(refusal(429, "slow_down", { "retry-after": "3600" }));
  expect(await run(1)).toMatchObject({ ok: false });
  openai.next(refusal(503, "server_is_overloaded", { "x-should-retry": "false" }));
  expect(await run(1)).toMatchObject({ ok: false });
  expect(slept).toHaveLength(1);
});

test("a server error may have been billed, so its retry needs money of its own", async () => {
  const worst = worstCost(request);
  openai.next(refusal(500, "server_error"), answer("hello"));
  expect(await run(1)).toMatchObject({ ok: true, costUsd: (worst + usd(USAGE_USD)) / 1e9 });
  // Now with a cap that has room for one call only.
  harness.db.delete(astraCall).run();
  openai.next(refusal(503, "server_is_overloaded"));
  expect(await run((worst * 1.5) / 1e9)).toMatchObject({ ok: false, costUsd: worst / 1e9 });
  expect(openai.sent).toHaveLength(3);
});

test.each([
  [401, "invalid_api_key", "astra_key_rejected"],
  [403, "forbidden", "astra_key_rejected"],
  [429, "credit_balance_exhausted", "astra_no_credit"],
  [429, "insufficient_quota", "astra_no_credit"],
  [429, "project_spend_limit_exceeded", "astra_no_credit"],
  [400, "invalid_request_error", "astra_failed"],
] as const)("%i %s becomes %s at once and for free", async (status, code, ours) => {
  openai.next(refusal(status, code));
  expect(await run(1)).toEqual({ ok: false, code: ours, costUsd: 0 });
  expect(openai.sent).toHaveLength(1);
});

test("a cut-off answer and a refusal are failures that were still billed", async () => {
  const usage = { input_tokens: 1000, output_tokens: 100 };
  openai.next(Response.json({ status: "incomplete", usage, output: [] }));
  expect(await run(1)).toEqual({ ok: false, code: "astra_failed", costUsd: USAGE_USD });
  const content = [{ type: "refusal", refusal: "No." }];
  openai.next(
    Response.json({ status: "completed", usage, output: [{ type: "message", content }] }),
  );
  expect(await run(1)).toEqual({ ok: false, code: "astra_failed", costUsd: USAGE_USD });
});

test("requests are strict, unstored, uncached and bounded", async () => {
  openai.next(answer("hello"));
  await run(1);
  expect(openai.sent[0]).toMatchObject({
    url: "https://api.openai.com/v1/responses",
    key: "sk-the-key",
    body: {
      model: "gpt-6.3-astra",
      store: false,
      max_output_tokens: 1000,
      reasoning: { effort: "low" },
      prompt_cache_options: { mode: "explicit" },
      text: { format: { type: "json_schema", strict: true, name: "x" } },
    },
  });
});

test("the log has counts and codes, never the key, the prompt, the reply or OpenAI's message", async () => {
  openai.next(answer("private reply"), refusal(401, "invalid_api_key"));
  await run(1);
  await run(1);
  const log = logs.join("\n");
  expect(log).toContain('"inputTokens":1000');
  expect(log).toContain('"model":"gpt-6.3-astra"');
  expect(log).toContain('"cacheWriteTokens":1000');
  expect(log).toContain("astra_key_rejected");
  for (const secret of ["sk-the-key", "private words", "private reply", "sk-leaked", "org-secret"])
    expect(log).not.toContain(secret);
});
