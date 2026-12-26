import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { EndpointClient } from "../src/astra/endpoint/client.ts";
import { chatRequest, jsonIn } from "../src/astra/endpoint/text.ts";
import { chatError, completion, FakeEndpoint } from "./fake-endpoint.ts";

const access = { url: "http://localhost:11434/v1", apiKey: null, model: "small:4b" };
const schema = {
  type: "object",
  additionalProperties: false,
  required: ["text", "note", "list"],
  properties: {
    text: { type: "string", pattern: "^[a-z ]+$" },
    note: { anyOf: [{ type: "string" }, { type: "null" }] },
    list: { type: "array", maxItems: 3, items: { type: "integer", minimum: 1, maximum: 4 } },
  },
};
const request = {
  system: "Be brief.",
  user: "Hi",
  format: { name: "hello", schema },
  maxTokens: 100,
};

let fake: FakeEndpoint;
let client: EndpointClient;
beforeEach(() => {
  fake = new FakeEndpoint();
  client = new EndpointClient(fake.fetch);
});
const chat = (changes: object = {}, limits: { timeoutMs?: number; signal?: AbortSignal } = {}) =>
  client.chat({ ...access, ...changes }, request, { timeoutMs: 5000, ...limits });
const outcome = async (...replies: Parameters<FakeEndpoint["next"]>) => {
  fake.next(...replies);
  const { attempt } = await chat();
  return attempt.ok ? attempt.text : attempt.code;
};

describe("a question", () => {
  test("goes to the address with the model, a schema, and no thinking", async () => {
    fake.next(completion("hello"));
    const { attempt } = await chat({ apiKey: "lm-studio" });
    expect(attempt).toMatchObject({
      ok: true,
      text: "hello",
      inputTokens: 1800,
      outputTokens: 300,
    });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toMatchObject({
      url: "http://localhost:11434/v1/chat/completions",
      key: "Bearer lm-studio",
      redirect: "error",
      body: {
        model: "small:4b",
        messages: [{ role: "system" }, { role: "user", content: "Hi" }],
        max_tokens: 100,
        reasoning_effort: "none",
        response_format: { type: "json_schema", json_schema: { name: "hello", schema } },
      },
    });
  });

  test("sends no key when there is none", async () => {
    fake.next(completion("hello"));
    await chat();
    expect(fake.sent[0]?.key).toBeNull();
  });
});

describe("a server that refuses part of the request", () => {
  const formats = () =>
    fake.sent.map(({ body }) => [
      body.response_format?.type ?? "text",
      JSON.stringify(body.response_format ?? {}).includes("pattern"),
      body.reasoning_effort ?? null,
    ]);

  test("gets a simpler one each time, down to plain text", async () => {
    const refuse = () => chatError(400, "response_format is not supported");
    expect(await outcome(refuse(), refuse(), refuse(), completion("{}"))).toBe("{}");
    expect(formats()).toEqual([
      ["json_schema", true, "none"],
      ["json_schema", false, "none"],
      ["json_object", false, "none"],
      ["text", false, "none"],
    ]);
  });

  test("is asked without the setting for thinking when it complains about that", async () => {
    const refuse = chatError(400, "Unsupported value: 'reasoning_effort' does not support 'none'");
    expect(await outcome(refuse, completion("{}"))).toBe("{}");
    expect(formats()).toEqual([
      ["json_schema", true, "none"],
      ["json_schema", true, null],
    ]);
    // It will think now, and that takes room.
    expect(fake.sent[1]?.body.max_tokens).toBeGreaterThan(2000);
  });

  test("is given up on in the end", async () => {
    fake.next(...Array.from({ length: 20 }, () => () => chatError(422, "no")));
    expect((await chat()).attempt).toMatchObject({ ok: false, code: "endpoint_refused" });
    expect(fake.sent).toHaveLength(8);
  });

  test("is not asked again and again when it breaks down", async () => {
    const errors: [number, string, number][] = [
      [500, "model requires more system memory (9.1 GiB) than is available (5.0 GiB)", 1],
      [500, "llama runner process has terminated: exit status 2", 1],
      [400, "The model has crashed without additional information", 1],
      // It says too little to know, so one simpler try is worth it.
      [500, "internal error", 2],
    ];
    for (const [status, message, times] of errors) {
      fake = new FakeEndpoint();
      client = new EndpointClient(fake.fetch);
      fake.next(...Array.from({ length: 8 }, () => () => chatError(status, message)));
      expect((await chat()).attempt).toMatchObject({ ok: false, code: "endpoint_refused" });
      expect(fake.sent).toHaveLength(times);
    }
  });

  test("a model that thinks all the same gets room for it", async () => {
    expect(await outcome(completion("", "length"), completion("{}"))).toBe("{}");
    expect(fake.sent[1]?.body.max_tokens).toBeGreaterThan(2000);
  });
});

