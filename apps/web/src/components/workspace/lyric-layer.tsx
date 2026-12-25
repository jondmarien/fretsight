import type { LyricLine } from "@fretsight/schema";
import type { CSSProperties } from "react";
import { useNow } from "../../lib/player/use-player.ts";
import { type LyricPiece, lyricLineAt, lyricWordAt } from "../../lib/score/lyrics.ts";
import { useWorkspace } from "./context.ts";

interface LyricLayerProps {
  lines: readonly LyricLine[];
  pieces: readonly LyricPiece[];
  scale: number;
}

/** The words between the lines of music, with the line and the word being sung marked. */
export function LyricLayer({ lines, pieces, scale }: LyricLayerProps) {
  const { player } = useWorkspace();
  const now = useNow(player, (ms) => lyricLineAt(lines, ms));
  const word = useNow(player, (ms) => lyricWordAt(lines, lyricLineAt(lines, ms), ms));
  return (
    <div className="lyrics" style={{ "--scale": scale } as CSSProperties} data-testid="lyrics">
      {pieces.map(({ line, text, firstWord, left, top, width }) => (
        <span
          key={`${line} ${top}`}
          data-now={line === now || undefined}
          style={{ left, top, maxWidth: width }}
        >
          {line === now ? <Words text={text} sung={word - firstWord} /> : text}
        </span>
      ))}
    </div>
  );
}

function Words({ text, sung }: { text: string; sung: number }) {
  const words = text.split(" ");
  const word = words[sung];
  if (word === undefined) return text;
  return (
    <>
      {words.slice(0, sung).map((before) => `${before} `)}
      <mark>{word}</mark>
      {words.slice(sung + 1).map((after) => ` ${after}`)}
    </>
  );
}
