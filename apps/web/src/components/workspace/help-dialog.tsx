import { Dialog } from "../ui/dialog.tsx";

const KEYS: { keys: string[]; does: string }[] = [
  { keys: ["Space"], does: "Play or pause" },
  { keys: ["\u2190", "\u2192"], does: "Back or forward one bar" },
  { keys: ["L"], does: "Loop this section, or stop looping" },
  { keys: ["[", "]"], does: "Slower or faster" },
  { keys: ["M"], does: "Metronome click" },
  { keys: ["C"], does: "Count-in" },
  { keys: ["1", "\u2026", "5"], does: "What to hear, from left to right" },
  { keys: ["E"], does: "Edit" },
  { keys: ["A"], does: "Ask the coach" },
  { keys: [",", "."], does: "While editing: tab earlier or later by 10 ms" },
  { keys: ["Ctrl", "Z"], does: "Undo. With Shift: redo" },
];

export function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Keys" onClose={onClose} testId="help-dialog">
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-5 gap-y-3">
        {KEYS.map(({ keys, does }) => (
          <div key={does} className="contents">
            <dt className="flex gap-1.5">
              {keys.map((key) => (
                <kbd key={key} className="kbd">
                  {key}
                </kbd>
              ))}
            </dt>
            <dd>{does}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
