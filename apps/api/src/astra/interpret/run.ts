import type { Interpretation, InterpretRequest } from "@fretsight/schema";
import type { EndpointAccount } from "../accounts.ts";
import { roomLeft } from "../endpoint/room.ts";
import { type EndpointDeps, runEndpoint } from "../endpoint/run.ts";
import { chatRequest } from "../endpoint/text.ts";
import { AstraError } from "../errors.ts";
import type { Logger } from "../../log.ts";
import { type AstraDeps, type Outcome, type PaidAccount, runAstra, worstCost } from "../session.ts";
import type { AstraRequest } from "../openai.ts";
import { type PlacedNote, placeNotes } from "./evidence.ts";
import { type Passage, splitIntoPassages } from "./passages.ts";
import { interpretRequest, type SongName } from "./prompt.ts";
import { mergeReadings, type PassageReading, readPassage, ReplyError } from "./reply.ts";

/** The worker waits 180 s for our answer, so all of it has to fit in less. */
const TOTAL_MS = 160_000;
const CALL_MS = 100_000;
const PARALLEL = 4;

interface SongReading {
  interpretation: Interpretation;
  tips: string[];
}

export interface PlannedPassage {
  passage: Passage;
  request: AstraRequest;
}

/** Everything that will be sent for a song. Pure, so it can be inspected and priced without sending. */
export function planInterpretation(
  evidence: InterpretRequest,
  song: SongName | null,
  finer = 1,
): { placed: PlacedNote[]; passages: PlannedPassage[] } {
  const placed = placeNotes(evidence);
  const passages = splitIntoPassages(evidence, placed, finer).map((passage) => ({
    passage,
    request: interpretRequest(evidence, placed, passage, song),
  }));
  return { placed, passages };
}

/** With more parts than this, no computer would finish in time. */
const FINEST = 8;

/** The same in parts that are small enough for the context length we ask for. */
export function planOwnAi(
  evidence: InterpretRequest,
  song: SongName | null,
): ReturnType<typeof planInterpretation> {
  for (let finer = 1; ; finer++) {
    const plan = planInterpretation(evidence, song, finer);
    const fits = plan.passages.every(({ request }) => roomLeft(chatRequest(request)) >= 0);
    if (fits || finer === FINEST) return plan;
  }
}

/**
 * Asks about every passage while `mayContinue` says so. One bad answer spoils the song, because half a song
 * cannot be trusted.
 */
export function runInterpretation(
  deps: AstraDeps,
  account: PaidAccount,
  { evidence, song }: { evidence: InterpretRequest; song: SongName | null },
  mayContinue: () => boolean = () => true,
): Promise<Outcome<SongReading>> {
  const plan = planInterpretation(evidence, song);
  const limits = {
    purpose: "interpret",
    reserve: plan.passages.reduce((sum, { request }) => sum + worstCost(request), 0),
    totalMs: TOTAL_MS,
    callMs: CALL_MS,
    mayContinue,
  } as const;
  return runAstra(deps, account, limits, (session) =>
    readSong(plan, evidence, deps.log, PARALLEL, (request) => session.ask(request)),
  );
}

/** The same with somebody's own AI: one passage at a time, because most of them can do only one. */
export function runOwnAiInterpretation(
  deps: EndpointDeps,
  account: EndpointAccount,
  { evidence, song }: { evidence: InterpretRequest; song: SongName | null },
  mayContinue: () => boolean,
): Promise<Outcome<SongReading>> {
  const plan = planOwnAi(evidence, song);
  const limits = { purpose: "interpret", totalMs: TOTAL_MS, mayContinue } as const;
  return runEndpoint(deps, account, limits, (session) =>
    readSong(plan, evidence, deps.log, 1, (request) => session.ask(request)),
  );
}

async function readSong(
  { placed, passages }: ReturnType<typeof planInterpretation>,
  evidence: InterpretRequest,
  log: Logger,
  lanes: number,
  ask: (request: AstraRequest) => Promise<{ text: string }>,
): Promise<SongReading> {
  const read = async ({ request, passage }: PlannedPassage): Promise<PassageReading> =>
    readPassage((await ask(request)).text, placed, passage, evidence);
  try {
    return mergeReadings(await inParallel(passages, lanes, read));
  } catch (error) {
    if (!(error instanceof ReplyError)) throw error;
    log.warn("astra answer refused", { purpose: "interpret", reason: error.message });
    throw new AstraError("astra_failed");
  }
}

/** Results in order. After a failure nothing new is started, so nothing more is paid for. */
async function inParallel<T, R>(
  items: T[],
  lanes: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  const queue = [...items.entries()];
  let failed = false;
  const lane = async (): Promise<void> => {
    for (let next = queue.shift(); next && !failed; next = queue.shift()) {
      const [index, item] = next;
      try {
        results[index] = await run(item);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: lanes }, lane));
  return results;
}
