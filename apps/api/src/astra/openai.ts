import { z } from "zod";
import type { FetchLike } from "../youtube.ts";
import type { AstraErrorCode } from "./errors.ts";
import { SAMPLE_RATE } from "./interpret/recording.ts";
import { type Model, PRICES, type Usage } from "./prices.ts";

const API = "https://api.openai.com/v1";
const KEY_CHECK_TIMEOUT_MS = 15_000;

export interface Message {
  /** `developer` is only ever our own fixed text. Everything a person can influence is `user`. */
  role: "developer" | "user" | "assistant";
  content: string;
  /** Heard before the text is read. Bare samples, see `interpret/recording.ts`. Astra only. */
  audio?: Uint8Array;
}
export interface AstraRequest {
  model: Model;
  /** How much it may think before it answers. These models accept nothing below `low`. */
  effort: "low" | "medium";
  messages: Message[];
  /** Name and JSON Schema of the reply. */
  format: { name: string; schema: Record<string, unknown> };
  /** Hidden reasoning counts too. */
  maxOutputTokens: number;
}

/**
 * What came of one HTTP request. `billed` is the usage when the provider told us, `no` when the model
 * certainly did not run, and `unknown` for everything in between, such as a timeout.
 */
export type Attempt =
  | { ok: true; text: string; billed: Usage | "unknown" }
  | {
      ok: false;
      code: AstraErrorCode;
      billed: Usage | "no" | "unknown";
      /** Worth one more try after this many milliseconds. Null = do not try again. */
      retryAfterMs: number | null;
      /** Status or error name, for our log. Never the provider's message. */
      detail: string;
    };

const UsageSchema = z.object({
  input_tokens: z.int().min(0),
  input_tokens_details: z
    .object({
      cached_tokens: z.int().min(0).catch(0),
      cache_write_tokens: z.int().min(0).optional().catch(undefined),
    })
    .nullish(),
  output_tokens: z.int().min(0),
});
const ResponseSchema = z.object({
  status: z.string().catch("unknown"),
  usage: UsageSchema.nullish().catch(null),
  output: z
    .array(
      z.object({
        type: z.string(),
        content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
      }),
    )
    .catch([]),
});
const ErrorSchema = z.object({
  error: z.object({ code: z.string().nullish(), type: z.string().nullish() }),
});

/** Sent as 429, like a rate limit, but waiting does not help. */
const NO_CREDIT = new Set([
  "insufficient_quota",
  "credit_balance_exhausted",
  "organization_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
  "project_spend_limit_exceeded",
  "api_key_spend_limit_exceeded",
]);
/** The request never left this machine. */
const NOT_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);
const DEFAULT_RETRY_MS = 1000;

const readJson = async (response: Response): Promise<unknown> => {
  try {
    return await response.json();
  } catch {
    return null;
  }
};

const toInput = ({ role, content, audio }: Message) => ({
  role,
  content: audio
    ? [
        {
          type: "input_audio",
          audio_url: `data:audio/pcm;base64,${Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength).toString("base64")}`,
          format: { type: "audio/pcm", sample_rate: SAMPLE_RATE },
        },
        { type: "input_text", text: content },
      ]
    : content,
});

type KeyCheck = "ok" | "rejected" | "no_model" | "unreachable";

/** Talks to OpenAI's Responses API. The only file that sends a key anywhere. */
export class OpenAiClient {
  constructor(private readonly fetcher: FetchLike) {}

