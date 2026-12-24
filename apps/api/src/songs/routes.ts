import {
  CreateYouTubeSongSchema,
  PatchSongSchema,
  RearrangeSongSchema,
  ShareCreatedSchema,
  SongDetailSchema,
  SongSummarySchema,
} from "@fretsight/schema";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { Config } from "../config.ts";
import { HttpError } from "../errors.ts";
import { DEFAULT_TIMEOUTS, type MediaStore } from "../media/store.ts";
import {
  type AppEnv,
  createRouter,
  declaredLength,
  errors,
  IdParam,
  json,
  jsonBody,
  limitBody,
  noContent,
} from "../router.ts";
import type { RateLimiter } from "../security.ts";
import type { ShareService } from "../shares.ts";
import { cleanText, extractVideoId, type FetchLike, fetchYouTubeInfo } from "../youtube.ts";
import type { SongService } from "./service.ts";

const JSON_LIMIT = 256 * 1024;

const UploadQuery = z.object({
  title: z.string().max(1000).default("").transform(cleanText),
  source: z.enum(["upload", "recording"]).default("upload"),
});
const DEFAULT_TITLE = { upload: "Untitled song", recording: "Untitled recording" };

const songResponse = json(SongDetailSchema, "The song.");
const rawBody = {
  required: true,
  description: "The file itself, not a form.",
  content: { "application/octet-stream": { schema: z.string().meta({ format: "binary" }) } },
};

const listRoute = createRoute({
  method: "get",
  path: "/",
  responses: { 200: json(z.array(SongSummarySchema), "Your songs, newest first."), ...errors },
});
const getRoute = createRoute({
  method: "get",
  path: "/{id}",
  request: { params: IdParam },
  responses: { 200: songResponse, ...errors },
});
const youtubeRoute = createRoute({
  method: "post",
  path: "/youtube",
  middleware: limitBody(JSON_LIMIT),
  request: { body: jsonBody(CreateYouTubeSongSchema) },
  responses: { 201: songResponse, ...errors },
});
const uploadRoute = createRoute({
  method: "post",
  path: "/upload",
  request: { query: UploadQuery, body: rawBody },
  responses: { 201: songResponse, ...errors },
});
const audioRoute = createRoute({
  method: "put",
  path: "/{id}/audio",
  request: { params: IdParam, body: rawBody },
  responses: { 200: songResponse, ...errors },
});
const patchRoute = createRoute({
  method: "patch",
  path: "/{id}",
  middleware: limitBody(JSON_LIMIT),
  request: { params: IdParam, body: jsonBody(PatchSongSchema) },
  responses: { 200: songResponse, ...errors },
});
const rearrangeRoute = createRoute({
  method: "post",
  path: "/{id}/rearrange",
  middleware: limitBody(JSON_LIMIT),
  request: { params: IdParam, body: jsonBody(RearrangeSongSchema) },
  responses: { 202: songResponse, ...errors },
});
const retryRoute = createRoute({
  method: "post",
  path: "/{id}/retry",
  request: { params: IdParam },
  responses: { 200: songResponse, ...errors },
});
const deleteRoute = createRoute({
  method: "delete",
  path: "/{id}",
  request: { params: IdParam },
  responses: noContent,
});
const shareRoute = createRoute({
  method: "post",
  path: "/{id}/share",
  request: { params: IdParam },
  responses: { 201: json(ShareCreatedSchema, "The link. Shown once."), ...errors },
});
const unshareRoute = createRoute({
  method: "delete",
  path: "/{id}/share",
  request: { params: IdParam },
  responses: noContent,
});

interface SongRoutesDeps {
  songs: SongService;
  shares: ShareService;
  store: MediaStore;
  config: Pick<Config, "maxUploadBytes" | "maxActiveJobsPerUser">;
  fetcher: FetchLike;
  youtubeLimiter: RateLimiter;
  uploadTimeouts?: typeof DEFAULT_TIMEOUTS;
}

/** Expects the signed-in user in `c.var.user`. */
export function songRoutes(deps: SongRoutesDeps) {
  const { songs, shares, store, config, fetcher, youtubeLimiter } = deps;
  const uploads = new Map<string, number>();

  /**
   * Stores the request body. The number of running uploads per user is capped as well, because a song
   * only counts as an active job once its file has arrived.
   */
  async function receiveFile(c: Context<AppEnv>): Promise<string> {
    const userId = c.var.user.id;
    const running = uploads.get(userId) ?? 0;
    if (running >= config.maxActiveJobsPerUser)
      throw new HttpError(429, "rate_limited", "Wait for your other uploads to finish.");
    uploads.set(userId, running + 1);
    try {
      return await store.write(c.req.raw.body, "src", {
        maxBytes: config.maxUploadBytes,
        declaredBytes: declaredLength(c),
        ...(deps.uploadTimeouts ?? DEFAULT_TIMEOUTS),
      });
    } finally {
      const left = (uploads.get(userId) ?? 1) - 1;
      if (left > 0) uploads.set(userId, left);
      else uploads.delete(userId);
    }
  }

  return createRouter()
    .openapi(listRoute, (c) => c.json(songs.list(c.var.user.id), 200))
    .openapi(getRoute, (c) => c.json(songs.get(c.var.user.id, c.req.valid("param").id), 200))
    .openapi(youtubeRoute, async (c) => {
      const videoId = extractVideoId(c.req.valid("json").url);
      if (!videoId)
        throw new HttpError(400, "invalid_request", "That is not a link to a YouTube video.");
      youtubeLimiter.take(c.var.user.id);
      const info = await fetchYouTubeInfo(fetcher, videoId);
      return c.json(songs.createFromYouTube(c.var.user.id, info), 201);
    })
    .openapi(uploadRoute, async (c) => {
      const { title, source } = c.req.valid("query");
      const userId = c.var.user.id;
      songs.assertCanUpload(userId);
      const file = await receiveFile(c);
      const input = { title: title || DEFAULT_TITLE[source], source };
      return c.json(await songs.createFromFile(userId, file, input), 201);
    })
    .openapi(audioRoute, async (c) => {
      const { id } = c.req.valid("param");
      const userId = c.var.user.id;
      songs.assertCanAttachAudio(userId, id);
      return c.json(await songs.attachAudio(userId, id, await receiveFile(c)), 200);
    })
    .openapi(patchRoute, (c) => {
      const { revision, edits } = c.req.valid("json");
      return c.json(songs.edit(c.var.user.id, c.req.valid("param").id, revision, edits), 200);
    })
    .openapi(rearrangeRoute, (c) => {
      const { revision, ...request } = c.req.valid("json");
      const { id } = c.req.valid("param");
      return c.json(songs.rearrange(c.var.user.id, id, revision, request), 202);
    })
    .openapi(retryRoute, (c) => c.json(songs.retry(c.var.user.id, c.req.valid("param").id), 200))
    .openapi(deleteRoute, async (c) => {
      await songs.delete(c.var.user.id, c.req.valid("param").id);
      return c.body(null, 204);
    })
    .openapi(shareRoute, (c) => c.json(shares.create(c.var.user.id, c.req.valid("param").id), 201))
    .openapi(unshareRoute, (c) => {
      shares.revoke(c.var.user.id, c.req.valid("param").id);
      return c.body(null, 204);
    });
}
