import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync } from "node:zlib";
import { Hono } from "hono";
import { createHarness, type Harness, readySong } from "./harness.ts";
import { clientAddress } from "../src/security.ts";
import { webRoutes } from "../src/web.ts";

// What `app.request` cannot show: real sockets, real framing, and what Bun adds to responses.

const INDEX = "<!doctype html><title>Plucksight</title>";
let harness: Harness;
let server: Bun.Server<undefined>;
let folder: string;
let song: Awaited<ReturnType<typeof readySong>>;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "fretsight-web-"));
  const dist = join(folder, "dist");
  await mkdir(join(dist, "assets"), { recursive: true });
  await Bun.write(join(dist, "index.html"), INDEX);
  await Bun.write(join(dist, "assets", "app-abc123.js"), "export {};");
  await Bun.write(join(dist, "assets", "app-abc123.js.br"), brotliCompressSync("export {};"));
  await Bun.write(join(dist, "assets", "app-abc123.js.gz"), Bun.gzipSync("export {};"));
  await Bun.write(join(folder, "secret.txt"), "outside the web folder");
  harness = await createHarness({
    config: { webDist: dist },
    deps: { clientAddress: (c) => c.req.header("x-test-address") ?? clientAddress(c, false) },
  });
  song = await readySong(harness);
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    development: false,
    fetch: harness.app.fetch,
  });
});
afterAll(async () => {
  await server.stop(true);
  await harness[Symbol.asyncDispose]();
  await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** Writes raw bytes to the server and collects the answer until either side closes. */
function raw(text: string, closeAfterMs: number): Promise<string> {
  const { promise, resolve } = Promise.withResolvers<string>();
  const socket = net.connect(server.port ?? 0, "127.0.0.1", () => socket.write(text));
  let received = "";
  socket.on("data", (chunk) => (received += chunk.toString()));
  socket.on("error", () => undefined);
  socket.on("close", () => resolve(received));
  setTimeout(() => socket.destroy(), closeAfterMs);
  return promise;
}

const uploadHead = (length: string): string =>
  [
    "POST /api/songs/upload?promise=1 HTTP/1.1",
    "Host: fretsight.test",
    `Origin: ${harness.config.publicOrigin}`,
    `Cookie: ${song.owner.cookie}`,
    length,
    "",
    "",
  ].join("\r\n");

test.each(["Content-Length: 5000", "Transfer-Encoding: chunked"])(
  "a connection cut in the middle of an upload (%s) leaves no file and no song",
  async (length) => {
    const files = await harness.mediaFiles();
    const start = length.startsWith("Content") ? "only the start" : "e\r\nonly the start\r\n";
    await raw(uploadHead(length) + start, 150);
    await Bun.sleep(150);
    expect(await harness.mediaFiles()).toEqual(files);
    const list = (await (await song.owner.send("GET", "/api/songs")).json()) as unknown[];
    expect(list).toHaveLength(1);
  },
);

test("an oversize Content-Length is answered at once, without waiting for the body", async () => {
  const answer = await raw(uploadHead("Content-Length: 9000000"), 400);
  expect(answer).toStartWith("HTTP/1.1 413");
  expect(answer).toContain('"too_large"');
});

test("ranges work over a socket, and the name of the stored file does not leak", async () => {
  const url = `${server.url}api/songs/${song.id}/tracks/original`;
  const get = (range?: string) =>
    fetch(url, { headers: { cookie: song.owner.cookie, ...(range ? { range } : {}) } });
  const full = await get();
  expect([full.status, await full.text()]).toEqual([200, "0123456789"]);
  const part = await get("bytes=-4");
  expect([part.status, await part.text()]).toEqual([206, "6789"]);
  expect(part.headers.get("content-range")).toBe("bytes 6-9/10");
  expect((await get("bytes=99-")).status).toBe(416);
  for (const response of [full, part])
    expect(JSON.stringify([...response.headers])).not.toMatch(/[0-9a-f]{32}/);
});

test("a song travels compressed, and everything else that must stay as it is does", async () => {
  const get = (path: string, encoding: string, headers: Record<string, string> = {}) =>
    fetch(new URL(path, server.url), {
      headers: { cookie: song.owner.cookie, "accept-encoding": encoding, ...headers },
    });
  const path = `/api/songs/${song.id}`;
  const small = await get(path, "gzip, deflate, br, zstd");
  expect(small.headers.get("content-encoding")).toBe("gzip");
  expect(small.headers.get("vary")).toContain("Accept-Encoding");
  const plain = await get(path, "identity");
  expect(plain.headers.get("content-encoding")).toBeNull();
  expect(await small.json()).toEqual(await plain.json());

  // Sound is compressed already, and a range counts the bytes of the file.
  const track = await get(`${path}/tracks/original`, "gzip", { range: "bytes=0-3" });
  expect([track.status, track.headers.get("content-encoding")]).toEqual([206, null]);
  // This one holds the token of the session.
  const session = await get("/api/auth/get-session", "gzip");
  expect([session.status, session.headers.get("content-encoding")]).toEqual([200, null]);
});

test.each([
  ["gzip, deflate, br, zstd", "br"],
  ["gzip, deflate", "gzip"],
  ["identity", null],
])("scripts are sent as the build compressed them: %s gives %p", async (accepted, sent) => {
  const url = new URL("/assets/app-abc123.js", server.url);
  const script = await fetch(url, { headers: { "accept-encoding": accepted } });
  expect(script.headers.get("content-encoding")).toBe(sent);
  // On the plain one too, or a cache would give it to everybody.
  expect(script.headers.get("vary")).toBe("Accept-Encoding");
  expect(script.headers.get("content-type")).toContain("javascript");
  expect(script.headers.get("cache-control")).toContain("immutable");
  expect(await script.text()).toBe("export {};");
});

test("the address comes from the socket, not from a header", async () => {
  // Not signing in: all test files share those counters, and others sign in from this address too.
  const attempt = async (forwarded: string) => {
    const response = await fetch(`${server.url}api/auth/change-password`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: harness.config.publicOrigin,
        "x-forwarded-for": forwarded,
      },
      body: JSON.stringify({ currentPassword: "wrong-password", newPassword: "another-password" }),
    });
    return response.status;
  };
  let last = 0;
  for (let i = 0; i < 100 && last !== 429; i++) last = await attempt(`203.0.113.${i}`);
  expect(last).toBe(429);
  expect(await attempt("198.51.100.200")).toBe(429);
});

