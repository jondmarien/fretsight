import type { ReactNode } from "react";
import { rangeAround } from "../../lib/player/loop.ts";
import { MAX_RATE, MIN_RATE, type Player, type Source } from "../../lib/player/player.ts";
import { barIndexAt } from "../../lib/player/timeline.ts";
import { useStore } from "../../lib/use-store.ts";
import {
  BarBackIcon,
  BarForwardIcon,
  CountInIcon,
  LoopIcon,
  MetronomeIcon,
  MinusIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
} from "../ui/icons.tsx";
import { useWorkspace } from "./context.ts";
import { LoopEditor } from "./loop-editor.tsx";
import { Scrubber } from "./scrubber.tsx";
import { VolumeControl } from "./volume.tsx";

export const SOURCE_NAMES: Record<Source, string> = {
  original: "Original",
  instrumental: "Instrumental",
  guitarless: "Guitar removed",
  guitar: "Guitar only",
  youtube: "YouTube",
};

/** Loops the section being played, or switches the loop off. */
export function toggleLoop({
  player,
  song,
}: Pick<ReturnType<typeof useWorkspace>, "player" | "song">) {
  const { loop } = player.state.get();
  const bar = barIndexAt(player.timeline.bars, player.positionMs);
  player.setLoop(loop ? null : rangeAround(song.sections, song.bars.length, bar));
}

export function Transport() {
  const { player } = useWorkspace();
  const disabled = player.sources.length === 0;
  const looping = useStore(player.state, (state) => state.loop !== null);
  return (
    <section className="transport" aria-label="Player" data-testid="transport">
      {looping ? <LoopEditor /> : null}
      <div className="transport-top">
        <Scrubber disabled={disabled} />
        <VolumeControl player={player} disabled={disabled} />
      </div>
      <div className="transport-row">
        <SourcePicker player={player} />
        <PlayControls player={player} disabled={disabled} />
        <PracticeControls />
      </div>
    </section>
  );
}

function PlayControls({ player, disabled }: { player: Player; disabled: boolean }) {
  const playing = useStore(player.state, (state) => state.playing);
  const counting = useStore(player.state, (state) => state.counting);
  const active = playing || counting !== null;
  return (
    <div className="transport-play">
      <button
        type="button"
        className="btn btn-quiet transport-step"
        aria-label="Back one bar"
        title="Back one bar (left arrow)"
        disabled={disabled}
        onClick={() => player.stepBar(-1)}
        data-testid="bar-back"
      >
        <BarBackIcon size={30} />
      </button>
      <button
        type="button"
        className="transport-main"
        aria-label={active ? "Pause" : "Play"}
        title={active ? "Pause (space)" : "Play (space)"}
        data-active={active || undefined}
        disabled={disabled}
        onClick={() => player.toggle()}
        data-testid="play"
      >
        {active ? <PauseIcon size={38} /> : <PlayIcon size={38} />}
      </button>
      <button
        type="button"
        className="btn btn-quiet transport-step"
        aria-label="Forward one bar"
        title="Forward one bar (right arrow)"
        disabled={disabled}
        onClick={() => player.stepBar(1)}
        data-testid="bar-forward"
      >
        <BarForwardIcon size={30} />
      </button>
    </div>
  );
}

function SourcePicker({ player }: { player: Player }) {
  const source = useStore(player.state, (state) => state.source);
  const switchingTo = useStore(player.state, (state) => state.switchingTo);
  if (player.sources.length === 0)
    return (
      <div className="transport-source">
        <p className="source-none">No audio</p>
      </div>
    );
  const shown = switchingTo ?? source;
  return (
    <div className="transport-source">
      <div className="segments source-segments" role="group" aria-label="What to hear">
        {player.sources.map((option, i) => (
          <button
            key={option}
            type="button"
            aria-pressed={option === shown}
            title={`${SOURCE_NAMES[option]} (${i + 1})`}
            onClick={() => void player.setSource(option)}
            data-testid={`source-${option}`}
          >
            {SOURCE_NAMES[option]}
          </button>
        ))}
      </div>
      <label className="source-select">
        <span className="sr-only">What to hear</span>
        <select
          className="input"
          value={shown ?? ""}
          onChange={(event) => {
            const picked = player.sources.find((option) => option === event.target.value);
            if (picked) void player.setSource(picked);
          }}
          data-testid="source-select"
        >
          {player.sources.map((option) => (
            <option key={option} value={option}>
              {SOURCE_NAMES[option]}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function PracticeControls() {
  const { player, song } = useWorkspace();
  const loop = useStore(player.state, (state) => state.loop);
  const metronome = useStore(player.state, (state) => state.metronome);
  const countIn = useStore(player.state, (state) => state.countIn);
  return (
    <div className="transport-practice">
      <SpeedControl player={player} />
      <Toggle
        on={loop !== null}
        label="Loop"
        hint="L"
        testId="loop"
        onClick={() => toggleLoop({ player, song })}
      >
        <LoopIcon />
      </Toggle>
      <Toggle
        on={metronome}
        label="Metronome"
        hint="M"
        testId="metronome"
        onClick={() => player.setMetronome(!metronome)}
      >
        <MetronomeIcon />
      </Toggle>
      <Toggle
        on={countIn}
        label="Count-in"
        hint="C"
        testId="count-in"
        onClick={() => player.setCountIn(!countIn)}
      >
        <CountInIcon />
      </Toggle>
    </div>
  );
}

interface ToggleProps {
  on: boolean;
  label: string;
  hint: string;
  testId: string;
  onClick: () => void;
  children: ReactNode;
}

function Toggle({ on, label, hint, testId, onClick, children }: ToggleProps) {
  return (
    <button
      type="button"
      className="btn practice-toggle"
      aria-pressed={on}
      title={`${label} (${hint})`}
      onClick={onClick}
      data-testid={testId}
    >
      {children}
      <span>{label}</span>
    </button>
  );
}

function SpeedControl({ player }: { player: Player }) {
  const rate = useStore(player.state, (state) => state.rate);
  return (
    <div className="speed" role="group" aria-label="Speed">
      <button
        type="button"
        className="btn btn-quiet btn-square"
        aria-label="Slower"
        title="Slower ([)"
        disabled={rate <= MIN_RATE}
        onClick={() => player.nudgeRate(-1)}
        data-testid="slower"
      >
        <MinusIcon />
      </button>
      <button
        type="button"
        className="speed-value"
        title="Back to full speed"
        aria-label={`Speed ${Math.round(rate * 100)} percent. Press for full speed.`}
        onClick={() => player.setRate(1)}
        data-testid="speed"
      >
        {Math.round(rate * 100)}%
      </button>
      <button
        type="button"
        className="btn btn-quiet btn-square"
        aria-label="Faster"
        title="Faster (])"
        disabled={rate >= MAX_RATE}
        onClick={() => player.nudgeRate(1)}
        data-testid="faster"
      >
        <PlusIcon />
      </button>
    </div>
  );
}
