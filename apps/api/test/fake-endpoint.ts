import type { FetchLike } from "../src/youtube.ts";

export interface SentChat {
  url: string;
  key: string | null;
  redirect: RequestInit["redirect"];
  signal: AbortSignal | null;
  body: {
    model: string;
    messages: { role: string; content: string }[];
    max_tokens: number;
    reasoning_effort?: string;
    response_format?: { type: string; json_schema?: { schema: Record<string, unknown> } };
    [name: string]: unknown;
  };
}
type Reply = Response | Error | ((sent: SentChat) => Response | Promise<Response>);

/** A finished answer of the Chat Completions API, in the shape Ollama 0.40.26 sends it. */
export const completion = (value: unknown, finish = "stop"): Response =>
  Response.json({
    id: "chatcmpl-1",
    object: "chat.completion",
    choices: [
      {
        index: 0,
        finish_reason: finish,
        message: {
          role: "assistant",
          content: typeof value === "string" ? value : JSON.stringify(value),
          reasoning: "Thought about SECRET-REASONING.",
        },
      },
    ],
    usage: { prompt_tokens: 1800, completion_tokens: 300, total_tokens: 2100 },
  });

/** Error bodies repeat what they were sent, so none of their words may reach anybody. */
export const chatError = (status: number, message: string, type = "invalid_request_error") =>
  Response.json({ error: { message: `${message} SECRET-DETAIL`, type } }, { status });

/** Stands in for the AI server of somebody. Gives the queued replies in order. */
export class FakeEndpoint {
  readonly sent: SentChat[] = [];
  /** Every request that is not a question: which models there are, and what is loaded. */
  readonly asked: { url: string; key: string | null }[] = [];
  readonly #replies: Reply[] = [];
  models: () => Response | Promise<Response> = () =>
    Response.json({ object: "list", data: [{ id: "small:4b" }, { id: "big:30b" }] });
  loaded: () => Response = () =>
    Response.json({ models: [{ name: "small:4b", model: "small:4b", context_length: 4096 }] });

  next(...replies: Reply[]): this {
    this.#replies.push(...replies);
    return this;
  }

  readonly fetch: FetchLike = async (url, init) => {
    const key = new Headers(init.headers).get("authorization");
    if (init.method !== "POST") {
      this.asked.push({ url, key });
      return url.endsWith("/api/ps") ? this.loaded() : this.models();
    }
    const sent = {
      url,
      key,
      redirect: init.redirect,
      signal: init.signal ?? null,
      body: JSON.parse(init.body as string) as SentChat["body"],
    };
    this.sent.push(sent);
    const reply = this.#replies.shift();
    if (!reply) throw new Error("The endpoint was called more often than expected");
    if (reply instanceof Error) throw reply;
    return typeof reply === "function" ? reply(sent) : reply;
  };
}
