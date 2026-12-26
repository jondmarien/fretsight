import { expect, test } from "bun:test";
import { extractVideoId, fetchYouTubeInfo } from "../src/youtube.ts";
import { createHarness, VIDEO_ID } from "./harness.ts";

test.each([
  `https://www.youtube.com/watch?v=${VIDEO_ID}`,
  `http://youtube.com/watch?v=${VIDEO_ID}&t=42s&list=PL123`,
  `https://m.youtube.com/watch?feature=share&v=${VIDEO_ID}`,
  `https://music.youtube.com/watch?v=${VIDEO_ID}`,
  `https://youtu.be/${VIDEO_ID}?si=abc`,
  `https://www.youtube.com/shorts/${VIDEO_ID}`,
  `https://www.youtube.com/live/${VIDEO_ID}?x=1`,
  `https://www.youtube-nocookie.com/embed/${VIDEO_ID}`,
  `  youtube.com/watch?v=${VIDEO_ID}  `,
])("finds the video id in %s", (url) => {
  expect(extractVideoId(url)).toBe(VIDEO_ID);
});

const HOSTILE = [
  "",
  "not a link",
  "http://169.254.169.254/latest/meta-data",
  `http://localhost/watch?v=${VIDEO_ID}`,
  `https://youtube.com.evil.example/watch?v=${VIDEO_ID}`,
  `https://evil.example/?u=https://www.youtube.com/watch?v=${VIDEO_ID}`,
  `https://www.youtube.com@evil.example/watch?v=${VIDEO_ID}`,
  `https://user:pass@www.youtube.com/watch?v=${VIDEO_ID}`,
  `https://www.youtube.com:8443/watch?v=${VIDEO_ID}`,
  `file:///watch?v=${VIDEO_ID}`,
  `javascript:alert(1)//youtube.com/watch?v=${VIDEO_ID}`,
  `ftp://www.youtube.com/watch?v=${VIDEO_ID}`,
  "https://www.youtube.com/watch?v=--exec=calc.exe",
  "https://www.youtube.com/watch?v=$(reboot)00",
  "https://www.youtube.com/watch?v=dQw4w9WgXcQ%0A--exec",
  "https://youtu.be/../../etc/pass",
  `https://www.youtube.com/playlist?list=${VIDEO_ID}`,
  `https://www.youtube.com/redirect?q=http://evil.example&v=${VIDEO_ID}`,
  "https://www.youtube.com/watch?v=short",
];

test.each(HOSTILE)("refuses %p", (url) => {
  expect(extractVideoId(url)).toBeNull();
});

test("hostile links are refused by the API without any outgoing request", async () => {
  let calls = 0;
  const fetcher = () => {
    calls++;
    return Promise.resolve(new Response());
  };
  await using harness = await createHarness({ deps: { fetcher } });
  const owner = await harness.client("a@example.com");
  for (const url of HOSTILE)
    expect((await owner.json("POST", "/api/songs/youtube", { url, promise: 1 })).status).toBe(400);
  expect(calls).toBe(0);
  expect(await (await owner.send("GET", "/api/songs")).json()).toEqual([]);
});

test("oEmbed goes to the fixed host with a rebuilt URL, no redirects and a timeout", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const info = await fetchYouTubeInfo((url, init) => {
    calls.push({ url, init });
    const answer = { title: "  A\u0000 song\n ", author_name: "Someone", html: "<script>" };
    return Promise.resolve(Response.json(answer));
  }, VIDEO_ID);
  expect(info).toEqual({ videoId: VIDEO_ID, title: "A song", channel: "Someone" });
  const url = new URL(calls[0]?.url ?? "");
  expect(url.origin + url.pathname).toBe("https://www.youtube.com/oembed");
  expect(url.searchParams.get("url")).toBe(`https://www.youtube.com/watch?v=${VIDEO_ID}`);
  expect(calls[0]?.init.redirect).toBe("error");
  expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
});

const endless = () => {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      sent += 16_384;
      controller.enqueue(new Uint8Array(16_384).fill(32));
    },
  });
  return { body, sent: () => sent };
};

test("an endless oEmbed answer is cut off", async () => {
  const { body, sent } = endless();
  const result = fetchYouTubeInfo(() => Promise.resolve(new Response(body)), VIDEO_ID);
  await expect(result).rejects.toMatchObject({ code: "youtube_unavailable", status: 422 });
  expect(sent()).toBeLessThan(1024 * 1024);
});

