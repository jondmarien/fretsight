import { ApiErrorSchema, type ErrorCode } from "@fretsight/schema";

/**
 * `offline`: the request never got an answer. `unexpected`: the answer made no sense. `demo_only`: the
 * demo has no server that could do it.
 */
export type FailureCode = ErrorCode | "offline" | "unexpected" | "demo_only";

export class RequestError extends Error {
  readonly code: FailureCode;
  readonly status: number;

  constructor(code: FailureCode, status: number, message: string) {
    super(message);
    this.name = "RequestError";
    this.code = code;
    this.status = status;
  }
}

const STATUS_CODES: Record<number, ErrorCode> = {
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  413: "too_large",
  415: "unsupported_media",
  429: "rate_limited",
};

export function toRequestError(status: number, body: string): RequestError {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(body);
  } catch {
    // Proxies answer with HTML. The status still says enough.
  }
  const known = ApiErrorSchema.safeParse(parsed);
  if (known.success)
    return new RequestError(known.data.error.code, status, known.data.error.message);
  return new RequestError(STATUS_CODES[status] ?? "unexpected", status, `HTTP ${status}`);
}
