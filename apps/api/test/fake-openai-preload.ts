import { reply } from "./astra-samples.ts";
import { answer } from "./fake-openai.ts";

// Loaded with `--preload` before a script, so that a test of its live mode cannot reach OpenAI.
globalThis.fetch = Object.assign(() => Promise.resolve(answer(reply({ chords: ["0 Em"] }))), {
  preconnect: () => undefined,
});
