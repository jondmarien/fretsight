import type { ErrorCode } from "@fretsight/schema";
import { HttpError } from "../errors.ts";

export type AstraErrorCode = Extract<ErrorCode, `${"astra" | "endpoint"}_${string}`>;

/** Written by us. What the provider says is never shown, because it can repeat part of the key. */
const MESSAGES: Record<AstraErrorCode, string> = {
  astra_unavailable:
    "Plucky is not available for your account. Choose what answers you in Settings.",
  astra_key_rejected: "OpenAI did not accept the key.",
  astra_no_credit: "The OpenAI account behind this key is out of credit or over its own limit.",
  astra_over_cap: "This could go over the monthly limit for Plucky, so it was not sent.",
  astra_failed: "Plucky did not give a usable answer. Try again.",
  endpoint_unreachable: "Nothing answers at the address of your AI.",
  endpoint_address: "Something answers at the address of your AI, but it is not an AI server.",
  endpoint_key: "Your AI server did not accept the key, or needs one.",
  endpoint_model: "Your AI server does not have this model.",
  endpoint_context: "The model had too little room for the song and the answer.",
  endpoint_slow: "Your AI did not finish in time.",
  endpoint_credit: "The service behind your AI wants to be paid first.",
  endpoint_refused: "Your AI server answered with an error.",
};

/** None of these is 502 or 504: proxies replace the body of those with their own page. */
const STATUS = {
  astra_unavailable: 403,
  astra_key_rejected: 424,
  astra_no_credit: 402,
  astra_over_cap: 402,
  astra_failed: 424,
  endpoint_unreachable: 424,
  endpoint_address: 424,
  endpoint_key: 424,
  endpoint_model: 424,
  endpoint_context: 424,
  endpoint_slow: 424,
  endpoint_credit: 402,
  endpoint_refused: 424,
} as const satisfies Record<AstraErrorCode, number>;

export class AstraError extends Error {
  override readonly name = "AstraError";
  constructor(readonly code: AstraErrorCode) {
    super(MESSAGES[code]);
  }
}

export const astraHttpError = (code: AstraErrorCode): HttpError =>
  new HttpError(STATUS[code], code, MESSAGES[code]);
