import { TrackKindSchema } from "@fretsight/schema";
import { Hono } from "hono";
import { notFound } from "../errors.ts";
import type { AppEnv } from "../router.ts";
import type { SongService } from "../songs/service.ts";
import { TRACK_MIME } from "../songs/view.ts";
import { resolveRange } from "./range.ts";
import type { MediaStore } from "./store.ts";

/** Streams tracks to their owner. Mounted under `/api/songs`, behind the same sign-in check. */
export function trackRoutes({ songs, store }: { songs: SongService; store: MediaStore }) {
  return new Hono<AppEnv>().get("/:id/tracks/:kind", async (c) => {
    const kind = TrackKindSchema.safeParse(c.req.param("kind"));
    if (!kind.success) throw notFound();
    const file = store.file(songs.trackFile(c.var.user.id, c.req.param("id"), kind.data));
    if (!(await file.exists())) throw notFound();

    const headers = new Headers({
      "accept-ranges": "bytes",
      "cache-control": "private, no-store",
      "content-type": TRACK_MIME,
      "x-content-type-options": "nosniff",
    });
    // We send no validators, so nothing can match `If-Range` and the whole file is the right answer.
    const header = c.req.header("if-range") ? undefined : c.req.header("range");
    const range = resolveRange(header, file.size);
    if (range.type === "unsatisfiable") {
      headers.set("content-range", `bytes */${file.size}`);
      return new Response(null, { status: 416, headers });
    }
    if (range.type === "full") return new Response(file, { headers });
    headers.set("content-range", `bytes ${range.start}-${range.end}/${file.size}`);
    headers.set("content-length", String(range.end - range.start + 1));
    return new Response(file.slice(range.start, range.end + 1), { status: 206, headers });
  });
}
