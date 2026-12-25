import type { LyricLine, Lyrics, SongDetail } from "@fretsight/schema";
import { z } from "zod";
import { HttpError } from "./errors.ts";
import { type FetchLike, readText } from "./youtube.ts";

const SEARCH = "https://lrclib.net/api/search";
/** LRCLIB asks every program to say what it is. */
const USER_AGENT = "self-hosted-guitar-tab-app/1.0";
const TIMEOUT_MS = 10_000;
/** Up to 20 songs with all their words. */
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_LINES = 1000;
/** Another length means another recording, and then the words come at the wrong time. */
const SAME_LENGTH_MS = 2000;

const RecordsSchema = z.array(
  z.object({
    trackName: z.string(),
    artistName: z.string(),
    duration: z.number().nullable(),
    syncedLyrics: z.string().nullish(),
  }),
);
type LyricsRecord = z.infer<typeof RecordsSchema>[number];
type Wanted = Pick<SongDetail, "title" | "artist" | "youtube" | "durationMs">;

const STAMP = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;

/** Reads the LRC format: `[01:23.45]words`, where one line can have several times. */
export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = [];
  for (const row of lrc.split("\n")) {
    // Some files also have a time for every word, as `<01:23.45>`.
    const text = row
      .replace(STAMP, "")
      .replace(/<[\d:.]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    for (const [, minutes, seconds] of row.matchAll(STAMP)) {
      const atMs = (Number(minutes) * 60 + Number(seconds?.replace(":", "."))) * 1000;
      lines.push({ atMs: Math.round(atMs), text: text.slice(0, 500) });
    }
  }
  return lines.sort((a, b) => a.atMs - b.atMs).slice(0, MAX_LINES);
}

/** Only letters and digits, with a space at both ends so that whole words can be looked for. */
const plain = (text: string): string =>
  ` ${text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;
const within = (part: string, whole: string): boolean => part.trim() !== "" && whole.includes(part);

const channelOf = (song: Wanted): string =>
  song.youtube?.channel.replace(/ - Topic$|VEVO$/i, "") ?? "";

/** The same recording by the same artist, or nothing: the wrong words are worse than none. */
export function pickRecord(records: readonly LyricsRecord[], song: Wanted): LyricsRecord | null {
  const { durationMs } = song;
  if (durationMs === null) return null;
  const off = ({ duration }: LyricsRecord): number =>
    Math.abs((duration ?? Number.POSITIVE_INFINITY) * 1000 - durationMs);
  const title = plain(song.title);
  const about = plain(`${song.title} ${song.artist ?? ""} ${channelOf(song)}`);
  const fitting = records
    .filter((r) => r.syncedLyrics && off(r) <= SAME_LENGTH_MS && within(plain(r.trackName), title))
    .sort((a, b) => off(a) - off(b));

  const byArtist = fitting.find(
    ({ artistName }) =>
      within(plain(artistName), about) || within(plain(song.artist ?? ""), plain(artistName)),
  );
  if (byArtist || song.artist) return byArtist ?? null;
  // Nobody told us the artist. That is fine as long as only one has a song like this.
  const sameTitle = fitting.filter(({ trackName }) => plain(trackName) === title);
  const artists = new Set(sameTitle.map(({ artistName }) => plain(artistName)));
  return artists.size === 1 ? (sameTitle[0] ?? null) : null;
}

/** Notes like "(Official Video)" are not part of the name of a song. */
const searchable = (text: string): string =>
  text
    .replace(
      /[([][^)\]]*\b(?:official|video|audio|lyrics?|visuali[sz]er|hd|4k)\b[^)\]]*[)\]]/gi,
      " ",
    )
    .replace(/[^\p{L}\p{M}\p{N}'’.&]+/gu, " ")
    .trim();

/** Looks a song up at LRCLIB, which gets its title, artist and channel, and nothing else. */
export async function fetchLyrics(fetcher: FetchLike, song: Wanted): Promise<Lyrics> {
  const title = searchable(song.title);
  if (!title || song.durationMs === null) return { lines: [] };
  const channel = searchable(channelOf(song));
  const queries = song.artist
    ? [`${searchable(song.artist)} ${title}`]
    : [title, ...(channel ? [`${channel} ${title}`] : [])];
  for (const q of queries) {
    const found = pickRecord(await search(fetcher, q), song);
    if (found?.syncedLyrics) return { lines: parseLrc(found.syncedLyrics) };
  }
  return { lines: [] };
}

async function search(fetcher: FetchLike, q: string): Promise<LyricsRecord[]> {
  try {
    const response = await fetcher(`${SEARCH}?${new URLSearchParams({ q })}`, {
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: "application/json", "user-agent": USER_AGENT },
    });
    if (!response.ok) throw new Error(`Status ${response.status}`);
    return RecordsSchema.parse(JSON.parse(await readText(response, MAX_BYTES)));
  } catch {
    throw new HttpError(502, "lyrics_unavailable", "The lyrics could not be loaded right now.");
  }
}
