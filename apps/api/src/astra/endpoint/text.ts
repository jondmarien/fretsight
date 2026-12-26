import type { AstraRequest, Message } from "../openai.ts";
import { type ChatRequest, withoutRules } from "./client.ts";

/** Our own words about a refused answer, and that answer. */
export interface Refused {
  text: string;
  feedback: string;
}

/**
 * The same request for a smaller model behind another kind of server. All of it goes into one message
 * after the instructions: where the context is too small, Ollama drops older messages without a word,
 * and the model would answer about a song it has not seen. Several models also refuse a second set of
 * instructions, or two messages in a row from one side.
 */
export function chatRequest(
  { messages, format, maxOutputTokens }: AstraRequest,
  refused?: Refused,
): ChatRequest {
  const [instructions, ...rest] = messages;
  const parts = rest.map((message, i) => labelled(message, i === rest.length - 1));
  if (refused) parts.push(`YOU ANSWERED:\n${refused.text}`, refused.feedback);
  return {
    // In words too, because not every server holds a model to the schema.
    system: [
      instructions?.content,
      "Reply with one JSON object that fits this JSON Schema, and nothing else:",
      JSON.stringify(withoutRules(format.schema)),
    ].join("\n\n"),
    user: parts.join("\n\n"),
    format,
    maxTokens: maxOutputTokens,
  };
}

function labelled({ role, content }: Message, isLast: boolean): string {
  if (role === "assistant") return `YOU ANSWERED EARLIER:\n${content}`;
  // The song has its own tags around it, and everything from a developer is ours.
  if (role === "developer" || content.startsWith("<song>")) return content;
  return `${isLast ? "THE PLAYER ASKS NOW" : "THE PLAYER ASKED EARLIER"}:\n${content}`;
}

/**
 * The JSON in what a model wrote, without thoughts, code fences and politeness around it, and with
 * only the parts we asked for. Whether it makes sense is checked later, as strictly as always. Text
 * without JSON is returned as it is.
 */
export function jsonIn(text: string, schema: Record<string, unknown>): string {
  const thoughts = text.trimStart().startsWith("{") ? -1 : text.lastIndexOf("</think>");
  const answer = text.slice(thoughts + 1);
  try {
    const json: unknown = JSON.parse(
      answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1),
    );
    return JSON.stringify(fitted(json, schema));
  } catch {
    return text;
  }
}

interface Shape {
  type?: string;
  items?: Shape;
  properties?: Record<string, Shape>;
  anyOf?: Shape[];
}

/**
 * Without a schema to hold it, a model adds fields, and leaves out those with nothing in them. Only of
 * the whole answer is a missing list an empty one: a bar without beats would be silence.
 */
function fitted(value: unknown, shape: Shape, isInside = false): unknown {
  const { items, properties } = shape.anyOf?.find((option) => option.properties) ?? shape;
  if (Array.isArray(value)) return items ? value.map((item) => fitted(item, items, true)) : value;
  if (typeof value !== "object" || value === null || !properties) return value;
  const given = new Map(Object.entries(value));
  return Object.fromEntries(
    Object.entries(properties).map(([name, part]) => [
      name,
      given.has(name) ? fitted(given.get(name), part, true) : nothing(part, isInside),
    ]),
  );
}

const nothing = ({ type, anyOf }: Shape, isInside: boolean): unknown =>
  type === "array" && !isInside
    ? []
    : anyOf?.some((option) => option.type === "null")
      ? null
      : undefined;
