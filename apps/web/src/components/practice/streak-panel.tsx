import {
  COMEBACK_DAYS,
  COMEBACK_MIN_DAYS,
  COMEBACK_WITHIN_DAYS,
  MAX_REST_DAYS,
  type PracticeLog,
  REST_DAY_EVERY,
} from "@fretsight/schema";
import { useState } from "react";
import {
  daysText,
  hideStreak,
  isStreakHidden,
  markedWeek,
  streakLine,
} from "../../lib/practice/streak.ts";
import { ShareIcon } from "../ui/icons.tsx";
import { ShareStreakDialog } from "./share-streak-dialog.tsx";
import { StreakMarks } from "./streak-marks.tsx";

/** How many days somebody has kept going, and what today means for it. */
export function StreakPanel({ log, today }: { log: PracticeLog; today: string }) {
  const [hidden, setHidden] = useState(isStreakHidden);
  const [sharing, setSharing] = useState(false);
  const show = (visible: boolean): void => {
    hideStreak(!visible);
    setHidden(!visible);
  };
  if (hidden)
    return (
      <p>
        <button type="button" className="link" onClick={() => show(true)} data-testid="show-streak">
          Show my streak
        </button>
      </p>
    );

  const { streak } = log;
  return (
    <section className="grid gap-5" aria-labelledby="streak" data-testid="streak">
      <div className="streak-head">
        <h2 id="streak" className="streak-count" data-testid="streak-days">
          {streak.days > 0 ? (
            <>
              <strong>{streak.days}</strong> day streak
            </>
          ) : (
            "Your streak"
          )}
        </h2>
        <StreakMarks week={markedWeek(log, today)} />
      </div>
      <p className="max-w-[58ch]" data-testid="streak-line">
        {streakLine(streak)}
      </p>
      <div className="flex flex-wrap gap-3">
        {streak.days > 0 ? (
          <button
            type="button"
            className="btn"
            onClick={() => setSharing(true)}
            data-testid="share-streak"
          >
            <ShareIcon />
            Share
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() => show(false)}
          data-testid="hide-streak"
        >
          Hide streak
        </button>
      </div>
      {streak.total > 0 ? (
        <p className="text-soft" data-testid="streak-totals">
          Best: {daysText(streak.best)}. {daysText(streak.total)} played in all.
        </p>
      ) : null}
      <details className="streak-rules">
        <summary>How it works</summary>
        <ul>
          <li>A day counts once a song has played for a minute.</li>
          <li>
            You have {MAX_REST_DAYS} rest days. They are used by themselves and keep your streak
            without adding to it. One comes back after every {REST_DAY_EVERY} days you play.
          </li>
          <li>
            If a streak of {COMEBACK_MIN_DAYS} days or more ends, play on {COMEBACK_DAYS} days in a
            row to get it back. This works until you have missed more than {COMEBACK_WITHIN_DAYS}{" "}
            days.
          </li>
        </ul>
      </details>
      {sharing && streak.since ? (
        <ShareStreakDialog
          days={streak.days}
          since={streak.since}
          week={markedWeek(log, today)}
          onClose={() => setSharing(false)}
        />
      ) : null}
    </section>
  );
}
