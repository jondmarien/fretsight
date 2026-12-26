import { describe, expect, test } from "bun:test";
import { createApi } from "../src/lib/api/client.ts";
import { RequestError } from "../src/lib/api/errors.ts";
import type { Fetch } from "../src/lib/api/transport.ts";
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
  audioRemoved: false,
  astra: null,
};

function answering(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const request: Fetch = (url, init) => {
    calls.push({ url, init });
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return Promise.resolve(new Response(text, { status }));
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
  expect(await new Response(calls[0]?.init.body).json()).toEqual({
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

test("uploads send the file itself, with title, source and promise in the address", async () => {
  const sent: { method: string; url: string; size: number }[] = [];
  const api = createApi(
    () => Promise.reject(new Error("not used")),
    (method, url, file) => {
      sent.push({ method, url, size: file.size });
      return Promise.resolve(JSON.stringify(method === "PUT" ? detail : { id: "new" }));
    },
  );
  const file = new Blob(["12345"], { type: "audio/mpeg" });
  expect(
    await api.createFromFile(file, { title: "A & B?", source: "recording", promise: 1 }),
  ).toEqual({
    id: "new",
  });
  await api.attachAudio("s1", file, { promise: 1 });
  expect(sent).toEqual([
    {
      method: "POST",
      url: "/api/songs/upload?title=A+%26+B%3F&source=recording&promise=1",
      size: 5,
    },
    { method: "PUT", url: "/api/songs/s1/audio?promise=1", size: 5 },
  ]);
});

describe("Astra", () => {
  const status = {
    source: "own",
    keyHint: "ab12",
    spentUsd: 0.4,
    capUsd: 5,
    problem: null,
    endpoint: null,
  };

  test("sends the key once, in the body, and never in the address", async () => {
    const { api, calls } = answering(200, status);
    const key = `sk-${"a".repeat(40)}`;
    expect(await api.saveAstraKey(key)).toMatchObject({ keyHint: "ab12" });
    expect(calls[0]).toMatchObject({ url: "/api/astra/key", init: { method: "PUT" } });
    expect(await new Response(calls[0]?.init.body).json()).toEqual({ key });
  });

  test("sets up and tries out an own AI", async () => {
    const { api, calls } = answering(200, status);
    const url = "http://localhost:11434/v1";
    await api.saveEndpoint({ url, model: "m", checkSongs: false, key: "secret" });
    await api.chooseProvider("openai");
    await api.deleteEndpointKey();
    await api.deleteEndpoint();
    const tested = answering(200, { models: ["m"], problem: null, contextTokens: 8192 });
    expect((await tested.api.testEndpoint({ url, model: "m" })).models).toEqual(["m"]);
    expect([...calls, ...tested.calls].map((call) => `${call.init.method} ${call.url}`)).toEqual([
      "PUT /api/astra/endpoint",
      "PUT /api/astra/provider",
      "DELETE /api/astra/endpoint/key",
      "DELETE /api/astra/endpoint",
      "POST /api/astra/endpoint/test",
    ]);
  });

  test("changes limits and access where the server expects it", async () => {
    const { api, calls } = answering(200, status);
    await api.changeAstra({ capUsd: null });
    await api.deleteAstraKey();
    expect(calls.map(({ url, init }) => `${init.method} ${url}`)).toEqual([
      "PATCH /api/astra",
      "DELETE /api/astra/key",
    ]);
    const user = {
      id: "u 1",
      name: "Robin",
      email: "r@example.com",
      admin: false,
      keepAudio: true,
    };
    const users = answering(200, user);
    expect((await users.api.changeUser("u 1", { keepAudio: true })).keepAudio).toBe(true);
    expect(users.calls[0]?.url).toBe("/api/users/u%201");
  });

  test("a proposal with an impossible edit is refused before it reaches the tab", async () => {
    const { api } = answering(200, {
      text: "Here you go",
      proposal: { summary: "x", revision: 1, edits: [{ type: "setNote", fret: 99 }] },
      costUsd: 0.01,
    });
    const request = {
      revision: 1,
      arrangement: "original",
      message: "Hi",
      range: null,
      history: [],
    } as const;
    const asking = api.askCoach("s1", { ...request, history: [] }, new AbortController().signal);
    expect((await failure(asking)).code).toBe("unexpected");
  });

  test("stopping a question is not reported as a lost connection", async () => {
    const stop = new AbortController();
    const api = createApi((_, { signal }) => {
      const { promise, reject } = Promise.withResolvers<Response>();
      signal?.addEventListener("abort", () => reject(signal.reason));
      return promise;
    });
    const asking = api.askCoach(
      "s1",
      { revision: 1, arrangement: "original", message: "Hi", range: null, history: [] },
      stop.signal,
    );
    stop.abort();
    expect(await asking.catch((error: Error) => error.name)).toBe("AbortError");
  });
});
