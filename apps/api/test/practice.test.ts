import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import {
  MAX_REPORT_MS,
  MAX_SAVED_LOOPS,
  type PracticeLog,
  PracticeLogSchema,
  PracticeSchema,
  type SavedLoop,
} from "@fretsight/schema";
import { practiceTime } from "../src/db/schema.ts";
import { dayAfter } from "../src/practice/days.ts";
import { type Client, createHarness, type Harness, readySong } from "./harness.ts";

const NOON = new Date("2027-03-01T12:00:00Z");
const TODAY = "2027-03-01";
const PLACE = { positionMs: 21_500, rate: 0.75, loop: { startBar: 8, endBar: 12 } };

let harness: Harness;
let owner: Client;
let id: string;
beforeEach(async () => {
  setSystemTime(NOON);
  harness = await createHarness();
  ({ owner, id } = await readySong(harness));
});
afterEach(async () => {
  setSystemTime();
  await harness[Symbol.asyncDispose]();
});

const pathOf = (songId = id, rest = "") => `/api/songs/${songId}/practice${rest}`;
const practice = async () => PracticeSchema.parse(await (await owner.send("GET", pathOf())).json());
const save = (name: string, startBar = 8, endBar = 12, client = owner) =>
  client.json("POST", pathOf(id, "/loops"), { name, startBar, endBar });
const saved = async (...args: Parameters<typeof save>): Promise<SavedLoop> => {
  const response = await save(...args);
  expect(response.status).toBe(201);
  return (await response.json()) as SavedLoop;
};
const report = (
  ms: number,
  {
    day = TODAY,
    place = PLACE,
    songId = id,
    client = owner,
    reportId = `${crypto.randomUUID()}`,
  } = {},
) => client.json("POST", pathOf(songId), { place, played: { id: reportId, day, ms } });
const log = async (today = TODAY, client = owner): Promise<PracticeLog> =>
  PracticeLogSchema.parse(await (await client.send("GET", `/api/practice?today=${today}`)).json());

test("a song starts without loops and without a place", async () => {
  expect(await practice()).toEqual({ loops: [], place: null });
});

test("loops are kept in the order of the song, and can be renamed and deleted", async () => {
  const solo = await saved("  Solo ", 8, 12);
  const intro = await saved("Intro", 0, 4);
  expect(solo).toEqual({ id: solo.id, name: "Solo", startBar: 8, endBar: 12 });
  expect((await practice()).loops).toEqual([intro, solo]);

  const renamed = await owner.json("PATCH", pathOf(id, `/loops/${solo.id}`), { name: "Hard bit" });
  expect(await renamed.json()).toEqual({ ...solo, name: "Hard bit" });
  expect((await owner.send("DELETE", pathOf(id, `/loops/${intro.id}`))).status).toBe(204);
  expect((await practice()).loops).toEqual([{ ...solo, name: "Hard bit" }]);
  expect((await owner.send("DELETE", pathOf(id, `/loops/${intro.id}`))).status).toBe(404);
});

test("a loop needs a name and bars that the song has", async () => {
  const bars = (await owner.song(id)).analysis?.bars.length ?? 0;
  expect((await save("All of it", 0, bars)).status).toBe(201);
  expect((await save("Too far", 0, bars + 1)).status).toBe(400);
  expect((await save("Empty", 4, 4)).status).toBe(400);
  expect((await save("Backwards", 4, 2)).status).toBe(400);
  expect((await save("   ")).status).toBe(400);
  expect((await save("x".repeat(61))).status).toBe(400);
});

test("there is a limit to the loops of one song", async () => {
  for (let i = 0; i < MAX_SAVED_LOOPS; i++) await saved(`Loop ${i}`);
  expect((await save("One too many")).status).toBe(409);
  expect((await practice()).loops).toHaveLength(MAX_SAVED_LOOPS);
});

test("a report moves the place and adds to the day", async () => {
  expect((await report(30_000)).status).toBe(204);
  const later = { positionMs: 0, rate: 1, loop: null };
  await owner.json("POST", pathOf(), {
    place: later,
    played: { id: crypto.randomUUID(), day: TODAY, ms: 12_000 },
  });
  // Only moved, not played.
  await owner.json("POST", pathOf(), { place: later, played: null });
  expect((await practice()).place).toEqual(later);
  const { title } = await owner.song(id);
  expect(await log()).toMatchObject({
    days: [{ day: TODAY, ms: 42_000 }],
    songs: [{ songId: id, title, ms: 42_000 }],
  });
});

test("a report that is sent again, because its answer got lost, counts once", async () => {
  const reportId = crypto.randomUUID();
  for (let i = 0; i < 3; i++) expect((await report(30_000, { reportId })).status).toBe(204);
  await report(5000);
  expect((await log()).days).toEqual([{ day: TODAY, ms: 35_000 }]);
  expect((await report(1000, { reportId: "not-an-id" })).status).toBe(400);
});

