import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Lease, SongAnalysis, SongDetail } from "@fretsight/schema";
import { applyEdits } from "@fretsight/score";
import demo from "../../../fixtures/demo-song.json" with { type: "json" };
import { type AppDeps, createApp } from "../src/app.ts";
import { KeyVault } from "../src/astra/key-vault.ts";
import type { Config } from "../src/config.ts";
import { eq } from "drizzle-orm";
import { openDatabase } from "../src/db/client.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { astraSettings, user } from "../src/db/schema.ts";
import { createInvite } from "../src/invites.ts";
import { createLogger } from "../src/log.ts";
import { MediaStore } from "../src/media/store.ts";
import { sweep } from "../src/media/sweeper.ts";

export const ORIGIN = "http://fretsight.test";
export const WORKER_TOKEN = "worker-token-for-tests-0123456789abcdef";
export const PASSWORD = "correct-horse-battery";
export const VIDEO_ID = "dQw4w9WgXcQ";

export const demoSong = (): SongAnalysis => structuredClone(demo) as SongAnalysis;

const oEmbed = (): Promise<Response> =>
  Promise.resolve(Response.json({ title: "Porch Light (Live)", author_name: "Demo Channel" }));

type SendRequest = (path: string, init?: RequestInit) => Promise<Response>;
type Body = NonNullable<RequestInit["body"]>;

export interface HarnessOptions {
  config?: Partial<Config>;
  deps?: Partial<
    Pick<
      AppDeps,
      | "fetcher"
      | "openAiFetcher"
      | "endpointFetcher"
      | "leasePollMs"
      | "uploadTimeouts"
      | "clientAddress"
    >
  >;
  unlink?: (path: string) => Promise<void>;
  /** Uses this data folder, with its database on disk, and leaves it there. */
  dataDir?: string;
}

