import { afterEach, beforeEach, expect, test } from "bun:test";
import { type AstraStatus, AstraStatusSchema, type UserView } from "@fretsight/schema";
import { eq } from "drizzle-orm";
import { KeyVault } from "../src/astra/key-vault.ts";
import { astraSettings, user } from "../src/db/schema.ts";
import { FakeOpenAi, refusal } from "./fake-openai.ts";
import { type Client, createHarness, type Harness } from "./harness.ts";

// Made up. Joined here because GitHub refuses pushes with anything shaped like a real key.
const KEY = ["sk", "proj", "abcdefghijklmnopqrstuvwxyz0123456789WXYZ"].join("-");
const SERVER_KEY = "sk-server-0123456789abcdefghijklmnopqrstuv";

let openai: FakeOpenAi;
let harness: Harness;
beforeEach(async () => {
  openai = new FakeOpenAi();
  harness = await createHarness({
    config: { openaiApiKey: SERVER_KEY },
    deps: { openAiFetcher: openai.fetch },
  });
});
afterEach(() => harness[Symbol.asyncDispose]());

const status = async (client: Client): Promise<AstraStatus> =>
  AstraStatusSchema.parse(await (await client.send("GET", "/api/astra")).json());
const saveKey = (client: Client, key = KEY) => client.json("PUT", "/api/astra/key", { key });
const errorCode = async (response: Response): Promise<unknown> =>
  ((await response.json()) as { error: { code: string } }).error.code;

test("a sealed key opens only for its user, with the same secret, and unchanged", () => {
  const vault = new KeyVault("s".repeat(32));
  const sealed = vault.seal("anna", KEY);
  expect(sealed).not.toContain(KEY.slice(0, 12));
  expect(vault.open("anna", sealed)).toBe(KEY);
  expect(vault.open("ben", sealed)).toBeNull();
  expect(new KeyVault("t".repeat(32)).open("anna", sealed)).toBeNull();
  const last = sealed.at(-2) === "A" ? "B" : "A";
  expect(vault.open("anna", `${sealed.slice(0, -2)}${last}${sealed.slice(-1)}`)).toBeNull();
  for (const junk of ["", "v1", "v1.", "v2.abc", "nonsense"])
    expect(vault.open("anna", junk)).toBeNull();
  // A fresh nonce each time, so equal keys do not look equal.
  expect(vault.seal("anna", KEY)).not.toBe(sealed);
});

test("a key is checked, stored sealed, and never comes back", async () => {
  const anna = await harness.client("anna@example.com");
  const response = await saveKey(anna, `  ${KEY}\n`);
  expect(response.status).toBe(200);
  const text = await response.text();
  expect(JSON.parse(text)).toEqual({
    source: "own",
    keyHint: "WXYZ",
    spentUsd: 0,
    capUsd: null,
    problem: null,
    sendsAudio: true,
  });
  // Once for every model we use.
  expect(openai.checked).toEqual([KEY, KEY]);
  expect(openai.sent).toEqual([]);
  const rows = JSON.stringify(harness.db.select().from(astraSettings).all());
  expect(rows).toContain("WXYZ");
  for (const place of [text, rows, harness.logs.join("\n")])
    expect(place).not.toContain(KEY.slice(3, 20));

  const removed = await anna.send("DELETE", "/api/astra/key");
  // The first user is the admin, so the server's key takes over.
  expect(await removed.json()).toMatchObject({ source: "server", keyHint: null });
  expect(harness.db.select().from(astraSettings).get()).toMatchObject({
    sealedKey: null,
    keyHint: null,
  });
});

test.each([
  [401, "invalid_api_key", 424, "astra_key_rejected"],
  [404, "model_not_found", 424, "astra_key_rejected"],
  [403, "unsupported_country", 424, "astra_key_rejected"],
  [500, "server_error", 503, "astra_failed"],
])("a key that OpenAI answers with %i is not saved", async (from, code, to, ours) => {
  const anna = await harness.client("anna@example.com");
  openai.modelStatus = () => refusal(from, code);
  const response = await saveKey(anna);
  expect(response.status).toBe(to);
  const text = await response.text();
  expect((JSON.parse(text) as { error: { code: string } }).error.code).toBe(ours);
  expect(text).not.toContain("sk-leaked");
  expect(harness.logs.join("\n")).not.toContain("sk-leaked");
  expect((await status(anna)).source).toBe("server");
});

