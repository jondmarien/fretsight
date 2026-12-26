import type { EndpointTest } from "@fretsight/schema";
import { z } from "zod";
import type { FetchLike } from "../../youtube.ts";
import type { AstraErrorCode } from "../errors.ts";

/** Somebody's own AI: Ollama, LM Studio, llama.cpp, vLLM, or a service that speaks the same. */
export interface EndpointAccess {
  /** As `endpointUrl` writes it. */
  url: string;
  apiKey: string | null;
  model: string;
}
export interface ChatRequest {
  system: string;
  user: string;
  /** Name and JSON Schema of the reply. */
  format: { name: string; schema: Record<string, unknown> };
  maxTokens: number;
}

/**
 * How a question is asked. Servers refuse what they do not know, so each refusal leaves something out:
 * first the finer rules of the schema, then the schema, then JSON altogether.
 */
export interface Manner {
  format: (typeof FORMATS)[number];
  /** Asks a model that likes to think not to. On a processor that alone could take minutes. */
  noThinking: boolean;
}
const FORMATS = ["rules", "schema", "json", "text"] as const;
export const FIRST_MANNER: Manner = { format: "rules", noThinking: true };
/** What a model may think where nobody can stop it. */
const THINKING_TOKENS = 3000;

export type ChatAttempt =
  | { ok: true; text: string; inputTokens?: number | undefined; outputTokens?: number | undefined }
  | {
      ok: false;
      code: AstraErrorCode;
      /** For our log: only ever our own words and numbers, never the server's. */
      detail: string;
      /** What another try could leave out. */
      about?: "request" | "thinking" | "unknown";
    };

/** Far more than any answer needs. Whoever runs the server can send whatever they like. */
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const LIST_TIMEOUT_MS = 10_000;
/** The first question loads the model, which can take a while from a slow disk. */
const TEST_TIMEOUT_MS = 180_000;
const MAX_MODELS = 500;
const MAX_MODEL_NAME = 200;

const count = z.int().min(0).optional().catch(undefined);
const AnswerSchema = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish().catch(null),
        message: z.object({ content: z.string().nullish() }),
      }),
    )
    .min(1),
  usage: z.object({ prompt_tokens: count, completion_tokens: count }).nullish().catch(null),
});
const ModelsSchema = z.object({ data: z.array(z.unknown()) });
const ModelSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(MAX_MODEL_NAME)
    .regex(/^\P{C}+$/u),
});
/** Ollama's list of what is in memory. Nobody else has it. */
const LoadedSchema = z.object({
  models: z.array(z.object({ name: z.string(), context_length: z.int().min(1) })),
});

const NO_ROOM = /context (size|length|window)|maximum context|exceed_context/i;
const NO_MODEL =
  /model\b.{0,300}\b(not found|not exist|not loaded)|(invalid|unknown|no) models?\b/is;
const THINKING = /reason|think/i;
/** Asking again would only make the computer load the model once more. */
const BROKE_DOWN = /memory|insufficient|terminated|crash|killed|exit (status|code)/i;
/** Refusals of what we asked for, rather than of who asks or how often. */
const REFUSES_REQUEST = new Set([400, 422, 500, 501]);

const TINY: ChatRequest = {
  system: 'Answer with the JSON {"ok": true} and nothing else.',
  user: "Are you there?",
  format: {
    name: "check",
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["ok"],
      properties: { ok: { type: "boolean" } },
    },
  },
  maxTokens: 60,
};

/** Talks to the AI that a user has entered in Settings, and sends its key nowhere else. */
export class EndpointClient {
  constructor(private readonly fetcher: FetchLike) {}

