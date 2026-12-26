import { type Promised, type ServerConfig, UPLOAD_PROMISE } from "@fretsight/schema";
import { type ReactNode, useId, useRef, useState } from "react";

/** Empty when this server does not ask. */
export interface Given {
  promise?: Promised;
}

export interface UploadPromise {
  /** The question, or nothing on somebody's own server. Put it where it is read before the buttons. */
  check: ReactNode;
  /** Whether it is answered, or not asked here. If not, the question says so. Ask before a file picker opens. */
  isGiven: () => boolean;
  /**
   * What to send along with the one recording that is sent now: the next one is asked about again,
   * also when this one fails. Null when it is still open, and then the question says so.
   */
  use: () => Given | null;
}

/** Asked again for every song, so nothing remembers the answer. Only a public server asks. */
export function useUploadPromise(config: ServerConfig | undefined): UploadPromise {
  const asked = config?.publicServer === true;
  const [given, setGiven] = useState(false);
  const [missing, setMissing] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const id = useId();

  const isGiven = (): boolean => {
    if (given || !asked) return true;
    setMissing(true);
    box.current?.focus();
    return false;
  };

  return {
    isGiven,
    use: () => {
      if (!isGiven()) return null;
      setGiven(false);
      return asked ? { promise: UPLOAD_PROMISE.version } : {};
    },
    check: asked ? (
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
    ) : null,
  };
}
