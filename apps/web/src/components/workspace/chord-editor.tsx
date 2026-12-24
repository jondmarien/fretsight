import { ChordSymbolSchema, type Edit } from "@fretsight/schema";
import { NO_CHORD } from "@fretsight/score";
import { useMemo, useState } from "react";
import { shownSymbol, songChords, soundingSymbol } from "../../lib/chords.ts";
import { ChordName } from "../ui/chord-name.tsx";
import { useWorkspace } from "./context.ts";

interface ChordEditorProps {
  chordId: string;
  onApply: (edit: Edit) => boolean;
  onDone: () => void;
}

const QUICK_CHOICES = 6;
/** On a phone, focus would raise the on-screen keyboard over the choices. */
const hasKeyboard = matchMedia("(pointer: fine)").matches;

/** Works in the names on screen: with a capo those are shapes, and we store what sounds. */
export function ChordEditor({ chordId, onApply, onDone }: ChordEditorProps) {
  const { song } = useWorkspace();
  const chord = song.chords.find((c) => c.id === chordId);
  const [text, setText] = useState(() => (chord ? shownSymbol(song, chord.symbol) : ""));
  const [invalid, setInvalid] = useState(false);
  const choices = useMemo(
    () =>
      songChords(song)
        .filter((symbol) => symbol !== NO_CHORD)
        .slice(0, QUICK_CHOICES),
    [song],
  );
  if (!chord) return null;

  const apply = (symbol: string): void => {
    if (symbol === chord.symbol || onApply({ type: "setChord", chordId, symbol })) onDone();
  };

  return (
    <form
      className="flex flex-wrap items-end gap-x-6 gap-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const parsed = ChordSymbolSchema.safeParse(tidy(text));
        setInvalid(!parsed.success);
        if (parsed.success) apply(soundingSymbol(song, parsed.data));
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") onDone();
      }}
    >
      <div className="field">
        <label htmlFor="chord-symbol">
          Chord in bar {chord.bar + 1}
          {song.capo > 0 ? ", as played with the capo" : ""}
        </label>
        <div className="flex gap-2">
          <input
            id="chord-symbol"
            className="input w-36 text-lg"
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- it opens because someone just picked this chord
            autoFocus={hasKeyboard}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={text}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? "chord-problem" : undefined}
            onFocus={(event) => event.target.select()}
            onChange={(event) => {
              setText(event.target.value);
              setInvalid(false);
            }}
            data-testid="chord-input"
          />
          <button type="submit" className="btn btn-main" data-testid="chord-save">
            Change
          </button>
        </div>
        {invalid ? (
          <p id="chord-problem" className="text-sm text-danger" role="alert">
            Write it like Am7, F#m or D/F#.
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Chords in this song">
        {choices.map((symbol) => (
          <button
            key={symbol}
            type="button"
            className="btn font-song text-lg"
            onClick={() => apply(symbol)}
            data-testid="chord-choice"
          >
            <ChordName symbol={shownSymbol(song, symbol)} />
          </button>
        ))}
        <button type="button" className="btn" onClick={() => apply(NO_CHORD)}>
          No chord
        </button>
        <button type="button" className="btn btn-quiet" onClick={onDone}>
          Cancel
        </button>
      </div>
      <p className="basis-full text-sm text-soft">
        The simplified versions keep the old chord until you rebuild them under Tuning, capo and
        key.
      </p>
    </form>
  );
}

/** People type `am7`, `f♯m` or `nc`. */
function tidy(text: string): string {
  const compact = text.trim().replaceAll("♯", "#").replaceAll("♭", "b").replace(/\s+/g, "");
  if (/^n\.?c\.?$/i.test(compact) || compact === "") return NO_CHORD;
  return compact
    .replace(/^[a-g]/, (letter) => letter.toUpperCase())
    .replace(/\/[a-g]/, (bass) => bass.toUpperCase());
}
