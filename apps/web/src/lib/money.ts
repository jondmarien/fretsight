import { AstraSettingsSchema } from "@fretsight/schema";

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** For totals and limits. OpenAI bills in US dollars, wherever you are. */
export function formatUsd(usd: number): string {
  return usd > 0 && usd < 0.01 ? "less than $0.01" : dollars.format(usd);
}

/** What one answer cost, in the unit it really has. */
export function formatCost(usd: number): string {
  if (usd <= 0) return "free";
  if (usd >= 0.995) return dollars.format(usd);
  const cents = Math.round(usd * 100);
  if (cents < 1) return "less than 1 cent";
  return cents === 1 ? "1 cent" : `${cents} cents`;
}

export type CapInput = { ok: true; capUsd: number | null } | { ok: false; message: string };

/** Reads what someone typed as a monthly limit. Empty = no limit. Accepts a decimal comma. */
export function parseCap(text: string): CapInput {
  const cleaned = text.replace(/[$\s]/g, "").replace(",", ".");
  if (cleaned === "") return { ok: true, capUsd: null };
  if (!/^\d+(\.\d*)?$/.test(cleaned))
    return { ok: false, message: "Write an amount in dollars, like 5 or 7.50." };
  const capUsd = Math.round(Number(cleaned) * 100) / 100;
  if (!AstraSettingsSchema.safeParse({ capUsd }).success)
    return { ok: false, message: "Choose between $0.50 and $1,000, or leave it empty." };
  return { ok: true, capUsd };
}