describe("what went wrong", () => {
  const failure = (code: string, name = "Error") => Object.assign(new Error("x"), { code, name });
  test.each<[string, Response | Error]>([
    ["endpoint_unreachable", failure("ECONNREFUSED")],
    ["endpoint_unreachable", failure("ENOTFOUND")],
    ["endpoint_unreachable", failure("EPROTO")],
    ["endpoint_address", failure("UnexpectedRedirect")],
    ["endpoint_slow", failure("23", "TimeoutError")],
    ["endpoint_key", chatError(401, "Invalid key")],
    ["endpoint_key", chatError(403, "Not allowed")],
    ["endpoint_model", chatError(404, "model 'small:4b' not found", "not_found_error")],
    ["endpoint_model", chatError(400, "Invalid model identifier small:4b")],
    ["endpoint_address", new Response("404 page not found", { status: 404 })],
    ["endpoint_address", new Response("<html>A router</html>")],
    ["endpoint_address", Response.json({ hello: "world" })],
    ["endpoint_address", completion("x".repeat(3 * 1024 * 1024))],
    [
      "endpoint_context",
      chatError(400, "request (2041 tokens) exceeds the available context size (1024 tokens)"),
    ],
    [
      "endpoint_context",
      chatError(400, "This model's maximum context length is 2048 tokens. However, you requested"),
    ],
    ["endpoint_context", completion('{"text":"cut o', "length")],
    ["endpoint_refused", chatError(429, "Slow down")],
    ["endpoint_credit", chatError(402, "Insufficient credits, or fewer max_tokens for this model")],
  ])("%s", async (code, reply) => {
    expect(await outcome(reply)).toBe(code);
    expect(fake.sent).toHaveLength(1);
  });

  test("nothing the server said is in the result", async () => {
    for (const reply of [chatError(401, "x"), chatError(404, "model"), chatError(429, "x")]) {
      fake.next(reply);
      expect(JSON.stringify(await chat())).not.toContain("SECRET");
    }
  });
});

describe("over a real connection", () => {
  const servers: Bun.Server<undefined>[] = [];
  afterEach(() => Promise.all(servers.splice(0).map((server) => server.stop(true))));
  const serve = (handle: (request: Request) => Response | Promise<Response>) => {
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: handle });
    servers.push(server);
    return new EndpointClient(fetch).chat(
      { ...access, url: `http://127.0.0.1:${server.port}/v1`, apiKey: "secret-key" },
      request,
      { timeoutMs: 400 },
    );
  };

  test("a redirect is not followed, so the key stays with the address", async () => {
    const keys: (string | null)[] = [];
    const other = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (received) => {
        keys.push(received.headers.get("authorization"));
        return completion("{}");
      },
    });
    servers.push(other);
    const { attempt } = await serve(() =>
      Response.redirect(`http://127.0.0.1:${other.port}/`, 307),
    );
    expect(attempt).toMatchObject({ ok: false, code: "endpoint_address" });
    expect(keys).toEqual([]);
  });

  test("silence ends after the time limit", async () => {
    const { attempt } = await serve(() => Bun.sleep(3000).then(() => completion("{}")));
    expect(attempt).toMatchObject({ ok: false, code: "endpoint_slow" });
  });

  test("so does an answer that never ends", async () => {
    const drip = new ReadableStream({
      async pull(controller) {
        await Bun.sleep(20);
        controller.enqueue(new TextEncoder().encode(" "));
      },
    });
    const { attempt } = await serve(() => new Response(drip));
    expect(attempt).toMatchObject({ ok: false, code: "endpoint_slow" });
  });

  test("a closed port is unreachable", async () => {
    const gone = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
    const url = `http://127.0.0.1:${gone.port}/v1`;
    await gone.stop(true);
    const { attempt } = await new EndpointClient(fetch).chat({ ...access, url }, request, {
      timeoutMs: 2000,
    });
    expect(attempt).toMatchObject({ ok: false, code: "endpoint_unreachable" });
  });
});

