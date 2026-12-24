export type ShortcutAction =
  | { type: "togglePlay" }
  | { type: "stepBar"; direction: -1 | 1 }
  | { type: "toggleLoop" }
  | { type: "toggleMetronome" }
  | { type: "toggleCountIn" }
  | { type: "nudgeRate"; direction: -1 | 1 }
  | { type: "selectSource"; index: number }
  | { type: "toggleEdit" }
  | { type: "toggleCoach" }
  | { type: "nudgeSync"; ms: number }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "help" };

export interface KeyPress {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

const PLAIN: Record<string, ShortcutAction> = {
  " ": { type: "togglePlay" },
  ArrowLeft: { type: "stepBar", direction: -1 },
  ArrowRight: { type: "stepBar", direction: 1 },
  l: { type: "toggleLoop" },
  m: { type: "toggleMetronome" },
  c: { type: "toggleCountIn" },
  "[": { type: "nudgeRate", direction: -1 },
  "]": { type: "nudgeRate", direction: 1 },
  e: { type: "toggleEdit" },
  a: { type: "toggleCoach" },
  ",": { type: "nudgeSync", ms: -10 },
  ".": { type: "nudgeSync", ms: 10 },
  "?": { type: "help" },
};

/** What a key press means in the workspace, or null to leave it to the browser. */
export function shortcutFor(press: KeyPress): ShortcutAction | null {
  const key = press.key.length === 1 ? press.key.toLowerCase() : press.key;
  // Many keyboards only reach [ and ] with AltGr, which Windows reports as Ctrl+Alt.
  if (press.altKey && (key === "[" || key === "]")) return PLAIN[key] ?? null;
  if (press.altKey) return null;
  if (press.ctrlKey || press.metaKey) {
    if (key === "z") return press.shiftKey ? { type: "redo" } : { type: "undo" };
    if (key === "y" && press.ctrlKey) return { type: "redo" };
    return null;
  }
  if (/^[1-5]$/.test(key)) return { type: "selectSource", index: Number(key) - 1 };
  return PLAIN[key] ?? null;
}

/** Places where typing, or the control itself, needs the key more than the player does. */
export function ownsKey(target: Element | null, key: string, focusedByKeyboard: boolean): boolean {
  if (!target) return false;
  if (target.closest("dialog[open], [data-keys='own']")) return true;
  if (target.matches("textarea, select, [contenteditable]:not([contenteditable='false'])"))
    return true;
  if (target.matches("input")) {
    const type = target.getAttribute("type") ?? "text";
    if (type === "range") return key.startsWith("Arrow") || key === "Home" || key === "End";
    return (
      !["checkbox", "radio", "button"].includes(type) || key === " " || key.startsWith("Arrow")
    );
  }
  // Someone moving by keyboard expects space to press the focused button. After a mouse click the
  // button still has focus, but there space should play.
  return key === " " && focusedByKeyboard && target.matches("button, a, summary");
}
