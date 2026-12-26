import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { practiceLogQuery } from "../../lib/api/queries.ts";
import { formatPractice } from "../../lib/format.ts";
import { dayOf, lastDays } from "../../lib/practice/days.ts";
import { isStreakHidden } from "../../lib/practice/streak.ts";

/** Above the songs, once there is something to look back at. */
export function PracticeLink() {
  const today = dayOf(new Date());
  const { data } = useQuery(practiceLogQuery(today));
  if (!data || data.days.length === 0) return null;
  const week = new Set(lastDays(today, 7));
  const ms = data.days.reduce((sum, entry) => sum + (week.has(entry.day) ? entry.ms : 0), 0);
  const { days } = data.streak;
  return (
    <p className="mb-4 text-soft" data-testid="practice-link">
      {days > 0 && !isStreakHidden() ? (
        <strong className="font-semibold text-ink">{days}-day streak. </strong>
      ) : null}
      {ms > 0 ? `You played ${formatPractice(ms)} in the last 7 days. ` : ""}
      <Link to="/practice" className="link">
        See your practice
      </Link>
    </p>
  );
}
