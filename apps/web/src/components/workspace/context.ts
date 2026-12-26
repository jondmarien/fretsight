import type { ArrangementId, SavedLoop, SongAnalysis, SongDetail } from "@fretsight/schema";
import { createContext, useContext } from "react";
import type { Preview } from "../coach/use-coach.ts";
import type { EditQueue } from "../../lib/edit/edit-queue.ts";
import type { Selection } from "../../lib/edit/selection.ts";
import type { OwnShapes } from "../../lib/own-shapes.ts";
import type { Player } from "../../lib/player/player.ts";
import type { Timeline } from "../../lib/player/timeline.ts";

export interface Workspace {
  detail: SongDetail;
  /** The song with unsaved edits applied. */
  song: SongAnalysis;
  /** What is on screen: `song`, or what a proposal of the coach would make of it. */
  shown: SongAnalysis;
  preview: Preview | null;
  timeline: Timeline;
  player: Player;
  queue: EditQueue;
  arrangement: ArrangementId;
  editing: boolean;
  /** A new tuning, capo or transpose is being worked out. Edits wait until it is done. */
  rearranging: boolean;
  selection: Selection | null;
  select: (selection: Selection | null) => void;
  /** The ones that fit this song, in its order. */
  savedLoops: readonly SavedLoop[];
  ownShapes: OwnShapes;
  /** Null goes back to the shape of the song. */
  setOwnShape: (symbol: string, shape: OwnShapes[string] | null) => void;
}

const WorkspaceContext = createContext<Workspace | null>(null);
export const WorkspaceProvider = WorkspaceContext.Provider;

export function useWorkspace(): Workspace {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error("useWorkspace needs a WorkspaceProvider above it");
  return workspace;
}
