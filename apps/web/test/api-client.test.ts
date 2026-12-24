import { describe, expect, test } from "bun:test";
import { createApi, type Fetch } from "../src/lib/api/client.ts";
import { RequestError } from "../src/lib/api/errors.ts";
import { demoSong } from "./demo-song.ts";

const detail = {
  id: "s1",
  title: "Porch Light",
  artist: null,
  status: "ready",
  source: "upload",
  youtube: null,
  durationMs: 41_250,
  error: null,
  job: null,
  createdAt: 1,
  updatedAt: 1,
  revision: 3,
  analysis: demoSong(),
  tracks: [{ kind: "original", url: "/api/songs/s1/tracks/original", mime: "audio/mp4" }],
  mediaExpiresAt: null,
  shared: false,
};

function answering(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const request: Fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
  return { api: createApi(request), calls };
}

async function failure(promise: Promise<unknown>): Promise<RequestError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RequestError) return error;
    throw error;
  }
  throw new Error("expected the request to fail");
}

test("reads and checks a song", async () => {
  const { api, calls } = answering(200, detail);
  expect((await api.song("s 1")).analysis?.title).toBe("Porch Light");
  expect(calls[0]?.url).toBe("/api/songs/s%201");
});

test("sends edits with the revision they were made on", async () => {
  const { api, calls } = answering(200, detail);
  await api.patchSong("s1", 3, [{ type: "setSyncOffset", ms: 20 }]);
  expect(calls[0]?.init.method).toBe("PATCH");
  expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
    revision: 3,
    edits: [{ type: "setSyncOffset", ms: 20 }],
  });
});

describe("failures", () => {
  test("keep the server's code", async () => {
    const { api } = answering(409, { error: { code: "conflict", message: "stale" } });
    expect(await failure(api.song("s1"))).toMatchObject({ code: "conflict", status: 409 });
  });
  test("from a proxy, without our error body, still mean something", async () => {
    const { api } = answering(413, "<html>too big</html>");
    expect((await failure(api.songs())).code).toBe("too_large");
    const { api: broken } = answering(502, "<html>bad gateway</html>");
    expect((await failure(broken.songs())).code).toBe("unexpected");
  });
  test("a song in an unknown shape is refused instead of crashing the page later", async () => {
    const { api } = answering(200, { ...detail, analysis: { title: "nope" } });
    expect((await failure(api.song("s1"))).code).toBe("unexpected");
  });
  test("no connection", async () => {
    const api = createApi(() => Promise.reject(new TypeError("fetch failed")));
    expect((await failure(api.songs())).code).toBe("offline");
  });
});

test("uploads send the file itself, with title and source in the address", async () => {
  const sent: { method: string; url: string; size: number }[] = [];
  const api = createApi(
    () => Promise.reject(new Error("not used")),
    async (method, url, file) => {
      sent.push({ method, url, size: file.size });
      return JSON.stringify(method === "PUT" ? detail : { id: "new" });
    },
  );
  const file = new Blob(["12345"], { type: "audio/mpeg" });
  expect(await api.createFromFile(file, { title: "A & B?", source: "recording" })).toEqual({
    id: "new",
  });
  await api.attachAudio("s1", file, {});
  expect(sent).toEqual([
    { method: "POST", url: "/api/songs/upload?title=A+%26+B%3F&source=recording", size: 5 },
    { method: "PUT", url: "/api/songs/s1/audio", size: 5 },
  ]);
});
