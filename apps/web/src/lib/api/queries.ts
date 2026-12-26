import type { SongDetail, SongSummary } from "@fretsight/schema";
import { keepPreviousData, queryOptions, replaceEqualDeep } from "@tanstack/react-query";
import { api } from "./client.ts";
import { RequestError } from "./errors.ts";

const BUSY_POLL_MS = 1500;

type Pollable = Pick<SongSummary, "status" | "job">;

export const isBusy = (song: Pollable): boolean =>
  song.job !== null || song.status === "queued" || song.status === "processing";

export const songKey = (id: string) => ["songs", id] as const;

export const songsQuery = queryOptions({
  queryKey: ["songs"],
  queryFn: () => api.songs(),
  refetchInterval: ({ state }) => (state.data?.some(isBusy) ? BUSY_POLL_MS * 2 : false),
});

/** A poll that left before an edit was saved may answer after it. Then the song we have is newer. */
function keepNewest(before: unknown, after: unknown): unknown {
  const [had, got] = [before as SongDetail | undefined, after as SongDetail];
  return had && had.revision > got.revision ? had : replaceEqualDeep(before, after);
}

export const songQuery = (id: string) =>
  queryOptions<SongDetail>({
    queryKey: songKey(id),
    queryFn: () => api.song(id),
    refetchInterval: ({ state }) => (state.data && isBusy(state.data) ? BUSY_POLL_MS : false),
    structuralSharing: keepNewest,
  });

/** With the names it is looked up by, so that a better title is a new question. */
export const lyricsQuery = ({ id, title, artist }: Pick<SongDetail, "id" | "title" | "artist">) =>
  queryOptions({
    queryKey: ["lyrics", id, title, artist],
    queryFn: () => api.lyrics(id),
    staleTime: Number.POSITIVE_INFINITY,
  });

/** Forgotten with the page, because where somebody stopped is old as soon as they play again. */
export const practiceQuery = (songId: string) =>
  queryOptions({
    queryKey: ["practice", songId],
    queryFn: () => api.practice(songId),
    gcTime: 0,
  });

export const practiceLogQuery = (today: string) =>
  queryOptions({
    queryKey: ["practice-log", today],
    queryFn: () => api.practiceLog(today),
    staleTime: 0,
  });

export const configQuery = queryOptions({
  queryKey: ["config"],
  queryFn: () => api.config(),
  staleTime: Number.POSITIVE_INFINITY,
});

/** Whose key pays for Astra, and what this month has cost. */
export const astraQuery = queryOptions({
  queryKey: ["astra"],
  queryFn: () => api.astra(),
  staleTime: 60_000,
});

/** Only the admin may ask for this. */
export const usersQuery = queryOptions({ queryKey: ["users"], queryFn: () => api.users() });
/** Only the admin may ask for this. */
export const storageQuery = queryOptions({ queryKey: ["storage"], queryFn: () => api.storage() });

export const sharedQuery = (token: string) =>
  queryOptions({
    queryKey: ["shared", token],
    queryFn: () => api.shared(token),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });

/** Asking again does not change these answers. */
const FINAL = new Set([
  "unauthorized",
  "forbidden",
  "not_found",
  "invalid_request",
  "rate_limited",
  "too_many_jobs",
  "audio_expired",
]);

export const shouldRetry = (failures: number, error: Error): boolean =>
  failures < 2 && !(error instanceof RequestError && FINAL.has(error.code));
