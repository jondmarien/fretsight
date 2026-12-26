import { type ServerConfig, ServerConfigSchema, SharedSongSchema } from "@fretsight/schema";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context, MiddlewareHandler } from "hono";
import { compress } from "hono/compress";
import { AstraAccounts } from "./astra/accounts.ts";
import { Coach } from "./astra/coach/service.ts";
import { Interpreter } from "./astra/interpret/service.ts";
import { KeyVault } from "./astra/key-vault.ts";
import { Ledger } from "./astra/ledger.ts";
import { OpenAiClient } from "./astra/openai.ts";
import { astraRoutes, coachRoutes, userRoutes } from "./astra/routes.ts";
import { type Auth, createAuth, handleAuth, requireUser } from "./auth.ts";
import type { Config } from "./config.ts";
import type { Db } from "./db/client.ts";
import { createErrorHandler, HttpError, notFound } from "./errors.ts";
import { createInvite } from "./invites.ts";
import { workerRoutes } from "./jobs/routes.ts";
import { JobService } from "./jobs/service.ts";
import { JobSignal } from "./jobs/signal.ts";
import type { Logger } from "./log.ts";
import { AudioStorage } from "./media/storage.ts";
import { storageRoutes } from "./media/storage-routes.ts";
import { trackRoutes } from "./media/routes.ts";
import type { DEFAULT_TIMEOUTS, MediaStore } from "./media/store.ts";
import { practiceLogRoutes, songPracticeRoutes } from "./practice/routes.ts";
import { PracticeService } from "./practice/service.ts";
import { type AppEnv, createRouter, errors, json, limitBody } from "./router.ts";
import {
  clientAddress,
  RateLimiter,
  requestLog,
  requireSameOrigin,
  securityHeaders,
} from "./security.ts";
import { ShareService, type ToSharedSong } from "./shares.ts";
import { songRoutes } from "./songs/routes.ts";
import { type ApplyEdits, SongService } from "./songs/service.ts";
import { webRoutes } from "./web.ts";
import type { FetchLike } from "./youtube.ts";

const MINUTE = 60_000;
const AUTH_BODY_LIMIT = 64 * 1024;

export interface AppDeps {
  config: Config;
  db: Db;
  store: MediaStore;
  log: Logger;
  applyEdits: ApplyEdits;
  toSharedSong: ToSharedSong;
  /** Used only for YouTube's oEmbed endpoint and for lyrics. */
  fetcher?: FetchLike;
  /** Used only for OpenAI. Tests must replace it, because a real call costs money. */
  openAiFetcher?: FetchLike;
  now?: () => number;
  leasePollMs?: number;
  uploadTimeouts?: typeof DEFAULT_TIMEOUTS;
  clientAddress?: (c: Context) => string;
}

const configRoute = createRoute({
  method: "get",
  path: "/api/config",
  responses: { 200: json(ServerConfigSchema, "Limits and features of this server."), ...errors },
});
const inviteRoute = createRoute({
  method: "post",
  path: "/api/invites",
  responses: {
    201: json(z.object({ code: z.string(), expiresAt: z.int() }), "The code. Shown once."),
    ...errors,
  },
});
const sharedRoute = createRoute({
  method: "get",
  path: "/api/shared/{token}",
  request: { params: z.object({ token: z.string().max(200) }) },
  responses: { 200: json(SharedSongSchema, "The public part of a shared song."), ...errors },
});

const signedIn =
  (auth: Auth): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    c.set("user", await requireUser(auth, c));
    await next();
  };

