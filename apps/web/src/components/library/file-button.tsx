import { type ReactNode, useRef } from "react";

interface FileButtonProps {
  onFile: (file: File) => void;
  className?: string;
  disabled?: boolean;
  testId?: string;
  children: ReactNode;
}

/** A button that opens the file picker for anything with sound in it. */
export function FileButton({ onFile, className, disabled, testId, children }: FileButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className={className ?? "btn"}
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        {children}
      </button>
      <input
        ref={input}
        type="file"
        accept="audio/*,video/*"
        hidden
        data-testid={testId}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Cleared so that picking the same file again after an error still counts as a change.
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
    </>
  );
}