test("somebody far east or west has another day, but nobody is two days away", async () => {
  expect((await report(1000, { day: "2027-03-02" })).status).toBe(204);
  expect((await report(1000, { day: "2027-02-28" })).status).toBe(204);
  for (const day of ["2027-03-03", "2027-02-27", "2026-03-01", "yesterday"])
    expect((await report(1000, { day })).status).toBe(400);
  expect((await owner.send("GET", "/api/practice?today=2027-03-04")).status).toBe(400);
  expect((await owner.send("GET", "/api/practice")).status).toBe(400);
});

test("a day never has more than 24 hours, and a report no more than ten minutes", async () => {
  expect((await report(MAX_REPORT_MS + 1)).status).toBe(400);
  for (let i = 0; i < 150; i++) await report(MAX_REPORT_MS);
  expect((await log()).days).toEqual([{ day: TODAY, ms: 86_400_000 }]);
});

test("a place that makes no sense is refused", async () => {
  const places = [
    { ...PLACE, rate: 3 },
    { ...PLACE, positionMs: -1 },
    { ...PLACE, loop: { startBar: 4, endBar: 4 } },
  ];
  for (const place of places) expect((await report(1000, { place })).status).toBe(400);
  expect((await practice()).place).toBeNull();
});

test("the log has 28 days, and the songs of those days with the longest first", async () => {
  const other = await owner.upload("Other");
  await harness.worker.finishAnalysis();
  await report(5000);
  await report(9000, { songId: other.id });
  const [{ userId } = { userId: "" }] = harness.db.select().from(practiceTime).all();
  const old = (day: string) => ({ id: day, userId, day, songId: id, ms: 60_000 });
  harness.db
    .insert(practiceTime)
    .values([old("2027-02-02"), old("2027-02-01")])
    .run();
  const { days, songs } = await log();
  expect(days).toEqual([
    { day: "2027-02-02", ms: 60_000 },
    { day: TODAY, ms: 14_000 },
  ]);
  expect(songs.map(({ songId, ms }) => [songId, ms])).toEqual([
    [id, 65_000],
    [other.id, 9000],
  ]);
});

test("time with deleted songs stays, in one entry without a name", async () => {
  const others = [await owner.upload("One"), await owner.upload("Two")];
  for (const { id: songId } of others) {
    await harness.worker.finishAnalysis();
    await report(4000, { songId });
  }
  await report(1000);
  await saved("Gone with it");
  for (const { id: songId } of others) await owner.send("DELETE", `/api/songs/${songId}`);
  const { days, songs } = await log();
  expect(days).toEqual([{ day: TODAY, ms: 9000 }]);
  expect(songs[0]).toEqual({ songId: null, title: null, ms: 8000 });
  expect(songs[1]).toMatchObject({ songId: id, ms: 1000 });
});

test("nobody can see or change what somebody else practises", async () => {
  const loop = await saved("Mine");
  await report(3000);
  const other = await harness.client("other@example.com");
  const attempts = [
    other.send("GET", pathOf()),
    report(1000, { client: other }),
    save("Theirs", 0, 1, other),
    other.json("PATCH", pathOf(id, `/loops/${loop.id}`), { name: "Theirs" }),
    other.send("DELETE", pathOf(id, `/loops/${loop.id}`)),
  ];
  for (const attempt of attempts) expect((await attempt).status).toBe(404);
  expect(await log(TODAY, other)).toMatchObject({ days: [], songs: [], streak: { total: 0 } });
  // Nor reach a loop through a song of their own.
  const theirs = await other.upload("Theirs");
  const detour = pathOf(theirs.id, `/loops/${loop.id}`);
  expect((await other.send("DELETE", detour)).status).toBe(404);
  expect((await practice()).loops).toEqual([loop]);
  expect((await harness.request(pathOf())).status).toBe(401);
  expect((await harness.request("/api/practice?today=2027-03-01")).status).toBe(401);
});

test("a day counts for the streak after a minute, over all songs, also deleted ones", async () => {
  const { id: other } = await owner.upload("Other");
  await harness.worker.finishAnalysis();
  await report(30_000, { day: "2027-02-28" });
  await report(29_999, { day: "2027-02-28", songId: other });
  await report(60_000);
  expect((await log()).streak).toMatchObject({ days: 1, total: 1, playedToday: true });
  await report(1, { day: "2027-02-28" });
  expect((await log()).streak).toMatchObject({ days: 2, since: "2027-02-28" });

  await owner.send("DELETE", `/api/songs/${id}`);
  expect((await log()).streak).toMatchObject({ days: 2, best: 2, total: 2 });
});

test("a streak goes back further than the log, and has only one's own days", async () => {
  await report(60_000);
  const [{ userId } = { userId: "" }] = harness.db.select().from(practiceTime).all();
  for (let i = 1; i <= 40; i++)
    harness.db
      .insert(practiceTime)
      .values({ id: `old-${i}`, userId, day: dayAfter(TODAY, -i), songId: id, ms: 60_000 })
      .run();
  const { streak, days } = await log();
  expect(days).toHaveLength(28);
  expect(streak).toMatchObject({ days: 41, since: dayAfter(TODAY, -40), rested: [] });

  const friend = await harness.client("friend@example.com");
  expect((await log(TODAY, friend)).streak).toMatchObject({ days: 0, total: 0, best: 0 });
});
