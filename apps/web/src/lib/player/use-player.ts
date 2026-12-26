import type { SongDetail, TrackKind } from "@fretsight/schema";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createAudioOutput } from "./audio-output.ts";
import { createClickSink } from "./click-sink.ts";
import { useLatest } from "../use-latest.ts";
import { Player, type Source } from "./player.ts";
import { createStringSink } from "./string-sink.ts";
import type { Timeline } from "./timeline.ts";
import { TrackDeck } from "./track-deck.ts";
import { savedVolume } from "./volume.ts";

const ORDER: TrackKind[] = ["original", "instrumental", "guitarless", "guitar"];

export function sourcesOf({ tracks, youtube }: Pick<SongDetail, "tracks" | "youtube">): Source[] {
  const available = ORDER.filter((kind) => tracks.some((track) => track.kind === kind));
  return youtube ? [...available, "youtube"] : available;
}

function createPlayer(detail: Pick<SongDetail, "tracks" | "youtube">, durationMs: number): Player {
  const urls = new Map(detail.tracks.map((track) => [track.kind, track.url]));
  const output = createAudioOutput();
  return new Player({
    sources: sourcesOf(detail),
    durationMs,
    output,
    clicks: createClickSink(output),
    strings: createStringSink(output),
    createDeck: (first) =>
      new TrackDeck(first, (kind) => {
        const audio = new Audio();
        audio.preload = "auto";
        audio.src = urls.get(kind) ?? "";
        return audio;
      }),
  });
}

/** Null on the first render only. A new player is made when the audio files change. */
export function usePlayer(
  detail: SongDetail,
  durationMs: number,
  timeline: Timeline,
  /** Runs for each new player. What it returns runs right before that player is destroyed. */
  attach: (player: Player) => () => void,
): Player | null {
  const [player, setPlayer] = useState<Player | null>(null);
  const latest = useLatest({ detail, durationMs, attach });
  /** Everything a player is made from. Polling brings a new `detail` that says the same. */
  const files = JSON.stringify([detail.id, detail.youtube?.videoId, detail.tracks]);

  useEffect(() => {
    const created = createPlayer(latest.current.detail, latest.current.durationMs);
    created.setVolume(savedVolume());
    const detach = latest.current.attach(created);
    setPlayer(created);
    return () => {
      detach();
      created.destroy();
    };
  }, [files, latest]);

  useEffect(() => player?.setTimeline(timeline), [player, timeline]);

  return player;
}

/** Calls back on every frame while playing, and once after each jump. */
export function watchPosition(player: Player, listener: () => void): () => void {
  let frame = 0;
  const loop = (): void => {
    listener();
    frame = player.state.get().playing ? requestAnimationFrame(loop) : 0;
  };
  const wake = (): void => {
    if (frame === 0) frame = requestAnimationFrame(loop);
  };
  const stop = player.state.subscribe(wake);
  wake();
  return () => {
    stop();
    cancelAnimationFrame(frame);
  };
}

/** Something derived from the position. Return a primitive: it renders only when that changes. */
export function useNow<T extends string | number | boolean | null>(
  player: Player,
  select: (positionMs: number) => T,
): T {
  const subscribe = useCallback((notify: () => void) => watchPosition(player, notify), [player]);
  return useSyncExternalStore(subscribe, () => select(player.positionMs));
}
