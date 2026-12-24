import { expect, test } from "bun:test";
import { formatCost, formatUsd, parseCap } from "../src/lib/money.ts";

test("totals are written in dollars, tiny ones without pretending they are nothing", () => {
  expect(formatUsd(0)).toBe("$0.00");
  expect(formatUsd(0.004)).toBe("less than $0.01");
  expect(formatUsd(1234.5)).toBe("$1,234.50");
});

test("the cost of one answer is written in cents", () => {
  expect(formatCost(0)).toBe("free");
  expect(formatCost(0.0031)).toBe("less than 1 cent");
  expect(formatCost(0.0124)).toBe("1 cent");
  expect(formatCost(0.4)).toBe("40 cents");
  expect(formatCost(0.996)).toBe("$1.00");
  expect(formatCost(1.25)).toBe("$1.25");
});

test("reads a monthly limit the way people type it", () => {
  expect(parseCap("5")).toEqual({ ok: true, capUsd: 5 });
  expect(parseCap(" $7,50 ")).toEqual({ ok: true, capUsd: 7.5 });
  expect(parseCap("")).toEqual({ ok: true, capUsd: null });
  for (const bad of ["0", "0.2", "1001", "five", "-3", "1,000.5"])
    expect(parseCap(bad).ok).toBe(false);
});