export function createApp(deps: AppDeps) {
  const { config, db, store, log, applyEdits, now = Date.now, fetcher = fetch } = deps;
  const addressOf = deps.clientAddress ?? ((c) => clientAddress(c, config.trustProxy));

  const signal = new JobSignal();
  const auth = createAuth({ db, config, log, now });
  const client = new OpenAiClient(deps.openAiFetcher ?? fetch);
  const ledger = new Ledger(db, now);
  const vault = new KeyVault(config.secretsKey);
  const accounts = new AstraAccounts({ db, vault, ledger, client, config, now });
  // Without a key the sound would travel for nothing.
  const wantsRecording = (ownerId: string): boolean =>
    config.astraSendAudio && accounts.canPay(ownerId);
  const jobs = new JobService({ db, store, signal, config, now, log, wantsRecording });
  const songs = new SongService({ db, store, jobs, applyEdits, config, now });
  const shares = new ShareService({ db, toSharedSong: deps.toSharedSong, now });
  const practice = new PracticeService({ db, now });
  const astra = { client, ledger, log, accounts };
  const interpreter = new Interpreter({ ...astra, jobs });
  const coachLimiter = new RateLimiter(10, MINUTE, now);
  const coach = new Coach({ ...astra, songs, applyEdits, limiter: coachLimiter });

  const sharedLimiter = new RateLimiter(60, MINUTE, now);
  const serverConfig: ServerConfig = {
    ytdlpEnabled: config.ytdlpEnabled,
    maxUploadBytes: config.maxUploadBytes,
    maxDurationMs: config.maxDurationMs,
    mediaTtlHours: config.mediaTtlHours,
    maxAudioBytes: config.maxAudioBytes,
  };

  const app = createRouter();
  app.onError(createErrorHandler(log));
  app.notFound((c) => createErrorHandler(log)(notFound(), c));
  app.use(requestLog(log));
  app.use(securityHeaders(config.publicOrigin));

  app.get("/healthz", (c) => c.json({ status: "ok" }));
  app.route(
    "/worker/v1",
    workerRoutes({
      jobs,
      interpreter,
      signal,
      store,
      config,
      ...(deps.leasePollMs === undefined ? {} : { leasePollMs: deps.leasePollMs }),
    }),
  );

  app.use("/api/*", requireSameOrigin(config.publicOrigin));
  app.use("/api/*", async (c, next) => {
    c.header("cache-control", "private, no-store");
    await next();
  });
  app.on(["GET", "POST"], "/api/auth/*", limitBody(AUTH_BODY_LIMIT), (c) =>
    handleAuth(auth, c.req.raw, addressOf(c)),
  );
  // A whole song is close to 1 MB of JSON, sent on every visit and after every edit. Only these paths:
  // compressing an answer that mixes a secret with text from outside could give the secret away.
  for (const path of ["/api/songs/*", "/api/shared/*"]) app.use(path, compress());
  app.openapi(configRoute, (c) => c.json(serverConfig, 200));
  app.openapi(sharedRoute, (c) => {
    sharedLimiter.take(addressOf(c));
    return c.json(shares.open(c.req.valid("param").token), 200);
  });

  app.use("/api/invites", signedIn(auth));
  app.openapi(inviteRoute, (c) => {
    if (c.var.user.role !== "admin")
      throw new HttpError(403, "forbidden", "Only the admin can invite people.");
    return c.json(createInvite(db, now()), 201);
  });

  app.use("/api/astra/*", signedIn(auth));
  app.route("/api/astra", astraRoutes(accounts, new RateLimiter(5, MINUTE, now)));
  app.use("/api/users/*", signedIn(auth));
  app.route("/api/users", userRoutes(accounts));
  app.use("/api/storage/*", signedIn(auth));
  app.route("/api/storage", storageRoutes(new AudioStorage({ db, store, now })));

  app.use("/api/practice/*", signedIn(auth));
  app.route("/api/practice", practiceLogRoutes(practice));

  app.use("/api/songs/*", signedIn(auth));
  app.route("/api/songs", coachRoutes(coach));
  app.route("/api/songs", songPracticeRoutes(practice));
  app.route("/api/songs", trackRoutes({ songs, store }));
  app.route(
    "/api/songs",
    songRoutes({
      songs,
      shares,
      store,
      config,
      fetcher,
      youtubeLimiter: new RateLimiter(20, MINUTE, now),
      lyricsLimiter: new RateLimiter(20, MINUTE, now),
      log,
      ...(deps.uploadTimeouts ? { uploadTimeouts: deps.uploadTimeouts } : {}),
    }),
  );

  app.doc31("/api/openapi.json", {
    openapi: "3.1.0",
    info: { title: "Fretsight", version: "1" },
  });
  // Unknown API paths get a JSON 404, never the web page.
  for (const path of ["/api/*", "/worker/*"]) app.all(path, () => Promise.reject(notFound()));
  if (config.webDist) app.route("/", webRoutes(config.webDist));

  return { app, jobs, signal };
}
