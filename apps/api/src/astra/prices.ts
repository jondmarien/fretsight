/**
 * OpenAI's prices for `gpt-6.3-astra`, in dollars per million tokens, as billed on 2026-12-24. Fresh
 * input is billed as a cache write that lasts 30 minutes, which costs more than the plain input price.
 * Requests above 272,000 input tokens cost twice as much, so we never send one that large.
 */
export const PRICES = {
  checkedOn: "2026-12-24",
  freshInput: 10,
  cachedInput: 0.4,
  output: 40,
} as const;
export const MAX_INPUT_TOKENS = 200_000;

export interface Usage {
  /** All input tokens, cached ones included. */
  inputTokens: number;
  cachedTokens: number;
  /** Includes hidden reasoning. */
  outputTokens: number;
}

/**
 * Money is counted in whole billionths of a dollar, so sums are exact and SQLite can compare them. A
 * dollar per million tokens is 1000 of these per token.
 */
export type Nanos = number;
const NANOS_PER_USD = 1e9;
const perToken = (usdPerMillion: number): Nanos => usdPerMillion * 1000;

export const toNanos = (usd: number): Nanos => Math.round(usd * NANOS_PER_USD);
export const toUsd = (nanos: Nanos): number => nanos / NANOS_PER_USD;

export const inputCost = (tokens: number): Nanos => Math.ceil(tokens * perToken(PRICES.freshInput));
export const outputCost = (tokens: number): Nanos => Math.ceil(tokens * perToken(PRICES.output));
/** How many output tokens an amount pays for. */
export const outputTokensFor = (nanos: Nanos): number =>
  Math.max(0, Math.floor(nanos / perToken(PRICES.output)));

export const usageCost = ({ inputTokens, cachedTokens, outputTokens }: Usage): Nanos => {
  const cached = Math.min(cachedTokens, inputTokens);
  return (
    inputCost(inputTokens - cached) +
    Math.ceil(cached * perToken(PRICES.cachedInput)) +
    outputCost(outputTokens)
  );
};
