import { type Edit, type TabNote } from "@fretsight/schema";
import { noteName } from "@fretsight/score";
import { useMemo, useState } from "react";
import {
  findBeat,
  freeStrings,
  notesInOrder,
  samePitchPositions,
  highestFret,
} from "../../lib/edit/positions.ts";
import type { Selection } from "../../lib/edit/selection.ts";
import { newNoteId } from "../../lib/id.ts";
import { BackIcon, TrashIcon } from "../ui/icons.tsx";
import { Stepper } from "../ui/stepper.tsx";
import { useWorkspace } from "./context.ts";

interface NoteEditorProps {
  onApply: (edit: Edit) => boolean;
  onSelect: (selection: Selection | null) => void;
}

export function NoteEditor({ noteId, onApply, onSelect }: NoteEditorProps & { noteId: string }) {
  const { song, arrangement } = useWorkspace();
  const notes = useMemo(() => notesInOrder(song, arrangement), [song, arrangement]);
  const index = notes.findIndex((n) => n.note.id === noteId);
  const placed = notes[index];
  if (!placed) return <p>That note is gone. Pick another one.</p>;
  const { beat, note, bar } = placed;
  const places = samePitchPositions(song, beat, note);

  const move = (to: Pick<TabNote, "string" | "fret">): void =>
    void onApply({ type: "setNote", arrangement, noteId, ...to });
  const go = (step: -1 | 1): void => {
    const next = notes[index + step];
    if (next) onSelect({ type: "note", noteId: next.note.id });
  };

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3" data-testid="note-editor">
      <div className="flex items-center gap-1">
        <button
          type="button"
          className="btn btn-quiet btn-square"
          aria-label="Previous note"
          disabled={index === 0}
          onClick={() => go(-1)}
        >
          <BackIcon />
        </button>
        <p className="min-w-28 text-center" aria-live="polite">
          <strong>{noteName(note.midi)}</strong> in bar {bar + 1}
        </p>
        <button
          type="button"
          className="btn btn-quiet btn-square rotate-180"
          aria-label="Next note"
          disabled={index === notes.length - 1}
          onClick={() => go(1)}
        >
          <BackIcon />
        </button>
      </div>
      <Stepper
        label="Fret"
        value={note.fret}
        min={0}
        max={highestFret(song.capo)}
        onChange={(fret) => move({ string: note.string, fret })}
        testId="note-fret"
      />
      {places.length > 1 ? (
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label="Same note on another string"
        >
          <span className="text-sm text-soft">Same note at</span>
          {places.map((option) => (
            <button
              key={option.string}
              type="button"
              className="btn px-3"
              aria-pressed={option.string === note.string}
              onClick={() => move(option)}
              data-testid={`note-string-${option.string}`}
            >
              {stringName(option.string)}, {option.fret === 0 ? "open" : `fret ${option.fret}`}
            </button>
          ))}
        </div>
      ) : null}
      <div className="flex gap-2">
        <button
          type="button"
          className="btn btn-danger"
          onClick={() => {
            if (onApply({ type: "deleteNote", arrangement, noteId }))
              onSelect({ type: "beat", beatId: beat.id });
          }}
          data-testid="note-delete"
        >
          <TrashIcon />
          Delete
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => onSelect({ type: "beat", beatId: beat.id })}
          data-testid="note-add-here"
        >
          Add to this beat
        </button>
        <button type="button" className="btn btn-quiet" onClick={() => onSelect(null)}>
          Done
        </button>
      </div>
    </div>
  );
}

export function AddNoteEditor({ beatId, onApply, onSelect }: NoteEditorProps & { beatId: string }) {
  const { song, arrangement } = useWorkspace();
  const beat = findBeat(song, arrangement, beatId);
  const free = beat ? freeStrings(beat) : [];
  const [string, setString] = useState<number | null>(free[0] ?? null);
  const [fret, setFret] = useState(0);
  if (!beat) return <p>That beat is gone. Pick another one.</p>;
  if (string === null || !free.includes(string))
    return <p>Every string already has a note here. Click one of them to change it.</p>;

  const add = (): void => {
    const noteId = newNoteId();
    if (onApply({ type: "addNote", arrangement, beatId, noteId, string, fret }))
      onSelect({ type: "note", noteId });
  };

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3" data-testid="add-note-editor">
      <p className="font-semibold max-sm:basis-full">Add a note</p>
      <label className="flex items-center gap-2">
        String
        <select
          className="input w-auto"
          value={string}
          onChange={(event) => setString(Number(event.target.value))}
          data-testid="add-note-string"
        >
          {free.map((option) => (
            <option key={option} value={option}>
              {option} ({noteName((song.tuning.strings[option - 1] ?? 0) + song.capo)})
            </option>
          ))}
        </select>
      </label>
      <Stepper
        label="Fret"
        value={fret}
        min={0}
        max={highestFret(song.capo)}
        onChange={setFret}
        testId="add-note-fret"
      />
      <div className="flex gap-2">
        <button type="button" className="btn btn-main" onClick={add} data-testid="add-note">
          Add
        </button>
        <button type="button" className="btn btn-quiet" onClick={() => onSelect(null)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

const ORDINALS = ["1st", "2nd", "3rd", "4th", "5th", "6th"];
const stringName = (string: number): string => `${ORDINALS[string - 1]} string`;
