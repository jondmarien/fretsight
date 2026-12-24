import { RequestError, toRequestError } from "./errors.ts";

export interface UploadOptions {
  /** 0 to 1. */
  onProgress?: (share: number) => void;
  signal?: AbortSignal;
}

export type SendFile = (
  method: "POST" | "PUT",
  url: string,
  file: Blob,
  options: UploadOptions,
) => Promise<string>;

/** `fetch` still cannot report upload progress, and a 200 MB file needs it. */
export const sendFileWithProgress: SendFile = (method, url, file, { onProgress, signal }) =>
  new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const request = new XMLHttpRequest();
    const abort = (): void => request.abort();
    request.open(method, url);
    request.setRequestHeader("content-type", file.type || "application/octet-stream");
    request.setRequestHeader("accept", "application/json");
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total);
    });
    request.addEventListener("load", () => {
      if (request.status >= 200 && request.status < 300) resolve(request.responseText);
      else reject(toRequestError(request.status, request.responseText));
    });
    request.addEventListener("error", () =>
      reject(new RequestError("offline", 0, "The connection dropped during the upload")),
    );
    request.addEventListener("abort", () =>
      reject(new DOMException("Upload cancelled", "AbortError")),
    );
    request.addEventListener("loadend", () => signal?.removeEventListener("abort", abort));
    signal?.addEventListener("abort", abort);
    request.send(file);
  });
