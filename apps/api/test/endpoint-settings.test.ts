import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { AstraStatus } from "@fretsight/schema";
import { astraSettings } from "../src/db/schema.ts";
import { chatError, completion, FakeEndpoint } from "./fake-endpoint.ts";
import { answer, FakeOpenAi } from "./fake-openai.ts";
import { type Client, createHarness, type Harness, OWN_KEY, readySong } from "./harness.ts";

// Somebody's own AI in their own settings, and attempts to get at its key.

const URL_A = "http://localhost:11434/v1";
const URL_B = "http://192.168.1.20:1234/v1";
const KEY = "lm-studio-secret";

let openai: FakeOpenAi;
let ai: FakeEndpoint;
let harness: Harness;
let player: Client;
const start = async (publicServer: boolean) => {
  openai = new FakeOpenAi();
  ai = new FakeEndpoint();
  harness = await createHarness({
    config: { publicServer },
    deps: { openAiFetcher: openai.fetch, endpointFetcher: ai.fetch },
  });
  // The first account is the admin, and nothing here may depend on being that.
  await harness.client("admin@example.com");
  player = await harness.client("player@example.com");
};
beforeEach(() => start(false));
afterEach(() => harness[Symbol.asyncDispose]());

const status = async (client = player): Promise<AstraStatus> =>
  (await client.send("GET", "/api/astra")).json() as Promise<AstraStatus>;
const save = (changes: object = {}, client = player) =>
  client.json("PUT", "/api/astra/endpoint", {
    url: URL_A,
    model: "small:4b",
    checkSongs: false,
    ...changes,
  });
const tryOut = (changes: object = {}, client = player) =>
  client.json("POST", "/api/astra/endpoint/test", { url: URL_A, model: null, ...changes });
const choose = (provider: string) => player.json("PUT", "/api/astra/provider", { provider });
const saveOpenAiKey = () => player.json("PUT", "/api/astra/key", { key: OWN_KEY });
const hello = { onTopic: true, text: "Hello.", summary: null, bars: [], chords: [] };
const ask = (client: Client, id: string) =>
  client.json("POST", `/api/songs/${id}/coach`, {
    revision: 1,
    arrangement: "original",
    message: "Hi",
    range: null,
    history: [],
  });

test("anybody can use an AI of their own, without a key and without the admin", async () => {
  expect(await status()).toMatchObject({ source: "none", endpoint: null });
  const saved = await save({ url: `${URL_A}/` });
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual({
    source: "endpoint",
    keyHint: null,
    spentUsd: 0,
    capUsd: null,
    problem: null,
    endpoint: { url: URL_A, model: "small:4b", checkSongs: false, hasKey: false },
  });
  // Saving asks nobody: that computer may be switched off right now.
  expect([ai.sent, ai.asked]).toEqual([[], []]);
});

test("it is only for the person who set it up", async () => {
  await save({ key: KEY });
  const other = await harness.client("other@example.com");
  expect(await status(other)).toMatchObject({ source: "none", endpoint: null });
  await tryOut({}, other);
  expect(ai.asked.map(({ key }) => key)).toEqual([null]);
});

test.each([
  { url: "localhost:11434/v1" },
  { url: "ftp://localhost/v1" },
  { url: `http://name:${KEY}@localhost/v1` },
  { url: `http://localhost/v1?key=${KEY}` },
  { model: "" },
  { model: "a\nb" },
  { key: `${KEY}\r\nx-other: 1` },
  { key: "" },
  { checkSongs: undefined },
  { shared: true },
])("refuses %j, and repeats nothing of it", async (changes) => {
  const response = await save(changes);
  expect(response.status).toBe(400);
  expect(await response.text()).not.toContain(KEY);
  expect((await status()).endpoint).toBeNull();
});

