import { expect, spyOn, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { sql } from "drizzle-orm";
import { createLogger, describeError, redact } from "../src/log.ts";
import { newToken, sha256 } from "../src/security.ts";
import { createHarness, demoSong, PASSWORD, readySong } from "./harness.ts";

test("nothing secret or personal is logged over the life of a song", async () => {
  await using harness = await createHarness();
  const { owner, id } = await readySong(harness, "private.person@example.com");
  const shared = await owner.send("POST", `/api/songs/${id}/share`);
  const { token } = (await shared.json()) as { token: string };
  await harness.request(`/api/shared/${token}`);
  await harness.request(`/s/${token}`);
  await harness.request(`/api/shared/${token}x`);
  await harness.request(`/api/nope/${token}?code=${token}`);
  const invite = await owner.send("POST", "/api/invites");
  const { code } = (await invite.json()) as { code: string };
  await harness.signUp("private.person@example.com", code);
  await owner.json("POST", "/api/auth/sign-in/email", {
    email: "private.person@example.com",
    password: "wrong-password-guess",
  });
  await owner.upload("Very private title");
  const lease = await harness.worker.lease();
  await harness.worker.complete(lease, { ...demoSong(), arrangements: [] });
  await harness.worker.send("POST", "/lease", { token: "wrong-worker-token", body: "{}" });

  const log = harness.logs.join("\n");
  expect(harness.logs.length).toBeGreaterThan(10);
  expect(log).toContain('"route":"/api/shared/:token"');
  const sessionToken = owner.cookie.split("=")[1]?.split(".")[0] ?? "";
  expect(sessionToken.length).toBeGreaterThan(20);
  for (const secret of [
    token,
    sha256(token),
    code,
    lease.leaseToken,
    sessionToken,
    harness.config.workerToken,
    harness.config.authSecret,
    "wrong-worker-token",
    "wrong-password-guess",
    PASSWORD,
    "private.person",
    "Very private title",
  ])
    expect(log).not.toContain(secret);
});

test("tokens, hashes and emails are removed from any text that is logged anyway", () => {
  const lines: string[] = [];
  const log = createLogger((line) => void lines.push(line));
  const token = newToken();
  log.error(`failed for ${token}`, { url: `/s/${token}?x=1`, hash: sha256(token), who: "a@b.co" });
  expect(lines[0]).not.toContain(token);
  expect(lines[0]).not.toContain(sha256(token));
  expect(lines[0]).not.toContain("a@b.co");
  const id = crypto.randomUUID();
  expect(redact(`job ${id} failed`)).toBe(`job ${id} failed`);
});

test("requests that went well are only logged for debugging", async () => {
  await using harness = await createHarness();
  await harness.request("/healthz");
  await harness.request("/api/songs");
  const levels = harness.logs.map((line) => (JSON.parse(line) as { level: string }).level);
  expect(levels).toEqual(["debug", "info"]);

  const lines: string[] = [];
  const log = createLogger((line) => void lines.push(line), false);
  log.debug("request");
  log.info("listening");
  expect(lines).toHaveLength(1);
});

test("a failed query is described without its values", () => {
  const db = drizzle(":memory:");
  let failure: unknown;
  try {
    db.run(sql`INSERT INTO missing VALUES (${"password-hash"})`);
  } catch (error) {
    failure = error;
  }
  expect(failure).toBeInstanceOf(Error);
  expect(describeError(failure)).toContain("no such table");
  expect(describeError(failure)).not.toContain("password-hash");
});

test("an unexpected error reaches the client as a bare code", async () => {
  await using harness = await createHarness();
  const { owner, id } = await readySong(harness);
  harness.db.run(sql`DROP TABLE share`);
  const response = await owner.send("GET", `/api/songs/${id}`);
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error: { code: "internal", message: "Something went wrong on the server." },
  });
  expect(harness.logs.some((line) => line.includes("no such table"))).toBe(true);
});

test("a database failure during sign-up reaches our log only, without the password hash", async () => {
  await using harness = await createHarness();
  harness.db.run(
    sql`CREATE TRIGGER broken BEFORE INSERT ON account BEGIN SELECT RAISE(ABORT, 'disk trouble'); END`,
  );
  const console_ = (["error", "warn", "log", "info", "debug"] as const).map((level) =>
    spyOn(console, level).mockImplementation(() => undefined),
  );
  try {
    const response = await harness.signUp("private.person@example.com");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { code: "internal", message: "Something went wrong on the server." },
    });
    // The console does not go through `redact`, so nothing may be printed there.
    expect(console_.flatMap((spy) => spy.mock.calls)).toEqual([]);
  } finally {
    for (const spy of console_) spy.mockRestore();
  }
  const log = harness.logs.join("\n");
  expect(log).toContain("disk trouble");
  expect(log).not.toContain("private.person");
  expect(log).not.toMatch(/[0-9a-f]{64}/);
});
