import { Dialog } from "../ui/dialog.tsx";
import { Problem } from "../ui/screens.tsx";

interface DeleteDialogProps {
  title: string;
  pending: boolean;
  problem: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function DeleteDialog({ title, pending, problem, onCancel, onConfirm }: DeleteDialogProps) {
  return (
    <Dialog title="Delete this song?" onClose={onCancel}>
      <div className="grid gap-5">
        <p>
          <strong>{title}</strong> goes away with its tab, your edits, the audio and any share link.
          This cannot be undone.
        </p>
        {problem ? <Problem>{problem}</Problem> : null}
        <div className="flex flex-wrap justify-end gap-3">
          <button type="button" className="btn" onClick={onCancel}>
            Keep it
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={pending}
            onClick={onConfirm}
            data-testid="confirm-delete"
          >
            {pending ? "Deleting…" : "Delete song"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
