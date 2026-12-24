import { queryOptions } from "@tanstack/react-query";
import { createAuthClient } from "better-auth/client";
import { inferAdditionalFields } from "better-auth/client/plugins";
import { z } from "zod";
import { RequestError } from "./api/errors.ts";

const authClient = createAuthClient({
  plugins: [
    inferAdditionalFields({ user: { role: { type: "string", input: false, required: false } } }),
  ],
});

const SessionUserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.string().nullish(),
});

export interface SessionUser {
  name: string;
  email: string;
  isAdmin: boolean;
}

export class AuthError extends Error {
  override readonly name = "AuthError";
}

/** Null = signed out. A server that does not answer is an error, not a sign-out. */
async function fetchUser(): Promise<SessionUser | null> {
  const { data, error } = await authClient.getSession();
  if (error) {
    if (error.status === 401) return null;
    throw new RequestError(error.status ? "internal" : "offline", error.status, "No session");
  }
  if (!data) return null;
  const { name, email, role } = SessionUserSchema.parse(data.user);
  return { name, email, isAdmin: role === "admin" };
}

export const sessionQuery = queryOptions({
  queryKey: ["session"],
  queryFn: fetchUser,
  staleTime: 5 * 60_000,
});

export interface Credentials {
  email: string;
  password: string;
}

export async function signIn(credentials: Credentials): Promise<void> {
  const { error } = await authClient.signIn.email(credentials);
  if (error) throw new AuthError(authMessage(error.status, error.code));
}

export async function signUp(
  details: Credentials & { name: string; inviteCode: string },
): Promise<void> {
  const { inviteCode, ...account } = details;
  const { error } = await authClient.signUp.email(account, {
    headers: { "x-invite-code": inviteCode },
  });
  if (error) throw new AuthError(authMessage(error.status, error.code));
}

export async function signOut(): Promise<void> {
  const { error } = await authClient.signOut();
  if (error) throw new AuthError(authMessage(error.status, error.code));
}

export function authMessage(status: number, code: string | undefined): string {
  if (code === "INVALID_INVITE" || code === "FAILED_TO_CREATE_USER")
    return "This invite code does not work. It may have been used already. Ask for a new one.";
  if (code === "INVALID_EMAIL_OR_PASSWORD") return "That email and password do not match.";
  if (code?.startsWith("USER_ALREADY_EXISTS"))
    return "There is already an account with this email. Sign in instead.";
  if (code === "PASSWORD_TOO_SHORT") return "Use at least 8 characters for the password.";
  if (code === "PASSWORD_TOO_LONG") return "That password is too long. Use at most 128 characters.";
  if (code === "INVALID_EMAIL") return "That does not look like an email address.";
  if (status === 429) return "Too many attempts. Wait a minute and try again.";
  if (!status) return "The server cannot be reached. Check your connection.";
  return "That did not work. Try again.";
}
