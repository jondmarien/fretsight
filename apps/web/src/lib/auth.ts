import { queryOptions } from "@tanstack/react-query";
import { createAuthClient } from "better-auth/client";
import { inferAdditionalFields } from "better-auth/client/plugins";
import { z } from "zod";
import { RequestError } from "./api/errors.ts";
import { request } from "./api/transport.ts";
import { DEMO } from "./demo.ts";

const authClient = createAuthClient({
  // It brings a `fetch` of its own, which would look for a server in the demo as well.
  ...(DEMO
    ? {
        fetchOptions: {
          customFetchImpl: (url: string | URL | Request, init?: RequestInit) =>
            request(url instanceof Request ? url.url : String(url), init ?? {}),
        },
      }
    : {}),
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
  id: string;
  name: string;
  email: string;
  isAdmin: boolean;
}

export class AuthError extends Error {
  override readonly name = "AuthError";
}

interface AuthAnswer<T> {
  data: T;
  error: { status: number; code?: string | undefined } | null;
}

/** The client passes on whatever `fetch` throws, such as "Failed to fetch". Say it our way. */
export async function askAuth<T>(request: () => Promise<AuthAnswer<T>>): Promise<T> {
  const answer = await request().catch(() => null);
  if (!answer) throw new AuthError(authMessage(0, undefined));
  if (answer.error) throw new AuthError(authMessage(answer.error.status, answer.error.code));
  return answer.data;
}

/** Null = signed out. A server that does not answer is an error, not a sign-out. */
async function fetchUser(): Promise<SessionUser | null> {
  const { data, error } = await authClient.getSession().catch(() => {
    throw new RequestError("offline", 0, "No answer from the server");
  });
  if (error) {
    if (error.status === 401) return null;
    throw new RequestError(error.status ? "internal" : "offline", error.status, "No session");
  }
  if (!data) return null;
  const { id, name, email, role } = SessionUserSchema.parse(data.user);
  return { id, name, email, isAdmin: role === "admin" };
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
  await askAuth(() => authClient.signIn.email(credentials));
}

export async function signUp(
  details: Credentials & { name: string; inviteCode: string },
): Promise<void> {
  const { inviteCode, ...account } = details;
  await askAuth(() =>
    authClient.signUp.email(account, { headers: { "x-invite-code": inviteCode } }),
  );
}

export async function signOut(): Promise<void> {
  await askAuth(() => authClient.signOut());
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
