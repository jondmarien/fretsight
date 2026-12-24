import { useEffect, useMemo, useRef } from "react";
import { spanOf } from "../../lib/coach/proposal.ts";
import type { BarRange } from "../../lib/player/loop.ts";
import type { Player, Source } from "../../lib/player/player.ts";
import { tabSounds } from "../../lib/player/tab-sound.ts";
import { useStore } from "../../lib/use-store.ts";
import { useWorkspace } from "../workspace/context.ts";
import type { Preview } from "./use-coach.ts";

interface Setup {
  loop: BarRange | null;
  source: Source | null;
}

const setupOf = (player: Player): Setup => {
  const { loop, source, switchingTo } = player.state.get();
  return { loop, source: switchingTo ?? source };
};

/**
 * Plays the changed bars over and over: the tab with a simple guitar sound, on top of the recording
 * without its guitar when there is one. Puts everything back when the preview ends.
 */
export function usePreviewSound({ change }: Preview) {
  const { player, shown } = useWorkspace();
  const sounding = useStore(player.state, (s) => s.tabSound && (s.playing || s.counting !== null));
  const sounds = useMemo(() => tabSounds(shown, change.arrangement), [shown, change.arrangement]);
  const span = spanOf(change.bars);
  /** What was set before we changed it, and what we made of it. */
  const setup = useRef<{ before: Setup; ours: Setup } | null>(null);

  // Switching between before and after while it plays changes the notes and nothing else.
  useEffect(() => {
    if (player.state.get().tabSound) player.setTabSound(sounds);
  }, [player, sounds]);

  useEffect(
    () => () => {
      const changed = setup.current;
      setup.current = null;
      if (player.destroyed || !changed) return;
      player.setTabSound(null);
      const now = setupOf(player);
      // Whatever was chosen by hand in the meantime stays.
      if (now.loop === changed.ours.loop) player.setLoop(changed.before.loop);
      if (now.source === changed.ours.source && changed.before.source)
        void player.setSource(changed.before.source);
    },
    [player],
  );

  const toggle = (): void => {
    if (sounding) {
      player.pause();
      return;
    }
    const start = span && player.timeline.bars[span.startBar];
    if (!span || !start) return;
    const before = setup.current?.before ?? setupOf(player);
    player.setTabSound(sounds);
    if (player.sources.includes("guitarless")) void player.setSource("guitarless");
    player.setLoop(span);
    player.seek(start.startMs);
    setup.current = { before, ours: setupOf(player) };
    void player.play();
  };

  return { sounding, toggle, possible: span !== null && player.sources.length > 0 };
}
