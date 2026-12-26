import { type EndpointTest, endpointUrl, OWN_AI_TOKENS } from "@fretsight/schema";
import { codeMessage } from "./messages.ts";

/** Where these programs listen unless somebody told them otherwise. Looked up on 2026-12-26. */
export const PRESETS = [
  { name: "Ollama", url: "http://localhost:11434/v1" },
  { name: "LM Studio", url: "http://localhost:1234/v1" },
  { name: "llama.cpp", url: "http://localhost:9931/v1" },
] as const;

export const BAD_ADDRESS =
  "Write the whole address, such as http://localhost:11434/v1. No password in it, please.";

/** The saved key only goes to the address it was saved for. */
export const isSameAddress = (text: string, saved: string | undefined): boolean =>
  saved !== undefined && endpointUrl(text) === saved;

export interface TestResult {
  tone: "good" | "bad";
  message: string;
}

const tokens = new Intl.NumberFormat("en-US");

/** What a test of the connection means for the person who typed it. */
export function testResult(
  { problem, contextTokens, models }: EndpointTest,
  model: string,
): TestResult {
  if (problem) return { tone: "bad", message: codeMessage(problem) };
  if (model === "")
    return {
      tone: "good",
      message:
        models.length > 0
          ? "The server answers. Choose one of its models."
          : "The server answers, but it has no models yet. Download one there first.",
    };
  if (contextTokens !== null && contextTokens < OWN_AI_TOKENS)
    return {
      tone: "bad",
      message: `It works, but Ollama gives this model room for only ${tokens.format(contextTokens)} tokens, and Plucky needs ${tokens.format(OWN_AI_TOKENS)}. In the settings of the Ollama app, move Context length to 8k. Without that app, set OLLAMA_CONTEXT_LENGTH=${OWN_AI_TOKENS} and start Ollama again.`,
    };
  return { tone: "good", message: "It works. This model answered." };
}
