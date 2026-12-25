import type { LyricLine } from "@fretsight/schema";
import type { CSSProperties } from "react";
import { useNow } from "../../lib/player/use-player.ts";
import { type LyricPiece, lyricLineAt } from "../../lib/score/lyrics.ts";
import { useWorkspace } from "./context.ts";

interface LyricLayerProps {
  lines: readonly LyricLine[];
  pieces: readonly LyricPiece[];
  scale: number;
}

/** The words between the lines of music, with the ones being sung marked. */
export function LyricLayer({ lines, pieces, scale }: LyricLayerProps) {
  const { player } = useWorkspace();
  const now = useNow(player, (ms) => lyricLineAt(lines, ms));
  return (
    <div className="lyrics" style={{ "--scale": scale } as CSSProperties} data-testid="lyrics">
      {pieces.map(({ line, text, left, top, width }) => (
        <span
          key={`${line} ${top}`}
          data-now={line === now || undefined}
          style={{ left, top, maxWidth: width }}
        >
          {text}
        </span>
      ))}
    </div>
  );
}
