import { useEffect } from "react";
import { ownsKey, shortcutFor } from "../../lib/shortcuts.ts";
import { useLatest } from "../../lib/use-latest.ts";
import type { Workspace } from "./context.ts";
import { nudgeSync } from "./edit-bar.tsx";
import { toggleLoop } from "./transport.tsx";

interface ShortcutTargets {
  workspace: Workspace | null;
  toggleEdit: () => void;
  showHelp: () => void;
}

export function useShortcuts(targets: ShortcutTargets): void {
  const latest = useLatest(targets);
  useEffect(() => {
    // `:focus-visible` cannot tell: it starts to match on the very key press we are asking about.
    let focusedByKeyboard = false;
    const onPointerDown = (): void => {
      focusedByKeyboard = false;
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      const { workspace, toggleEdit, showHelp } = latest.current;
      const target = event.target instanceof Element ? event.target : null;
      if (event.key === "Tab") focusedByKeyboard = true;
      if (!workspace || event.defaultPrevented || ownsKey(target, event.key, focusedByKeyboard))
        return;
      const action = shortcutFor(event);
      if (!action) return;
      const { player, queue, editing, rearranging } = workspace;
      const canEdit = editing && !rearranging;

      switch (action.type) {
        case "togglePlay":
          // Holding the key down must not make it stutter.
          if (!event.repeat) player.toggle();
          break;
        case "stepBar":
          player.stepBar(action.direction);
          break;
        case "toggleLoop":
          toggleLoop(workspace);
          break;
        case "toggleMetronome":
          player.setMetronome(!player.state.get().metronome);
          break;
        case "toggleCountIn":
          player.setCountIn(!player.state.get().countIn);
          break;
        case "nudgeRate":
          player.nudgeRate(action.direction);
          break;
        case "selectSource": {
          const source = player.sources[action.index];
          if (!source) return;
          void player.setSource(source);
          break;
        }
        case "toggleEdit":
          toggleEdit();
          break;
        case "nudgeSync":
          if (!canEdit) return;
          nudgeSync(workspace, action.ms);
          break;
        case "undo":
          if (!canEdit) return;
          queue.undo();
          break;
        case "redo":
          if (!canEdit) return;
          queue.redo();
          break;
        case "help":
          showHelp();
          break;
      }
      event.preventDefault();
    };
    // Browsers press a focused button when space comes up, even if going down was handled.
    const onKeyUp = (event: KeyboardEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      if (
        event.key === " " &&
        target?.matches("button") &&
        !ownsKey(target, " ", focusedByKeyboard)
      )
        event.preventDefault();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [latest]);
}
