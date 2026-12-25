import type { PracticeLog } from "@fretsight/schema";
import { useState } from "react";
import { formatPractice } from "../../lib/format.ts";
import { dayName, topMinutes } from "../../lib/practice/days.ts";

interface PracticeChartProps {
  /** Every day to show, oldest first. */
  days: readonly string[];
  log: PracticeLog["days"];
}

/** One column for each day. The same numbers are in a table below, for whoever cannot use this. */
export function PracticeChart({ days, log }: PracticeChartProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const played = new Map(log.map(({ day, ms }) => [day, ms]));
  const top = topMinutes(Math.max(...log.map(({ ms }) => ms), 0));
  const say = (day: string): string => {
    const ms = played.get(day);
    return `${dayName(day)}: ${ms === undefined ? "no practice" : formatPractice(ms)}`;
  };
  const practised = days.filter((day) => played.has(day));

  return (
    <figure className="practice-chart">
      <figcaption data-testid="practice-day">
        {picked ? say(picked) : `${practised.length} of the last ${days.length} days`}
      </figcaption>
      <div className="practice-plot" aria-hidden="true" onPointerLeave={() => setPicked(null)}>
        <span className="practice-top">{top < 60 ? `${top} min` : `${top / 60} h`}</span>
        <div className="practice-days">
          {days.map((day) => {
            const minutes = (played.get(day) ?? 0) / 60_000;
            return (
              <div
                key={day}
                className="practice-column"
                data-picked={day === picked || undefined}
                data-testid="practice-column"
                onPointerEnter={() => setPicked(day)}
                onPointerDown={() => setPicked(day)}
              >
                {minutes > 0 ? <span style={{ height: `${(minutes / top) * 100}%` }} /> : null}
              </div>
            );
          })}
        </div>
        <div className="practice-ends">
          <span>{dayName(days[0] ?? "")}</span>
          <span>Today</span>
        </div>
      </div>
      <details>
        <summary>Show as a table</summary>
        <table className="practice-table" data-testid="practice-table">
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Played</th>
            </tr>
          </thead>
          <tbody>
            {practised.toReversed().map((day) => (
              <tr key={day}>
                <th scope="row">{dayName(day)}</th>
                <td>{formatPractice(played.get(day) ?? 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
