import type { FetchLike } from "../src/youtube.ts";

export interface SentRequest {
  url: string;
  key: string;
  body: {
    model: string;
    store: boolean;
    max_output_tokens: number;
    input: { role: string; content: string }[];
    text: { format: { type: string; strict: boolean; schema: { required: string[] } } };
    [name: string]: unknown;
  };
}
type Reply = Response | Error | ((request: SentRequest) => Response | Promise<Response>);

export const USAGE = { input_tokens: 1000, output_tokens: 100 };
/** 1000 fresh input tokens at $10 and 100 output tokens at $40 per million. */
export const USAGE_USD = 0.014;
/** The same for the coach, whose model costs $2.50 and $10. */
export const COACH_USAGE_USD = 0.0035;

/** A finished answer from the Responses API, in the shape recorded on 2026-12-24. */
export const answer = (value: unknown, usage: unknown = USAGE): Response =>
  Response.json({
    status: "completed",
    usage,
    output: [
      { type: "reasoning", summary: [] },
      {
        type: "message",
        content: [
          { type: "output_text", text: typeof value === "string" ? value : JSON.stringify(value) },
        ],
      },
    ],
  });

/** What OpenAI really says about a wrong key: it repeats part of it. */
export const refusal = (
  status: number,
  code: string,
  headers: Record<string, string> = {},
): Response =>
  Response.json(
    { error: { message: "Problem with sk-leaked-key-1234 in org-secret", type: "x", code } },
    { status, headers },
  );

/** Stands in for api.openai.com. Gives the queued replies in order, and fails when there are none. */
export class FakeOpenAi {
  readonly sent: SentRequest[] = [];
  readonly #replies: Reply[] = [];
  /** Answer to the free key check. */
  modelStatus: () => Response | Promise<Response> = () => Response.json({ id: "gpt-6.3-astra" });
  readonly checked: string[] = [];

  next(...replies: Reply[]): this {
    this.#replies.push(...replies);
    return this;
  }

  readonly fetch: FetchLike = async (url, init) => {
    const key = new Headers(init.headers).get("authorization")?.replace("Bearer ", "") ?? "";
    if (init.method !== "POST") {
      this.checked.push(key);
      return this.modelStatus();
    }
    const body = JSON.parse(init.body as string) as SentRequest["body"];
    const request = { url, key, body };
    this.sent.push(request);
    const reply = this.#replies.shift();
    if (!reply) throw new Error("OpenAI was called more often than expected");
    if (reply instanceof Error) throw reply;
    return typeof reply === "function" ? reply(request) : reply;
  };
}
