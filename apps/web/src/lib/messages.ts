import type { ErrorCode, JobStage } from "@fretsight/schema";
import { type FailureCode, RequestError } from "./api/errors.ts";

const FAILURES: Record<FailureCode, string> = {
  unauthorized: "Your session has ended. Sign in again.",
  forbidden: "Your account is not allowed to do that.",
  not_found: "That is not here any more.",
  invalid_request: "The server did not accept that. Check it and try again.",
  conflict: "This song changed somewhere else in the meantime.",
  too_large: "That file is too large.",
  unsupported_media: "There is no audio we can read in that file. Try an MP3, WAV, M4A or MP4.",
  rate_limited: "That was a lot of requests. Wait a minute and try again.",
  too_many_jobs: "You already have several songs in progress. Wait for one to finish.",
  storage_full:
    "Your songs have used up your space for audio. Delete songs you no longer need, or ask the admin to make room.",
  promise_needed: "Confirm first that you may use this recording. Reload the page if you just did.",
  audio_expired: "The audio of this song is no longer stored. Add the file again.",
  youtube_unavailable: "YouTube does not have this video, or it is private.",
  youtube_blocked: "YouTube refused to hand over the audio.",
  lyrics_unavailable: "The lyrics could not be loaded right now.",
  ytdlp_disabled: "This server does not download from YouTube.",
  too_long: "That recording is too long.",
  no_audio: "There is no sound in that file.",
  analysis_failed: "The analysis did not work on this recording.",
  worker_lost: "The analysis stopped halfway.",
  astra_unavailable: "Plucky is not switched on for your account.",
  astra_key_rejected: "OpenAI did not accept the key.",
  astra_no_credit: "The OpenAI account behind this key is out of credit.",
  astra_over_cap: "This month's limit for Plucky is used up.",
  astra_failed: "Plucky did not give a usable answer. Try again.",
  endpoint_unreachable:
    "Nothing answers at the address of your AI. Is it running? If Plucksight runs in Docker, write host.docker.internal instead of localhost. On another computer, its firewall has to let this one in.",
  endpoint_address:
    "Something answers at the address of your AI, but it is not an AI server. The address usually ends in /v1.",
  endpoint_key: "Your AI server did not accept the key, or it needs one. Enter it in Settings.",
  endpoint_model:
    "Your AI server does not have that model. Choose one that it has, or download it there first.",
  endpoint_context:
    "The model ran out of room. Give it a context length of 8,192 tokens, or 16,384 if it has that already. Selecting fewer bars helps too.",
  endpoint_slow:
    "Your AI did not finish in time. Select fewer bars, or use a smaller model or a faster computer.",
  endpoint_credit:
    "The service behind your AI wants to be paid first. Add credit there, or choose another model.",
  endpoint_refused:
    "Your AI server answered with an error. It may be busy or out of memory. Its own log says more.",
  internal: "Something broke on the server.",
  offline: "The server cannot be reached. Check your connection.",
  demo_only: "This demo cannot do that. Your own copy of Plucksight can.",
  unexpected: "The server sent an answer we do not understand. Reload the page.",
};

/** The API's own message is for logs; people get ours. */
export function failureMessage(error: unknown): string {
  if (error instanceof RequestError) return FAILURES[error.code];
  return "Something went wrong. Try again.";
}

export const codeMessage = (code: ErrorCode): string => FAILURES[code];

export const STAGE_LABELS: Record<JobStage, string> = {
  queued: "Waiting for its turn",
  ingest: "Reading the audio",
  separate: "Separating the guitar",
  beats: "Finding the beat",
  chords: "Listening for chords",
  notes: "Picking out the notes",
  arrange: "Writing the tab",
  review: "Double-checking",
  finish: "Finishing up",
};

const FILE_AT_FAULT = new Set<ErrorCode>([
  "no_audio",
  "unsupported_media",
  "too_long",
  "too_large",
]);

/** Trying the same file again can only fail again. */
export const needsOtherFile = (code: ErrorCode | undefined): boolean =>
  code !== undefined && FILE_AT_FAULT.has(code);
