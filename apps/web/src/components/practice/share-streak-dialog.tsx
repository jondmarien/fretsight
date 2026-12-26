import { useEffect, useState } from "react";
import { downloadBlob } from "../../lib/download.ts";
import { cardText, drawStreakCard } from "../../lib/practice/streak-card.ts";
import type { MarkedDay } from "../../lib/practice/streak.ts";
import { Dialog } from "../ui/dialog.tsx";
import { Problem } from "../ui/screens.tsx";

interface ShareStreakDialogProps {
  days: number;
  since: string;
  week: readonly MarkedDay[];
  onClose: () => void;
}

interface Picture {
  file: File;
  url: string;
}

const canShare = (file: File): boolean => navigator.canShare?.({ files: [file] }) ?? false;
/** Missing on pages without https. */
const canCopy = (): boolean => "ClipboardItem" in window && "clipboard" in navigator;

/** A picture and not a link, because many of these servers cannot be reached from outside. */
export function ShareStreakDialog({ days, since, week, onClose }: ShareStreakDialogProps) {
  const [picture, setPicture] = useState<Picture | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // What is shown must not change under the hand that is sharing it.
  const [card] = useState({ days, since, week });

  // Made before the button is pressed: a browser only shares right after a press.
  useEffect(() => {
    let url: string | null = null;
    let gone = false;
    drawStreakCard(card).then(
      (blob) => {
        if (gone) return;
        url = URL.createObjectURL(blob);
        const file = new File([blob], `${card.days}-days-of-guitar.png`, { type: blob.type });
        setPicture({ file, url });
      },
      () => {
        if (!gone) setProblem("The picture could not be made in this browser.");
      },
    );
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [card]);

  const share = async (file: File): Promise<void> => {
    setProblem(null);
    try {
      await navigator.share({ files: [file] });
    } catch (error) {
      // Closing the menu again is not a problem.
      if (error instanceof DOMException && error.name === "AbortError") return;
      setProblem("Sharing did not work here. Save the picture instead.");
    }
  };
  const copy = async (file: File): Promise<void> => {
    setProblem(null);
    try {
      await navigator.clipboard.write([new ClipboardItem({ [file.type]: file })]);
      setCopied(true);
    } catch {
      setProblem("The browser did not allow copying. Save the picture instead.");
    }
  };

  const text = cardText(card);
  const shareable = picture !== null && canShare(picture.file);
  return (
    <Dialog title="Share your streak" onClose={onClose} testId="share-streak-dialog">
      <div className="grid gap-5">
        {picture ? (
          <img
            src={picture.url}
            alt={`${card.days} ${text.title}, ${text.since}`}
            width={1080}
            height={1080}
            className="streak-picture"
            data-testid="streak-picture"
          />
        ) : problem ? null : (
          <div className="streak-picture skeleton" role="status" aria-label="Making the picture" />
        )}
        <p className="text-sm text-soft">
          Only what you see is in the picture: not your name, your songs or this server.
        </p>
        {problem ? <Problem>{problem}</Problem> : null}
        {picture ? (
          <div className="flex flex-wrap gap-3">
            {shareable ? (
              <button
                type="button"
                className="btn btn-main"
                onClick={() => void share(picture.file)}
                data-testid="streak-share"
              >
                Share
              </button>
            ) : null}
            {canCopy() ? (
              <button
                type="button"
                className="btn"
                onClick={() => void copy(picture.file)}
                data-testid="streak-copy"
              >
                {copied ? "Copied" : "Copy"}
              </button>
            ) : null}
            <button
              type="button"
              className={shareable ? "btn" : "btn btn-main"}
              onClick={() => downloadBlob(picture.file, picture.file.name)}
              data-testid="streak-save"
            >
              Save
            </button>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
