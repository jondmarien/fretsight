import type { LyricLine, Lyrics, SongDetail } from "@fretsight/schema";
import { z } from "zod";
import { HttpError } from "./errors.ts";
import { describeError, type Logger } from "./log.ts";
import { type FetchLike, readText } from "./youtube.ts";

const SEARCH = "https://lrclib.net/api/search";
/** LRCLIB asks every program to say what it is. */
const USER_AGENT = "self-hosted-guitar-tab-app/1.0";
const TIMEOUT_MS = 10_000;
/** Up to 20 songs with all their words. */
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_LINES = 1000;
const MAX_WORDS = 200;
/** Another length means another recording, and then the words come at the wrong time. */
const SAME_LENGTH_MS = 2000;
/** Beyond this it is a medley or an excerpt rather than another take of the song. */
const OTHER_VERSION_RATIO = 1.25;

const RecordsSchema = z.array(
  z.object({
    trackName: z.string(),
    artistName: z.string(),
    duration: z.number().nullable(),
    syncedLyrics: z.string().nullish(),
    /** YAML with the same lines. With word sync it also has the time of every word. */
    hasWordSync: z.boolean().nullish(),
    lyricsfile: z.string().nullish(),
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

const WordLinesSchema = z.array(
  z.object({
    text: z.string(),
    start_ms: z.number().min(0),
    words: z.array(z.object({ text: z.string(), start_ms: z.number().min(0) })).optional(),
  }),
);

/** Reads the lines and word times of a `lyricsfile`, or nothing when it is not as expected. */
export function parseWordSync(file: string): LyricLine[] | null {
  try {
    const { lines } = Bun.YAML.parse(file) as { lines: { words?: unknown[] }[] };
    // Counted first: YAML can repeat a part by name, so a small file can hold a huge list.
    if (lines.length > MAX_LINES || lines.some((l) => (l.words?.length ?? 0) > MAX_WORDS))
      return null;
    return WordLinesSchema.parse(lines).map(({ text, start_ms: atMs, words = [] }) => {
      // Parts of one word follow each other without a space.
      const starts = words.filter((_, i) => i === 0 || /\s$/.test(words[i - 1]!.text));
      const sung = words
        .map((word) => word.text)
        .join("")
        .replace(/\s+/g, " ")
        .trim();
      if (sung === "" || sung.length > 500 || sung.split(" ").length !== starts.length)
        return { atMs, text: text.replace(/\s+/g, " ").trim().slice(0, 500) };
      return { atMs, text: sung, wordsMs: starts.map((word) => word.start_ms) };
    });
  } catch {
    return null;
  }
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

/** Notes like "(Official Video)" are not part of the name of a song. */
const undecorated = (title: string): string =>
  title.replace(
    /[([][^)\]]*\b(?:official|video|audio|lyrics?|visuali[sz]er|hd|4k)\b[^)\]]*[)\]]/gi,
    " ",
  );
const plainTitle = (title: string): string => plain(undecorated(title));
/** `Ann - Porch Light` without Ann, as the titles of videos often are. */
const withoutArtist = (title: string, artist: string): string => {
  const [first, ...rest] = title.split(/\s[-–—|]\s/);
  return rest.length > 0 && first && plain(first) === plain(artist) ? rest.join(" - ") : title;
};
/**
 * Without what only names the version, such as "(Study Version)" or "- Live at Home". The artist goes
 * first, so that "Oasis - Live Forever" does not look like a live take of "Oasis".
 */
const baseTitle = (title: string, artist = ""): string => {
  const base = withoutArtist(undecorated(title), artist)
    .replace(/[([][^)\]]*[)\]]/g, " ")
    .replace(
      /\s-\s[^-]*\b(?:acoustic|live|version|remaster(?:ed)?|remix|edit|demo|session)\b.*$/i,
      "",
    )
    .trim();
  return base || title;
};

/** A credit as a whole, and everybody named in it: `Ann & Bob feat. Cleo`. */
const creditsIn = (artist: string): string[] =>
  [artist, ...artist.split(/,|&|;|\/|\b(?:feat|ft|featuring|with|x)\b\.?/i)].map(plain);
const sameArtist = (a: string, b: string): boolean =>
  creditsIn(a).includes(plain(b)) || creditsIn(b).includes(plain(a));

const channelOf = (song: Wanted): string =>
  song.youtube?.channel.replace(/ - Topic$|VEVO$/i, "") ?? "";

