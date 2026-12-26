import type { ErrorCode } from "@fretsight/schema";
import { HttpError } from "../errors.ts";

export type AstraErrorCode = Extract<ErrorCode, `astra_${string}`>;

/** Written by us. What the provider says is never shown, because it can repeat part of the key. */
const MESSAGES: Record<AstraErrorCode, string> = {
  astra_unavailable:
    "Plucky is not available for your account. Add your own OpenAI key in Settings.",
  astra_key_rejected: "OpenAI did not accept the key.",
  astra_no_credit: "The OpenAI account behind this key is out of credit or over its own limit.",
  astra_over_cap: "This could go over the monthly limit for Plucky, so it was not sent.",
  astra_failed: "Plucky did not give a usable answer. Try again.",
};

/** None of these is 502 or 504: proxies replace the body of those with their own page. */
const STATUS = {
  astra_unavailable: 403,
  astra_key_rejected: 424,
  astra_no_credit: 402,
  astra_over_cap: 402,
  astra_failed: 424,
} as const satisfies Record<AstraErrorCode, number>;

export class AstraError extends Error {
  override readonly name = "AstraError";
  constructor(readonly code: AstraErrorCode) {
    super(MESSAGES[code]);
  }
}

export const astraHttpError = (code: AstraErrorCode): HttpError =>
  new HttpError(STATUS[code], code, MESSAGES[code]);
