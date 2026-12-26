import { z } from "zod";

/**
 * What everybody confirms each time they add a song or a recording to a public server. The server keeps the version with
 * the date, so a new text needs a new version, and the old one has to stay readable in `git log`.
 * The long form is in `docs/legal/terms.md`.
 */
export const UPLOAD_PROMISE = {
  version: 1,
  text: "I made this recording or got it legally, without breaking a copy protection, and I may use it here. The tab is only for my own practice.",
} as const;

/** The version somebody agreed to. */
export const PromisedSchema = z.literal(UPLOAD_PROMISE.version);
export type Promised = z.infer<typeof PromisedSchema>;
