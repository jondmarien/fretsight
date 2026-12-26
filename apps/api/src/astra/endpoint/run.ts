import type { Logger } from "../../log.ts";
import { AstraError } from "../errors.ts";
import type { Purpose } from "../ledger.ts";
import type { AstraRequest } from "../openai.ts";
import type { Outcome } from "../session.ts";
import { type EndpointAccess, type EndpointClient, FIRST_MANNER } from "./client.ts";
import { roomLeft, tokensIn } from "./room.ts";
import { chatRequest, jsonIn, type Refused } from "./text.ts";

export interface EndpointDeps {
  endpoints: EndpointClient;
  log: Logger;
}

interface Limits {
  purpose: Purpose;
  /** For all questions together. */
  totalMs: number;
  /** Asked before every question. False = the settings have changed, or nobody wants the answer. */
  mayContinue: () => boolean;
  /** Ends the question that is running, so that a slow computer is free again. */
  signal?: AbortSignal | undefined;
}

/** Not worth starting a question that would be cut off right away. */
const MIN_CALL_MS = 5000;

/** Like `runAstra`, without money: whoever runs the server pays for it in their own way. */
export async function runEndpoint<T>(
  deps: EndpointDeps,
  access: EndpointAccess,
  limits: Limits,
  work: (session: EndpointSession) => Promise<T>,
): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await work(new EndpointSession(deps, access, limits)), costUsd: 0 };
  } catch (error) {
    if (error instanceof AstraError) return { ok: false, code: error.code, costUsd: 0 };
    throw error;
  }
}

export class EndpointSession {
  readonly #deadline: number;
  #manner = FIRST_MANNER;
  #lastMs = 0;
  #isThere = false;

  constructor(
    private readonly deps: EndpointDeps,
    private readonly access: EndpointAccess,
    private readonly limits: Limits,
  ) {
    this.#deadline = performance.now() + limits.totalMs;
  }

  /** Asks for another answer instead of a refused one. Null without time or room for one as long. */
  async again(request: AstraRequest, refused: Refused): Promise<{ text: string } | null> {
    if (this.#deadline - performance.now() < Math.max(this.#lastMs, MIN_CALL_MS)) return null;
    const room = roomLeft(chatRequest({ ...request, maxOutputTokens: 0 }, refused));
    if (room < tokensIn(refused.text)) return null;
    const maxOutputTokens = Math.min(request.maxOutputTokens, room);
    return this.ask({ ...request, maxOutputTokens }, refused);
  }

  /** The JSON of the answer. Throws `AstraError` when none came. */
  async ask(request: AstraRequest, refused?: Refused): Promise<{ text: string }> {
    const { purpose, mayContinue, signal } = this.limits;
    if (!mayContinue() || signal?.aborted) throw new AstraError("astra_unavailable");
    this.#isThere ||= await this.deps.endpoints.isThere(this.access, signal);
    if (!this.#isThere) {
      this.deps.log.warn("endpoint call", { purpose, outcome: "endpoint_unreachable" });
      throw new AstraError("endpoint_unreachable");
    }
    // Looking took a moment, and nothing about the song may leave after a change of mind.
    if (!mayContinue()) throw new AstraError("astra_unavailable");
    const start = performance.now();
    const timeoutMs = Math.floor(this.#deadline - start);
    if (timeoutMs < MIN_CALL_MS) throw new AstraError("endpoint_slow");
    const { attempt, manner } = await this.deps.endpoints.chat(
      this.access,
      chatRequest(request, refused),
      { timeoutMs, signal },
      this.#manner,
    );
    this.#manner = manner;
    this.#lastMs = performance.now() - start;
    // Never the address, the model or what the server said: those are the user's own business.
    this.deps.log[attempt.ok ? "info" : "warn"]("endpoint call", {
      purpose,
      outcome: attempt.ok ? "answered" : attempt.code,
      detail: attempt.ok ? undefined : attempt.detail,
      format: manner.format,
      inputTokens: attempt.ok ? attempt.inputTokens : undefined,
      outputTokens: attempt.ok ? attempt.outputTokens : undefined,
      ms: Math.round(this.#lastMs),
    });
    if (!attempt.ok) throw new AstraError(attempt.code);
    return { text: jsonIn(attempt.text, request.format.schema) };
  }
}
