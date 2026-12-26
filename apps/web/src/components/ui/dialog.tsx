import { type ReactNode, useEffect, useId, useRef } from "react";
import { CloseIcon } from "./icons.tsx";

interface DialogProps {
  title: string;
  onClose: () => void;
  side?: "center" | "right";
  testId?: string;
  children: ReactNode;
}

/** Mount it to open it. The native element brings the focus trap, Escape and focus return. */
export function Dialog({ title, onClose, side = "center", testId, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    // The dialog itself would pick its first button, which is the one that closes it.
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => dialog.close();
  }, []);

  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- Escape already closes it; this only adds the backdrop
    <dialog
      ref={ref}
      className="sheet"
      data-side={side}
      data-testid={testId}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && isOutside(event.currentTarget, event))
          onClose();
      }}
    >
      <header className="mb-5 flex items-start justify-between gap-4">
        <h2 id={titleId} className="text-xl font-bold">
          {title}
        </h2>
        <button
          type="button"
          className="btn btn-quiet btn-square -mt-2 -mr-2"
          onClick={onClose}
          aria-label="Close"
        >
          <CloseIcon />
        </button>
      </header>
      {children}
    </dialog>
  );
}

/** Padding belongs to the dialog element too, so the target alone cannot tell the backdrop. */
function isOutside(
  dialog: HTMLElement,
  { clientX, clientY }: { clientX: number; clientY: number },
) {
  const box = dialog.getBoundingClientRect();
  return clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom;
}
