import type { Interpretation, InterpretRequest } from "@fretsight/schema";
import { AstraError } from "../errors.ts";
import {
  type AstraDeps,
  type AstraSession,
  type Outcome,
  type PaidAccount,
  runAstra,
  worstCost,
} from "../session.ts";
import type { AstraRequest } from "../openai.ts";
import { type PlacedNote, placeNotes } from "./evidence.ts";
import { type Passage, splitIntoPassages } from "./passages.ts";
import { interpretRequest, type SongName } from "./prompt.ts";
import { clipOf } from "./recording.ts";
import { mergeReadings, type PassageReading, readPassage, ReplyError } from "./reply.ts";

/** The worker waits 180 s for our answer, so all of it has to fit in less. */
const TOTAL_MS = 160_000;
const CALL_MS = 100_000;
const PARALLEL = 4;

export interface PlannedPassage {
  passage: Passage;
  request: AstraRequest;
}

/** Everything that will be sent for a song. Pure, so it can be inspected and priced without sending. */
export function planInterpretation(
  evidence: InterpretRequest,
  song: SongName | null,
  recording: Uint8Array | null = null,
): { placed: PlacedNote[]; passages: PlannedPassage[] } {
  const placed = placeNotes(evidence);
  const passages = splitIntoPassages(evidence, placed).map((passage) => ({
    passage,
    request: interpretRequest(evidence, placed, passage, {
      song,
      clip: recording && clipOf(recording, evidence, passage),
    }),
  }));
  return { placed, passages };
}

/**
 * Asks about every passage while `mayContinue` says so. One bad answer spoils the song, because half a song
 * cannot be trusted.
 */
export function runInterpretation(
  deps: AstraDeps,
  account: PaidAccount,
  {
    evidence,
    recording,
    song,
  }: { evidence: InterpretRequest; recording: Uint8Array | null; song: SongName | null },
  mayContinue: () => boolean = () => true,
): Promise<Outcome<{ interpretation: Interpretation; tips: string[] }>> {
  const { placed, passages } = planInterpretation(evidence, song, recording);

  const read = async (session: AstraSession, plan: PlannedPassage): Promise<PassageReading> => {
    const { text } = await session.ask(plan.request);
    return readPassage(text, placed, plan.passage, evidence);
  };
  const limits = {
    purpose: "interpret",
    reserve: passages.reduce((sum, { request }) => sum + worstCost(request), 0),
    totalMs: TOTAL_MS,
    callMs: CALL_MS,
    mayContinue,
  } as const;
  return runAstra(deps, account, limits, async (session) => {
    try {
      return mergeReadings(await inParallel(passages, (plan) => read(session, plan)));
    } catch (error) {
      if (!(error instanceof ReplyError)) throw error;
      deps.log.warn("astra answer refused", { purpose: "interpret", reason: error.message });
      throw new AstraError("astra_failed");
    }
  });
}

/** Results in order. After a failure nothing new is started, so nothing more is paid for. */
async function inParallel<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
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
  await Promise.all(Array.from({ length: PARALLEL }, lane));
  return results;
}