  /** Asks once, and again in a simpler manner for as long as the server refuses the manner. */
  async chat(
    access: EndpointAccess,
    request: ChatRequest,
    { timeoutMs, signal }: { timeoutMs: number; signal?: AbortSignal | undefined },
    manner = FIRST_MANNER,
  ): Promise<{ attempt: ChatAttempt; manner: Manner }> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const until = signal ? AbortSignal.any([timeout, signal]) : timeout;
    let unknown = 0;
    for (let current = manner; ;) {
      const attempt = await this.#ask(access, request, current, until);
      if (!attempt.ok && attempt.about === "unknown") unknown += 1;
      const next = attempt.ok || unknown > 1 ? null : simpler(current, attempt.about);
      if (!next) return { attempt, manner: current };
      current = next;
    }
  }

  /**
   * Whether somebody is there at all. A firewall that drops everything would otherwise look like a slow
   * model, and only after minutes.
   */
  async isThere({ url, apiKey }: EndpointAccess, signal?: AbortSignal): Promise<boolean> {
    try {
      const response = await this.#get(`${url}/models`, apiKey, signal);
      await response.body?.cancel();
      return true;
    } catch (error) {
      return !isSilent(broken(error));
    }
  }

  /** Tries out what somebody typed. Throws nothing: every problem is an answer. */
  async test({
    url,
    apiKey,
    model,
    signal,
  }: Omit<EndpointAccess, "model"> & {
    model: string | null;
    signal?: AbortSignal;
  }): Promise<EndpointTest> {
    const list = await this.#models(url, apiKey);
    const models = typeof list === "string" ? [] : list;
    const listProblem = typeof list === "string" ? list : null;
    // Not every server has a list, so with a model only its answer counts.
    if (model === null || listProblem === "endpoint_unreachable")
      return { models, problem: listProblem, contextTokens: null };
    const access = { url, apiKey, model };
    const { attempt } = await this.chat(access, TINY, { timeoutMs: TEST_TIMEOUT_MS, signal });
    if (!attempt.ok) return { models, problem: attempt.code, contextTokens: null };
    return { models, problem: null, contextTokens: await this.#contextTokens(access) };
  }

  async #ask(
    { url, apiKey, model }: EndpointAccess,
    { system, user, format, maxTokens }: ChatRequest,
    manner: Manner,
    signal: AbortSignal,
  ): Promise<ChatAttempt> {
    try {
      const response = await this.fetcher(`${url}/chat/completions`, {
        method: "POST",
        headers: { ...authorization(apiKey), "content-type": "application/json" },
        redirect: "error",
        signal,
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          max_tokens: maxTokens + (manner.noThinking ? 0 : THINKING_TOKENS),
          // Notation repeats itself, and some models come with settings that punish that.
          temperature: 0.2,
          presence_penalty: 0,
          ...(manner.noThinking && { reasoning_effort: "none" }),
          ...responseFormat(manner, format),
        }),
      });
      const body = await readBody(response);
      return response.ok ? readAnswer(body, manner) : refused(response.status, body);
    } catch (error) {
      return broken(error);
    }
  }

  async #models(url: string, apiKey: string | null): Promise<string[] | AstraErrorCode> {
    try {
      const response = await this.#get(`${url}/models`, apiKey);
      const body = await readBody(response);
      if (!response.ok) return refused(response.status, body).code;
      const list = ModelsSchema.safeParse(parseJson(body));
      if (!list.success) return "endpoint_address";
      return list.data.data
        .flatMap((item) => ModelSchema.safeParse(item).data?.id ?? [])
        .slice(0, MAX_MODELS);
    } catch (error) {
      const problem = broken(error);
      return isSilent(problem) ? "endpoint_unreachable" : problem.code;
    }
  }

  /** Ollama gives a model little room unless told otherwise, and says how much only here. */
  async #contextTokens({ url, model }: EndpointAccess): Promise<number | null> {
    if (!url.endsWith("/v1")) return null;
    try {
      // Without the key: this is outside the address it belongs to, and Ollama itself asks for none.
      const response = await this.#get(`${url.slice(0, -"/v1".length)}/api/ps`, null);
      const loaded = LoadedSchema.safeParse(parseJson(await readBody(response))).data?.models;
      const names = [model, `${model}:latest`];
      return loaded?.find(({ name }) => names.includes(name))?.context_length ?? null;
    } catch {
      return null;
    }
  }

  #get(url: string, apiKey: string | null, signal?: AbortSignal): Promise<Response> {
    const timeout = AbortSignal.timeout(LIST_TIMEOUT_MS);
    return this.fetcher(url, {
      headers: authorization(apiKey),
      redirect: "error",
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
  }
}

const authorization = (apiKey: string | null): Record<string, string> =>
  apiKey === null ? {} : { authorization: `Bearer ${apiKey}` };

function responseFormat({ format }: Manner, { name, schema }: ChatRequest["format"]): object {
  if (format === "text") return {};
  if (format === "json") return { response_format: { type: "json_object" } };
  const shape = format === "rules" ? schema : withoutRules(schema);
  return {
    response_format: { type: "json_schema", json_schema: { name, strict: true, schema: shape } },
  };
}

