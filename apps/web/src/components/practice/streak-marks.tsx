import { dayName } from "../../lib/practice/days.ts";
import { PICK_PATH } from "../../lib/practice/streak-card.ts";
import type { Mark, MarkedDay } from "../../lib/practice/streak.ts";

const WORDS: Record<Mark, string> = {
  played: "played",
  rest: "rest day",
  none: "not played",
  open: "not played yet",
};
const weekday = new Intl.DateTimeFormat("en", { weekday: "narrow" });

/** One plectrum for each of the last days. */
export function StreakMarks({ week }: { week: readonly MarkedDay[] }) {
  return (
    <ol className="streak-marks" aria-label="The last 7 days" data-testid="streak-marks">
      {week.map(({ day, mark }) => (
        <li key={day} data-mark={mark} title={`${dayName(day)}: ${WORDS[mark]}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {mark === "none" ? <path d="M8 12h8" /> : <path d={PICK_PATH} />}
          </svg>
          <span aria-hidden="true">{weekday.format(new Date(`${day}T12:00:00`))}</span>
          <span className="sr-only">{`${dayName(day)}: ${WORDS[mark]}`}</span>
        </li>
      ))}
    </ol>
  );
}
