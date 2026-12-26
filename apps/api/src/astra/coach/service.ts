import type { CoachReply, CoachRequest, SongAnalysis } from "@fretsight/schema";
import { HttpError } from "../../errors.ts";
import type { RateLimiter } from "../../security.ts";
import type { ApplyEdits, SongService } from "../../songs/service.ts";
import type { AstraAccounts, EndpointAccount, UserAccount } from "../accounts.ts";
import { type EndpointDeps, runEndpoint } from "../endpoint/run.ts";
import { AstraError, astraHttpError } from "../errors.ts";
import { cleanAnswer, cleanLine } from "../model-text.ts";
import type { AstraRequest } from "../openai.ts";
import { inputCost, outputTokensFor } from "../prices.ts";
import {
  type Answer,
  type AstraDeps,
  type AstraSession,
  maxInputTokens,
  type Outcome,
  runAstra,
  worstCost,
} from "../session.ts";
import { ownAiRequest, strayBars } from "./own-ai.ts";
import { coachRequest, correctionText } from "./prompt.ts";
import { buildProposal, type CoachAnswer, readCoachReply } from "./proposal.ts";
import type { BarRange } from "./song-text.ts";

/** Someone is waiting. Together these stay under what `allowSlowReply` permits. */
const TOTAL_MS = 150_000;
const CALL_MS = 90_000;
/** A model on somebody's own computer can take minutes, and `allowSlowReply` permits this too. */
const OWN_AI_TOTAL_MS = 225_000;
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

/** Smaller models like to say so, and the player would look for the change in vain. */
const NOTHING_CHANGED = "Nothing in the tab was changed.";

interface CoachDeps extends AstraDeps, EndpointDeps {
  songs: SongService;
  accounts: AstraAccounts;
  applyEdits: ApplyEdits;
  limiter: RateLimiter;
}

type Draft = Pick<CoachReply, "text" | "proposal">;

/** Everything one question is about. */
interface Question {
  song: SongAnalysis;
  request: CoachRequest;
  draft: SongAnalysis | null;
}

type Written = Pick<Answer, "text">;

/** Whoever answers. Both throw `AstraError` when no answer came. */
interface Answerer {
  first: () => Promise<Written>;
  /** One more try. Null when there is no room for one. */
  again: (reply: Written, problems: string[]) => Promise<Written | null>;
  /** Bars that a proposal may touch. */
  allowed: BarRange;
  /** Models of OpenAI passed our tests. All others are watched more closely. */
  ownAi: boolean;
}

export class Coach {
  readonly #busy = new Set<string>();

  constructor(private readonly deps: CoachDeps) {}