const RULES = new Set(["pattern", "minimum", "maximum", "maxItems"]);

/** The bare shape. Not every server knows the words for more than that. */
export function withoutRules(schema: Record<string, unknown>): Record<string, unknown> {
  const plain = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(plain)
      : typeof value === "object" && value !== null
        ? withoutRules(value as Record<string, unknown>)
        : value;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([name]) => !RULES.has(name))
      .map(([name, value]) => [name, plain(value)]),
  );
}

/** The next thing to try after a refusal, or null when nothing is left to leave out. */
function simpler(
  { format, noThinking }: Manner,
  about: Extract<ChatAttempt, { ok: false }>["about"],
): Manner | null {
  if (!about) return null;
  if (about === "thinking" && noThinking) return { format, noThinking: false };
  const less = FORMATS[FORMATS.indexOf(format) + 1];
  if (less) return { format: less, noThinking };
  return noThinking ? { format: "rules", noThinking: false } : null;
}

class TooLong extends Error {
  override readonly name = "TooLong";
}

async function readBody(response: Response): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  const chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array> = response.body ?? [];
  for await (const chunk of chunks) {
    size += chunk.byteLength;
    // Leaving the loop also closes the connection.
    if (size > MAX_BODY_BYTES) throw new TooLong();
    text += decoder.decode(chunk, { stream: true });
  }
  return text;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function readAnswer(body: string, { noThinking }: Manner): ChatAttempt {
  const { data } = AnswerSchema.safeParse(parseJson(body));
  const choice = data?.choices[0];
  // Something else lives at this address, such as the page of a router.
  if (!choice) return { ok: false, code: "endpoint_address", detail: "unreadable" };
  const text = choice.message.content ?? "";
  if (choice.finish_reason === "length")
    return {
      ok: false,
      code: "endpoint_context",
      detail: "cut off",
      // Not a word of an answer: it has thought until there was no room left.
      ...(noThinking && text.trim() === "" && { about: "thinking" }),
    };
  if (text.trim() === "")
    return { ok: false, code: "astra_failed", detail: "empty", about: "unknown" };
  return {
    ok: true,
    text,
    inputTokens: data.usage?.prompt_tokens,
    outputTokens: data.usage?.completion_tokens,
  };
}

/** Reads the server's own words only to tell the cases apart. */
function refused(status: number, body: string): Extract<ChatAttempt, { ok: false }> {
  const failed = (code: AstraErrorCode) => ({ ok: false, code, detail: `http ${status}` }) as const;
  if (status === 401 || status === 403) return failed("endpoint_key");
  if (status === 402) return failed("endpoint_credit");
  if (NO_ROOM.test(body)) return failed("endpoint_context");
  if (NO_MODEL.test(body)) return failed("endpoint_model");
  if (status === 404 || status === 405) return failed("endpoint_address");
  if (!REFUSES_REQUEST.has(status) || BROKE_DOWN.test(body)) return failed("endpoint_refused");
  const about = THINKING.test(body) ? "thinking" : status === 500 ? "unknown" : "request";
  return { ...failed("endpoint_refused"), about };
}

/** For something as small as a list of models, no answer in time means that nobody is there. */
const isSilent = ({ code, detail }: Extract<ChatAttempt, { ok: false }>): boolean =>
  code === "endpoint_unreachable" || detail === "timeout";

/** Only names we know go on, because an error can repeat the address. */
function broken(error: unknown): Extract<ChatAttempt, { ok: false }> {
  const name = error instanceof Error ? error.name : "";
  const code = error instanceof Error && "code" in error ? String(error.code) : "";
  if (name === "TimeoutError") return { ok: false, code: "endpoint_slow", detail: "timeout" };
  if (name === "AbortError") return { ok: false, code: "endpoint_slow", detail: "stopped" };
  if (code === "UnexpectedRedirect")
    return { ok: false, code: "endpoint_address", detail: "redirect" };
  if (error instanceof TooLong) return { ok: false, code: "endpoint_address", detail: "too long" };
  return {
    ok: false,
    code: "endpoint_unreachable",
    detail: /^E[A-Z_]{3,20}$/.test(code) ? code : "no connection",
  };
}
