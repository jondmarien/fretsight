import type { Section } from "@fretsight/schema";
import { useEffect, useRef } from "react";
import { formatTime } from "../../lib/format.ts";
import { rangeTimes } from "../../lib/player/loop.ts";
import { barIndexAt, type TimelineBar } from "../../lib/player/timeline.ts";
import { watchPosition } from "../../lib/player/use-player.ts";
import { useStore } from "../../lib/use-store.ts";
import { useWorkspace } from "./context.ts";

/** Places the head can stand on, about one for each pixel of a wide screen. */
const STEPS = 1000;

/** The whole song on one line, with its sections marked and the loop shaded. */
export function Scrubber({ disabled }: { disabled: boolean }) {
  const { player, song, timeline } = useWorkspace();
  const duration = useStore(player.state, (state) => state.durationMs) || song.durationMs;
  const loop = useStore(player.state, (state) => state.loop);
  const track = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const { bars } = timeline;
  const range = loop && rangeTimes(bars, loop);

  useEffect(() => {
    let second = -1;
    let shown = -1;
    return watchPosition(player, () => {
      const ms = player.positionMs;
      // Always exact, because the arrow keys count from here.
      if (input.current) input.current.value = String(ms);
      // The head crawls: on most frames it would not move by a visible amount, and every write makes
      // the browser work out the styles of the page again.
      const step = Math.round(Math.min(1, ms / duration) * STEPS);
      if (step !== shown) {
        shown = step;
        track.current?.style.setProperty("--at", String(step / STEPS));
      }
      // Text and labels change once a second; writing them every frame would be noise.
      const now = Math.floor(ms / 1000);
      if (now === second) return;
      second = now;
      if (time.current) time.current.textContent = formatTime(ms);
      input.current?.setAttribute("aria-valuetext", describe(song.sections, bars, ms));
    });
  }, [player, duration, song.sections, bars]);

  const share = (ms: number): string => `${Math.min(1, ms / duration) * 100}%`;
  return (
    <div className="scrubber">
      <span ref={time} className="scrubber-time" data-testid="time">
        0:00
      </span>
      <div ref={track} className="scrubber-track">
        <div className="scrubber-sections" aria-hidden="true">
          {song.sections.map((section) => {
            const times = rangeTimes(bars, section);
            if (!times) return null;
            return (
              <span
                key={section.id}
                style={{
                  left: share(times.startMs),
                  width: `calc(${share(times.endMs)} - ${share(times.startMs)})`,
                }}
              >
                <span>{section.name}</span>
              </span>
            );
          })}
        </div>
        <div className="scrubber-line" aria-hidden="true">
          {range ? (
            <span
              className="scrubber-loop"
              style={{
                left: share(range.startMs),
                width: `calc(${share(range.endMs)} - ${share(range.startMs)})`,
              }}
            />
          ) : null}
          <span className="scrubber-fill" />
        </div>
        <span className="scrubber-rail" aria-hidden="true">
          <span className="scrubber-head" />
        </span>
        <input
          ref={input}
          type="range"
          min={0}
          max={duration}
          step={100}
          defaultValue={0}
          disabled={disabled}
          aria-label="Position"
          onChange={(event) => player.seek(event.target.valueAsNumber)}
          data-testid="scrubber"
        />
      </div>
      <span className="scrubber-time">{formatTime(duration)}</span>
    </div>
  );
}

function describe(sections: readonly Section[], bars: readonly TimelineBar[], ms: number): string {
  const bar = barIndexAt(bars, ms);
  const section = sections.find((s) => bar >= s.startBar && bar < s.endBar);
  return `${formatTime(ms)}, bar ${bar + 1}${section ? `, ${section.name}` : ""}`;
}
