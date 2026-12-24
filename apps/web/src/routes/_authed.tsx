import { createFileRoute, redirect } from "@tanstack/react-router";
import { sessionQuery } from "../lib/auth.ts";

/** Everything below needs an account. */
export const Route = createFileRoute("/_authed")({
  beforeLoad: async ({ context, location }) => {
    const user = await context.queryClient.query(sessionQuery);
    if (!user) redirect({ throw: true, to: "/sign-in", search: { next: location.href } });
  },
});
