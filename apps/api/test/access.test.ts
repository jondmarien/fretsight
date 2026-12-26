import { afterEach, beforeEach, expect, test } from "bun:test";
import { share } from "../src/db/schema.ts";
import { newToken, sha256 } from "../src/security.ts";
import { createHarness, demoSong, type Harness, readySong } from "./harness.ts";

let harness: Harness;
beforeEach(async () => {
  harness = await createHarness();
});
afterEach(() => harness[Symbol.asyncDispose]());

const tuning = demoSong().tuning;

test("every song route answers 404 for someone else's song, exactly as for a missing one", async () => {
  const { owner, id } = await readySong(harness);
  const other = await harness.client("other@example.com");
  const before = await owner.song(id);
  const patch = { revision: 1, edits: [{ type: "setSyncOffset", ms: 10 }] };
  const rearrange = { revision: 1, tuning, capo: 2, transpose: 0 };

  const attempts = (songId: string): [string, () => Promise<Response>][] => {
    const path = `/api/songs/${songId}`;
    return [
      ["get", () => other.send("GET", path)],
      ["track", () => other.send("GET", `${path}/tracks/original`)],
      ["patch", () => other.json("PATCH", path, patch)],
      ["rearrange", () => other.json("POST", `${path}/rearrange`, rearrange)],
      ["retry", () => other.send("POST", `${path}/retry`)],
      ["audio", () => other.send("PUT", `${path}/audio?promise=1`, { body: "abc" })],
      ["delete", () => other.send("DELETE", path)],
    ];
  };

  const missing = attempts(crypto.randomUUID());
  for (const [i, [name, attempt]] of attempts(id).entries()) {
    const response = await attempt();
    const reference = await missing[i]?.[1]();
    expect([name, response.status]).toEqual([name, 404]);
    expect(await response.text()).toBe((await reference?.text()) ?? "");
  }
  expect(await (await other.send("GET", "/api/songs")).json()).toEqual([]);
  expect(await owner.song(id)).toEqual(before);
  expect(await harness.mediaFiles()).toHaveLength(2);
});

test("a tab has no public address, not even for its owner", async () => {
  const { owner, id } = await readySong(harness);
  for (const method of ["POST", "DELETE"])
    expect((await owner.send(method, `/api/songs/${id}/share`)).status).toBe(404);
  expect(await owner.song(id)).not.toHaveProperty("shared");
});

test("a public link from before they were removed opens nothing", async () => {
  const { id } = await readySong(harness);
  const token = newToken();
  harness.db
    .insert(share)
    .values({ songId: id, tokenHash: sha256(token), createdAt: harness.now() })
    .run();
  const response = await harness.request(`/api/shared/${token}`);
  expect(response.status).toBe(404);
  expect(await response.text()).not.toContain("Porch Light");
});

test("IPv6 addresses are limited per /64", async () => {
  const signIn = (address: string) =>
    harness.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: harness.config.publicOrigin,
        "x-test-address": address,
      },
      body: JSON.stringify({ email: "nobody@example.com", password: "wrong-password" }),
    });
  let last = 0;
  for (let i = 0; i < 100 && last !== 429; i++)
    last = (await signIn(`2001:db8:1:2::${i.toString(16)}`)).status;
  expect(last).toBe(429);
  expect((await signIn("2001:db8:1:2:aaaa::1")).status).toBe(429);
  expect((await signIn("2001:db8:1:3::1")).status).toBe(401);
});

test("every response carries the security headers and no CORS header", async () => {
  const headers = { origin: "https://evil.example" };
  for (const path of ["/healthz", "/api/songs", "/api/nope", "/worker/v1/lease", "/nope"]) {
    const response = await harness.request(path, { headers });
    const csp = response.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("script-src 'self' https://www.youtube.com;");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  }
});

test("worker routes need the worker token; a session cookie is no substitute", async () => {
  const owner = await harness.client("a@example.com");
  await owner.upload();
  const body = JSON.stringify({ worker: "x", kinds: ["analyze"] });
  for (const token of ["", "wrong", harness.config.authSecret, `${harness.config.workerToken}x`])
    expect((await harness.worker.send("POST", "/lease", { body, token })).status).toBe(401);
  expect((await owner.send("POST", "/worker/v1/lease", { body })).status).toBe(401);
  expect((await harness.worker.lease()).kind).toBe("analyze");
});
