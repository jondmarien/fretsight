import type { Streak } from "@fretsight/schema";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { practiceLogQuery } from "../../lib/api/queries.ts";
import { dayOf } from "../../lib/practice/days.ts";
import { isStreakHidden, markedWeek, streakNews } from "../../lib/practice/streak.ts";
import { useStore } from "../../lib/use-store.ts";
import { CloseIcon } from "../ui/icons.tsx";
import { useWorkspace } from "../workspace/context.ts";
import { ShareStreakDialog } from "./share-streak-dialog.tsx";

/** Says once that today counts, and only while the music is not playing. */
export function StreakNotice() {
  const { player } = useWorkspace();
  const active = useStore(player.state, (state) => state.playing || state.counting !== null);
  const [hidden] = useState(isStreakHidden);
  const today = dayOf(new Date());
  const { data: log } = useQuery({ ...practiceLogQuery(today), enabled: !hidden });
  /** The streak as it was when this day was first seen here. */
  const [first, setFirst] = useState<{ today: string; streak: Streak } | null>(null);
  const [closedOn, setClosedOn] = useState("");
  const [sharing, setSharing] = useState(false);
  const wasSeen = useRef(false);

  useEffect(() => {
    if (log && first?.today !== today) setFirst({ today, streak: log.streak });
  }, [log, first, today]);

  const news = log && first?.today === today ? streakNews(first.streak, log.streak) : null;
  const isOpen = news !== null && closedOn !== today;
  useEffect(() => {
    if (!isOpen) wasSeen.current = false;
    else if (!active) wasSeen.current = true;
    else if (wasSeen.current) setClosedOn(today);
  }, [isOpen, active, today]);

  if (!log || !isOpen || active) return null;
  const { days, since } = log.streak;
  return (
    <div className="notice resume-notice" role="status" data-testid="streak-notice">
      <p className="min-w-0 flex-1">{news.text}</p>
      {news.special ? (
        <button
          type="button"
          className="btn"
          onClick={() => setSharing(true)}
          data-testid="share-streak"
        >
          Share
        </button>
      ) : null}
      <button
        type="button"
        className="btn btn-quiet btn-square"
        aria-label="Close"
        onClick={() => setClosedOn(today)}
      >
        <CloseIcon />
      </button>
      {sharing && since ? (
        <ShareStreakDialog
          days={days}
          since={since}
          week={markedWeek(log, today)}
          onClose={() => setSharing(false)}
        />
      ) : null}
    </div>
  );
}
