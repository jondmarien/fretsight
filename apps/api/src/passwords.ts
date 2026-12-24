import { randomBytes } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import { type Db, writeTransaction } from "./db/client.ts";
import { account, session, user } from "./db/schema.ts";

/** How Better Auth marks the account row that holds an email user's password. */
const CREDENTIAL = "credential";

/**
 * Gives an account a new random password and signs it out everywhere. Returns null when no account has
 * this email. There is no email server to send a reset link, so whoever runs the server passes it on.
 */
export async function resetPassword(db: Db, email: string, now: number): Promise<string | null> {
  const password = randomBytes(15).toString("base64url");
  const hash = await hashPassword(password);
  const found = writeTransaction(db, (tx) => {
    const owner = tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, email.trim().toLowerCase()))
      .get();
    if (!owner) return false;
    const at = new Date(now);
    const credential = and(eq(account.userId, owner.id), eq(account.providerId, CREDENTIAL));
    const changed = tx
      .update(account)
      .set({ password: hash, updatedAt: at })
      .where(credential)
      .returning({ id: account.id })
      .all();
    // A crash during sign-up can leave a user without this row, and their invite is already spent.
    if (changed.length === 0)
      tx.insert(account)
        .values({
          id: crypto.randomUUID(),
          accountId: owner.id,
          providerId: CREDENTIAL,
          userId: owner.id,
          password: hash,
          createdAt: at,
          updatedAt: at,
        })
        .run();
    tx.delete(session).where(eq(session.userId, owner.id)).run();
    return true;
  });
  return found ? password : null;
}
