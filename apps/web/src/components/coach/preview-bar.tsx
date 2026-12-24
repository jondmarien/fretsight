import { useEffect, useRef } from "react";
import { useWorkspace } from "../workspace/context.ts";
import { PauseIcon, PlayIcon } from "../ui/icons.tsx";
import type { Preview, PreviewSide } from "./use-coach.ts";
import { usePreviewSound } from "./use-preview-sound.ts";

const SIDES: { side: PreviewSide; label: string }[] = [
  { side: "before", label: "Before" },
  { side: "after", label: "After" },
];

/** Stands where the version picker was, right above the tab it talks about. */
export function PreviewBar({ preview }: { preview: Preview }) {
  const { rearranging } = useWorkspace();
  const { sounding, toggle, possible } = usePreviewSound(preview);
  const bar = useRef<HTMLElement>(null);
  // The button that opened it is gone, and this is where the decision is made.
  useEffect(() => bar.current?.focus({ preventScroll: true }), []);
  return (
    <section
      ref={bar}
      className="preview-bar"
      aria-label="Preview"
      tabIndex={-1}
      data-testid="preview-bar"
    >
      <div className="preview-what">
        <p role="status">
          <strong>Preview</strong>
          {preview.where ? `, ${preview.where}` : null}
          <span className="sr-only">. Not saved yet.</span>
        </p>
        <p className="preview-summary">{preview.summary}</p>
      </div>
      <div className="segments" role="group" aria-label="Compare">
        {SIDES.map(({ side, label }) => (
          <button
            key={side}
            type="button"
            aria-pressed={preview.side === side}
            onClick={() => preview.show(side)}
            data-testid={`preview-${side}`}
          >
            {label}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="btn preview-hear"
        aria-pressed={sounding}
        disabled={!possible}
        title="Plays these bars in a loop, with the tab as a simple guitar sound"
        onClick={toggle}
        data-testid="preview-hear"
      >
        {sounding ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
        {sounding ? "Pause" : "Hear it"}
      </button>
      <div className="preview-decide">
        <button
          type="button"
          className="btn"
          onClick={preview.discard}
          data-testid="preview-discard"
        >
          Discard
        </button>
        <button
          type="button"
          className="btn btn-main"
          disabled={rearranging}
          onClick={preview.accept}
          data-testid="preview-accept"
        >
          Accept
        </button>
      </div>
    </section>
  );
}
