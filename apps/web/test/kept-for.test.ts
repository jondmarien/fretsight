import { expect, test } from "bun:test";
import { keptFor } from "../src/lib/format.ts";

test.each([
  [undefined, "a limited time"],
  [1, "one hour"],
  [12, "12 hours"],
  [24, "one day"],
  [168, "7 days"],
])("%p hours are read as %p", (hours, text) => {
  expect(keptFor(hours)).toBe(text);
});
