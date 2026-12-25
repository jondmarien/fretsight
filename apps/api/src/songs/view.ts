import type { JobView, SongDetail, SongSummary, Track } from "@fretsight/schema";
import type { job, song, track } from "../db/schema.ts";

export const TRACK_MIME = "audio/mp4";

type SongRow = typeof song.$inferSelect;
type JobRow = typeof job.$inferSelect;
type TrackRow = typeof track.$inferSelect;

const jobView = (row: JobRow): JobView => ({
  id: row.id,
  kind: row.kind,
  stage: row.stage,
  progress: row.progress,
  createdAt: row.createdAt,
});

const trackView = (row: TrackRow): Track => ({
  kind: row.kind,
  // The version makes a player that already has the old audio load the new one.
  url: `/api/songs/${row.songId}/tracks/${row.kind}?v=${row.createdAt}`,
  mime: TRACK_MIME,
});

/** `jobs` are the unfinished jobs of this song. The newest one is what the user is waiting for. */
export function songSummary(row: Omit<SongRow, "analysis">, jobs: JobRow[]): SongSummary {
  const newest = jobs.toSorted((a, b) => b.createdAt - a.createdAt)[0];
  return {
    id: row.id,
    title: row.title,
    artist: row.artist,
    status: row.status,
    source: row.source,
    youtube: row.youtubeId
      ? {
          videoId: row.youtubeId,
          title: row.youtubeTitle ?? "",
          channel: row.youtubeChannel ?? "",
        }
      : null,
    durationMs: row.durationMs,
    error: row.errorCode ? { code: row.errorCode, message: row.errorMessage ?? "" } : null,
    job: newest ? jobView(newest) : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const songDetail = (
  row: SongRow,
  jobs: JobRow[],
  tracks: TrackRow[],
  shared: boolean,
): SongDetail => ({
  ...songSummary(row, jobs),
  revision: row.revision,
  analysis: row.analysis,
  tracks: tracks.map(trackView),
  mediaExpiresAt: row.mediaExpiresAt,
  audioRemoved: row.audioRemoved,
  shared,
  astra: row.astra,
});