test("a restricted key that may not look up models is accepted", async () => {
  const anna = await harness.client("anna@example.com");
  openai.modelStatus = () =>
    Response.json(
      { error: { message: "Missing scopes: api.model.read", code: null } },
      { status: 403 },
    );
  expect((await saveKey(anna)).status).toBe(200);
});

test("text that is no key is refused without asking OpenAI, and is not repeated", async () => {
  const anna = await harness.client("anna@example.com");
  const response = await saveKey(anna, "my secret password");
  expect(response.status).toBe(400);
  expect(await response.text()).not.toContain("password");
  expect(openai.checked).toEqual([]);
});

test("trying out many keys is limited", async () => {
  const anna = await harness.client("anna@example.com");
  openai.modelStatus = () => refusal(401, "invalid_api_key");
  const codes: number[] = [];
  for (let i = 0; i < 7; i++) codes.push((await saveKey(anna)).status);
  expect(codes).toEqual([424, 424, 424, 424, 424, 429, 429]);
});

test("the server's key is for the admin and for people the admin allows", async () => {
  const admin = await harness.client("admin@example.com");
  const ben = await harness.client("ben@example.com");
  expect((await status(admin)).source).toBe("server");
  expect((await status(ben)).source).toBe("none");

  const users = (await (await admin.send("GET", "/api/users")).json()) as UserView[];
  expect(
    users.map(({ email, admin: isAdmin, sharedAstra }) => [email, isAdmin, sharedAstra]),
  ).toEqual([
    ["admin@example.com", true, true],
    ["ben@example.com", false, false],
  ]);
  const benId = users[1]?.id ?? "";
  const share = (sharedAstra: boolean) =>
    admin.json("PATCH", `/api/users/${benId}`, { sharedAstra });
  expect(await (await share(true)).json()).toMatchObject({ id: benId, sharedAstra: true });
  expect((await status(ben)).source).toBe("server");
  await share(false);
  expect((await status(ben)).source).toBe("none");
});

test("only the admin can see or change people", async () => {
  const admin = await harness.client("admin@example.com");
  const ben = await harness.client("ben@example.com");
  const benId = harness.db.select().from(user).where(eq(user.email, "ben@example.com")).get()?.id;
  expect((await ben.send("GET", "/api/users")).status).toBe(403);
  const grab = await ben.json("PATCH", `/api/users/${benId}`, { sharedAstra: true });
  expect(grab.status).toBe(403);
  expect((await status(ben)).source).toBe("none");
  expect((await harness.request("/api/users")).status).toBe(401);
  expect((await harness.request("/api/astra")).status).toBe(401);
  expect((await admin.json("PATCH", "/api/users/nobody", { sharedAstra: true })).status).toBe(404);
  // Nothing else about a person can be changed here.
  const promote = await admin.json("PATCH", `/api/users/${benId}`, {
    sharedAstra: true,
    admin: true,
  });
  expect(promote.status).toBe(400);
});

test("each user sees only their own settings", async () => {
  const anna = await harness.client("anna@example.com");
  const ben = await harness.client("ben@example.com");
  await saveKey(ben);
  await ben.json("PATCH", "/api/astra", { capUsd: 2.5 });
  expect(await status(anna)).toMatchObject({ source: "server", keyHint: null, capUsd: null });
  expect(await status(ben)).toMatchObject({ source: "own", keyHint: "WXYZ", capUsd: 2.5 });
  await ben.json("PATCH", "/api/astra", { capUsd: null });
  expect((await status(ben)).capUsd).toBeNull();
  expect(await errorCode(await ben.json("PATCH", "/api/astra", { capUsd: 0.1 }))).toBe(
    "invalid_request",
  );
});

test("a key goes away with its account", async () => {
  const anna = await harness.client("anna@example.com");
  await saveKey(anna);
  harness.db.delete(user).where(eq(user.email, "anna@example.com")).run();
  expect(harness.db.select().from(astraSettings).all()).toEqual([]);
});
