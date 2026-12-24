import { and, eq, gt, isNull } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import { invite, user } from "./db/schema.ts";
import { isToken, newToken, sha256 } from "./security.ts";

const INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export function createInvite(db: Db, now: number): { code: string; expiresAt: number } {
  const code = newToken();
  const expiresAt = now + INVITE_TTL_MS;
  db.insert(invite)
    .values({ id: crypto.randomUUID(), codeHash: sha256(code), createdAt: now, expiresAt })
    .run();
  return { code, expiresAt };
}

/**
 * The id of an unused, unexpired invite. This only gives an early, friendly answer; the unique index on
 * `user.inviteId` is what stops two people from using one code.
 */
export function findOpenInvite(db: Db, code: string | undefined, now: number): string | null {
  if (!isToken(code)) return null;
  const row = db
    .select({ id: invite.id })
    .from(invite)
    .leftJoin(user, eq(user.inviteId, invite.id))
    .where(and(eq(invite.codeHash, sha256(code)), gt(invite.expiresAt, now), isNull(user.id)))
    .get();
  return row?.id ?? null;
}
