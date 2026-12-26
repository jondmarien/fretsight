/** The calendar day here, such as `2026-12-25`. */
export function dayOf(date: Date): string {
  const two = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** The last `count` days, oldest first. Noon is never skipped when the clocks change. */
export function lastDays(today: string, count: number): string[] {
  const [year = 0, month = 1, day = 1] = today.split("-").map(Number);
  return Array.from({ length: count }, (_, i) =>
    dayOf(new Date(year, month - 1, day - (count - 1 - i), 12)),
  );
}

const names = new Intl.DateTimeFormat("en", { weekday: "short", day: "numeric", month: "short" });
/** `Fri, Dec 25` */
export const dayName = (day: string): string => names.format(new Date(`${day}T12:00:00`));

/** A round number of minutes at or above the longest day, so that the chart has a clear top. */
export function topMinutes(longestMs: number): number {
  const minutes = longestMs / 60_000;
  return (
    [5, 10, 15, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720].find((n) => n >= minutes) ?? 1440
  );
}
