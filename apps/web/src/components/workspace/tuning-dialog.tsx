import type { RearrangeRequest, Tuning, TuningSuggestion } from "@fretsight/schema";
import { MAX_CAPO } from "@fretsight/schema";
import { customTuning, noteName, TUNING_PRESETS, TuningError } from "@fretsight/score";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useRearrange } from "../../lib/api/mutations.ts";
import { formatSigned } from "../../lib/format.ts";
import { failureMessage } from "../../lib/messages.ts";
import { capoText, sameTuning } from "../../lib/tuning.ts";
import { JobProgress } from "../library/job-progress.tsx";
import { ChordName } from "../ui/chord-name.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Problem } from "../ui/screens.tsx";
import { Stepper } from "../ui/stepper.tsx";
import { useWorkspace } from "./context.ts";

const CUSTOM = "custom";

/** String 6 first, the way players say a tuning. */
const notesOf = (tuning: Tuning): string[] =>
  tuning.strings.map((midi) => noteName(midi)).reverse();

const presetFor = (tuning: Tuning): string =>
  TUNING_PRESETS.find((preset) => sameTuning(preset, tuning))?.id ?? CUSTOM;

export function TuningDialog({ onClose }: { onClose: () => void }) {
  const { detail, song, queue, rearranging } = useWorkspace();
  const rearrange = useRearrange(detail.id);
  const [preset, setPreset] = useState(() => presetFor(song.tuning));
  const [notes, setNotes] = useState(() => notesOf(song.tuning));
  const [capo, setCapo] = useState(song.capo);
  const [transpose, setTranspose] = useState(song.transpose);
  const [problem, setProblem] = useState<string | null>(null);

  const choose = (tuning: Tuning): void => {
    setPreset(presetFor(tuning));
    setNotes(notesOf(tuning));
    setProblem(null);
  };

  const apply = (): void => {
    let request: RearrangeRequest;
    try {
      const tuning = TUNING_PRESETS.find((p) => p.id === preset) ?? customTuning(notes);
      request = { tuning, capo, transpose };
    } catch (error) {
      if (!(error instanceof TuningError)) throw error;
      setProblem(error.message);
      return;
    }
    // Saved edits only: the worker starts from what the server has.
    if (queue.hasUnsaved) {
      setProblem("Your last edits are still being saved. Try again in a moment.");
      return;
    }
    rearrange.mutate({ ...request, revision: queue.state.get().revision }, { onSuccess: onClose });
  };

  const chosen = TUNING_PRESETS.find((p) => p.id === preset);
  const unchanged =
    capo === song.capo &&
    transpose === song.transpose &&
    (chosen ? sameTuning(chosen, song.tuning) : notes.join() === notesOf(song.tuning).join());

  return (
    <Dialog title="Tuning, capo and key" onClose={onClose} side="right" testId="tuning-dialog">
      <div className="grid gap-8">
        <Link
          to="/tuner"
          search={{ notes: notesOf(song.tuning).join(" ") }}
          className="btn justify-self-start"
          data-testid="open-tuner"
        >
          Tune your guitar to this song
        </Link>
        {song.suggestions.length > 0 ? (
          <section className="grid gap-3">
            <h3 className="font-semibold">Suggestions</h3>
            <p className="text-sm text-soft">
              Worked out from the notes. A recording cannot prove how the guitar was set up, so see
              what feels right.
            </p>
            <ul className="grid gap-2">
              {song.suggestions.map((suggestion) => (
                <Suggestion
                  key={`${suggestion.tuning.id}-${suggestion.capo}`}
                  suggestion={suggestion}
                  chosen={
                    suggestion.capo === capo &&
                    (chosen
                      ? sameTuning(chosen, suggestion.tuning)
                      : notes.join() === notesOf(suggestion.tuning).join())
                  }
                  onChoose={() => {
                    choose(suggestion.tuning);
                    setCapo(suggestion.capo);
                  }}
                />
              ))}
            </ul>
          </section>
        ) : null}

        <section className="grid gap-4">
          <h3 className="font-semibold">Your setup</h3>
          <div className="field">
            <label htmlFor="tuning">Tuning</label>
            <select
              id="tuning"
              className="input"
              value={preset}
              onChange={(event) => {
                const picked = TUNING_PRESETS.find((p) => p.id === event.target.value);
                if (picked) choose(picked);
                else setPreset(CUSTOM);
              }}
              data-testid="tuning-select"
            >
              {TUNING_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (
                  {notesOf(p)
                    .map((note) => note.replace(/-?\d+$/, ""))
                    .join(" ")}
                  )
                </option>
              ))}
              <option value={CUSTOM}>Own tuning</option>
            </select>
          </div>
          {preset === CUSTOM ? (
            <fieldset className="grid grid-cols-6 gap-2">
              <legend className="mb-1.5 text-sm text-soft">
                Lowest string first, like D2 A2 D3
              </legend>
              {notes.map((note, i) => (
                <input
                  // oxlint-disable-next-line react/no-array-index-key -- the six strings never move
                  key={i}
                  className="input px-1 text-center"
                  value={note}
                  maxLength={4}
                  autoCapitalize="characters"
                  spellCheck={false}
                  aria-label={`String ${6 - i}`}
                  onChange={(event) => {
                    setNotes(notes.with(i, event.target.value));
                    setProblem(null);
                  }}
                  data-testid={`custom-string-${6 - i}`}
                />
              ))}
            </fieldset>
          ) : null}
          <Stepper
            label="Capo"
            value={capo}
            min={0}
            max={MAX_CAPO}
            onChange={setCapo}
            format={(value) => (value === 0 ? "None" : `Fret ${value}`)}
            testId="capo"
          />
          <Stepper
            label="Transpose"
            value={transpose}
            min={-12}
            max={12}
            onChange={setTranspose}
            format={(value) => (value === 0 ? "None" : formatSigned(value))}
            testId="transpose"
          />
          <p className="text-sm text-soft" data-testid="transpose-note">
            {transpose === 0
              ? "Transposing moves the chords and the tab by semitones. The recording always stays in its own key."
              : "The recording stays in its own key, so the tab will not match it while you play along."}
          </p>
        </section>

        <footer className="sticky -bottom-6 -mx-6 -mb-6 grid gap-3 border-t border-line bg-room px-6 pt-4 pb-6">
          {rearranging ? <JobProgress job={detail.job} /> : null}
          <p className="text-sm" data-testid="rearrange-warning">
            {unchanged
              ? "After changing chords or notes, this writes the simplified versions and the chord diagrams again to match. Changes you made to the simplified versions are lost."
              : "This writes the tab again. Your changes to the original stay, but the simplified versions start over and lose theirs."}
          </p>
          {problem || rearrange.error ? (
            <Problem>{problem ?? failureMessage(rearrange.error)}</Problem>
          ) : null}
          <button
            type="button"
            className="btn btn-main min-h-12"
            disabled={rearranging || rearrange.isPending}
            onClick={apply}
            data-testid="rearrange-apply"
          >
            {rearranging || rearrange.isPending
              ? "Working on it…"
              : unchanged
                ? "Rebuild the simplified versions"
                : "Rewrite the tab"}
          </button>
        </footer>
      </div>
    </Dialog>
  );
}

interface SuggestionProps {
  suggestion: TuningSuggestion;
  chosen: boolean;
  onChoose: () => void;
}

function Suggestion({ suggestion, chosen, onChoose }: SuggestionProps) {
  const { tuning, capo, reasons, shapes } = suggestion;
  return (
    <li>
      <button
        type="button"
        className="suggestion"
        aria-pressed={chosen}
        onClick={onChoose}
        data-testid="suggestion"
      >
        <span className="font-semibold">
          {tuning.name}, {capoText(capo)}
        </span>
        <span className="suggestion-shapes">
          {shapes.map((shape) => (
            <ChordName key={shape} symbol={shape} />
          ))}
        </span>
        {reasons.map((reason) => (
          <span key={reason} className="text-sm">
            {reason}
          </span>
        ))}
      </button>
    </li>
  );
}
