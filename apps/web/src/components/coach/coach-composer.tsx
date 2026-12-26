import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";

interface CoachComposerProps {
  onAsk: (text: string) => void;
  /** Why nothing can be asked right now. */
  blocked: string | null;
  thinking: boolean;
}

/** As long as the server accepts. */
const MAX_LENGTH = 1000;

export function CoachComposer({ onAsk, blocked, thinking }: CoachComposerProps) {
  const [text, setText] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const canAsk = text.trim() !== "" && !blocked && !thinking;

  // On a touch screen this would push the keyboard over the tab before anything was asked.
  useEffect(() => {
    if (matchMedia("(pointer: fine)").matches) input.current?.focus({ preventScroll: true });
  }, []);

  const send = (): void => {
    if (!canAsk) return;
    onAsk(text.trim());
    setText("");
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };

  return (
    <form
      className="coach-composer"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <label htmlFor={id} className="sr-only">
        Your question
      </label>
      <div className="coach-send">
        <textarea
          ref={input}
          id={id}
          className="input"
          rows={1}
          maxLength={MAX_LENGTH}
          enterKeyHint="send"
          placeholder="Ask Plucky about this song"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          data-testid="coach-input"
        />
        <button type="submit" className="btn btn-main" disabled={!canAsk} data-testid="coach-ask">
          Ask
        </button>
      </div>
      {blocked ? <p className="text-sm text-soft">{blocked}</p> : null}
    </form>
  );
}
