import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHarness, demoSong, type Harness, ORIGIN, readySong } from "./harness.ts";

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
      ["audio", () => other.send("PUT", `${path}/audio`, { body: "abc" })],
      ["share", () => other.send("POST", `${path}/share`)],
      ["unshare", () => other.send("DELETE", `${path}/share`)],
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

test("a share token opens the shared song and nothing else", async () => {
  const { owner, id } = await readySong(harness);
  const created = await owner.send("POST", `/api/songs/${id}/share`);
  expect(created.status).toBe(201);
  const { token, path } = (await created.json()) as { token: string; path: string };
  expect(path).toBe(`/s/${token}`);
  expect((await harness.request(`/api/shared/${token}`)).status).toBe(200);

  const carriers: RequestInit["headers"][] = [
    { authorization: `Bearer ${token}` },
    { cookie: `fretsight.session_token=${token}` },
    { "x-lease-token": token, authorization: `Bearer ${token}` },
  ];
  const paths = [
    "/api/songs",
    `/api/songs/${id}`,
    `/api/songs/${id}/tracks/original`,
    `/api/songs/${token}`,
    `/api/songs/${token}/tracks/original`,
  ];
  for (const headers of carriers)
    for (const target of paths)
      expect((await harness.request(target, { headers })).status).toBe(401);
  for (const target of [`/api/shared/${token}/tracks/original`, `/api/shared/${token}/${id}`])
    expect((await harness.request(target)).status).toBe(404);
  const write = await harness.request(`/api/shared/${token}`, {
    method: "DELETE",
    headers: { origin: ORIGIN },
  });
  expect(write.status).toBe(404);
});

test("the shared payload has only the allow-listed keys and mentions no private data", async () => {
  const { owner, id } = await readySong(harness);
  const share = await owner.send("POST", `/api/songs/${id}/share`);
  const { token } = (await share.json()) as { token: string };
  const response = await harness.request(`/api/shared/${token}`);
  const text = await response.text();
  expect(Object.keys(JSON.parse(text) as object).toSorted()).toEqual([
    "arrangements",
    "artist",
    "bars",
    "capo",
    "chords",
    "key",
    "sections",
    "suggestions",
    "tempoBpm",
    "title",
    "tuning",
  ]);
  for (const secret of [id, "owner@example.com", "tracks", "youtube", 'Ms"', "provenance", "sync"])
    expect(text).not.toContain(secret);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});

test("a new link replaces the old one, revoking and deleting end it, and only a hash is stored", async () => {
  const { owner, id } = await readySong(harness);
  const share = async (): Promise<string> => {
    const response = await owner.send("POST", `/api/songs/${id}/share`);
    return ((await response.json()) as { token: string }).token;
  };
  const status = async (token: string): Promise<number> =>
    (await harness.request(`/api/shared/${token}`)).status;

  const first = await share();
  const second = await share();
  expect([await status(first), await status(second)]).toEqual([404, 200]);
  expect(JSON.stringify(harness.db.query.share.findMany().sync())).not.toContain(second);
  expect((await owner.song(id)).shared).toBe(true);

  expect((await owner.send("DELETE", `/api/songs/${id}/share`)).status).toBe(204);
  expect(await status(second)).toBe(404);
  expect((await owner.song(id)).shared).toBe(false);

  const third = await share();
  await owner.send("DELETE", `/api/songs/${id}`);
  expect(await status(third)).toBe(404);
});

test("a song without an analysis cannot be shared", async () => {
  const owner = await harness.client("a@example.com");
  const { id } = await owner.upload();
  expect((await owner.send("POST", `/api/songs/${id}/share`)).status).toBe(409);
});

test("guessing share tokens is limited per address", async () => {
  const guess = (address: string) =>
    harness.request(`/api/shared/${"A".repeat(43)}`, { headers: { "x-test-address": address } });
  const statuses: number[] = [];
  for (let i = 0; i < 62; i++) statuses.push((await guess("198.51.100.1")).status);
  expect(statuses.slice(0, 60).every((status) => status === 404)).toBe(true);
  expect(statuses.slice(60)).toEqual([429, 429]);
  expect((await guess("198.51.100.2")).status).toBe(404);
  harness.advance(60_001);
  expect((await guess("198.51.100.1")).status).toBe(404);
});

test("IPv6 addresses are limited per /64", async () => {
  const guess = (address: string) =>
    harness.request(`/api/shared/${"A".repeat(43)}`, { headers: { "x-test-address": address } });
  for (let i = 0; i < 60; i++) await guess(`2001:db8:1:2::${i.toString(16)}`);
  expect((await guess("2001:db8:1:2:aaaa::1")).status).toBe(429);
  expect((await guess("2001:db8:1:3::1")).status).toBe(404);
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
