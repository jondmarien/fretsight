import type { CoachReply, CoachRequest, SongAnalysis } from "@fretsight/schema";
import { HttpError } from "../../errors.ts";
import type { RateLimiter } from "../../security.ts";
import type { ApplyEdits, SongService } from "../../songs/service.ts";
import type { AstraAccounts } from "../accounts.ts";
import { AstraError, astraHttpError } from "../errors.ts";
import { cleanAnswer, cleanLine } from "../model-text.ts";
import type { AstraRequest } from "../openai.ts";
import { inputCost, outputTokensFor } from "../prices.ts";
import {
  type Answer,
  type AstraDeps,
  type AstraSession,
  maxInputTokens,
  runAstra,
  worstCost,
} from "../session.ts";
import { coachRequest, correctionText } from "./prompt.ts";
import { buildProposal, type CoachAnswer, readCoachReply } from "./proposal.ts";
import type { BarRange } from "./song-text.ts";

/** Someone is waiting. Together these stay under what `allowSlowReply` permits. */
const TOTAL_MS = 150_000;
const CALL_MS = 90_000;
/** The first call rarely needs all it may use. This much on top pays for one correction. */
const RESERVE_FACTOR = 1.5;
/** A correction with less room than this would be cut off. */
const MIN_CORRECTION_TOKENS = 600;
/** The browser sends the text back as history, which holds this much per turn. */
const MAX_TEXT = 3000;
const MAX_SUMMARY = 200;
const OFF_TOPIC =
  "I can only help with this song, guitar and music. Ask me about a chord, a hard bar, or how to practise a part.";
const NO_VALID_CHANGE =
  "I also tried to write this into the tab, but the change did not pass the app's checks, so there is nothing to apply.";

interface CoachDeps extends AstraDeps {
  songs: SongService;
  accounts: AstraAccounts;
  applyEdits: ApplyEdits;
  limiter: RateLimiter;
}

type Draft = Pick<CoachReply, "text" | "proposal">;

export class Coach {
  readonly #busy = new Set<string>();

  constructor(private readonly deps: CoachDeps) {}

  async ask(userId: string, songId: string, request: CoachRequest): Promise<CoachReply> {
    const { songs, accounts, limiter } = this.deps;
    const song = songs.analysisAt(userId, songId, request.revision);
    const { range } = request;
    if (range && (range.endBar <= range.startBar || range.endBar > song.bars.length))
      throw new HttpError(400, "invalid_request", "The song does not have these bars.");
    const account = accounts.resolve(userId);
    if (typeof account === "string") throw astraHttpError(account);
    if (this.#busy.has(userId))
      throw new HttpError(429, "rate_limited", "Plucky is still working on your last question.");
    limiter.take(userId);

    const { request: first, shown } = coachRequest(song, request, this.#draft(song, request));
    const limits = {
      purpose: "coach",
      reserve: Math.ceil(worstCost(first) * RESERVE_FACTOR),
      totalMs: TOTAL_MS,
      callMs: CALL_MS,
      mayContinue: account.isCurrent,
    } as const;
    this.#busy.add(userId);
    try {
      const outcome = await runAstra(this.deps, account, limits, (session) =>
        this.#converse(session, first, song, request, shown),
      );
      accounts.note(account, outcome.ok ? null : outcome.code);
      if (!outcome.ok) throw astraHttpError(outcome.code);
      return { ...outcome.value, costUsd: outcome.costUsd };
    } finally {
      this.#busy.delete(userId);
    }
  }

  /** The song with the proposal that is still open, so that the player can ask to refine it. */
  #draft(song: SongAnalysis, { history }: CoachRequest): SongAnalysis | null {
    const edits = history.findLast(({ proposal }) => proposal?.edits)?.proposal?.edits;
    if (!edits) return null;
    try {
      return this.deps.applyEdits(song, edits);
    } catch (error) {
      // The song has changed since. The coach then only knows which bars it was about.
      if (error instanceof Error && error.name === "EditError") return null;
      throw error;
    }
  }

  async #converse(
    session: AstraSession,
    first: AstraRequest,
    song: SongAnalysis,
    { arrangement, revision }: CoachRequest,
    allowed: BarRange,
  ): Promise<Draft> {
    const { applyEdits, log } = this.deps;
    const check = (answer: CoachAnswer) => {
      const idPrefix = `astra-${crypto.randomUUID().slice(0, 13)}`;
      return buildProposal(answer, { song, arrangement, allowed, applyEdits, idPrefix });
    };
    const finish = (answer: CoachAnswer, { edits }: ReturnType<typeof check>): Draft => ({
      text: textOf(answer, MAX_TEXT),
      proposal: edits.length > 0 ? { summary: summaryOf(answer), revision, edits } : null,
    });

    const reply = await session.ask(first);
    const answer = readCoachReply(reply.text);
    if (!answer) throw new AstraError("astra_failed");
    // Whatever it wrote all the same is dropped, so nobody gets other work done on this key.
    if (!answer.onTopic) return { text: OFF_TOPIC, proposal: null };
    const checked = check(answer);
    if (checked.problems.length === 0) return finish(answer, checked);

    const second = await correct(session, first, reply, checked.problems);
    if (second) {
      const recheck = check(second);
      if (second.onTopic && recheck.problems.length === 0) return finish(second, recheck);
    }
    log.info("astra proposal refused", { problems: checked.problems.length });
    const text = textOf(answer, MAX_TEXT - NO_VALID_CHANGE.length - 2);
    return { text: `${text}\n\n${NO_VALID_CHANGE}`, proposal: null };
  }
}

/** One more try, paid from what the first call left over. Null when there is no better answer. */
async function correct(
  session: AstraSession,
  first: AstraRequest,
  reply: Answer,
  problems: string[],
): Promise<CoachAnswer | null> {
  const feedback = correctionText(problems);
  const request: AstraRequest = {
    ...first,
    messages: [
      ...first.messages,
      { role: "assistant", content: reply.text },
      { role: "user", content: feedback },
    ],
  };
  const maxOutputTokens = Math.min(
    first.maxOutputTokens,
    outputTokensFor(first.model, session.left - inputCost(first.model, maxInputTokens(request))),
  );
  if (maxOutputTokens < MIN_CORRECTION_TOKENS) return null;
  try {
    return readCoachReply((await session.ask({ ...request, maxOutputTokens })).text);
  } catch (error) {
    // The first answer still has a text worth reading.
    if (error instanceof AstraError) return null;
    throw error;
  }
}

const textOf = ({ text }: CoachAnswer, length: number): string =>
  cleanAnswer(text).slice(0, length).toWellFormed();

const summaryOf = ({ summary }: CoachAnswer): string =>
  (cleanLine(summary ?? "") ?? "Suggested change").slice(0, MAX_SUMMARY).toWellFormed();
