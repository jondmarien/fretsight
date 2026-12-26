import { OWN_AI_TOKENS } from "@fretsight/schema";
import type { ChatRequest } from "./client.ts";

/** For what the server puts around our texts, and for a language that is counted a little too low. */
const MARGIN_TOKENS = 200;

/**
 * About how many tokens a text takes, rather too many than too few. Tab is nearly one for each
 * character, because the usual tokenizers keep digits and signs apart, while a word takes one or two.
 */
export const tokensIn = (text: string): number =>
  text.match(/[A-Za-z]{1,6}|[^\sA-Za-z]|\s(?![A-Za-z])/g)?.length ?? 0;

/** Tokens that nobody needs in the smallest context we ask for. Below 0, a request does not fit. */
export const roomLeft = ({ system, user, maxTokens }: ChatRequest): number =>
  OWN_AI_TOKENS - MARGIN_TOKENS - tokensIn(system) - tokensIn(user) - maxTokens;
