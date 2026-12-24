import { expect, test } from "bun:test";
import { resolveRange } from "../src/media/range.ts";

const full = { type: "full" } as const;
const none = { type: "unsatisfiable" } as const;
const part = (start: number, end: number) => ({ type: "partial", start, end }) as const;

test.each([
  [undefined, full],
  ["", full],
  ["bytes=0-", part(0, 9)],
  ["bytes=0-0", part(0, 0)],
  ["bytes=2-4", part(2, 4)],
  ["bytes=9-", part(9, 9)],
  ["bytes=5-999", part(5, 9)],
  [`bytes=5-${"9".repeat(400)}`, part(5, 9)],
  ["bytes=-3", part(7, 9)],
  ["bytes=-999", part(0, 9)],
  ["bytes=-0", none],
  ["bytes=10-", none],
  ["bytes=10-20", none],
  [`bytes=${"9".repeat(400)}-`, none],
  ["bytes=4-2", full],
  ["bytes=-", full],
  ["bytes=a-b", full],
  ["bytes=0-1,3-4", full],
  ["bytes=0-,0-,0-,0-", full],
  ["items=0-1", full],
  ["bytes=0x1-5", full],
  ["bytes=1.5-3", full],
  ["bytes=--3", full],
])("%p of 10 bytes", (header, expected) => {
  expect(resolveRange(header, 10)).toEqual(expected);
});

test("an empty file has no satisfiable range", () => {
  expect(resolveRange("bytes=0-", 0)).toEqual(none);
  expect(resolveRange("bytes=-1", 0)).toEqual(none);
});