describe("the key", () => {
  const sealed = () => harness.db.select().from(astraSettings).get()?.endpointSealedKey ?? null;
  const keyUsed = async (changes: object = {}) => {
    ai.asked.length = 0;
    expect((await tryOut(changes)).status).toBe(200);
    return ai.asked[0]?.key;
  };

  test("is never shown again, not even its end, and is sealed in the database", async () => {
    const response = await save({ key: KEY });
    const text = (await response.text()) + JSON.stringify(await status());
    expect(text).toContain('"hasKey":true');
    expect(text).not.toContain("cret");
    expect(JSON.stringify(harness.db.select().from(astraSettings).all())).not.toContain("cret");
  });

  test("stays when only the model changes, and goes when it is taken out", async () => {
    await save({ key: KEY });
    await save({ model: "big:30b" });
    expect(await keyUsed()).toBe(`Bearer ${KEY}`);
    await save({ key: null });
    expect(await status()).toMatchObject({ endpoint: { hasKey: false } });
    expect(await keyUsed()).toBeNull();
  });

  test("can be deleted alone, which chooses nothing and changes nothing else", async () => {
    await save({ key: KEY, checkSongs: true });
    await saveOpenAiKey();
    const response = await player.send("DELETE", "/api/astra/endpoint/key");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      source: "own",
      endpoint: { url: URL_A, model: "small:4b", checkSongs: true, hasKey: false },
    });
    await choose("endpoint");
    expect(await keyUsed()).toBeNull();
  });

  test("is deleted with a new address, and does not come back with the old one", async () => {
    await save({ key: KEY });
    await save({ url: URL_B });
    expect(await status()).toMatchObject({ endpoint: { url: URL_B, hasKey: false } });
    expect(sealed()).toBeNull();
    await save({ url: URL_A });
    expect(await keyUsed()).toBeNull();
  });

  test("is not sent to another address that is only being tried out", async () => {
    await save({ key: KEY });
    for (const url of [
      URL_B,
      "http://localhost:11435/v1",
      "https://localhost:11434/v1",
      `${URL_A}/x`,
    ])
      expect(await keyUsed({ url })).toBeNull();
    // The same address in other letters is the same address.
    expect(await keyUsed({ url: "HTTP://LOCALHOST:11434/v1/" })).toBe(`Bearer ${KEY}`);
    expect(await keyUsed({ key: null })).toBeNull();
    expect(await keyUsed({ key: "another" })).toBe("Bearer another");
  });

  test("cannot be opened for an address that somebody put into the database", async () => {
    const { owner, id } = await readySong(harness);
    await save({ key: KEY }, owner);
    harness.db.update(astraSettings).set({ endpointUrl: URL_B }).run();
    const response = await ask(owner, id);
    expect(response.status).toBe(424);
    expect(await response.text()).toContain("endpoint_key");
    expect([ai.sent, ai.asked]).toEqual([[], []]);
  });
});

