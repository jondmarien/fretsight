import { toAlphaTex } from "@fretsight/score";
import { type RefObject, useState } from "react";
import { downloadBlob } from "../../lib/download.ts";
import { safeFileName } from "../../lib/format.ts";
import type { ScoreView } from "../../lib/score/score-view.ts";
import { Dialog } from "../ui/dialog.tsx";
import { Problem } from "../ui/screens.tsx";
import { useWorkspace } from "./context.ts";

interface ExportDialogProps {
  view: RefObject<ScoreView | null>;
  onClose: () => void;
}

export function ExportDialog({ view, onClose }: ExportDialogProps) {
  const { song } = useWorkspace();
  const [problem, setProblem] = useState<string | null>(null);
  const name = safeFileName(song.title);

  const attempt = (action: () => void, message: string): void => {
    try {
      action();
      setProblem(null);
    } catch {
      setProblem(message);
    }
  };

  return (
    <Dialog title="Take it with you" onClose={onClose} testId="export-dialog">
      <ul className="export-list">
        <li>
          <div>
            <h3 className="font-semibold">Print</h3>
            <p className="text-sm text-soft">
              The version you are looking at, on paper or as a PDF.
            </p>
          </div>
          <button
            type="button"
            className="btn"
            data-testid="export-print"
            onClick={() =>
              attempt(
                () => view.current?.print(),
                "The browser blocked the print window. Allow pop-ups for this page and try again.",
              )
            }
          >
            Print
          </button>
        </li>
        <li>
          <div>
            <h3 className="font-semibold">Guitar Pro</h3>
            <p className="text-sm text-soft">
              All three versions as tracks, for Guitar Pro 7 and newer. Without the recording.
            </p>
          </div>
          <button
            type="button"
            className="btn"
            data-testid="export-gp"
            onClick={() =>
              attempt(() => {
                const file = view.current?.exportGuitarPro(toAlphaTex(song));
                if (file) downloadBlob(file, `${name}.gp`);
              }, "The Guitar Pro file could not be made.")
            }
          >
            Download
          </button>
        </li>
        <li>
          <div>
            <h3 className="font-semibold">alphaTex</h3>
            <p className="text-sm text-soft">
              Plain text that alphaTab and similar tools can read.
            </p>
          </div>
          <button
            type="button"
            className="btn"
            data-testid="export-tex"
            onClick={() =>
              attempt(
                () =>
                  downloadBlob(
                    new Blob([toAlphaTex(song)], { type: "text/plain;charset=utf-8" }),
                    `${name}.alphatex`,
                  ),
                "The file could not be made.",
              )
            }
          >
            Download
          </button>
        </li>
      </ul>
      {problem ? <Problem>{problem}</Problem> : null}
    </Dialog>
  );
}
