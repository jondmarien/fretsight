import {
  type AstraStatus,
  LoopDraftSchema,
  LoopNameSchema,
  PatchSongSchema,
  type Practice,
  type PracticeLog,
  PracticeReportSchema,
  type SavedLoop,
  type ServerConfig,
  type SongDetail,
  SongAnalysisSchema,
  type SongSummary,
  STREAK_DAY_MS,
} from "@fretsight/schema";
import { applyEdits } from "@fretsight/score";
import demoSong from "../../../../fixtures/demo-song.json";
import { RequestError } from "../lib/api/errors.ts";
import guitar from "./audio/guitar.m4a";
import guitarless from "./audio/guitarless.m4a";
import instrumental from "./audio/instrumental.m4a";
import original from "./audio/original.m4a";
import { DEMO_SONG_ID } from "./song-id.ts";

const USER = { id: "demo", name: "You", email: "demo@example.com", role: "member" };
const CONFIG: ServerConfig = {
  publicServer: false,
  ytdlpEnabled: false,
  lyricsEnabled: false,
  maxUploadBytes: 0,
  maxDurationMs: 0,
  mediaTtlHours: 0,
  maxAudioBytes: 0,
};
const ASTRA: AstraStatus = {
  source: "none",
  keyHint: null,
  spentUsd: 0,
  capUsd: null,
  problem: null,
  endpoint: null,
};
const track = (kind: SongDetail["tracks"][number]["kind"], url: string) => ({
  kind,
  url,
  mime: "audio/mp4",
});

const opened = Date.now();
let song: SongDetail = {
  id: DEMO_SONG_ID,
  title: demoSong.title,
  artist: demoSong.artist,
  status: "ready",
  source: "upload",
  youtube: null,
  durationMs: demoSong.durationMs,
  error: null,
  job: null,
  createdAt: opened,
  updatedAt: opened,
  revision: 0,
  analysis: SongAnalysisSchema.parse(demoSong),
  tracks: [
    track("original", original),
    track("instrumental", instrumental),
    track("guitarless", guitarless),
    track("guitar", guitar),
  ],
  mediaExpiresAt: null,
  audioRemoved: false,
  astra: null,
};
let practice: Practice = { loops: [], place: null };
/** Time played on each day, in case somebody plays past midnight. */
const played = new Map<string, number>();

/**
 * Chord shapes, the speed trainer and the like are kept by the browser and not by a server, so they
 * would still be there on the next visit. Only light or dark stays. This file is loaded with the first
 * question, before any of them is read.
 */
function forgetLastVisit(): void {
  try {
    const keys = Object.keys(localStorage).filter((key) => key !== "fretsight-theme");
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    // Storage can be blocked, and then nothing was kept either.
  }
}
forgetLastVisit();

const refuse = (): never => {
  throw new RequestError("demo_only", 0, "Not in the demo");
};
const fail = (status: number, code: string): Response =>
  Response.json({ error: { code, message: code } }, { status });

/** Does the part of the API that one song needs, in memory. Closing the page forgets all of it. */
export function answer(url: string, init: RequestInit = {}): Response {
  const { pathname, searchParams } = new URL(url, location.origin);
  const method = init.method ?? "GET";
  const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
  const path = pathname.replace(/^\/api/, "");
  const [, name = "", ...rest] = path.split("/");

  if (method === "GET")
    switch (path) {
      case "/auth/get-session":
        return Response.json({ user: USER, session: { id: "demo" } });
      case "/config":
        return Response.json(CONFIG);
      case "/astra":
        return Response.json(ASTRA);
      case "/songs":
        return Response.json([song satisfies SongSummary]);
      case "/practice":
        return Response.json(practiceLog(searchParams.get("today") ?? ""));
    }
  if (name !== "songs") return refuse();

  const [id, part = "", list = "", loopId = ""] = rest;
  if (id !== DEMO_SONG_ID) return fail(404, "not_found");
  switch (`${method} ${[part, list].filter(Boolean).join("/")}`) {
    case "GET ":
      return Response.json(song);
    case "PATCH ":
      return edit(body);
    case "GET practice":
      return Response.json(practice);
    case "POST practice":
      return report(body);
    case "POST practice/loops": {
      const loop: SavedLoop = { id: crypto.randomUUID(), ...LoopDraftSchema.parse(body) };
      practice = {
        ...practice,
        loops: [...practice.loops, loop].toSorted(
          (a, b) => a.startBar - b.startBar || a.endBar - b.endBar,
        ),
      };
      return Response.json(loop, { status: 201 });
    }
    case "PATCH practice/loops": {
      const loop = practice.loops.find((saved) => saved.id === loopId);
      if (!loop) return fail(404, "not_found");
      const renamed = { ...loop, ...LoopNameSchema.parse(body) };
      practice = { ...practice, loops: practice.loops.map((l) => (l === loop ? renamed : l)) };
      return Response.json(renamed);
    }
    case "DELETE practice/loops":
      practice = { ...practice, loops: practice.loops.filter((saved) => saved.id !== loopId) };
      return new Response(null, { status: 204 });
    default:
      return refuse();
  }
}

function edit(body: unknown): Response {
  const { revision, edits } = PatchSongSchema.parse(body);
  if (!song.analysis || revision !== song.revision) return fail(409, "conflict");
  try {
    const analysis = applyEdits(song.analysis, edits);
    const { title, artist } = analysis;
    song = { ...song, title, artist, analysis, revision: revision + 1, updatedAt: Date.now() };
  } catch (error) {
    if (error instanceof Error && error.name === "EditError") return fail(400, "invalid_request");
    throw error;
  }
  return Response.json(song);
}

function report(body: unknown): Response {
  const { place, played: time } = PracticeReportSchema.parse(body);
  practice = { ...practice, place };
  if (time) played.set(time.day, (played.get(time.day) ?? 0) + time.ms);
  return new Response(null, { status: 204 });
}

/** One visit is one day, or two around midnight, so there are no rest days to work out. */
function practiceLog(today: string): PracticeLog {
  const days = [...played].map(([day, ms]) => ({ day, ms }));
  const counted = days.filter(({ ms }) => ms >= STREAK_DAY_MS);
  const ms = days.reduce((sum, day) => sum + day.ms, 0);
  return {
    streak: {
      days: counted.length,
      since: counted[0]?.day ?? null,
      playedToday: counted.some(({ day }) => day === today),
      restDays: counted.length > 0 ? 2 : 0,
      comeback: null,
      best: counted.length,
      total: counted.length,
      rested: [],
    },
    days,
    songs: ms > 0 ? [{ songId: song.id, title: song.title, ms }] : [],
  };
}
