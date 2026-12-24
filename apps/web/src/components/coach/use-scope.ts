import { useState } from "react";
import { type CoachScope, scopeChoices, WHOLE_SONG } from "../../lib/coach/scope.ts";
import type { BarRange } from "../../lib/player/loop.ts";
import { barIndexAt } from "../../lib/player/timeline.ts";
import { useNow } from "../../lib/player/use-player.ts";
import { useStore } from "../../lib/use-store.ts";
import { useWorkspace } from "../workspace/context.ts";

/** Which bars a question is about: what was selected or looped, until something else is chosen. */
export function useScope(picked: BarRange | null) {
  const { player, song, timeline } = useWorkspace();
  const loop = useStore(player.state, (state) => state.loop);
  const currentBar = useNow(player, (ms) => barIndexAt(timeline.bars, ms));
  const [choice, setChoice] = useState<{ id: string; instead: string } | null>(null);

  const choices = scopeChoices({ sections: song.sections, picked, loop, currentBar });
  const suggested = choices[0] ?? WHOLE_SONG;
  // A choice made by hand holds until the player selects or loops something else.
  const suggestion = JSON.stringify(suggested);
  const chosen =
    choice?.instead === suggestion ? choices.find((c) => c.id === choice.id) : undefined;

  return {
    choices,
    scope: chosen ?? suggested,
    choose: ({ id }: CoachScope): void => setChoice({ id, instead: suggestion }),
  };
}
