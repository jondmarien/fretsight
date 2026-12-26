import {
  type AstraProvider,
  type AstraSettings,
  type AstraStatus,
  AstraStatusSchema,
  type CoachReply,
  CoachReplySchema,
  type CoachRequest,
  type Edit,
  type EndpointTest,
  EndpointTestSchema,
  type Promised,
  type RearrangeRequest,
  type ServerConfig,
  ServerConfigSchema,
  type LoopDraft,
  type Practice,
  type PracticeLog,
  PracticeLogSchema,
  type PracticeReport,
  PracticeSchema,
  type SavedLoop,
  SavedLoopSchema,
  type SaveEndpoint,
  type SongDetail,
  type Lyrics,
  LyricsSchema,
  SongDetailSchema,
  type SongSummary,
  SongSummarySchema,
  type SourceKind,
  type TestEndpoint,
  type UserChange,
  type UserStorage,
  UserStorageSchema,
  type UserView,
  UserViewSchema,
} from "@fretsight/schema";
import { z } from "zod";
import { RequestError, toRequestError } from "./errors.ts";
import { type Fetch, request as send, sendFile as sendOne } from "./transport.ts";
import type { SendFile, UploadOptions } from "./upload.ts";

const CreatedSongSchema = z.object({ id: z.string() });
const InviteSchema = z.object({ code: z.string(), expiresAt: z.number() });

export interface Api {
  config(): Promise<ServerConfig>;
  songs(): Promise<SongSummary[]>;
  song(id: string): Promise<SongDetail>;
  lyrics(id: string): Promise<Lyrics>;
  practice(songId: string): Promise<Practice>;
  /** `leaving` = the answer may come after the page is gone. */
  reportPractice(songId: string, report: PracticeReport, leaving: boolean): Promise<void>;
  saveLoop(songId: string, loop: LoopDraft): Promise<SavedLoop>;
  renameLoop(songId: string, loopId: string, name: string): Promise<SavedLoop>;
  deleteLoop(songId: string, loopId: string): Promise<void>;
  /** `today` is the calendar day here, such as `2026-12-25`. */
  practiceLog(today: string): Promise<PracticeLog>;
  createFromYouTube(url: string, promise: Promised | undefined): Promise<{ id: string }>;
  createFromFile(
    file: Blob,
    options: UploadOptions & {
      title: string;
      source: Exclude<SourceKind, "youtube">;
      promise?: Promised;
    },
  ): Promise<{ id: string }>;
  attachAudio(
    id: string,
    file: Blob,
    options: UploadOptions & { promise?: Promised },
  ): Promise<SongDetail>;
  patchSong(id: string, revision: number, edits: Edit[]): Promise<SongDetail>;
  rearrange(id: string, request: RearrangeRequest & { revision: number }): Promise<SongDetail>;
  retry(id: string): Promise<SongDetail>;
  remove(id: string): Promise<void>;
  createInvite(): Promise<{ code: string; expiresAt: number }>;
  astra(): Promise<AstraStatus>;
  saveAstraKey(key: string): Promise<AstraStatus>;
  deleteAstraKey(): Promise<AstraStatus>;
  changeAstra(settings: AstraSettings): Promise<AstraStatus>;
  saveEndpoint(endpoint: SaveEndpoint): Promise<AstraStatus>;
  deleteEndpoint(): Promise<AstraStatus>;
  /** Everything else about it stays. */
  deleteEndpointKey(): Promise<AstraStatus>;
  /** Saves nothing. */
  testEndpoint(endpoint: TestEndpoint): Promise<EndpointTest>;
  chooseProvider(provider: AstraProvider): Promise<AstraStatus>;
  askCoach(songId: string, request: CoachRequest, signal: AbortSignal): Promise<CoachReply>;
  users(): Promise<UserView[]>;
  changeUser(userId: string, change: UserChange): Promise<UserView>;
  storage(): Promise<UserStorage[]>;
  /** The tab and its edits stay. */
  removeAudio(songId: string): Promise<void>;
}

