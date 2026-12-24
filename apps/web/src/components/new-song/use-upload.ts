import type { ServerConfig } from "@fretsight/schema";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { api } from "../../lib/api/client.ts";
import { formatBytes } from "../../lib/format.ts";
import { failureMessage } from "../../lib/messages.ts";

interface Take {
  file: Blob;
  title: string;
  source: "upload" | "recording";
}

/** Sends a file, with progress and cancel. `problem` is ready to show. */
export function useUpload(config: ServerConfig | undefined, onCreated: (id: string) => void) {
  const abort = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState(0);
  const [tooLarge, setTooLarge] = useState(false);
  const upload = useMutation({
    mutationFn: ({ file, title, source }: Take) => {
      abort.current = new AbortController();
      return api.createFromFile(file, {
        title,
        source,
        onProgress: setProgress,
        signal: abort.current.signal,
      });
    },
    onSuccess: ({ id }) => onCreated(id),
  });

  const cancelled = upload.error instanceof DOMException && upload.error.name === "AbortError";
  return {
    progress,
    sending: upload.isPending,
    problem: tooLarge
      ? `That file is larger than the ${formatBytes(config?.maxUploadBytes ?? 0)} this server allows.`
      : upload.error && !cancelled
        ? failureMessage(upload.error)
        : null,
    send(take: Take) {
      const over = config !== undefined && take.file.size > config.maxUploadBytes;
      setTooLarge(over);
      setProgress(0);
      if (!over) upload.mutate(take);
    },
    cancel: () => abort.current?.abort(),
  };
}
