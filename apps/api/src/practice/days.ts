export const DAY_MS = 86_400_000;

/** `day` moved by whole days. */
export const dayAfter = (day: string, days: number): string =>
  new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);

/** From `from` to `to`. Negative when `to` is earlier. Days without a time are in UTC, so each has 24 hours. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