describe("a test of the connection", () => {
  const check = (model: string | null = "small:4b") => client.test({ ...access, model });

  test("lists the models, asks one tiny question and says how much room there is", async () => {
    fake.next(completion({ ok: true }));
    expect(await check()).toEqual({
      models: ["small:4b", "big:30b"],
      problem: null,
      contextTokens: 4096,
    });
    expect(fake.asked.map(({ url }) => url)).toEqual([
      "http://localhost:11434/v1/models",
      "http://localhost:11434/api/ps",
    ]);
  });

  test("keeps the key within the address, although Ollama's list is beside it", async () => {
    fake.next(completion({ ok: true }));
    await client.test({ ...access, apiKey: "secret", model: "small:4b" });
    expect(fake.asked.map(({ key }) => key)).toEqual(["Bearer secret", null]);
  });

  test("an empty answer is no answer", async () => {
    fake.next(completion(""), completion(" \n"));
    expect(await check()).toMatchObject({ problem: "astra_failed", contextTokens: null });
  });

  test("without a model only lists them", async () => {
    expect(await check(null)).toMatchObject({ models: ["small:4b", "big:30b"], problem: null });
    expect(fake.sent).toEqual([]);
  });

  test("still works where nobody lists models or knows Ollama", async () => {
    fake.models = () => new Response("no", { status: 404 });
    fake.loaded = () => new Response("<html>");
    fake.next(completion({ ok: true }));
    expect(await check()).toEqual({ models: [], problem: null, contextTokens: null });
  });

  test("says what is wrong, and still which models there are", async () => {
    fake.next(chatError(404, "model 'x' not found"));
    expect(await check("x")).toEqual({
      models: ["small:4b", "big:30b"],
      problem: "endpoint_model",
      contextTokens: null,
    });
    fake.models = () => Promise.reject(Object.assign(new Error("x"), { code: "ECONNREFUSED" }));
    expect(await check()).toMatchObject({ models: [], problem: "endpoint_unreachable" });
  });

  test("does not wait for an answer where even the list never comes", async () => {
    // A firewall that drops everything looks like this: only our own time limit ends the request.
    fake.models = () => Promise.reject(new DOMException("x", "TimeoutError"));
    expect(await check()).toEqual({
      models: [],
      problem: "endpoint_unreachable",
      contextTokens: null,
    });
    expect(fake.sent).toEqual([]);
  });

  test("keeps a silly list of models short", async () => {
    const data = Array.from({ length: 5000 }, (_, i) => ({
      id: i % 2 ? `m${i}` : "x".repeat(900),
    }));
    fake.models = () => Response.json({ data: [...data, { id: "a\u0000b" }, { id: 5 }] });
    const { models } = await check(null);
    expect(models.length).toBeLessThanOrEqual(500);
    expect(models.every((name) => name.length <= 200)).toBe(true);
  });
});

describe("answers around the JSON", () => {
  const good = { text: "hi", note: null, list: [1] };
  const json = JSON.stringify(good);
  test.each([
    ["plain", json],
    ["in a code fence", `\`\`\`json\n${json}\n\`\`\``],
    ["after thinking", `<think>Maybe {"text": 1}?</think>\n${json}`],
    ["with words around it", `Here you go:\n${json}\nHave fun!`],
    ["with more than we asked for", JSON.stringify({ ...good, mood: "happy" })],
    ["with less, where nothing is an answer", '{"text":"hi","list":[1]}'],
  ])("%s", (_, text) => {
    expect(JSON.parse(jsonIn(text, schema))).toEqual(good);
  });

  test("a missing list is an empty one, a missing text stays missing", () => {
    expect(JSON.parse(jsonIn("{}", schema))).toEqual({ note: null, list: [] });
  });

  test("a list that is missing further inside stays missing, because empty means something there", () => {
    const item = {
      type: "object",
      properties: { bar: { type: "integer" }, beats: { type: "array" } },
    };
    const bars = { type: "object", properties: { bars: { type: "array", items: item } } };
    expect(JSON.parse(jsonIn('{"bars":[{"bar":2}]}', bars))).toEqual({ bars: [{ bar: 2 }] });
  });

  test("what is no JSON stays as it is", () => {
    for (const text of ["", "I cannot do that.", '{"text":"hi', "}{"])
      expect(jsonIn(text, schema)).toBe(text);
  });
});

test("everything goes into one question, because servers drop older messages silently", () => {
  const { system, user } = chatRequest(
    {
      model: "gpt-6.2-sol",
      effort: "medium",
      maxOutputTokens: 100,
      format: { name: "x", schema },
      messages: [
        { role: "developer", content: "RULES" },
        { role: "user", content: "<song>\nG\n</song>" },
        { role: "developer", content: "SCOPE" },
        { role: "user", content: "easier" },
        { role: "assistant", content: "done" },
        { role: "user", content: "even easier" },
      ],
    },
    { text: "BAD", feedback: "FIX" },
  );
  expect(system).toStartWith("RULES");
  expect(system).toContain('"required":["text","note","list"]');
  const order = ["<song>", "SCOPE", "easier", "done", "even easier", "BAD", "FIX"];
  const places = order.map((part) => user.indexOf(part));
  expect(places).toEqual(places.toSorted((a, b) => a - b));
  expect(places).not.toContain(-1);
});
