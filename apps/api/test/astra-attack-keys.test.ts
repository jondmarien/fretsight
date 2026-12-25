import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AstraStatus, UserView } from "@fretsight/schema";
import { openDatabase } from "../src/db/client.ts";
import { astraSettings, user } from "../src/db/schema.ts";
import { createLogger } from "../src/log.ts";
import { answer, FakeOpenAi, refusal } from "./fake-openai.ts";
import { type Client, createHarness, type Harness, readySong } from "./harness.ts";

// Attempts to read a key, to use somebody else's, or to have the wrong one pay.

const SERVER_KEY = "sk-server-0123456789abcdefghijklmnopqrstuv";
const OWN_KEY = "sk-own-0123456789abcdefghijklmnopqrstuvwxyz";
const OTHER_KEY = "sk-other-0123456789abcdefghijklmnopqrstWXYZ";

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

const status = async (client: Client): Promise<AstraStatus> =>
  (await client.send("GET", "/api/astra")).json() as Promise<AstraStatus>;
const saveKey = (client: Client, key = OWN_KEY) => client.json("PUT", "/api/astra/key", { key });
const question = {
  revision: 1,
  arrangement: "original",
  message: "Hi",
  range: null,
  history: [],
};
const ask = (client: Client, id: string) => client.json("POST", `/api/songs/${id}/coach`, question);
const coaching = () =>
  answer({ onTopic: true, text: "Hello.", summary: null, bars: [], chords: [] });

const users = async (): Promise<UserView[]> =>
  (await admin.send("GET", "/api/users")).json() as Promise<UserView[]>;
const share = async (email: string, sharedAstra: boolean): Promise<void> => {
  const id = (await users()).find((item) => item.email === email)?.id;
  expect((await admin.json("PATCH", `/api/users/${id}`, { sharedAstra })).status).toBe(200);
};

test("somebody else's song costs a stranger nothing and looks the same as a missing one", async () => {
  const { id } = await readySong(harness, "owner@example.com");
  const stranger = await harness.client("stranger@example.com");
  await saveKey(stranger);
  const [theirs, missing] = [await ask(stranger, id), await ask(stranger, crypto.randomUUID())];
  expect([theirs.status, missing.status]).toEqual([404, 404]);
  expect(await theirs.text()).toBe(await missing.text());
  expect(openai.sent).toEqual([]);
});

test("the admin sees neither the key, its ending nor the spending of other people", async () => {
  const { owner, id } = await readySong(harness, "ben@example.com");
  await saveKey(owner, OTHER_KEY);
  openai.next(coaching());
  expect((await ask(owner, id)).status).toBe(200);
  const seen = JSON.stringify(await users());
  expect(seen).toContain("ben@example.com");
  for (const secret of ["WXYZ", "spent", "cap"]) expect(seen).not.toContain(secret);
  expect(await status(admin)).toMatchObject({ keyHint: null, spentUsd: 0 });
});

test("a session does not open the worker's route, and a worker token no user route", async () => {
  await admin.upload();
  const lease = await harness.worker.lease(["analyze"]);
  const path = `/worker/v1/jobs/${lease.jobId}/interpret`;
  const headers = { "x-lease-token": lease.leaseToken };
  expect((await admin.send("POST", path, { headers, body: "{}" })).status).toBe(401);
  const authorization = `Bearer ${harness.config.workerToken}`;
  for (const target of ["/api/astra", "/api/users", "/api/astra/", "/api/users/"])
    expect([401, 404]).toContain(
      (await harness.request(target, { headers: { authorization } })).status,
    );
});

test.each<[string, () => Response | Error]>([
  ["rejected", () => refusal(401, "invalid_api_key")],
  ["out of credit", () => refusal(429, "insufficient_quota")],
  ["not reachable", () => new TypeError("broken")],
])(
  "an own key that is %s is never replaced by the server's, not even for the admin",
  async (_, next) => {
    const { owner, id } = await readySong(harness, "ben@example.com");
    await share("ben@example.com", true);
    await saveKey(owner);
    openai.next(next(), next());
    for (let i = 0; i < 2; i++) expect((await ask(owner, id)).ok).toBe(false);
    expect(new Set(openai.sent.map(({ key }) => key))).toEqual(new Set([OWN_KEY]));
    expect((await status(owner)).source).toBe("own");
  },
);

test("an own key that got lost in the database does not turn into the server's", async () => {
  const { owner, id } = await readySong(harness, "ben@example.com");
  await share("ben@example.com", true);
  await saveKey(owner);
  harness.db.update(astraSettings).set({ sealedKey: "" }).run();
  expect((await ask(owner, id)).status).toBe(424);
  expect(openai.sent).toEqual([]);
  expect(await status(owner)).toMatchObject({ source: "own", problem: "key_rejected" });
});

/** Holds the answer to the next key check until `release`. */
function holdCheck() {
  const gate = Promise.withResolvers<undefined>();
  const started = Promise.withResolvers<undefined>();
  const original = openai.modelStatus;
  openai.modelStatus = async () => {
    openai.modelStatus = original;
    started.resolve(undefined);
    await gate.promise;
    return original();
  };
  return { started: started.promise, release: () => gate.resolve(undefined) };
}

test("a key that is deleted while it is still being checked does not come back", async () => {
  const check = holdCheck();
  const saving = saveKey(admin);
  await check.started;
  expect((await admin.send("DELETE", "/api/astra/key")).status).toBe(200);
  check.release();
  expect((await saving).status).toBe(409);
  expect(await status(admin)).toMatchObject({ source: "server", keyHint: null });
});

