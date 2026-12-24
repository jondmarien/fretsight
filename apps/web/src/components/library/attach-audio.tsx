import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { useAttachAudio } from "../../lib/api/mutations.ts";
import { configQuery } from "../../lib/api/queries.ts";
import { formatBytes } from "../../lib/format.ts";
import { failureMessage } from "../../lib/messages.ts";
import { Progress } from "../ui/progress.tsx";
import { Problem } from "../ui/screens.tsx";
import { FileButton } from "./file-button.tsx";

/** Adds a recording to a song that has none, or whose files have been cleaned up. */
export function AttachAudio({ songId, children }: { songId: string; children: ReactNode }) {
  const { data: config } = useQuery(configQuery);
  const attach = useAttachAudio(songId);
  const [sent, setSent] = useState(0);
  const [tooLarge, setTooLarge] = useState(false);

  if (attach.isPending)
    return (
      <div className="grid w-full max-w-sm gap-1.5">
        <p className="text-sm">Uploading, {Math.round(sent * 100)}%</p>
        <Progress value={sent} label="Upload" />
      </div>
    );

  const problem = tooLarge
    ? `That file is too large. The limit here is ${formatBytes(config?.maxUploadBytes ?? 0)}.`
    : attach.error
      ? failureMessage(attach.error)
      : null;
  return (
    <div className="grid justify-items-start gap-3">
      <FileButton
        className="btn btn-main"
        testId="attach-audio-input"
        onFile={(file) => {
          const over = config !== undefined && file.size > config.maxUploadBytes;
          setTooLarge(over);
          if (over) return;
          setSent(0);
          attach.mutate({ file, onProgress: setSent });
        }}
      >
        {children}
      </FileButton>
      {problem ? <Problem>{problem}</Problem> : null}
    </div>
  );
}