test.each([
  ["404", () => Promise.resolve(new Response("Not Found", { status: 404 }))],
  ["not JSON", () => Promise.resolve(new Response("<html>"))],
  ["missing fields", () => Promise.resolve(Response.json({ title: 4 }))],
  ["network failure", () => Promise.reject(new TypeError("secret-host.internal refused"))],
])("oEmbed failure (%s) becomes youtube_unavailable", async (_name, fetcher) => {
  const error = await fetchYouTubeInfo(fetcher, VIDEO_ID).catch((e: unknown) => e);
  expect(error).toMatchObject({ code: "youtube_unavailable" });
  expect(String(error)).not.toContain("internal");
});

test("a link becomes a queued song that the worker gets as a bare video id", async () => {
  await using harness = await createHarness();
  const owner = await harness.client("a@example.com");
  const response = await owner.json("POST", "/api/songs/youtube", {
    promise: 1,
    url: `https://youtu.be/${VIDEO_ID}`,
  });
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({
    title: "Porch Light (Live)",
    status: "queued",
    source: "youtube",
    youtube: { videoId: VIDEO_ID, title: "Porch Light (Live)", channel: "Demo Channel" },
    job: { kind: "analyze", stage: "queued" },
  });
  const lease = await harness.worker.lease();
  expect(lease.source).toEqual({ type: "youtube", videoId: VIDEO_ID });
});

test.each([
  ["mike. - Topic", "mike."],
  ["Demo Channel", null],
  ["Various Artists - Topic", null],
])("the channel %p gives the artist %p", async (author_name, artist) => {
  const fetcher = () => Promise.resolve(Response.json({ title: "backwoods", author_name }));
  await using harness = await createHarness({ deps: { fetcher } });
  const owner = await harness.client("a@example.com");
  const url = `https://youtu.be/${VIDEO_ID}`;
  const response = await owner.json("POST", "/api/songs/youtube", { url, promise: 1 });
  expect(await response.json()).toMatchObject({ title: "backwoods", artist });
  expect((await harness.worker.lease()).artist).toBe(artist);
});

test("with yt-dlp off a link waits for audio, and adding a file starts the analysis", async () => {
  await using harness = await createHarness({ config: { ytdlpEnabled: false } });
  const owner = await harness.client("a@example.com");
  const url = `https://youtu.be/${VIDEO_ID}`;
  const created = await owner.json("POST", "/api/songs/youtube", { url, promise: 1 });
  const song = (await created.json()) as { id: string };
  expect(song).toMatchObject({
    status: "needs_audio",
    error: { code: "ytdlp_disabled" },
    job: null,
  });
  expect(await harness.worker.tryLease()).toBeNull();
  expect((await owner.send("POST", `/api/songs/${song.id}/retry`)).status).toBe(409);

  const attached = await owner.send("PUT", `/api/songs/${song.id}/audio?promise=1`, {
    body: "audio",
  });
  expect(await attached.json()).toMatchObject({ status: "queued", error: null });
  expect((await harness.worker.lease()).source).toEqual({ type: "file" });
});

test("a link queued before yt-dlp was turned off moves to needs_audio instead of the worker", async () => {
  await using harness = await createHarness();
  const owner = await harness.client("a@example.com");
  const url = `https://youtu.be/${VIDEO_ID}`;
  const created = await owner.json("POST", "/api/songs/youtube", { url, promise: 1 });
  const { id } = (await created.json()) as { id: string };
  harness.config.ytdlpEnabled = false;
  expect(await harness.worker.tryLease()).toBeNull();
  expect(await owner.song(id)).toMatchObject({
    status: "needs_audio",
    error: { code: "ytdlp_disabled" },
    job: null,
  });
});

test("one person cannot make the server ask YouTube without end", async () => {
  let calls = 0;
  const fetcher = () => {
    calls++;
    return Promise.resolve(new Response("Not Found", { status: 404 }));
  };
  await using harness = await createHarness({ deps: { fetcher } });
  const owner = await harness.client("a@example.com");
  const other = await harness.client("b@example.com");
  const url = `https://youtu.be/${VIDEO_ID}`;
  const statuses: number[] = [];
  for (let i = 0; i < 21; i++)
    statuses.push((await owner.json("POST", "/api/songs/youtube", { url, promise: 1 })).status);
  expect(statuses.slice(0, 20).every((status) => status === 422)).toBe(true);
  expect(statuses[20]).toBe(429);
  expect(calls).toBe(20);
  expect((await other.json("POST", "/api/songs/youtube", { url, promise: 1 })).status).toBe(422);
});
