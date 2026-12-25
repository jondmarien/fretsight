/**
 * The models we use, with OpenAI's prices of 2026-12-25 in dollars per million tokens. Every input token
 * has one of three prices: plain, written to the cache for 30 minutes, or read from it. Requests above
 * 272,000 input tokens cost twice as much, so we never send one that large.
 */
export const PRICES = {
  "gpt-6.3-astra": { input: 8, cacheWrite: 10, cachedInput: 0.4, output: 40 },
  "gpt-6.2-sol": { input: 2, cacheWrite: 2.5, cachedInput: 0.1, output: 10 },
} as const;
export type Model = keyof typeof PRICES;
export const MAX_INPUT_TOKENS = 200_000;

export interface Usage {
  /** All input tokens, cached ones included. */
  inputTokens: number;
  /** Read from the cache. */
  cachedTokens: number;
  /** Written to the cache by this request. */
  cacheWriteTokens: number;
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

/** The most that input can cost: nobody knows beforehand what will be written to the cache. */
export const inputCost = (model: Model, tokens: number): Nanos =>
  Math.ceil(tokens * perToken(PRICES[model].cacheWrite));
export const outputCost = (model: Model, tokens: number): Nanos =>
  Math.ceil(tokens * perToken(PRICES[model].output));
/** How many output tokens an amount pays for. */
export const outputTokensFor = (model: Model, nanos: Nanos): number =>
  Math.max(0, Math.floor(nanos / perToken(PRICES[model].output)));

export const usageCost = (model: Model, usage: Usage): Nanos => {
  const { input, cacheWrite, cachedInput } = PRICES[model];
  const cached = Math.min(usage.cachedTokens, usage.inputTokens);
  const written = Math.min(usage.cacheWriteTokens, usage.inputTokens - cached);
  return (
    Math.ceil((usage.inputTokens - cached - written) * perToken(input)) +
    Math.ceil(written * perToken(cacheWrite)) +
    Math.ceil(cached * perToken(cachedInput)) +
    outputCost(model, usage.outputTokens)
  );
};