/** The same recording by the same artist, or nothing: the wrong words are worse than none. */
export function pickRecord(records: readonly LyricsRecord[], song: Wanted): LyricsRecord | null {
  const { durationMs, artist } = song;
  if (durationMs === null) return null;
  const off = ({ duration }: LyricsRecord): number =>
    Math.abs((duration ?? Number.POSITIVE_INFINITY) * 1000 - durationMs);
  const title = plainTitle(song.title);
  const fitting = records
    .filter(
      (r) => r.syncedLyrics && off(r) <= SAME_LENGTH_MS && within(plainTitle(r.trackName), title),
    )
    .sort(
      (a, b) =>
        // The more of our title it has, the surer it is the same take. Only then do timed words count.
        plainTitle(b.trackName).length - plainTitle(a.trackName).length ||
        Number(b.hasWordSync ?? false) - Number(a.hasWordSync ?? false) ||
        off(a) - off(b),
    );

  if (artist) return fitting.find(({ artistName }) => sameArtist(artist, artistName)) ?? null;
  // Nobody told us the artist, but a video names it in its title or its channel.
  const about = plain(`${song.title} ${channelOf(song)}`);
  const named = fitting.find(({ artistName }) => within(plain(artistName), about));
  if (named) return named;
  // Without that, it is fine as long as only one artist has a song like this.
  const sameTitle = fitting.filter(({ trackName }) => plainTitle(trackName) === title);
  const artists = new Set(sameTitle.map(({ artistName }) => plain(artistName)));
  return artists.size === 1 ? (sameTitle[0] ?? null) : null;
}

/** Another take of the song by the same artist, as close in length as there is. */
export function pickOtherVersion(
  records: readonly LyricsRecord[],
  song: Wanted,
): LyricsRecord | null {
  const { durationMs, artist } = song;
  if (durationMs === null) return null;
  const about = plain(`${song.title} ${channelOf(song)}`);
  /** How many times longer the longer of the two is. */
  const ratio = ({ duration }: LyricsRecord): number =>
    duration ? Math.max((duration * 1000) / durationMs, durationMs / (duration * 1000)) : Infinity;
  return (
    records
      .filter(
        ({ syncedLyrics, artistName, trackName }) =>
          syncedLyrics &&
          (artist ? sameArtist(artist, artistName) : within(plain(artistName), about)) &&
          plain(baseTitle(trackName, artistName)) === plain(baseTitle(song.title, artistName)),
      )
      .filter((r) => ratio(r) <= OTHER_VERSION_RATIO)
      .sort((a, b) => ratio(a) - ratio(b))[0] ?? null
  );
}

/** The words with their times spread over the length of our recording. */
function stretched(lines: LyricLine[], factor: number): LyricLine[] {
  return lines.map(({ atMs, text }) => ({ atMs: Math.round(atMs * factor), text }));
}

const searchable = (text: string): string =>
  undecorated(text)
    .replace(/[^\p{L}\p{M}\p{N}'’.&]+/gu, " ")
    .trim();
/** Looks a song up at LRCLIB, which gets its title, artist and channel, and nothing else. */
export async function fetchLyrics(fetcher: FetchLike, song: Wanted, log?: Logger): Promise<Lyrics> {
  const title = searchable(song.title);
  if (!title || song.durationMs === null) return { lines: [], otherVersion: null };
  const channel = searchable(channelOf(song));
  // Without an artist, what stands after a dash may be the song itself, so only brackets go.
  const base = searchable(
    song.artist ? baseTitle(song.title, song.artist) : song.title.replace(/[([][^)\]]*[)\]]/g, " "),
  );
  const artist = song.artist ? searchable(song.artist) : "";
  const queries = new Set(
    artist
      ? [`${artist} ${title}`, `${artist} ${base}`]
      : [title, ...(channel ? [`${channel} ${title}`] : []), base],
  );
  const records: LyricsRecord[] = [];
  for (const q of queries) {
    const some = await search(fetcher, q, log);
    records.push(...some);
    const found = pickRecord(some, song);
    if (!found?.syncedLyrics) continue;
    const timed = found.hasWordSync && found.lyricsfile ? parseWordSync(found.lyricsfile) : null;
    const lines = timed ?? parseLrc(found.syncedLyrics);
    log?.info("lyrics found", { lines: lines.length, wordSync: timed !== null });
    return { lines, otherVersion: null };
  }
  const other = pickOtherVersion(records, song);
  if (other?.syncedLyrics && other.duration) {
    const durationMs = other.duration * 1000;
    log?.info("lyrics found for another version", {
      off: Math.round(durationMs - song.durationMs),
    });
    return {
      lines: stretched(parseLrc(other.syncedLyrics), song.durationMs / durationMs),
      otherVersion: { title: other.trackName, durationMs },
    };
  }
  log?.info("no lyrics found", { compared: records.length });
  return { lines: [], otherVersion: null };
}

async function search(fetcher: FetchLike, q: string, log?: Logger): Promise<LyricsRecord[]> {
  try {
    const response = await fetcher(`${SEARCH}?${new URLSearchParams({ q })}`, {
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: "application/json", "user-agent": USER_AGENT },
    });
    if (!response.ok) throw new Error(`Status ${response.status}`);
    return RecordsSchema.parse(JSON.parse(await readText(response, MAX_BYTES)));
  } catch (error) {
    log?.warn("lyrics lookup failed", { reason: describeError(error) });
    throw new HttpError(502, "lyrics_unavailable", "The lyrics could not be loaded right now.");
  }
}
