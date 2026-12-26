import { describe, expect, test } from "bun:test";
import { fetchLyrics, parseLrc, parseWordSync, pickRecord } from "../src/lyrics.ts";
import { createHarness, readySong, VIDEO_ID } from "./harness.ts";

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
  expect(lyrics).toEqual({
    lines: [{ atMs: 1500, text: "Ann sings" }],
    otherVersion: null,
  });
  for (const { url } of asked)
    expect(url.origin + url.pathname).toBe("https://lrclib.net/api/search");
  expect(asked.map(({ url }) => [...url.searchParams])).toEqual([
    [["q", "Porch Light HD"]],
    [["q", "Ann Porch Light HD"]],
  ]);
  expect(asked[0]?.init.redirect).toBe("error");
});

test("nothing is looked up while lyrics are switched off", async () => {
  let calls = 0;
  const fetcher = () => Promise.resolve(Response.json(calls++));
  await using harness = await createHarness({
    config: { lyricsEnabled: false },
    deps: { fetcher },
  });
  const { owner, id } = await readySong(harness);
  expect(await (await harness.request("/api/config")).json()).toMatchObject({
    lyricsEnabled: false,
  });
  expect((await owner.send("GET", `/api/songs/${id}/lyrics`)).status).toBe(404);
  expect(calls).toBe(0);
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
  const upload = await owner.send("POST", "/api/songs/upload?promise=1", {
    body: new Uint8Array([1, 2, 3]),
    headers: { "content-type": "application/octet-stream" },
  });
  const { id } = (await upload.json()) as { id: string };
  const path = `/api/songs/${id}/lyrics`;

  // Its length is not known before it has been listened to.
  expect(await (await owner.send("GET", path)).json()).toEqual({ lines: [], otherVersion: null });
  expect((await other.send("GET", path)).status).toBe(404);
  expect(calls).toBe(0);

  harness.db.$client.run("update song set duration_ms = 200000");
  expect(await (await owner.send("GET", path)).json()).toEqual({
    lines: [{ atMs: 1500, text: "Ann sings" }],
    otherVersion: null,
  });
  expect(harness.logs.join()).toContain('"lyrics found"');
  answer = () => Response.json([]);
  expect(await (await owner.send("GET", path)).json()).toEqual({ lines: [], otherVersion: null });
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

const WORD_SYNC = `version: '1.0'
lines:
- text: Oh, some thing's on
  start_ms: 1000
  end_ms: 3000
  words:
  - text: 'Oh, '
    start_ms: 1000
  - text: some
    start_ms: 1500
  - text: 'thing''s '
    start_ms: 1800
  - text: on
    start_ms: 2400
- text: ''
  start_ms: 3000
- text: no times here
  start_ms: 4000
`;

test("reads the time of every word, also of words in several parts", () => {
  expect(parseWordSync(WORD_SYNC)).toEqual([
    { atMs: 1000, text: "Oh, something's on", wordsMs: [1000, 1500, 2400] },
    { atMs: 3000, text: "" },
    { atMs: 4000, text: "no times here" },
  ]);
  for (const broken of ["", "lines: 5", "lines: [{ text: 1 }]", "{{{"])
    expect(parseWordSync(broken)).toBeNull();
  const word = "{ text: a, start_ms: 1 }";
  const huge = `lines: [{ text: a, start_ms: 1, words: [${Array(201).fill(word).join(",")}] }]`;
  expect(parseWordSync(huge)).toBeNull();
});

/** LRCLIB finds only records that have every word of the question. */
const lrclib = (records: ReturnType<typeof record>[]) => (url: string | URL | Request) => {
  const wanted = new URL(url instanceof Request ? url.url : url).searchParams
    .get("q")!
    .toLowerCase()
    .split(" ");
  return Promise.resolve(
    Response.json(
      records.filter(({ artistName, trackName }) =>
        wanted.every((word) => `${artistName} ${trackName}`.toLowerCase().includes(word)),
      ),
    ),
  );
};

test("a word-synced record of the same recording is preferred", async () => {
  const synced = { ...record("Porch Light", "Ann", 201), hasWordSync: true, lyricsfile: WORD_SYNC };
  const fetcher = lrclib([record("Porch Light", "Ann", 200), synced]);
  const { lines } = await fetchLyrics(fetcher, { ...song, artist: "Ann" });
  expect(lines[0]?.wordsMs).toEqual([1000, 1500, 2400]);
});

test("without this recording, the words come from the closest version by the same artist", async () => {
  const mine = { ...song, title: "Porch Light (Study Version)", artist: "Ann" };
  const others = [record("Porch Light", "Ann", 180), record("Porch Light - Acoustic", "Ann", 220)];
  const found = await fetchLyrics(lrclib([...others, record("Porch Light", "Bob", 205)]), mine);
  expect(found.otherVersion).toEqual({ title: "Porch Light - Acoustic", durationMs: 220_000 });
  // 1.5 seconds into 220 is as far as 1.366 into 200.4.
  expect(found.lines).toEqual([{ atMs: 1366, text: "Ann sings" }]);

  // The same recording under its plain name still counts as the same.
  const same = await fetchLyrics(lrclib([...others, record("Porch Light", "Ann", 200)]), mine);
  expect(same.otherVersion).toBeNull();

  // The artist can be in the title of a video.
  const clip = video("Ann - Porch Light (Live)", "Some Channel");
  expect((await fetchLyrics(lrclib(others), clip)).otherVersion?.durationMs).toBe(220_000);

  for (const wrong of [
    record("Porch Light", "Bob", 180),
    record("Porch", "Ann", 180),
    record("Porch Light", "Ann", 600),
  ])
    expect(await fetchLyrics(lrclib([wrong]), mine)).toEqual({ lines: [], otherVersion: null });
});

test("timed words of another take do not win over the take itself", async () => {
  const live = { ...song, title: "Porch Light (Live)", artist: "Ann" };
  const acoustic = {
    ...record("Porch Light (Acoustic)", "Ann", 201),
    hasWordSync: true,
    lyricsfile: WORD_SYNC,
  };
  const both = await fetchLyrics(
    lrclib([acoustic, record("Porch Light (Live)", "Ann", 200)]),
    live,
  );
  expect(both.otherVersion).toBeNull();
  expect(both.lines[0]?.text).toBe("Ann sings");
  const other = await fetchLyrics(lrclib([acoustic]), live);
  expect(other.otherVersion?.title).toBe("Porch Light (Acoustic)");
});

test("a song that is called live something is not taken for a live version", async () => {
  const studio = lrclib([record("Live Forever", "Oasis", 190)]);
  for (const asked of [
    video("Oasis - Live Forever (Live)", "Some Channel"),
    { ...song, title: "Oasis - Live Forever (Live)", artist: "Oasis" },
    { ...song, title: "Live Forever - Remastered", artist: "Oasis" },
  ])
    expect((await fetchLyrics(studio, asked)).otherVersion?.title).toBe("Live Forever");
});