  /** `person` is a code that stands for the user, and says nothing about who that is. */
  async send(
    apiKey: string,
    request: AstraRequest,
    timeoutMs: number,
    person?: string,
  ): Promise<Attempt> {
    const { model, effort, messages, format, maxOutputTokens } = request;
    try {
      const response = await this.fetcher(`${API}/responses`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model,
          store: false,
          max_output_tokens: maxOutputTokens,
          reasoning: { effort },
          // Without a marked place this caches nothing. By default OpenAI would write every request to
          // the cache, which costs a quarter more.
          prompt_cache_options: { mode: "explicit" },
          // Lets OpenAI act against one person without closing the key for all others.
          ...(person && { safety_identifier: person }),
          input: messages.map(toInput),
          text: { format: { type: "json_schema", strict: true, ...format } },
        }),
      });
      return response.ok
        ? readAnswer(await response.json())
        : refused(response, await readJson(response));
    } catch (error) {
      const name = error instanceof Error ? error.name : "Error";
      const cause = error instanceof Error && "code" in error ? String(error.code) : name;
      return {
        ok: false,
        code: "astra_failed",
        billed: NOT_SENT.has(cause) ? "no" : "unknown",
        retryAfterMs: null,
        detail: NOT_SENT.has(cause) ? cause : name,
      };
    }
  }

  /**
   * Asks for the description of every model we use, which is free and needs a working key. Throws
   * nothing: every problem is an answer.
   */
  async checkKey(apiKey: string): Promise<KeyCheck> {
    const models = Object.keys(PRICES);
    const results = await Promise.all(models.map((model) => this.#checkModel(apiKey, model)));
    const problems = ["rejected", "no_model", "unreachable"] as const;
    return problems.find((problem) => results.includes(problem)) ?? "ok";
  }

  async #checkModel(apiKey: string, model: string): Promise<KeyCheck> {
    try {
      const response = await this.fetcher(`${API}/models/${model}`, {
        headers: { authorization: `Bearer ${apiKey}` },
        redirect: "error",
        signal: AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS),
      });
      if (response.ok) return "ok";
      if (response.status === 401) return "rejected";
      if (response.status === 404) return "no_model";
      // A key restricted to making requests may not look models up. That is a good key to have here.
      if (response.status === 403)
        return /missing scopes/i.test(await response.text()) ? "ok" : "rejected";
      return "unreachable";
    } catch {
      return "unreachable";
    }
  }
}

function readAnswer(body: unknown): Attempt {
  const parsed = ResponseSchema.safeParse(body);
  const failed = (billed: Usage | "unknown", detail: string): Attempt => ({
    ok: false,
    code: "astra_failed",
    billed,
    retryAfterMs: null,
    detail,
  });
  if (!parsed.success) return failed("unknown", "unreadable");
  const { status, usage, output } = parsed.data;
  const cachedTokens = usage?.input_tokens_details?.cached_tokens ?? 0;
  const billed = usage
    ? {
        inputTokens: usage.input_tokens,
        cachedTokens,
        // If they do not say, we count the higher price.
        cacheWriteTokens:
          usage.input_tokens_details?.cache_write_tokens ?? usage.input_tokens - cachedTokens,
        outputTokens: usage.output_tokens,
      }
    : "unknown";
  // `incomplete` means it ran out of output tokens, so the JSON is cut off.
  if (status !== "completed") return failed(billed, /^[a-z_]{1,30}$/.test(status) ? status : "?");
  const parts = output.flatMap((item) => (item.type === "message" ? (item.content ?? []) : []));
  if (parts.some((part) => part.type === "refusal")) return failed(billed, "refusal");
  const text = parts.map((part) => (part.type === "output_text" ? (part.text ?? "") : "")).join("");
  return { ok: true, text, billed };
}

function refused(response: Response, body: unknown): Attempt {
  const { status } = response;
  const error = ErrorSchema.safeParse(body).data?.error;
  const noCredit = [error?.code, error?.type].some((code) => code && NO_CREDIT.has(code));
  const badKey = status === 401 || status === 403 || status === 404;
  const temporary = !noCredit && (status === 429 || status >= 500);
  const mayRetry = temporary && response.headers.get("x-should-retry") !== "false";
  const seconds = Number(response.headers.get("retry-after") ?? Number.NaN);
  return {
    ok: false,
    code: noCredit ? "astra_no_credit" : badKey ? "astra_key_rejected" : "astra_failed",
    // A 4xx is a refusal at the door. After a 5xx or a 408 nobody can say how far it got.
    billed: status < 500 && status !== 408 ? "no" : "unknown",
    retryAfterMs: mayRetry
      ? Number.isFinite(seconds) && seconds >= 0
        ? seconds * 1000
        : DEFAULT_RETRY_MS
      : null,
    detail: `http ${status}`,
  };
}
