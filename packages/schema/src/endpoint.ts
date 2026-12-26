import { z } from "zod";

/**
 * The address of somebody's own AI server in the one form we keep and compare, or null when it is not
 * one. Private addresses are the point of it, so none is refused. A name and password in the address
 * would be shown again later, and what comes after ? or # would end up in the middle of the path.
 */
export function endpointUrl(text: string): string | null {
  const url = URL.parse(text.trim());
  if (!url || !/^https?:$/.test(url.protocol)) return null;
  // A lone ? or # counts too, and `search` and `hash` are empty then.
  if (url.username || url.password || /[?#]/.test(url.href)) return null;
  return url.href.replace(/\/+$/, "");
}

export const EndpointUrlSchema = z
  .string()
  .max(500)
  .refine((text) => endpointUrl(text) !== null, "Not an address that starts with http or https")
  .overwrite((text) => endpointUrl(text) ?? text);

/** The context length we ask for: room for the instructions, the song and an answer. */
export const OWN_AI_TOKENS = 8192;

/** An AI server that somebody runs or chose, which speaks OpenAI's Chat Completions. */
export const EndpointSchema = z.object({
  /** Such as `http://localhost:11434/v1`. */
  url: EndpointUrlSchema,
  model: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^\P{C}+$/u, "Not the name of a model"),
  /** Whether it also goes over the chords and notes of new songs. */
  checkSongs: z.boolean(),
});
export type Endpoint = z.infer<typeof EndpointSchema>;
