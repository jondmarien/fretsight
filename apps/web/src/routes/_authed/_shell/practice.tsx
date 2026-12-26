import { PRACTICE_LOG_DAYS } from "@fretsight/schema";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PracticeChart } from "../../../components/practice/practice-chart.tsx";
import { StreakPanel } from "../../../components/practice/streak-panel.tsx";
import { ErrorScreen } from "../../../components/ui/screens.tsx";
import { practiceLogQuery } from "../../../lib/api/queries.ts";
import { formatPractice } from "../../../lib/format.ts";
import { dayOf, lastDays } from "../../../lib/practice/days.ts";
import { useTitle } from "../../../lib/use-title.ts";

export const Route = createFileRoute("/_authed/_shell/practice")({ component: PracticePage });

function PracticePage() {
  useTitle("Your practice");
  const today = dayOf(new Date());
  const { data: log, error, refetch } = useQuery(practiceLogQuery(today));
  if (!log && error) return <ErrorScreen error={error} reset={() => void refetch()} />;
  const total = log?.days.reduce((sum, { ms }) => sum + ms, 0) ?? 0;

  return (
    <main className="mx-auto grid w-full max-w-3xl content-start gap-8 px-4 pt-6 pb-16 sm:px-6 sm:pt-10">
      <h1 className="text-3xl">Your practice</h1>
      {!log ? (
        <div className="skeleton h-64" role="status" aria-label="Loading your practice" />
      ) : total === 0 ? (
        <p className="max-w-[58ch] text-lg text-soft" data-testid="practice-empty">
          Nothing here yet. Time counts while a song plays. <Link to="/">Pick a song</Link> and play
          along.
        </p>
      ) : (
        <>
          <StreakPanel log={log} today={today} />
          <section className="grid gap-4" aria-label="Days">
            <p className="text-xl font-semibold" data-testid="practice-total">
              {formatPractice(total)} in the last {PRACTICE_LOG_DAYS} days
            </p>
            <PracticeChart days={lastDays(today, PRACTICE_LOG_DAYS)} log={log.days} />
          </section>
          <section className="grid gap-3" aria-labelledby="practised-songs">
            <h2 id="practised-songs" className="text-xl font-bold">
              Songs
            </h2>
            <ul className="practice-songs">
              {log.songs.map(({ songId, title, ms }) => (
                <li key={songId ?? "deleted"} data-testid="practice-song">
                  {songId ? (
                    <Link to="/songs/$songId" params={{ songId }} className="link">
                      {title}
                    </Link>
                  ) : (
                    <span>Deleted songs</span>
                  )}
                  <span className="text-soft">{formatPractice(ms)}</span>
                </li>
              ))}
            </ul>
          </section>
          <p className="max-w-[58ch] text-sm text-soft">
            Time counts while a song plays, for as long as you hear it.
          </p>
        </>
      )}
    </main>
  );
}
