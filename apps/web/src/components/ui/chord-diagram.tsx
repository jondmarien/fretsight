import { fingeringOf, spokenShape } from "../../lib/chords.ts";

const GAP_X = 14;
const GAP_Y = 17;
const LEFT = 20;
const TOP = 20;

interface ChordDiagramProps {
  shape: readonly (number | null)[];
  className?: string;
}

/** Lowest string on the left, frets counted from the capo. Takes its colour from the text. */
export function ChordDiagram({ shape, className }: ChordDiagramProps) {
  const { baseFret, frets, rows } = fingeringOf(shape);
  const right = LEFT + GAP_X * 5;
  const bottom = TOP + GAP_Y * rows;
  const rowOf = (fret: number): number => (baseFret === 0 ? fret : fret - baseFret + 1);
  return (
    <svg
      className={className}
      viewBox={`0 0 ${right + 12} ${bottom + 8}`}
      role="img"
      aria-label={`Fingering ${spokenShape(shape)}`}
      stroke="currentColor"
      fill="none"
    >
      {Array.from({ length: rows + 1 }, (_, i) => (
        <path
          key={`fret-${i}`}
          d={`M${LEFT} ${TOP + i * GAP_Y}H${right}`}
          strokeWidth={i === 0 && baseFret === 0 ? 4 : 1.2}
        />
      ))}
      {frets.map((fret, i) => {
        const x = LEFT + i * GAP_X;
        const key = `string-${6 - i}`;
        return (
          <g key={key}>
            <path d={`M${x} ${TOP}V${bottom}`} strokeWidth={1.2} />
            {fret === null ? (
              <path d={`M${x - 3.5} ${TOP - 13}l7 7m0-7l-7 7`} strokeWidth={1.7} />
            ) : fret === 0 ? (
              <circle cx={x} cy={TOP - 9.5} r={3.6} strokeWidth={1.7} />
            ) : (
              <circle
                cx={x}
                cy={TOP + (rowOf(fret) - 0.5) * GAP_Y}
                r={5.6}
                fill="currentColor"
                stroke="none"
              />
            )}
          </g>
        );
      })}
      {baseFret > 0 ? (
        <text x={LEFT - 9} y={TOP + GAP_Y * 0.72} className="chord-diagram-fret" textAnchor="end">
          {baseFret}
        </text>
      ) : null}
    </svg>
  );
}
