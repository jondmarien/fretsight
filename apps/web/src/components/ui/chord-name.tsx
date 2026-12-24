import { NO_CHORD, parseSymbol } from "@fretsight/score";
import type { CSSProperties } from "react";
import { spokenChord, symbolWidth } from "../../lib/chords.ts";

/** Drawn, because the typeface has no sharp or flat sign and a stand-in would look foreign. */
function Accidental({ sign }: { sign: string }) {
  return (
    <svg className="chord-accidental" viewBox="0 0 10 20" aria-hidden="true">
      {sign === "#" ? (
        <path d="M3 4.5v13M7 2.5v13M1 8.7l8-2.5M1 13.8l8-2.5" strokeWidth="1.5" />
      ) : (
        <path d="M2.5 1.5v15c3-1.7 5.3-3.7 5.3-6 0-2.6-3.2-2.7-5.3-.4" strokeWidth="1.6" />
      )}
    </svg>
  );
}

function Note({ name }: { name: string }) {
  return (
    <>
      {name.charAt(0)}
      {name.length > 1 ? <Accidental sign={name.charAt(1)} /> : null}
    </>
  );
}

export function ChordName({ symbol }: { symbol: string }) {
  const chord = parseSymbol(symbol);
  return (
    <span
      className="chord-name"
      style={{ "--width": symbolWidth(symbol).toFixed(2) } as CSSProperties}
    >
      <span className="sr-only">{spokenChord(symbol)}</span>
      <span aria-hidden="true">
        {chord ? (
          <>
            <Note name={chord.root} />
            {chord.quality ? <span className="chord-quality">{chord.quality}</span> : null}
            {chord.bass ? (
              <span className="chord-bass">
                /<Note name={chord.bass} />
              </span>
            ) : null}
          </>
        ) : symbol === NO_CHORD ? (
          <span className="chord-none">N.C.</span>
        ) : (
          symbol
        )}
      </span>
    </span>
  );
}
