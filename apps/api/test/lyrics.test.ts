import { describe, expect, test } from "bun:test";
import { fetchLyrics, parseLrc, pickRecord } from "../src/lyrics.ts";
import { createHarness, VIDEO_ID } from "./harness.ts";

const record = (trackName: string, artistName: string, duration = 200) => ({
  trackName,
  artistName,
  duration,
  syncedLyrics: `[00:01.50]${artistName} sings`,
});
const song = { title: "Porch Light", artist: null, youtube: null, durationMs: 200_400 };
const video = (title: string, channel: string) => ({
  ...song,
  title,
  youtube: { videoId: VIDEO_ID, title, channel },
});

test("reads times, breaks, repeated lines and times inside a line", () => {
  const lrc = [
    "[ar:Somebody]",
    "[01:02.5]later",
    "[00:01.25][00:30.00] twice ",
    "[00:10.00]",
    "[00:20:50]<00:20.50>word <00:21.00>by word",
    "no time",
  ].join("\r\n");
  expect(parseLrc(lrc)).toEqual([
    { atMs: 1250, text: "twice" },
    { atMs: 10_000, text: "" },
    { atMs: 20_500, text: "word by word" },
    { atMs: 30_000, text: "twice" },
    { atMs: 62_500, text: "later" },
  ]);
});

describe("which song it is", () => {
  const picked = (records: ReturnType<typeof record>[], wanted: Parameters<typeof pickRecord>[1]) =>
    pickRecord(records, wanted)?.artistName ?? null;

  test("another length is another recording", () => {
    const wanted = { ...song, artist: "Ann" };
    expect(picked([record("Porch Light", "Ann", 203)], wanted)).toBeNull();
    expect(picked([record("Porch Light", "Ann", 202)], wanted)).toBe("Ann");
    expect(picked([record("Porch Light", "Ann")], { ...wanted, durationMs: null })).toBeNull();
  });

  test("the artist has to be the right one, however it is written", () => {
    const records = [record("Porch Light", "Bob"), record("Porch Light", "Ánn.")];
    expect(picked(records, { ...song, artist: "ann" })).toBe("Ánn.");
    expect(picked(records, { ...song, artist: "Cleo" })).toBeNull();
    expect(picked([record("Porch Light", "Ann feat. Bob")], { ...song, artist: "Ann" })).toBe(
      "Ann feat. Bob",
    );
    expect(picked([record("Porch Light", "Ann")], { ...song, artist: "Joann" })).toBeNull();
  });

  test("a saved artist is not found inside another name, nor in the video", () => {
    const wanted = { ...video("Somebody by Queen", "Queen - Topic"), title: "Porch Light" };
    const records = [record("Porch Light", "This Is Queen"), record("Porch Light", "Queen", 199)];
    expect(picked(records, { ...wanted, artist: "Queen" })).toBe("Queen");
    expect(picked(records, { ...wanted, artist: "Ann" })).toBeNull();
    expect(picked([record("Porch Light", "Ann & Bob")], { ...song, artist: "Bob" })).toBe(
      "Ann & Bob",
    );
  });

  test("a video names the artist in its title or its channel", () => {
    const records = [record("Porch Light", "Bob"), record("Porch Light", "Ann")];
    expect(picked(records, video("Ann - Porch Light (Official Video)", "Some Label"))).toBe("Ann");
    expect(picked(records, video("Porch Light", "Ann - Topic"))).toBe("Ann");
  });

  test("without an artist, only when there is no choice", () => {
    const [ann, bob] = [record("Porch Light", "Ann"), record("Porch Light", "Bob")];
    expect(picked([ann], song)).toBe("Ann");
    expect(picked([ann, bob], song)).toBeNull();
    expect(picked([ann], { ...song, title: "Porch Light (Official Audio)" })).toBe("Ann");
    expect(picked([ann, bob], { ...song, title: "Porch Light (Official Audio)" })).toBeNull();
    expect(picked([record("Light", "Ann")], song)).toBeNull();
  });
});

test("asks LRCLIB for the plain name, and for the channel when that finds nothing", async () => {
  const asked: { url: URL; init: RequestInit }[] = [];
  const lyrics = await fetchLyrics(
    (url, init) => {
      asked.push({ url: new URL(url), init });
      return Promise.resolve(
        Response.json(asked.length === 1 ? [] : [record("Porch Light", "Ann")]),
      );
    },
    video("Porch Light [Lyric Video] | HD", "Ann - Topic"),
  );
  expect(lyrics).toEqual({ lines: [{ atMs: 1500, text: "Ann sings" }] });
  for (const { url } of asked)
    expect(url.origin + url.pathname).toBe("https://lrclib.net/api/search");
  expect(asked.map(({ url }) => [...url.searchParams])).toEqual([
    [["q", "Porch Light HD"]],
    [["q", "Ann Porch Light HD"]],
  ]);
  expect(asked[0]?.init.redirect).toBe("error");
});

test("only the owner can ask, and a broken LRCLIB says so", async () => {
  let answer = () => Response.json([record("Untitled song", "Ann")]);
  let calls = 0;
  const fetcher = () => {
    calls++;
    return Promise.resolve(answer());
  };
  await using harness = await createHarness({ deps: { fetcher } });
  const owner = await harness.client("a@example.com");
  const other = await harness.client("b@example.com");
  const upload = await owner.send("POST", "/api/songs/upload", {
    body: new Uint8Array([1, 2, 3]),
    headers: { "content-type": "application/octet-stream" },
  });
  const { id } = (await upload.json()) as { id: string };
  const path = `/api/songs/${id}/lyrics`;

  // Its length is not known before it has been listened to.
  expect(await (await owner.send("GET", path)).json()).toEqual({ lines: [] });
  expect((await other.send("GET", path)).status).toBe(404);
  expect(calls).toBe(0);

  harness.db.$client.run("update song set duration_ms = 200000");
  expect(await (await owner.send("GET", path)).json()).toEqual({
    lines: [{ atMs: 1500, text: "Ann sings" }],
  });
  expect(harness.logs.join()).toContain('"lyrics found"');
  answer = () => Response.json([]);
  expect(await (await owner.send("GET", path)).json()).toEqual({ lines: [] });
  expect(harness.logs.join()).toContain('"no lyrics found"');

  for (const broken of [
    () => new Response("busy", { status: 429 }),
    () => new Response("<html>"),
    () => Response.json([{ nonsense: true }]),
  ]) {
    answer = broken;
    harness.logs.length = 0;
    const response = await owner.send("GET", path);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: { code: "lyrics_unavailable" } });
    expect(harness.logs.join()).toContain('"lyrics lookup failed"');
  }
});
