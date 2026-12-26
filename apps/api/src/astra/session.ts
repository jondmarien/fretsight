import type { Logger } from "../log.ts";
import { AstraError, type AstraErrorCode } from "./errors.ts";
import type { Account, Ledger, Purpose, Reservation } from "./ledger.ts";
import { audioTokens } from "./interpret/recording.ts";
import type { AstraRequest, Attempt, OpenAiClient } from "./openai.ts";
import {
  inputCost,
  MAX_INPUT_TOKENS,
  type Nanos,
  outputCost,
  toUsd,
  type Usage,
  usageCost,
} from "./prices.ts";

/** A token is at least one byte, so bytes can never be too low. This covers the framing around them. */
const FRAMING_TOKENS = 200;
/** Not worth starting a call that would be cut off right away. */
const MIN_CALL_MS = 5000;

export const maxInputTokens = ({ messages, format }: AstraRequest): number =>
  Buffer.byteLength(JSON.stringify(format.schema)) +
  messages.reduce(
    (sum, { content, audio }) =>
      sum + Buffer.byteLength(content) + (audio ? audioTokens(audio) : 0),
    FRAMING_TOKENS,
  );

/** The most one request can cost. */
export const worstCost = (request: AstraRequest): Nanos =>
  inputCost(request.model, maxInputTokens(request)) +
  outputCost(request.model, request.maxOutputTokens);

export interface AstraDeps {
  client: OpenAiClient;
  ledger: Ledger;
  log: Logger;
  sleep?: (ms: number) => Promise<void>;
}

export interface PaidAccount extends Account {
  apiKey: string;
  /** Stands for the user at OpenAI. See `KeyVault.codeFor`. */
  person?: string;
}

export interface Answer {
  text: string;
  /** Null when the provider did not say. */
  usage: Usage | null;
}

/** `costUsd` is there either way: a useless answer is billed like a good one. */
export type Outcome<T> =
  { ok: true; value: T; costUsd: number } | { ok: false; code: AstraErrorCode; costUsd: number };

interface Limits {
  purpose: Purpose;
  /** Set aside before the first call. Every call inside must fit in what is left of it. */
  reserve: Nanos;
  /** For all calls together. */
  totalMs: number;
  callMs: number;
  /** Asked before every call. False = the key or the answer is no longer wanted. */
  mayContinue?: () => boolean;
}

/** Runs `work` on reserved money and settles the bill afterwards, whatever happens. */
export async function runAstra<T>(
  deps: AstraDeps,
  account: PaidAccount,
  limits: Limits,
  work: (session: AstraSession) => Promise<T>,
): Promise<Outcome<T>> {
  let reservation: Reservation;
  try {
    reservation = deps.ledger.reserve(account, limits.purpose, limits.reserve);
  } catch (error) {
    if (error instanceof AstraError) return { ok: false, code: error.code, costUsd: 0 };
    throw error;
  }
  const session = new AstraSession(deps, account, limits, reservation);
  try {
    const result = await settled(work(session));
    // Calls that are still running when another one failed must be on the bill too.
    await session.idle();
    const costUsd = toUsd(reservation.spent);
    if (result.ok) return { ...result, costUsd };
    if (result.error instanceof AstraError) return { ok: false, code: result.error.code, costUsd };
    throw result.error;
  } finally {
    reservation.settle();
  }
}

const settled = <T>(
  promise: Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> =>
  promise.then(
    (value) => ({ ok: true, value }),
    (error: unknown) => ({ ok: false, error }),
  );

export class AstraSession {
  readonly #deadline: number;
  readonly #running = new Set<Promise<unknown>>();

  constructor(
    private readonly deps: AstraDeps,
    private readonly account: PaidAccount,
    private readonly limits: Limits,
    private readonly reservation: Reservation,
  ) {
    this.#deadline = performance.now() + limits.totalMs;
  }

  /** Reserved money that no call has used. */
  get left(): Nanos {
    return this.reservation.left;
  }

  /** Throws `AstraError` when no answer came. */
  ask(request: AstraRequest): Promise<Answer> {
    const answer = this.#ask(request);
    this.#running.add(answer);
    return answer.finally(() => this.#running.delete(answer));
  }

  async idle(): Promise<void> {
    await Promise.allSettled(this.#running);
  }

  async #ask(request: AstraRequest): Promise<Answer> {
    if (maxInputTokens(request) > MAX_INPUT_TOKENS) throw new AstraError("astra_failed");
    const first = await this.#attempt(request);
    if (first.ok) return answerOf(first);
    if (first.retryAfterMs === null || !this.#hasTime(first.retryAfterMs))
      throw new AstraError(first.code);
    // The first try may have been billed, so the second one needs money of its own.
    if (first.billed !== "no") this.reservation.grow(worstCost(request));
    await (this.deps.sleep ?? Bun.sleep)(first.retryAfterMs);
    const second = await this.#attempt(request);
    if (second.ok) return answerOf(second);
    throw new AstraError(second.code);
  }

  #hasTime(afterMs = 0): boolean {
    return this.#deadline - performance.now() - afterMs >= MIN_CALL_MS;
  }

  async #attempt(request: AstraRequest): Promise<Attempt> {
    if (!this.#hasTime()) throw new AstraError("astra_failed");
    if (this.limits.mayContinue?.() === false) throw new AstraError("astra_unavailable");
    const start = performance.now();
    const timeout = Math.floor(Math.min(this.limits.callMs, this.#deadline - start));
    const attempt = await this.deps.client.send(
      this.account.apiKey,
      request,
      timeout,
      this.account.person,
    );
    const { billed } = attempt;
    const cost =
      billed === "no"
        ? 0
        : billed === "unknown"
          ? worstCost(request)
          : usageCost(request.model, billed);
    this.reservation.charge(cost);
    // Counts and codes only. Prompts and replies are the user's music and words.
    this.deps.log[attempt.ok ? "info" : "warn"]("astra call", {
      purpose: this.limits.purpose,
      model: request.model,
      payer: this.account.payer,
      outcome: attempt.ok ? "answered" : attempt.code,
      detail: attempt.ok ? undefined : attempt.detail,
      inputTokens: typeof billed === "object" ? billed.inputTokens : undefined,
      cachedTokens: typeof billed === "object" ? billed.cachedTokens : undefined,
      cacheWriteTokens: typeof billed === "object" ? billed.cacheWriteTokens : undefined,
      outputTokens: typeof billed === "object" ? billed.outputTokens : undefined,
      costUsd: toUsd(cost),
      ms: Math.round(performance.now() - start),
    });
    return attempt;
  }
}

const answerOf = ({ text, billed }: Extract<Attempt, { ok: true }>): Answer => ({
  text,
  usage: typeof billed === "object" ? billed : null,
});
