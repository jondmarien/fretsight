import { type Promised, UPLOAD_PROMISE } from "@fretsight/schema";
import { type ReactNode, useId, useRef, useState } from "react";

interface UploadPromise {
  /** The question. Put it where it is read before the buttons. */
  check: ReactNode;
  /** What was agreed to, or null, and then the question says that it is still open. */
  ask: () => Promised | null;
}

/** Asked again for every song, so nothing remembers the answer. */
export function useUploadPromise(): UploadPromise {
  const [given, setGiven] = useState(false);
  const [missing, setMissing] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const id = useId();

  return {
    ask: () => {
      if (given) return UPLOAD_PROMISE.version;
      setMissing(true);
      box.current?.focus();
      return null;
    },
    check: (
      <div className="promise" data-missing={missing || undefined}>
        <input
          ref={box}
          id={id}
          type="checkbox"
          checked={given}
          aria-invalid={missing || undefined}
          aria-describedby={missing ? `${id}-missing` : undefined}
          onChange={(event) => {
            setGiven(event.target.checked);
            setMissing(false);
          }}
          data-testid="promise"
        />
        <label htmlFor={id}>{UPLOAD_PROMISE.text}</label>
        {missing ? (
          <p id={`${id}-missing`} className="text-sm text-danger" role="alert">
            Confirm this first. It is asked for every song.
          </p>
        ) : null}
      </div>
    ),
  };
}
