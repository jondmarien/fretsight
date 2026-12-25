import { randomBytes } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { type FileHandle, open, readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { HttpError } from "../errors.ts";

/** `src` is whatever a user sent and is only ever given to the worker. `m4a` is a worker's track. */
export type MediaType = "src" | "m4a";

export const FILE_NAME = /^[0-9a-f]{32}\.(src|m4a)$/;
/** What Windows reports while someone still has the file open, for example a running download. */
const FILE_BUSY = new Set(["EBUSY", "EPERM", "EACCES"]);
const UNLINK_DELAYS_MS = [50, 150, 400];

export interface WriteLimits {
  maxBytes: number;
  /** The request's `Content-Length`, if it had one. Trusted only as a reason to refuse. */
  declaredBytes: number | null;
  /** Longest wait for the next chunk. */
  idleMs: number;
  /** Longest time for the whole body, however steadily it trickles in. */
  totalMs: number;
}

interface ChunkReader {
  read(): Promise<{ done: boolean; value?: Uint8Array | undefined }>;
}

export const DEFAULT_TIMEOUTS = { idleMs: 30_000, totalMs: 30 * 60_000 };

const tooLarge = (maxBytes: number): HttpError =>
  new HttpError(
    413,
    "too_large",
    `The file is too large. The limit is ${Math.floor(maxBytes / 1024 / 1024)} MB.`,
  );
const tooSlow = (): HttpError =>
  new HttpError(408, "invalid_request", "The upload stopped or took too long. Try again.");
const incomplete = (): HttpError =>
  new HttpError(400, "invalid_request", "The upload did not arrive completely. Try again.");

const errorCode = (error: unknown): string | undefined =>
  error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;

/** A flat folder of files with random names. The database decides which of them mean something. */
export class MediaStore {
  constructor(
    private readonly folder: string,
    private readonly unlinkFile: (path: string) => Promise<void> = unlink,
  ) {
    mkdirSync(folder, { recursive: true });
  }

  file(name: string): Bun.BunFile {
    return Bun.file(this.#path(name));
  }

  /** Streams a body to a new file and returns its name. On any failure nothing is left behind. */
  async write(
    body: ReadableStream<Uint8Array> | null,
    type: MediaType,
    limits: WriteLimits,
  ): Promise<string> {
    if ((limits.declaredBytes ?? 0) > limits.maxBytes) throw tooLarge(limits.maxBytes);
    if (!body) throw new HttpError(400, "invalid_request", "The upload is empty.");

    const name = `${randomBytes(16).toString("hex")}.${type}`;
    const reader = body.getReader();
    let handle: FileHandle | undefined;
    try {
      handle = await open(this.#path(name), "wx");
      const size = await copy(reader, handle, limits);
      if (limits.declaredBytes !== null && size !== limits.declaredBytes) throw incomplete();
      if (size === 0) throw new HttpError(400, "invalid_request", "The upload is empty.");
      await handle.close();
      return name;
    } catch (error) {
      // Not awaited: a stalled client may never acknowledge the cancel.
      reader.cancel().catch(() => undefined);
      await handle?.close().catch(() => undefined);
      await this.remove([name]);
      throw error;
    }
  }

  /**
   * Never fails. A file that Windows keeps locked after a few tries stays on disk with nothing
   * pointing at it, and the sweeper deletes it later.
   */
  async remove(names: readonly string[]): Promise<void> {
    await Promise.all(names.map((name) => this.#removeOne(name)));
  }

  /** 0 for a file that is not there. */
  size(name: string): number {
    return statSync(this.#path(name), { throwIfNoEntry: false })?.size ?? 0;
  }

  /** Every stored file, how large it is and when it was last written. */
  async list(): Promise<{ name: string; bytes: number; modifiedAt: number }[]> {
    const names = (await readdir(this.folder)).filter((name) => FILE_NAME.test(name));
    const files = await Promise.all(
      names.map(async (name) => {
        const info = await stat(this.#path(name)).catch(() => null);
        return info ? [{ name, bytes: info.size, modifiedAt: info.mtimeMs }] : [];
      }),
    );
    return files.flat();
  }

  async #removeOne(name: string): Promise<void> {
    const path = this.#path(name);
    for (const delay of [...UNLINK_DELAYS_MS, null]) {
      try {
        await this.unlinkFile(path);
        return;
      } catch (error) {
        if (delay === null || !FILE_BUSY.has(errorCode(error) ?? "")) return;
        await Bun.sleep(delay);
      }
    }
  }

  #path(name: string): string {
    if (!FILE_NAME.test(name)) throw new Error("Not a media file name");
    return join(this.folder, name);
  }
}

async function copy(reader: ChunkReader, handle: FileHandle, limits: WriteLimits): Promise<number> {
  const deadline = performance.now() + limits.totalMs;
  let size = 0;
  for (;;) {
    const wait = Math.min(limits.idleMs, deadline - performance.now());
    if (wait <= 0) throw tooSlow();
    const { done, value } = await readWithin(reader, wait);
    if (done || !value) return size;
    size += value.byteLength;
    if (size > limits.maxBytes) throw tooLarge(limits.maxBytes);
    for (let written = 0; written < value.byteLength;)
      written += (await handle.write(value, written)).bytesWritten;
  }
}

async function readWithin(reader: ChunkReader, ms: number) {
  const timeout = Promise.withResolvers<never>();
  const timer = setTimeout(() => timeout.reject(tooSlow()), ms);
  const read = reader.read().catch(() => {
    throw incomplete();
  });
  try {
    return await Promise.race([read, timeout.promise]);
  } finally {
    clearTimeout(timer);
  }
}
