import { useRef, useState } from "react";
import type { Player } from "../../lib/player/player.ts";
import { canSetVolume, savedAudibleVolume, saveVolume } from "../../lib/player/volume.ts";
import { useStore } from "../../lib/use-store.ts";
import { MutedIcon, VolumeIcon } from "../ui/icons.tsx";

/** For the recording, and for the clicks and the tab sound on top of it. */
export function VolumeControl({ player, disabled }: { player: Player; disabled: boolean }) {
  const volume = useStore(player.state, (state) => state.volume);
  const [usable] = useState(canSetVolume);
  const beforeMute = useRef(savedAudibleVolume());
  if (!usable) return null;

  const change = (next: number): void => {
    player.setVolume(next);
    saveVolume(next);
  };
  const muted = volume === 0;
  const percent = `${Math.round(volume * 100)}%`;
  return (
    <div className="volume">
      <button
        type="button"
        className="btn btn-quiet btn-square"
        aria-label="Mute"
        aria-pressed={muted}
        title={muted ? "Sound on" : "Mute"}
        disabled={disabled}
        onClick={() => {
          if (!muted) beforeMute.current = volume;
          change(muted ? beforeMute.current : 0);
        }}
        data-testid="mute"
      >
        {muted ? <MutedIcon /> : <VolumeIcon />}
      </button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={volume}
        disabled={disabled}
        aria-label="Volume"
        aria-valuetext={percent}
        title={`Volume ${percent}`}
        onChange={(event) => change(event.target.valueAsNumber)}
        data-testid="volume"
      />
    </div>
  );
}