  /** `signal` fires when the player has stopped waiting. */
  async ask(
    userId: string,
    songId: string,
    request: CoachRequest,
    signal?: AbortSignal,
  ): Promise<CoachReply> {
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

    const question = { song, request, draft: this.#draft(song, request) };
    this.#busy.add(userId);
    try {
      const outcome =
        account.provider === "endpoint"
          ? await this.#askOwnAi(account, question, signal)
          : await this.#askOpenAi(account, question);
      if (!outcome.ok) throw astraHttpError(outcome.code);
      return { ...outcome.value, costUsd: outcome.costUsd };
    } finally {
      this.#busy.delete(userId);
    }
  }

  /** Not ended when the player stops waiting: OpenAI bills the answer all the same. */
  async #askOpenAi(account: UserAccount, question: Question): Promise<Outcome<Draft>> {
    const { song, request, draft } = question;
    const { request: first, shown } = coachRequest(song, request, draft);
    const limits = {
      purpose: "coach",
      reserve: Math.ceil(worstCost(first) * RESERVE_FACTOR),
      totalMs: TOTAL_MS,
      callMs: CALL_MS,
      mayContinue: account.isCurrent,
    } as const;
    const outcome = await runAstra(this.deps, account, limits, (session) =>
      this.#converse(question, {
        first: () => session.ask(first),
        again: (reply, problems) => correct(session, first, reply, problems),
        allowed: shown,
        ownAi: false,
      }),
    );
    this.deps.accounts.note(account, outcome.ok ? null : outcome.code);
    return outcome;
  }

  #askOwnAi(
    account: EndpointAccount,
    question: Question,
    signal: AbortSignal | undefined,
  ): Promise<Outcome<Draft>> {
    const { song, request, draft } = question;
    const { request: first, shown } = ownAiRequest(song, request, draft);
    const limits = {
      purpose: "coach",
      totalMs: OWN_AI_TOTAL_MS,
      mayContinue: account.isCurrent,
      signal,
    } as const;
    return runEndpoint(this.deps, account, limits, (session) =>
      this.#converse(question, {
        first: () => session.ask(first),
        again: async ({ text }, problems) =>
          session.hasTimeForMore
            ? session.ask(first, { text, feedback: correctionText(problems) })
            : null,
        allowed: shown,
        ownAi: true,
      }),
    );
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
    { song, request: { arrangement, revision } }: Question,
    { first, again, allowed, ownAi }: Answerer,
  ): Promise<Draft> {
    const { applyEdits, log } = this.deps;
    const check = (answer: CoachAnswer) => {
      const idPrefix = `astra-${crypto.randomUUID().slice(0, 13)}`;
      const scope = { song, arrangement, allowed, applyEdits, idPrefix };
      const { edits, problems } = buildProposal(answer, scope);
      const stray = ownAi && problems.length === 0 ? strayBars(edits, song, arrangement) : [];
      return { edits, problems: [...problems, ...stray] };
    };
    const finish = (answer: CoachAnswer, { edits }: ReturnType<typeof check>): Draft => {
      const wroteMusic = answer.bars.length + answer.chords.length > 0;
      const text =
        edits.length === 0 && wroteMusic && ownAi
          ? textWith(answer, NOTHING_CHANGED)
          : textOf(answer, MAX_TEXT);
      return {
        text,
        proposal: edits.length > 0 ? { summary: summaryOf(answer), revision, edits } : null,
      };
    };

    const reply = await first();
    const answer = readCoachReply(reply.text);
    if (!answer) throw new AstraError("astra_failed");
    // Whatever it wrote all the same is dropped, so nobody gets other work done on this key.
    if (!answer.onTopic) return { text: OFF_TOPIC, proposal: null };
    const checked = check(answer);
    if (checked.problems.length === 0) return finish(answer, checked);

    const second = await secondAnswer(again, reply, checked.problems);
    if (second?.onTopic) {
      const recheck = check(second);
      if (recheck.problems.length === 0) return finish(second, recheck);
    }
    log.info("astra proposal refused", { problems: checked.problems.length });
    return { text: textWith(answer, NO_VALID_CHANGE), proposal: null };
  }
}

/** Null when there is no better answer. The first one still has a text worth reading. */
async function secondAnswer(
  again: Answerer["again"],
  reply: Written,
  problems: string[],
): Promise<CoachAnswer | null> {
  try {
    const second = await again(reply, problems);
    return second && readCoachReply(second.text);
  } catch (error) {
    if (error instanceof AstraError) return null;
    throw error;
  }
}

/** One more try, paid from what the first call left over. */
async function correct(
  session: AstraSession,
  first: AstraRequest,
  reply: Written,
  problems: string[],
): Promise<Answer | null> {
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
  return session.ask({ ...request, maxOutputTokens });
}

/** The answer, and a sentence of ours below it. */
const textWith = (answer: CoachAnswer, note: string): string =>
  `${textOf(answer, MAX_TEXT - note.length - 2)}\n\n${note}`;

const textOf = ({ text }: CoachAnswer, length: number): string =>
  cleanAnswer(text).slice(0, length).toWellFormed();

const summaryOf = ({ summary }: CoachAnswer): string =>
  (cleanLine(summary ?? "") ?? "Suggested change").slice(0, MAX_SUMMARY).toWellFormed();