/** The whole app on an in-memory database and a temporary media folder, with a clock tests can move. */
export async function createHarness({ config, deps, unlink, dataDir }: HarnessOptions = {}) {
  const folder = dataDir ?? (await mkdtemp(join(tmpdir(), "fretsight-api-")));
  const media = join(folder, "media");
  const database = openDatabase(dataDir ? join(dataDir, "fretsight.db") : ":memory:");
  runMigrations(database.db);
  const { db } = database;

  let offset = 0;
  const now = (): number => Date.now() + offset;
  const logs: string[] = [];
  const store = new MediaStore(media, unlink);
  const settings: Config = {
    dataDir: folder,
    publicOrigin: ORIGIN,
    authSecret: "auth-secret-for-tests-0123456789abcdefgh",
    workerToken: WORKER_TOKEN,
    secretsKey: "secrets-key-for-tests-0123456789abcdef",
    host: "127.0.0.1",
    port: 3000,
    webDist: null,
    trustProxy: false,
    publicServer: true,
    ytdlpEnabled: true,
    lyricsEnabled: true,
    maxUploadBytes: 1024 * 1024,
    maxDurationMs: 900_000,
    mediaTtlHours: 168,
    maxAudioBytes: 1024 * 1024 * 1024,
    maxActiveJobsPerUser: 3,
    ...config,
  };
  const { app, jobs, signal } = createApp({
    config: settings,
    db,
    store,
    log: createLogger((line) => void logs.push(line)),
    applyEdits,
    fetcher: oEmbed,
    openAiFetcher: () => Promise.reject(new Error("This test did not expect a call to OpenAI")),
    endpointFetcher: () => Promise.reject(new Error("This test did not expect a call to an AI")),
    now,
    leasePollMs: 0,
    clientAddress: (c) => c.req.header("x-test-address") ?? "127.0.0.1",
    ...deps,
  });

  const request: SendRequest = async (path, init = {}) => app.request(`${ORIGIN}${path}`, init);

  const signUp = async (email: string, code = createInvite(db, now()).code) =>
    request("/api/auth/sign-up/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        "x-invite-code": code,
        // Its own address, so tests with many accounts do not run into the sign-up limit.
        "x-test-address": `10.0.0.${1 + Math.floor(Math.random() * 250)}`,
      },
      body: JSON.stringify({ email, password: PASSWORD, name: "Test Player" }),
    });

  const client = async (email: string): Promise<Client> => {
    const response = await signUp(email);
    if (!response.ok) throw new Error(`Sign-up failed: ${await response.text()}`);
    return new Client(request, cookiesOf(response));
  };

  return {
    app,
    db,
    jobs,
    signal,
    store,
    logs,
    now,
    config: settings,
    request,
    signUp,
    client,
    worker: new Worker(request),
    mediaFiles: async (): Promise<string[]> => readdir(media),
    mediaFolder: media,
    sweep: () => sweep({ db, store, jobs, now }),
    advance: (ms: number): void => void (offset += ms),
    async [Symbol.asyncDispose](): Promise<void> {
      signal.close();
      database.close();
      if (!dataDir)
        await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}

export type Harness = Awaited<ReturnType<typeof createHarness>>;

export const cookiesOf = (response: Response): string =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

/** A signed-in browser. */
export class Client {
  constructor(
    private readonly request: SendRequest,
    readonly cookie: string,
  ) {}

  send(method: string, path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("cookie", this.cookie);
    if (!headers.has("origin")) headers.set("origin", ORIGIN);
    return this.request(path, { ...init, method, headers });
  }

  json(method: string, path: string, body: unknown): Promise<Response> {
    return this.send(method, path, {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async song(id: string): Promise<SongDetail> {
    return (await this.send("GET", `/api/songs/${id}`)).json() as Promise<SongDetail>;
  }

  async upload(title = "My song", bytes = "source audio"): Promise<SongDetail> {
    const query = new URLSearchParams({ title, source: "upload", promise: "1" });
    const response = await this.send("POST", `/api/songs/upload?${query}`, { body: bytes });
    if (response.status !== 201) throw new Error(`Upload failed: ${await response.text()}`);
    return response.json() as Promise<SongDetail>;
  }
}

export class Worker {
  constructor(private readonly request: SendRequest) {}

  send(
    method: string,
    path: string,
    { body, token = WORKER_TOKEN, lease }: { body?: Body; token?: string; lease?: string } = {},
  ): Promise<Response> {
    const headers = new Headers({ authorization: `Bearer ${token}` });
    if (lease) headers.set("x-lease-token", lease);
    return this.request(`/worker/v1${path}`, { method, headers, ...(body ? { body } : {}) });
  }

  async tryLease(kinds = ["analyze", "separate", "rearrange"]): Promise<Lease | null> {
    const body = JSON.stringify({ worker: "test", kinds });
    const response = await this.send("POST", "/lease", { body });
    if (response.status === 204) return null;
    if (!response.ok) throw new Error(`Lease failed: ${await response.text()}`);
    return response.json() as Promise<Lease>;
  }

  async lease(kinds?: string[]): Promise<Lease> {
    const lease = await this.tryLease(kinds);
    if (!lease) throw new Error("No job to lease");
    return lease;
  }

  job(lease: Lease, method: string, action: string, body?: Body): Promise<Response> {
    return this.send(method, `/jobs/${lease.jobId}/${action}`, {
      lease: lease.leaseToken,
      ...(body === undefined ? {} : { body }),
    });
  }

  track(lease: Lease, kind: string, bytes: string): Promise<Response> {
    return this.job(lease, "PUT", `tracks/${kind}`, bytes);
  }

  progress(lease: Lease, progress = 0.5): Promise<Response> {
    return this.job(lease, "POST", "progress", JSON.stringify({ stage: "chords", progress }));
  }

  complete(lease: Lease, analysis: SongAnalysis | null): Promise<Response> {
    return this.job(lease, "POST", "complete", JSON.stringify({ analysis }));
  }

  fail(lease: Lease, code: string, retryable = false): Promise<Response> {
    const body = JSON.stringify({ code, message: "It did not work.", retryable });
    return this.job(lease, "POST", "fail", body);
  }

  /** Leases the next `analyze` job and finishes it with the demo song and two tracks. */
  async finishAnalysis(): Promise<void> {
    const lease = await this.lease(["analyze"]);
    await this.track(lease, "original", "0123456789");
    await this.track(lease, "guitar", "guitar-bytes");
    const response = await this.complete(lease, demoSong());
    if (response.status !== 204) throw new Error(`Complete failed: ${await response.text()}`);
  }
}

/** Made up, and shaped like a real one. */
export const OWN_KEY = "sk-own-0123456789abcdefghijklmnopqrstuvwxyz";

/** What saving a key in Settings leads to, without the question to OpenAI whether it works. */
export function giveKey({ db, config }: Harness, email: string, key = OWN_KEY): void {
  const id = db.select({ id: user.id }).from(user).where(eq(user.email, email)).get()?.id;
  if (!id) throw new Error(`Nobody has the address ${email}`);
  const own = {
    sealedKey: new KeyVault(config.secretsKey).seal(id, key),
    keyHint: key.slice(-4),
  };
  db.insert(astraSettings)
    .values({ userId: id, ...own })
    .onConflictDoUpdate({ target: astraSettings.userId, set: own })
    .run();
}

/** A song that is ready, with its owner's client. */
export async function readySong(harness: Harness, email = "owner@example.com") {
  const owner = await harness.client(email);
  const { id } = await owner.upload();
  await harness.worker.finishAnalysis();
  return { owner, id };
}
