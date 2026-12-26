import { useEffect, useState } from "react";
import { formatBytes, titleFromFileName } from "../../lib/format.ts";
import { FileButton } from "../library/file-button.tsx";
import { FileIcon } from "../ui/icons.tsx";
import { Progress } from "../ui/progress.tsx";
import { Problem } from "../ui/screens.tsx";
import type { NewSongProps } from "./from-youtube.tsx";
import { useUpload } from "./use-upload.ts";

export function FromFile({ config, askPromise, onCreated }: NewSongProps) {
  const upload = useUpload(config, onCreated);
  const [over, setOver] = useState(false);
  const [name, setName] = useState("");

  // A file dropped beside the box would otherwise replace this page.
  useEffect(() => {
    const ignore = (event: DragEvent): void => event.preventDefault();
    window.addEventListener("dragover", ignore);
    window.addEventListener("drop", ignore);
    return () => {
      window.removeEventListener("dragover", ignore);
      window.removeEventListener("drop", ignore);
    };
  }, []);

  const take = (file: File): void => {
    const promise = askPromise();
    if (!promise) return;
    setName(file.name);
    upload.send({ file, title: titleFromFileName(file.name), source: "upload", promise });
  };

  const minutes = config ? Math.round(config.maxDurationMs / 60_000) : null;
  return (
    <section className="grid gap-3" aria-labelledby="from-file">
      <h2 id="from-file" className="font-semibold">
        Audio or video file
      </h2>
      {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- dropping is an extra; the button inside does the same */}
      <div
        className="drop-area"
        data-over={over || undefined}
        data-testid="drop-area"
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          const file = event.dataTransfer.files[0];
          if (file && !upload.sending) take(file);
        }}
      >
        {upload.sending ? (
          <div className="grid w-full max-w-md gap-2" data-testid="upload-progress">
            <p className="flex justify-between gap-4">
              <span className="truncate">{name}</span>
              <span className="tabular-nums">{Math.round(upload.progress * 100)}%</span>
            </p>
            <Progress value={upload.progress} label={`Uploading ${name}`} />
            <button
              type="button"
              className="btn btn-quiet justify-self-center"
              onClick={upload.cancel}
            >
              Cancel
            </button>
          </div>
        ) : (
          <>
            <FileButton onFile={take} mayPick={() => askPromise() !== null} testId="file-input">
              <FileIcon />
              Choose a file
            </FileButton>
            <p className="text-soft">
              or drop it here. MP3, WAV, M4A, FLAC, MP4 and most others
              {config ? `, up to ${formatBytes(config.maxUploadBytes)} and ${minutes} minutes` : ""}
              .
            </p>
          </>
        )}
      </div>
      {upload.problem ? <Problem testId="upload-error">{upload.problem}</Problem> : null}
    </section>
  );
}
