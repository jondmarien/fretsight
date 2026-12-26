import type { PracticeLog, SavedLoop } from "@fretsight/schema";
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "../api/client.ts";
import { practiceLogQuery, practiceQuery } from "../api/queries.ts";
import type { Player } from "../player/player.ts";
import { dayOf } from "./days.ts";
import { PracticeSession } from "./session.ts";

const NO_LOOPS: readonly SavedLoop[] = [];

/** Asks for the streak again while today does not count yet. After that it stays as it is. */
function refreshStreak(client: QueryClient): void {
  const { queryKey } = practiceLogQuery(dayOf(new Date()));
  if (!client.getQueryData<PracticeLog>(queryKey)?.streak.playedToday)
    void client.invalidateQueries({ queryKey });
}

/** One visit to a song. The component that uses it must be made again for another song. */
export function usePracticeSession(songId: string): PracticeSession {
  const client = useQueryClient();
  const [session] = useState(
    () =>
      new PracticeSession({
        send: async (report, leaving) => {
          await api.reportPractice(songId, report, leaving);
          if (report.played) refreshStreak(client);
        },
        now: () => performance.now(),
        today: () => dayOf(new Date()),
      }),
  );
  useEffect(() => {
    // On a phone this is the last thing a page hears before it is gone.
    const onHide = (): void => {
      if (document.visibilityState === "hidden") session.report(true);
    };
    const onLeave = (): void => session.report(true);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onLeave);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onLeave);
    };
  }, [session]);
  return session;
}

/** Goes back to where somebody stopped, once, and gives the loops they saved. */
export function useSavedPractice(
  songId: string,
  session: PracticeSession,
  player: Player | null,
  barCount: number,
): readonly SavedLoop[] {
  const { data } = useQuery(practiceQuery(songId));
  const resumed = useRef(false);
  useEffect(() => {
    // Without audio there is nothing to go back to yet. Adding the file again brings a new player.
    if (!data || !player || resumed.current || player.sources.length === 0) return;
    resumed.current = true;
    session.resume(data.place);
  }, [data, player, session]);
  return data?.loops.filter((loop) => loop.endBar <= barCount) ?? NO_LOOPS;
}
