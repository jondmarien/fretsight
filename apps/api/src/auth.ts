import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { and, eq, notExists } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Context } from "hono";
import type { Config } from "./config.ts";
import type { Db } from "./db/client.ts";
import * as schema from "./db/schema.ts";
import { HttpError } from "./errors.ts";
import { findOpenInvite } from "./invites.ts";
import { errorFields, type Logger } from "./log.ts";

const INVITE_HEADER = "x-invite-code";
/** Set by us on every request passed to Better Auth, replacing whatever the client sent. */
const ADDRESS_HEADER = "x-fretsight-client-address";

interface AuthDeps {
  db: Db;
  config: Pick<Config, "authSecret" | "publicOrigin">;
  log: Logger;
  now: () => number;
}

const inviteRefused = () =>
  new APIError("FORBIDDEN", {
    code: "INVALID_INVITE",
    message: "This invite code is not valid. Ask for a new one.",
  });

export function createAuth({ db, config, log, now }: AuthDeps) {
  const { user } = schema;

  /** The id of the invite whose code came with the request. */
  const requireInvite = (headers: Headers | undefined): string => {
    const id = findOpenInvite(db, headers?.get(INVITE_HEADER) ?? undefined, now());
    if (!id) throw inviteRefused();
    return id;
  };

  /** One statement, so two people signing up at once cannot both become the admin. */
  const promoteFirstUser = (id: string): void => {
    const other = alias(user, "other");
    const admins = db.select({ id: other.id }).from(other).where(eq(other.role, "admin"));
    db.update(user)
      .set({ role: "admin" })
      .where(and(eq(user.id, id), notExists(admins)))
      .run();
  };

  return betterAuth({
    database: drizzleAdapter(db, { provider: "sqlite", schema }),
    secret: config.authSecret,
    baseURL: config.publicOrigin,
    trustedOrigins: [config.publicOrigin],
    telemetry: { enabled: false },
    emailAndPassword: { enabled: true },
    user: {
      additionalFields: {
        role: { type: "string", input: false, required: false },
        inviteId: { type: "string", input: false, returned: false, required: false },
      },
    },
    advanced: {
      // The old name of the app: a new one would sign everybody out.
      cookiePrefix: "fretsight",
      useSecureCookies: config.publicOrigin.startsWith("https:"),
      ipAddress: { ipAddressHeaders: [ADDRESS_HEADER] },
    },
    rateLimit: {
      enabled: true,
      storage: "memory",
      window: 60,
      max: 120,
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-up/email": { window: 60, max: 10 },
        "/change-password": { window: 60, max: 10 },
        // Every page load asks for it, and a household or a proxy can share one address. It costs no
        // more than our own routes, which check the session the same way.
        "/get-session": false,
      },
    },
    hooks: {
      // Checked before anything else, so that without an invite the sign-up form neither says which
      // emails have accounts nor spends time hashing passwords.
      before: createAuthMiddleware((ctx) =>
        Promise.try(() => {
          if (ctx.path === "/sign-up/email") requireInvite(ctx.headers);
        }),
      ),
    },
    databaseHooks: {
      user: {
        create: {
          before: (data, ctx) =>
            Promise.try(() => ({ data: { ...data, inviteId: requireInvite(ctx?.headers) } })),
          after: (created) => Promise.try(promoteFirstUser, created.id),
        },
      },
    },
    // Unexpected errors come back to our own error handler. Otherwise the router prints them to the
    // console as they are, and a failed query carries the values it was given, such as password hashes.
    onAPIError: { throw: true },
    logger: {
      level: "warn",
      log: (level, message, ...details: unknown[]) => {
        const error = details.find((detail) => detail instanceof Error);
        log[level](`auth: ${message}`, error ? errorFields(error) : {});
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

export interface SessionUser {
  id: string;
  role: "admin" | "member";
}

export function handleAuth(auth: Auth, request: Request, address: string): Promise<Response> {
  const headers = new Headers(request.headers);
  headers.set(ADDRESS_HEADER, address);
  return auth.handler(new Request(request, { headers }));
}

export async function requireUser(auth: Auth, c: Context): Promise<SessionUser> {
  const session = await auth.api.getSession({
    headers: c.req.raw.headers,
    // Only `/api/auth/get-session` may extend a session, because only it can also renew the cookie.
    query: { disableRefresh: true },
  });
  if (!session) throw new HttpError(401, "unauthorized", "Sign in to continue.");
  return { id: session.user.id, role: session.user.role === "admin" ? "admin" : "member" };
}
