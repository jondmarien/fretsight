import type { ArrangementId } from "@fretsight/schema";
import { clampScale, SCALE_STEP } from "../../lib/score/scale.ts";
import { MinusIcon, PlusIcon } from "../ui/icons.tsx";

export type SimpleStyle = Exclude<ArrangementId, "original">;

interface ArrangementPickerProps {
  value: ArrangementId;
  /** The simplified version to go to. */
  simple: SimpleStyle;
  onChange: (id: ArrangementId) => void;
}

export function ArrangementPicker({ value, simple, onChange }: ArrangementPickerProps) {
  return (
    <div className="arrangement-picker">
      <div className="segments" role="group" aria-label="Version">
        <button
          type="button"
          aria-pressed={value === "original"}
          onClick={() => onChange("original")}
          data-testid="arrangement-original"
        >
          Original
        </button>
        <button
          type="button"
          aria-pressed={value !== "original"}
          onClick={() => onChange(simple)}
          data-testid="arrangement-simplified"
        >
          Simplified
        </button>
      </div>
      {value === "original" ? null : (
        <div className="segments" role="group" aria-label="Right hand">
          <button
            type="button"
            aria-pressed={value === "simple-picking"}
            onClick={() => onChange("simple-picking")}
            data-testid="arrangement-picking"
          >
            Picking
          </button>
          <button
            type="button"
            aria-pressed={value === "simple-strumming"}
            onClick={() => onChange("simple-strumming")}
            data-testid="arrangement-strumming"
          >
            Strumming
          </button>
        </div>
      )}
    </div>
  );
}

export function LyricsToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      className="btn lyrics-toggle"
      aria-pressed={on}
      title="Words from LRCLIB, a free collection of lyrics"
      onClick={() => onChange(!on)}
      data-testid="lyrics-toggle"
    >
      Lyrics
    </button>
  );
}

export function ScalePicker({ scale, onChange }: { scale: number; onChange: (n: number) => void }) {
  return (
    <div className="scale-picker" role="group" aria-label="Tab size">
      <button
        type="button"
        className="btn btn-quiet btn-square"
        aria-label="Smaller tab"
        title="Smaller tab"
        disabled={clampScale(scale - SCALE_STEP) === scale}
        onClick={() => onChange(clampScale(scale - SCALE_STEP))}
        data-testid="tab-smaller"
      >
        <MinusIcon size={18} />
      </button>
      <span className="text-sm text-soft">Size</span>
      <button
        type="button"
        className="btn btn-quiet btn-square"
        aria-label="Larger tab"
        title="Larger tab"
        disabled={clampScale(scale + SCALE_STEP) === scale}
        onClick={() => onChange(clampScale(scale + SCALE_STEP))}
        data-testid="tab-larger"
      >
        <PlusIcon size={18} />
      </button>
    </div>
  );
}
