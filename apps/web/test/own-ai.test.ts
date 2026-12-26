import { describe, expect, test } from "bun:test";
import { endpointUrl } from "@fretsight/schema";
import { isSameAddress, PRESETS, testResult } from "../src/lib/own-ai.ts";

test("every usual address is one the server takes as it is", () => {
  for (const { url } of PRESETS) expect(endpointUrl(url)).toBe(url);
});

test("a saved key belongs to one address, however that is written", () => {
  const saved = "http://localhost:11434/v1";
  expect(isSameAddress(" http://LOCALHOST:11434/v1/ ", saved)).toBe(true);
  for (const other of ["http://localhost:1234/v1", "http://127.0.0.1:11434/v1", ""])
    expect(isSameAddress(other, saved)).toBe(false);
  expect(isSameAddress("", undefined)).toBe(false);
});

describe("a test of the connection", () => {
  const fine = { models: ["small:4b"], problem: null, contextTokens: null };

  test("says that it works, or what to do next", () => {
    expect(testResult(fine, "small:4b")).toMatchObject({ tone: "good" });
    expect(testResult(fine, "").message).toContain("Choose one");
    expect(testResult({ ...fine, models: [] }, "").message).toContain("no models yet");
  });

  test("warns of too little room, which Ollama would never mention", () => {
    const { tone, message } = testResult({ ...fine, contextTokens: 4096 }, "small:4b");
    expect(tone).toBe("bad");
    expect(message).toContain("4,096");
    // The app of Ollama overrules the variable, so its own setting comes first.
    expect(message).toMatch(/Context length.*8k.*OLLAMA_CONTEXT_LENGTH=8192/);
    expect(testResult({ ...fine, contextTokens: 8192 }, "small:4b").tone).toBe("good");
  });

  test("never advises the room that the model has already", () => {
    const { message } = testResult({ ...fine, problem: "endpoint_context" }, "small:4b");
    expect(message).toContain("16,384");
  });

  test("names the firewall, because nothing else tells a silent computer from a missing one", () => {
    const { message } = testResult({ ...fine, problem: "endpoint_unreachable" }, "small:4b");
    expect(message).toContain("firewall");
  });

  test("names the problem", () => {
    const { tone, message } = testResult({ ...fine, problem: "endpoint_unreachable" }, "small:4b");
    expect(tone).toBe("bad");
    expect(message).toContain("host.docker.internal");
  });
});
