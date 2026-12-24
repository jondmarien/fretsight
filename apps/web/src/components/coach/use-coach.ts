import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api/client.ts";
import { astraQuery, songKey } from "../../lib/api/queries.ts";
import {
  changedText,
  isOutdated,
  type ProposedChange,
  proposeChange,
} from "../../lib/coach/proposal.ts";
import { barsText } from "../../lib/coach/scope.ts";
import { CoachSession, type CoachTurn } from "../../lib/coach/session.ts";
import type { EditQueue } from "../../lib/edit/edit-queue.ts";
import { useStore } from "../../lib/use-store.ts";

/** One conversation for as long as the song is open, whether or not the panel is. */
export function useCoachSession(songId: string, queue: EditQueue): CoachSession {
  const client = useQueryClient();
  const [session] = useState(
    () =>
      new CoachSession({
        ask: async (request, signal) => {
          try {
            return await api.askCoach(songId, request, signal);
          } finally {
            // Every question changes what was spent, and a refused one may name a new problem.
            void client.invalidateQueries({ queryKey: astraQuery.queryKey });
          }
        },
        savedSong: async () => {
          if (!(await queue.settled())) return null;
          const { song, revision } = queue.state.get();
          return { song, revision };
        },
        refresh: () => client.invalidateQueries({ queryKey: songKey(songId) }),
      }),
  );
  useEffect(() => () => session.stop(), [session]);
  return session;
}

export type PreviewSide = "before" | "after";

/** A proposal laid over the song. Nothing is saved until it is accepted. */
export interface Preview {
  turnId: number;
  side: PreviewSide;
  change: ProposedChange;
  /** Where it changes something, in words. Empty for names and other things off the page. */
  where: string;
  summary: string;
  show: (side: PreviewSide) => void;
  accept: () => void;
  discard: () => void;
}

export interface CoachView {
  session: CoachSession;
  preview: Preview | null;
  /** Null when the proposal no longer fits the song. */
  changeOf: (turn: CoachTurn) => ProposedChange | null;
  open: (turn: CoachTurn) => void;
}

export function useCoach(
  songId: string,
  queue: EditQueue,
  onOpen: (change: ProposedChange) => void,
): CoachView {
  const session = useCoachSession(songId, queue);
  const song = useStore(queue.state, (state) => state.song);
  const turns = useStore(session.state, (state) => state.turns);
  const [shown, setShown] = useState<{ turnId: number; side: PreviewSide } | null>(null);

  const changeOf = useCallback(
    (turn: CoachTurn): ProposedChange | null => {
      const proposal = turn.reply?.proposal;
      if (!proposal || !turn.asked || proposal.revision !== turn.asked.revision) return null;
      if (isOutdated(turn.asked.song, song, proposal.edits)) return null;
      return proposeChange(song, proposal.edits, turn.question.arrangement);
    },
    [song],
  );

  const turn = shown && turns.find((t) => t.id === shown.turnId && t.decision === null);
  const change = useMemo(() => (turn ? changeOf(turn) : null), [turn, changeOf]);
  const isGone = shown !== null && change === null;
  // For example because a new tuning was worked out meanwhile. The panel says so.
  useEffect(() => {
    if (isGone) setShown(null);
  }, [isGone]);

  const preview = useMemo<Preview | null>(() => {
    if (!shown || !turn || !change) return null;
    const { edits = [], summary = "" } = turn.reply?.proposal ?? {};
    return {
      ...shown,
      change,
      summary,
      where: changedText(change.bars, barsText),
      show: (side) => setShown({ turnId: shown.turnId, side }),
      accept: () => {
        setShown(null);
        if (queue.submit(edits)) session.decide(shown.turnId, "accepted");
      },
      discard: () => {
        setShown(null);
        session.decide(shown.turnId, "discarded");
      },
    };
  }, [shown, turn, change, queue, session]);

  const open = (next: CoachTurn): void => {
    const nextChange = changeOf(next);
    if (!nextChange) return;
    session.decide(next.id, null);
    setShown({ turnId: next.id, side: "after" });
    onOpen(nextChange);
  };

  return { session, preview, changeOf, open };
}
