import type { Edit } from "@fretsight/schema";
import { formText } from "../../lib/forms.ts";
import { AstraReport } from "./astra-report.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Field } from "../ui/field.tsx";
import { useWorkspace } from "./context.ts";

/** What there is to know about the song, and the names that can be changed. */
export function DetailsDialog({ onClose }: { onClose: () => void }) {
  const { song, queue, detail } = useWorkspace();

  const save = (form: FormData): void => {
    const edits: Edit[] = [];
    const title = formText(form, "title");
    const artist = formText(form, "artist") || null;
    if (title && (title !== song.title || artist !== song.artist))
      edits.push({ type: "setMeta", title, artist });
    for (const section of song.sections) {
      const name = formText(form, section.id);
      if (name && name !== section.name)
        edits.push({ type: "renameSection", sectionId: section.id, name });
    }
    if (edits.length === 0 || queue.submit(edits)) onClose();
  };

  return (
    <Dialog title="About this song" onClose={onClose} testId="details-dialog">
      {detail.astra ? <AstraReport run={detail.astra} /> : null}
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save(new FormData(event.currentTarget));
        }}
      >
        <Field
          label="Song"
          name="title"
          defaultValue={song.title}
          maxLength={200}
          required
          data-testid="details-title"
        />
        <Field
          label="Artist"
          name="artist"
          defaultValue={song.artist ?? ""}
          maxLength={200}
          data-testid="details-artist"
        />
        {song.sections.length > 0 ? (
          <fieldset className="grid gap-2">
            <legend className="mb-1.5 font-semibold">Sections</legend>
            {song.sections.map((section) => (
              <label key={section.id} className="grid grid-cols-[6.5rem_1fr] items-center gap-3">
                <span className="text-sm text-soft">
                  {section.endBar - section.startBar === 1
                    ? `Bar ${section.startBar + 1}`
                    : `Bars ${section.startBar + 1} to ${section.endBar}`}
                </span>
                <input
                  className="input"
                  name={section.id}
                  defaultValue={section.name}
                  maxLength={60}
                  required
                />
              </label>
            ))}
          </fieldset>
        ) : null}
        <button type="submit" className="btn btn-main" data-testid="details-save">
          Save names
        </button>
      </form>
    </Dialog>
  );
}
