import type { ServerConfig } from "@fretsight/schema";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { api } from "../../lib/api/client.ts";
import { songsQuery } from "../../lib/api/queries.ts";
import { formatBytes } from "../../lib/format.ts";
import { failureMessage } from "../../lib/messages.ts";
import type { Given } from "../library/promise-check.tsx";

interface Take extends Given {
  file: Blob;
  title: string;
  source: "upload" | "recording";
}

const letGo = (): boolean => false;

/**
 * Sends a file, with progress and cancel. `problem` is ready to show. Someone who goes elsewhere in
 * the app meanwhile is left there: the upload goes on and the song turns up in the library.
 */
export function useUpload(config: ServerConfig | undefined, onCreated: (id: string) => void) {
  const client = useQueryClient();
  const abort = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState(0);
  const [tooLarge, setTooLarge] = useState(false);
  const upload = useMutation({
    mutationFn: ({ file, title, source, promise }: Take) => {
      abort.current = new AbortController();
      return api.createFromFile(file, {
        title,
        source,
        ...(promise ? { promise } : {}),
        onProgress: setProgress,
        signal: abort.current.signal,
      });
    },
    onSuccess: () => client.invalidateQueries({ queryKey: songsQuery.queryKey, exact: true }),
  });
  useBlocker({ shouldBlockFn: letGo, enableBeforeUnload: upload.isPending });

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
      if (!over) upload.mutate(take, { onSuccess: ({ id }) => onCreated(id) });
    },
    cancel: () => abort.current?.abort(),
  };
}
