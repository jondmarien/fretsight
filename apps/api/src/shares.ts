import {
  type SharedSong,
  SharedSongSchema,
  type SongAnalysis,
  type ShareCreatedSchema,
} from "@fretsight/schema";
import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import { type Db, type Tx, writeTransaction } from "./db/client.ts";
import { share, song } from "./db/schema.ts";
import { HttpError, notFound } from "./errors.ts";
import { isToken, newToken, sha256 } from "./security.ts";

/** From `@fretsight/score`: the allow-listed public projection. */
export type ToSharedSong = (song: SongAnalysis) => SharedSong;

interface SharesDeps {
  db: Db;
  toSharedSong: ToSharedSong;
  now: () => number;
}

export class ShareService {
  constructor(private readonly deps: SharesDeps) {}

  /** Makes a new link. An older link for the song stops working. */
  create(ownerId: string, songId: string): z.infer<typeof ShareCreatedSchema> {
    const token = newToken();
    writeTransaction(this.deps.db, (tx) => {
      const { analyzed } = this.#owned(tx, ownerId, songId);
      if (!analyzed)
        throw new HttpError(409, "conflict", "Only a song that has been analyzed can be shared.");
      const link = { tokenHash: sha256(token), createdAt: this.deps.now() };
      tx.insert(share)
        .values({ songId, ...link })
        .onConflictDoUpdate({ target: share.songId, set: link })
        .run();
    });
    return { token, path: `/s/${token}` };
  }

  revoke(ownerId: string, songId: string): void {
    writeTransaction(this.deps.db, (tx) => {
      this.#owned(tx, ownerId, songId);
      tx.delete(share).where(eq(share.songId, songId)).run();
    });
  }

  open(token: string): SharedSong {
    if (!isToken(token)) throw notFound();
    const row = this.deps.db
      .select({ analysis: song.analysis })
      .from(share)
      .innerJoin(song, eq(song.id, share.songId))
      .where(eq(share.tokenHash, sha256(token)))
      .get();
    if (!row?.analysis) throw notFound();
    // The schema is strict, so a field added to the projection by mistake fails here, not in public.
    return SharedSongSchema.parse(this.deps.toSharedSong(row.analysis));
  }

  #owned(tx: Tx, ownerId: string, songId: string): { analyzed: boolean } {
    const row = tx
      .select({ analysis: song.analysis })
      .from(song)
      .where(and(eq(song.id, songId), eq(song.ownerId, ownerId)))
      .get();
    if (!row) throw notFound();
    return { analyzed: row.analysis !== null };
  }
}
