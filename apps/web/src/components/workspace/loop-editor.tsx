import { type BarRange, clampRange } from "../../lib/player/loop.ts";
import { useStore } from "../../lib/use-store.ts";
import { CloseIcon } from "../ui/icons.tsx";
import { Stepper } from "../ui/stepper.tsx";
import { useWorkspace } from "./context.ts";

/** Which bars repeat. People count bars from 1; we store them from 0 with an open end. */
export function LoopEditor() {
  const { player, song } = useWorkspace();
  const loop = useStore(player.state, (state) => state.loop);
  if (!loop) return null;
  const set = (range: BarRange): void => player.setLoop(clampRange(range, song.bars.length));
  const section = song.sections.find(
    (s) => s.startBar === loop.startBar && s.endBar === loop.endBar,
  );

  return (
    <div className="loop-editor" role="group" aria-label="Loop" data-testid="loop-editor">
      <label className="flex items-center gap-2">
        <span className="font-semibold">Loop</span>
        <select
          className="input w-auto"
          value={section?.id ?? ""}
          onChange={(event) => {
            const picked = song.sections.find((s) => s.id === event.target.value);
            if (picked) set(picked);
          }}
          data-testid="loop-section-select"
        >
          {section ? null : <option value="">Own range</option>}
          {song.sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <Stepper
        label="Bars"
        name="First bar"
        value={loop.startBar + 1}
        min={1}
        max={loop.endBar}
        onChange={(bar) => set({ startBar: bar - 1, endBar: loop.endBar })}
        testId="loop-from"
      />
      <Stepper
        label="to"
        name="Last bar"
        value={loop.endBar}
        min={loop.startBar + 1}
        max={song.bars.length}
        onChange={(bar) => set({ startBar: loop.startBar, endBar: bar })}
        testId="loop-to"
      />
      <button
        type="button"
        className="btn btn-quiet btn-square loop-stop"
        aria-label="Stop looping"
        onClick={() => player.setLoop(null)}
      >
        <CloseIcon />
      </button>
    </div>
  );
}