describe("choosing between OpenAI and an own AI", () => {
  test("keeps both, and uses the one that was set up or chosen last", async () => {
    await saveOpenAiKey();
    await player.json("PATCH", "/api/astra", { capUsd: 5 });
    await save({ key: KEY });
    expect(await status()).toMatchObject({ source: "endpoint", keyHint: OWN_KEY.slice(-4) });
    expect(await (await choose("openai")).json()).toMatchObject({ source: "own", capUsd: 5 });
    expect(await (await choose("endpoint")).json()).toMatchObject({
      source: "endpoint",
      endpoint: { hasKey: true },
    });
    await saveOpenAiKey();
    expect((await status()).source).toBe("own");
  });

  test("one that is not set up cannot be chosen", async () => {
    expect((await choose("endpoint")).status).toBe(409);
    expect((await choose("openai")).status).toBe(409);
    expect((await choose("other")).status).toBe(400);
  });

  test("deleting the own AI goes back to the key, and deleting the key leaves the own AI", async () => {
    await saveOpenAiKey();
    await save({ key: KEY });
    await player.send("DELETE", "/api/astra/key");
    expect(await status()).toMatchObject({ source: "endpoint", keyHint: null });
    const deleted = await player.send("DELETE", "/api/astra/endpoint");
    expect(await deleted.json()).toMatchObject({ source: "none", endpoint: null });
    expect(harness.db.select().from(astraSettings).get()).toMatchObject({
      endpointUrl: null,
      endpointSealedKey: null,
      endpointModel: null,
    });
  });

  test("an OpenAI key that is still being checked does not win over a later choice", async () => {
    const gate = Promise.withResolvers<undefined>();
    const started = Promise.withResolvers<undefined>();
    openai.modelStatus = async () => {
      started.resolve(undefined);
      await gate.promise;
      return Response.json({});
    };
    const saving = saveOpenAiKey();
    await started.promise;
    await save();
    gate.resolve(undefined);
    expect((await saving).status).toBe(409);
    expect(await status()).toMatchObject({ source: "endpoint", keyHint: null });
  });

  test("a problem with the own AI never sends the song to OpenAI", async () => {
    const { owner, id } = await readySong(harness);
    await owner.json("PUT", "/api/astra/key", { key: OWN_KEY });
    await save({}, owner);
    ai.next(chatError(401, "no"));
    expect((await ask(owner, id)).status).toBe(424);
    expect(openai.sent).toEqual([]);
  });
});

describe("trying out", () => {
  test("lists the models and says what is wrong, without the server's own words", async () => {
    ai.next(chatError(404, "model 'x' not found"));
    const response = await tryOut({ model: "x" });
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({
      models: ["small:4b", "big:30b"],
      problem: "endpoint_model",
      contextTokens: null,
    });
    expect((await status()).endpoint).toBeNull();
  });

  test("is limited, because each try asks another computer", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await tryOut()).status);
    expect(codes.filter((code) => code === 429)).toHaveLength(2);
  });
});

describe("with PUBLIC_SERVER", () => {
  beforeEach(async () => {
    await harness[Symbol.asyncDispose]();
    await start(true);
  });

  test("nobody can save, try or choose an own AI", async () => {
    for (const response of [await save(), await tryOut(), await choose("endpoint")])
      expect(response.status).toBe(403);
    expect([ai.sent, ai.asked]).toEqual([[], []]);
    expect(await status()).toMatchObject({ source: "none", endpoint: null });
  });

  test("one that was saved before is not used, and the key is only used once chosen", async () => {
    const { owner, id } = await readySong(harness);
    await owner.json("PUT", "/api/astra/key", { key: OWN_KEY });
    harness.db
      .update(astraSettings)
      .set({ provider: "endpoint", endpointUrl: URL_A, endpointModel: "small:4b" })
      .run();
    expect(await status(owner)).toMatchObject({ source: "none", endpoint: null });
    expect((await ask(owner, id)).status).toBe(403);
    expect([ai.sent, openai.sent]).toEqual([[], []]);
    await owner.json("PUT", "/api/astra/provider", { provider: "openai" });
    openai.next(answer(hello));
    expect((await ask(owner, id)).status).toBe(200);
    expect(ai.sent).toEqual([]);
  });
});

test("the log has neither the address, the model, the key nor what the server said", async () => {
  const { owner, id } = await readySong(harness);
  await save({ url: "http://secret-machine:1234/v1", model: "secret-model", key: KEY }, owner);
  harness.logs.length = 0;
  const failure = Object.assign(new Error(`connect secret-machine ${KEY}`), {
    code: "EVIL secret",
  });
  ai.next(completion(hello), chatError(401, `Bad key ${KEY}`), failure);
  for (let i = 0; i < 3; i++) await ask(owner, id);
  const log = harness.logs.join("\n");
  expect(log.match(/endpoint call/g)).toHaveLength(3);
  expect(log).not.toMatch(/secret/i);
});
