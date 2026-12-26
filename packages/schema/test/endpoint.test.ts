import { expect, test } from "bun:test";
import { EndpointUrlSchema, endpointUrl } from "../src/endpoint.ts";

test.each([
  ["http://localhost:11434/v1", "http://localhost:11434/v1"],
  [" http://192.168.1.20:1234/v1/ ", "http://192.168.1.20:1234/v1"],
  ["http://host.docker.internal:11434/v1//", "http://host.docker.internal:11434/v1"],
  ["http://[::1]:9931/v1", "http://[::1]:9931/v1"],
  ["http://169.254.1.1/v1", "http://169.254.1.1/v1"],
  ["HTTPS://AI.Example.com/API/v1", "https://ai.example.com/API/v1"],
  ["http://gaming-pc", "http://gaming-pc"],
])("%s is an address for an own AI", (text, url) => {
  expect(endpointUrl(text)).toBe(url);
  expect(EndpointUrlSchema.parse(text)).toBe(url);
});

test.each([
  "localhost:11434/v1",
  "ollama",
  "",
  "ftp://localhost/v1",
  "file:///etc/passwd",
  "javascript:alert(1)",
  "http://name:secret@localhost/v1",
  "http://localhost/v1?key=secret",
  "http://localhost/v1#x",
  "http://localhost/v1?",
  "http://localhost/v1#",
])("%p is not", (text) => {
  expect(endpointUrl(text)).toBeNull();
  expect(EndpointUrlSchema.safeParse(text).success).toBe(false);
});