test("a slow check of an older key does not overwrite the newer one", async () => {
  const check = holdCheck();
  const older = saveKey(admin, OWN_KEY);
  await check.started;
  expect((await saveKey(admin, OTHER_KEY)).status).toBe(200);
  check.release();
  expect((await older).status).toBe(409);
  expect((await status(admin)).keyHint).toBe("WXYZ");
});

test("the failure of a replaced key is not blamed on the new one", async () => {
  const { owner, id } = await readySong(harness, "ben@example.com");
  await saveKey(owner);
  openai.next(async () => {
    await saveKey(owner, OTHER_KEY);
    return refusal(401, "invalid_api_key");
  });
  expect((await ask(owner, id)).status).toBe(424);
  expect(await status(owner)).toMatchObject({ keyHint: "WXYZ", problem: null });
});

test("the log hides keys of any length, wherever they turn up", () => {
  const lines: string[] = [];
  const log = createLogger((line) => void lines.push(line));
  log.error("bad key sk-abcdefghij0123456789", { error: "Bearer sk-short_key-12345 refused" });
  expect(lines.join()).not.toMatch(/abcdefghij|short_key/);
});

const MAIN = join(import.meta.dir, "..", "src");
const spawn = (file: string, args: string[], env: Record<string, string>) =>
  Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "--preload",
      join(import.meta.dir, "fake-openai-preload.ts"),
      join(MAIN, file),
      ...args,
    ],
    { env: { ...process.env, WEB_DIST: "", ...env }, stdout: "pipe", stderr: "pipe" },
  );

/** The ways a key could be written down without being recognised at first sight. */
const disguises = (key: string): string[] => [
  key,
  key.slice(3, 20),
  Buffer.from(key).toString("base64").slice(4, 40),
  Buffer.from(key).toString("hex"),
];

test("no key is on disk or in the output of the real programs, and a deleted one leaves no trace", async () => {
  const folder = await mkdtemp(join(tmpdir(), "fretsight-keys-"));
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const port = String(probe.port);
  await probe.stop(true);
  const origin = `http://127.0.0.1:${port}`;
  const secrets = {
    AUTH_SECRET: "a".repeat(40),
    WORKER_TOKEN: "b".repeat(40),
    SECRETS_KEY: "c".repeat(40),
    OPENAI_API_KEY: SERVER_KEY,
  };
  const env = { ...secrets, DATA_DIR: folder, PORT: port, HOST: "127.0.0.1", PUBLIC_URL: origin };
  const output: string[] = [];
  const collect = async (child: ReturnType<typeof spawn>): Promise<string> => {
    const [out, errors] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    output.push(out, errors);
    return out.trim();
  };
  const onDisk = async (): Promise<Buffer> => {
    const files = await readdir(folder, { recursive: true, withFileTypes: true });
    return Buffer.concat(
      await Promise.all(
        files
          .filter((file) => file.isFile())
          .map((file) => readFile(join(file.parentPath, file.name))),
      ),
    );
  };
  try {
    const code = await collect(spawn("cli.ts", ["invite"], env));
    const server = spawn("main.ts", [], env);
    const reading = collect(server);
    let sealed = "";
    try {
      for (let i = 0; i < 100; i++) {
        if (
          await fetch(`${origin}/healthz`).then(
            ({ ok }) => ok,
            () => false,
          )
        )
          break;
        await Bun.sleep(100);
      }
      const headers = { "content-type": "application/json", origin };
      const signUp = await fetch(`${origin}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { ...headers, "x-invite-code": code },
        body: JSON.stringify({ email: "a@example.com", password: "long-enough-1", name: "A" }),
      });
      const cookie = signUp.headers.getSetCookie()[0]?.split(";")[0] ?? "";
      const send = (method: string, body?: object) =>
        fetch(`${origin}/api/astra/key`, {
          method,
          headers: { ...headers, cookie },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      const saved = await send("PUT", { key: OWN_KEY });
      expect(saved.status).toBe(200);
      output.push(await saved.text());
      const database = openDatabase(join(folder, "fretsight.db"));
      try {
        sealed = database.db.select().from(astraSettings).get()?.sealedKey ?? "";
        expect(database.db.select().from(user).all()).toHaveLength(1);
      } finally {
        database.close();
      }
      const stored = await onDisk();
      expect(stored.includes(sealed)).toBe(true);
      for (const key of [OWN_KEY, SERVER_KEY])
        for (const form of disguises(key)) expect(stored.includes(form)).toBe(false);
      expect((await send("DELETE")).status).toBe(200);
    } finally {
      server.kill();
      await server.exited;
      await reading;
    }
    // Opening and closing moves everything from the log into the database file.
    openDatabase(join(folder, "fretsight.db")).close();
    expect(sealed.length).toBeGreaterThan(40);
    const left = await onDisk();
    // In pieces, because the space of the old row may have been reused in part.
    for (let at = 0; at + 12 <= sealed.length; at += 6)
      expect(left.includes(sealed.slice(at, at + 12))).toBe(false);

    await collect(spawn("cli.ts", ["reset-password", "a@example.com"], env));
    // A key that breaks the start is not repeated in the complaint either.
    await collect(spawn("main.ts", [], { ...env, OPENAI_API_KEY: `${SERVER_KEY} ${OWN_KEY}` }));
    expect(output.at(-1)).toContain("OPENAI_API_KEY");
    for (const key of [OWN_KEY, SERVER_KEY, secrets.SECRETS_KEY])
      for (const form of disguises(key)) expect(output.join("\n")).not.toContain(form);
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}, 60_000);