export function createApi(request: Fetch = send, sendFile: SendFile = sendOne): Api {
  async function call(
    method: string,
    path: string,
    body?: unknown,
    { signal, keepalive }: { signal?: AbortSignal; keepalive?: boolean } = {},
  ): Promise<string> {
    let response: Response;
    try {
      response = await request(path, {
        method,
        credentials: "same-origin",
        headers: {
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        ...(signal && { signal }),
        ...(keepalive && { keepalive }),
      });
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof RequestError) throw error;
      throw new RequestError("offline", 0, "No answer from the server");
    }
    const text = await response.text();
    if (!response.ok) throw toRequestError(response.status, text);
    return text;
  }

  async function read<T>(schema: z.ZodType<T>, method: string, path: string, body?: unknown) {
    return parse(schema, await call(method, path, body));
  }

  /** Only a public server asks for the promise. */
  const promiseParam = (promise: Promised | undefined): Record<string, string> =>
    promise === undefined ? {} : { promise: String(promise) };

  const songPath = (id: string, rest = ""): string => `/api/songs/${encodeURIComponent(id)}${rest}`;

  return {
    config: () => read(ServerConfigSchema, "GET", "/api/config"),
    songs: () => read(z.array(SongSummarySchema), "GET", "/api/songs"),
    song: (id) => read(SongDetailSchema, "GET", songPath(id)),
    lyrics: (id) => read(LyricsSchema, "GET", songPath(id, "/lyrics")),
    practice: (id) => read(PracticeSchema, "GET", songPath(id, "/practice")),
    async reportPractice(id, report, keepalive) {
      await call("POST", songPath(id, "/practice"), report, { keepalive });
    },
    saveLoop: (id, loop) => read(SavedLoopSchema, "POST", songPath(id, "/practice/loops"), loop),
    renameLoop: (id, loopId, name) =>
      read(
        SavedLoopSchema,
        "PATCH",
        songPath(id, `/practice/loops/${encodeURIComponent(loopId)}`),
        {
          name,
        },
      ),
    async deleteLoop(id, loopId) {
      await call("DELETE", songPath(id, `/practice/loops/${encodeURIComponent(loopId)}`));
    },
    practiceLog: (today) => read(PracticeLogSchema, "GET", `/api/practice?today=${today}`),
    createFromYouTube: (url, promise) =>
      read(CreatedSongSchema, "POST", "/api/songs/youtube", { url, promise }),
    async createFromFile(file, { title, source, promise, ...options }) {
      const query = new URLSearchParams({ title, source, ...promiseParam(promise) });
      const body = await sendFile("POST", `/api/songs/upload?${query}`, file, options);
      return parse(CreatedSongSchema, body);
    },
    async attachAudio(id, file, { promise, ...options }) {
      const path = songPath(id, `/audio?${new URLSearchParams(promiseParam(promise))}`);
      return parse(SongDetailSchema, await sendFile("PUT", path, file, options));
    },
    patchSong: (id, revision, edits) =>
      read(SongDetailSchema, "PATCH", songPath(id), { revision, edits }),
    rearrange: (id, body) => read(SongDetailSchema, "POST", songPath(id, "/rearrange"), body),
    retry: (id) => read(SongDetailSchema, "POST", songPath(id, "/retry")),
    async remove(id) {
      await call("DELETE", songPath(id));
    },
    createInvite: () => read(InviteSchema, "POST", "/api/invites"),
    astra: () => read(AstraStatusSchema, "GET", "/api/astra"),
    saveAstraKey: (key) => read(AstraStatusSchema, "PUT", "/api/astra/key", { key }),
    deleteAstraKey: () => read(AstraStatusSchema, "DELETE", "/api/astra/key"),
    changeAstra: (settings) => read(AstraStatusSchema, "PATCH", "/api/astra", settings),
    saveEndpoint: (endpoint) => read(AstraStatusSchema, "PUT", "/api/astra/endpoint", endpoint),
    deleteEndpoint: () => read(AstraStatusSchema, "DELETE", "/api/astra/endpoint"),
    deleteEndpointKey: () => read(AstraStatusSchema, "DELETE", "/api/astra/endpoint/key"),
    testEndpoint: (endpoint) =>
      read(EndpointTestSchema, "POST", "/api/astra/endpoint/test", endpoint),
    chooseProvider: (provider) =>
      read(AstraStatusSchema, "PUT", "/api/astra/provider", { provider }),
    askCoach: async (songId, request, signal) =>
      parse(CoachReplySchema, await call("POST", songPath(songId, "/coach"), request, { signal })),
    users: () => read(z.array(UserViewSchema), "GET", "/api/users"),
    changeUser: (userId, change) =>
      read(UserViewSchema, "PATCH", `/api/users/${encodeURIComponent(userId)}`, change),
    storage: () => read(z.array(UserStorageSchema), "GET", "/api/storage"),
    async removeAudio(songId) {
      await call("DELETE", `/api/storage/${encodeURIComponent(songId)}`);
    },
  };
}

function parse<T>(schema: z.ZodType<T>, body: string): T {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new RequestError("unexpected", 200, "The server sent something that is not JSON");
  }
  const result = schema.safeParse(json);
  if (!result.success)
    throw new RequestError("unexpected", 200, "The server sent data in an unknown shape");
  return result.data;
}

export const api = createApi();
