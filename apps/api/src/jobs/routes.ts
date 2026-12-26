import {
  CompleteSchema,
  FailSchema,
  type InterpretRequest,
  InterpretRequestSchema,
  type JobKind,
  type Lease,
  LeaseRequestSchema,
  ProgressSchema,
  TrackKindSchema,
} from "@fretsight/schema";
import { type Context, Hono } from "hono";
import type { z } from "zod";
import { maxRecordingBytes } from "../astra/interpret/recording.ts";
import { evidenceProblem, type Interpreter } from "../astra/interpret/service.ts";
import type { Config } from "../config.ts";
import { HttpError, invalidRequest, notFound } from "../errors.ts";
import { DEFAULT_TIMEOUTS, type MediaStore } from "../media/store.ts";
import { allowSlowReply, declaredLength, limitBody } from "../router.ts";
import { secretsMatch } from "../security.ts";
import type { JobService, LeaseCredentials } from "./service.ts";
import type { JobSignal } from "./signal.ts";

const LEASE_POLL_MS = 20_000;
/** Leases can run out while nobody announces anything, so a waiting request looks again this often. */
const RECHECK_MS = 5_000;
const SMALL_JSON = 64 * 1024;
/** Room for the most notes, beats and chords a request may hold. */
const EVIDENCE_JSON = 4 * 1024 * 1024;
/** Room for a fully notated song at the limits of the schema. */
const ANALYSIS_JSON = 64 * 1024 * 1024;
/** Our AAC tracks stay well under this rate, so size follows from the longest allowed song. */
const TRACK_BYTES_PER_SECOND = 64_000;
const MIB = 1024 * 1024;

export const maxTrackBytes = (maxDurationMs: number): number =>
  Math.ceil((maxDurationMs / 1000) * TRACK_BYTES_PER_SECOND) + MIB;

/** The largest body any worker request may have. The server's own limit must not be lower. */
export const maxWorkerBodyBytes = (maxDurationMs: number): number =>
  Math.max(ANALYSIS_JSON, maxTrackBytes(maxDurationMs), maxInterpretBytes(maxDurationMs));

/** The measurements, and with them maybe the recording. */
const maxInterpretBytes = (maxDurationMs: number): number =>
  EVIDENCE_JSON + maxRecordingBytes(maxDurationMs);

interface WorkerRoutesDeps {
  jobs: JobService;
  interpreter: Interpreter;
  signal: JobSignal;
  store: MediaStore;
  config: Pick<Config, "workerToken" | "maxDurationMs" | "astraSendAudio">;
  leasePollMs?: number;
}

/** The worker protocol. Its contract is documented in `packages/schema/src/worker.ts`. */
export function workerRoutes(deps: WorkerRoutesDeps) {
  const { jobs, interpreter, signal, store, config, leasePollMs = LEASE_POLL_MS } = deps;

  async function waitForJob(
    kinds: JobKind[],
    canRecord: boolean,
    abort: AbortSignal,
  ): Promise<Lease | null> {
    const deadline = performance.now() + leasePollMs;
    // A job leased for a worker that has hung up would sit idle until the lease runs out.
    while (!abort.aborted && !signal.closed) {
      const lease = jobs.lease(kinds, canRecord);
      const left = deadline - performance.now();
      if (lease || left <= 0) return lease;
      await signal.wait(Math.min(left, RECHECK_MS), abort);
    }
    return null;
  }

  return new Hono()
    .use(async (c, next) => {
      const given = /^Bearer (.+)$/.exec(c.req.header("authorization") ?? "")?.[1] ?? "";
      if (!secretsMatch(given, config.workerToken))
        throw new HttpError(401, "unauthorized", "The worker token is missing or wrong.");
      c.header("cache-control", "no-store");
      await next();
    })
    .post("/lease", limitBody(SMALL_JSON), async (c) => {
      const { kinds } = await readJson(c, LeaseRequestSchema);
      const canRecord = c.req.header("x-worker-features") === "recording";
      const lease = await waitForJob(kinds, canRecord, c.req.raw.signal);
      return lease ? c.json(lease) : c.body(null, 204);
    })
    .post("/jobs/:id/progress", limitBody(SMALL_JSON), async (c) => {
      jobs.progress(credentials(c), await readJson(c, ProgressSchema));
      return c.body(null, 204);
    })
    .get("/jobs/:id/source", async (c) => {
      const file = store.file(jobs.sourceFile(credentials(c)));
      if (!(await file.exists())) throw notFound();
      return new Response(file, {
        headers: {
          "content-type": "application/octet-stream",
          "content-disposition": "attachment",
          "cache-control": "no-store",
        },
      });
    })
    .put("/jobs/:id/tracks/:kind", async (c) => {
      const lease = credentials(c);
      const kind = TrackKindSchema.safeParse(c.req.param("kind"));
      if (!kind.success) throw notFound();
      jobs.renew(lease);
      const file = await store.write(c.req.raw.body, "m4a", {
        maxBytes: maxTrackBytes(config.maxDurationMs),
        declaredBytes: declaredLength(c),
        ...DEFAULT_TIMEOUTS,
      });
      await jobs.stageTrack(lease, kind.data, file);
      return c.body(null, 204);
    })
    .post("/jobs/:id/interpret", limitBody(maxInterpretBytes(config.maxDurationMs)), async (c) => {
      allowSlowReply(c);
      const { evidence, recording } = await readEvidence(c);
      const problem = evidenceProblem(evidence);
      if (problem) throw new HttpError(400, "invalid_request", problem);
      const answer = await interpreter.interpret(
        credentials(c),
        evidence,
        config.astraSendAudio ? recording : null,
      );
      return answer ? c.json(answer) : c.body(null, 204);
    })
    .post("/jobs/:id/complete", limitBody(ANALYSIS_JSON), async (c) => {
      await jobs.complete(credentials(c), await readJson(c, CompleteSchema));
      return c.body(null, 204);
    })
    .post("/jobs/:id/fail", limitBody(SMALL_JSON), async (c) => {
      await jobs.fail(credentials(c), await readJson(c, FailSchema));
      return c.body(null, 204);
    });
}

const credentials = (c: Context): LeaseCredentials => ({
  jobId: c.req.param("id") ?? "",
  leaseToken: c.req.header("x-lease-token") ?? "",
});

/** The measurements alone, or in a form together with the recording. */
async function readEvidence(
  c: Context,
): Promise<{ evidence: InterpretRequest; recording: Uint8Array | null }> {
  if (!c.req.header("content-type")?.startsWith("multipart/form-data"))
    return { evidence: await readJson(c, InterpretRequestSchema), recording: null };
  const form = await c.req.formData().catch(() => null);
  const evidence = form?.get("evidence");
  const recording = form?.get("recording");
  if (typeof evidence !== "string" || !(recording instanceof Blob))
    throw new HttpError(400, "invalid_request", "The form needs evidence and a recording.");
  return {
    evidence: parseJson(evidence, InterpretRequestSchema),
    recording: await recording.bytes(),
  };
}

const readJson = async <T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> =>
  parseJson(await c.req.text(), schema);

function parseJson<T extends z.ZodType>(text: string, schema: T): z.output<T> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new HttpError(400, "invalid_request", "The body is not valid JSON.");
  }
  const result = schema.safeParse(value);
  if (!result.success) throw invalidRequest(result.error);
  return result.data;
}