test.each([
  ["1.1.1.1, 203.0.113.9", "203.0.113.9"],
  // IIS and Azure add the port. Kept, it would give every connection a limit of its own.
  ["1.1.1.1, 203.0.113.9:51234", "203.0.113.9"],
  ["[2001:db8::7]:51234", "2001:db8::7"],
  ["2001:db8::7", "2001:db8::7"],
  ["1.1.1.1, unknown", "127.0.0.1"],
  ["", "127.0.0.1"],
])("behind a trusted proxy X-Forwarded-For %p means the address %s", async (header, expected) => {
  const app = new Hono().get("/", (c) => c.text(clientAddress(c, true)));
  const proxied = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch });
  try {
    const response = await fetch(proxied.url, { headers: { "x-forwarded-for": header } });
    expect(await response.text()).toBe(expected);
  } finally {
    await proxied.stop(true);
  }
});

test("the web app is served with a fallback for its own routes", async () => {
  const get = (path: string) => fetch(new URL(path, server.url));
  for (const path of ["/", "/songs/some-id", "/settings"]) {
    const response = await get(path);
    expect([path, await response.text()]).toEqual([path, INDEX]);
    expect(response.headers.get("content-type")).toStartWith("text/html");
    expect(response.headers.get("cache-control")).toBe("no-cache");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
  }
  const script = await get("/assets/app-abc123.js");
  expect(script.headers.get("content-type")).toContain("javascript");
  expect(script.headers.get("cache-control")).toContain("immutable");
  expect((await get("/assets/app-old.js")).status).toBe(404);
  const missing = await get("/api/nope");
  expect([missing.status, await missing.json()]).toMatchObject([
    404,
    { error: { code: "not_found" } },
  ]);
  expect(await (await get("/healthz")).json()).toEqual({ status: "ok" });
});

test("a server installed below a folder named assets does not make browsers keep the page", async () => {
  const dist = join(folder, "assets", "fretsight", "dist");
  await Bun.write(join(dist, "index.html"), INDEX);
  await Bun.write(join(dist, "assets", "app-1.js"), "export {};");
  const web = webRoutes(dist);
  const cache = async (path: string) => (await web.request(path)).headers.get("cache-control");
  expect(await cache("/")).toBe("no-cache");
  expect(await cache("/index.html")).toBe("no-cache");
  expect(await cache("/assets/app-1.js")).toContain("immutable");
});

test("paths cannot leave the web folder", async () => {
  for (const path of [
    "/../secret.txt",
    "/..%2fsecret.txt",
    "/%2e%2e/secret.txt",
    "/assets/..%5c..%5csecret.txt",
    "/assets/../../secret.txt",
    "//secret.txt",
  ]) {
    const answer = await raw(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`, 300);
    expect(answer).toStartWith("HTTP/1.1 ");
    expect(answer).not.toContain("outside the web folder");
  }
});

test("the OpenAPI document lists the routes", async () => {
  const response = await fetch(new URL("/api/openapi.json", server.url));
  const document = (await response.json()) as { paths: Record<string, object> };
  expect(Object.keys(document.paths)).toContain("/api/songs/{id}/rearrange");
  expect(Object.keys(document.paths["/api/songs/{id}"] ?? {}).toSorted()).toEqual([
    "delete",
    "get",
    "patch",
  ]);
});
