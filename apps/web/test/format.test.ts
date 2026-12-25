import { expect, test } from "bun:test";
import { formatBytes, keptFor } from "../src/lib/format.ts";

test.each([
  [undefined, "a limited time"],
  [1, "one hour"],
  [12, "12 hours"],
  [24, "one day"],
  [168, "7 days"],
])("%p hours are read as %p", (hours, text) => {
  expect(keptFor(hours)).toBe(text);
});

test.each([
  [500, "1 KB"],
  [5 * 1024 ** 2, "5.0 MB"],
  [999 * 1024 ** 2, "999 MB"],
  [1000 * 1024 ** 2, "1.0 GB"],
  [12.34 * 1024 ** 3, "12.3 GB"],
])("%p bytes are read as %p", (bytes, text) => {
  expect(formatBytes(bytes)).toBe(text);
});
