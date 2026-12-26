import { useState } from "react";
import { type BarRange, clampRange } from "../../lib/player/loop.ts";
import { useStore } from "../../lib/use-store.ts";
import { SaveLoopDialog } from "../practice/save-loop-dialog.tsx";
import { TrainerDialog } from "../practice/trainer-dialog.tsx";
import { TrainerStatus } from "../practice/trainer-status.tsx";
import { CloseIcon, SaveIcon, SpeedIcon } from "../ui/icons.tsx";
import { Stepper } from "../ui/stepper.tsx";
import { useWorkspace } from "./context.ts";

/** Which bars repeat. People count bars from 1; we store them from 0 with an open end. */
export function LoopEditor() {
  const { player, song, savedLoops, detail } = useWorkspace();
  const loop = useStore(player.state, (state) => state.loop);
  const [dialog, setDialog] = useState<"save" | "trainer" | null>(null);
  const isTraining = useStore(player.state, (state) => state.trainer !== null);
  if (!loop) return null;
  // Both hands are on the guitar now, and on a phone the tab needs the room.
  if (isTraining) return <TrainerStatus />;
  const set = (range: BarRange): void => player.setLoop(clampRange(range, song.bars.length));
  const isThis = ({ startBar, endBar }: BarRange): boolean =>
    startBar === loop.startBar && endBar === loop.endBar;
  // A saved loop comes first, or one with the bars of a section could not be renamed.
  const saved = savedLoops.find(isThis) ?? null;
  const part = saved ?? song.sections.find(isThis);
  const closeDialog = (): void => setDialog(null);

  return (
    <div className="loop-editor" role="group" aria-label="Loop" data-testid="loop-editor">
      <label className="flex items-center gap-2">
        <span className="font-semibold">Loop</span>
        <select
          className="input w-auto"
          value={part?.id ?? ""}
          onChange={(event) => {
            const picked = [...savedLoops, ...song.sections].find(
              ({ id }) => id === event.target.value,
            );
            if (picked) set(picked);
          }}
          data-testid="loop-section-select"
        >
          {part ? null : <option value="">Own range</option>}
          <Choices label="Sections" parts={song.sections} />
          <Choices label="Your loops" parts={savedLoops} />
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
        className="btn loop-action"
        title={saved ? "Edit loop" : "Save loop"}
        onClick={() => setDialog("save")}
        data-testid="save-loop"
      >
        <SaveIcon />
        <span>{saved ? "Edit loop" : "Save loop"}</span>
      </button>
      <button
        type="button"
        className="btn loop-action"
        title="Speed trainer"
        disabled={player.sources.length === 0}
        onClick={() => setDialog("trainer")}
        data-testid="speed-trainer"
      >
        <SpeedIcon />
        <span>Speed trainer</span>
      </button>
      <button
        type="button"
        className="btn btn-quiet btn-square loop-stop"
        aria-label="Stop looping"
        onClick={() => player.setLoop(null)}
      >
        <CloseIcon />
      </button>
      {dialog === "save" ? (
        <SaveLoopDialog songId={detail.id} range={loop} saved={saved} onClose={closeDialog} />
      ) : null}
      {dialog === "trainer" ? <TrainerDialog loop={loop} onClose={closeDialog} /> : null}
    </div>
  );
}

function Choices({
  label,
  parts,
}: {
  label: string;
  parts: readonly { id: string; name: string }[];
}) {
  if (parts.length === 0) return null;
  return (
    <optgroup label={label}>
      {parts.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </optgroup>
  );
}
