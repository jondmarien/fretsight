import type { UserView } from "@fretsight/schema";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { useShareAstra } from "../../lib/api/mutations.ts";
import { usersQuery } from "../../lib/api/queries.ts";
import { failureMessage } from "../../lib/messages.ts";
import { Problem } from "../ui/screens.tsx";

/** For the admin: whose songs and questions the server's own key pays for. */
export function ServerKeyUsers({ hasServerKey }: { hasServerKey: boolean }) {
  const { data: users, error, refetch } = useQuery(usersQuery);
  return (
    <section className="grid max-w-xl gap-4" aria-labelledby="server-key">
      <h2 id="server-key" className="text-xl font-bold">
        Who may use the server's key
      </h2>
      <p className="max-w-[62ch]">
        The key in this server's own settings is paid by you. It works for you, and for everyone you
        switch on here. All of them share one monthly budget. Someone with a key of their own always
        uses that one.
      </p>
      {hasServerKey ? null : (
        <p className="text-sm text-soft" data-testid="no-server-key">
          This server has no key yet. Set <code>OPENAI_API_KEY</code> where it runs and start it
          again. The switches count from then on.
        </p>
      )}
      {users ? (
        <ul className="user-list" data-testid="astra-users">
          {users.map((user) => (
            <UserRow key={user.id} user={user} />
          ))}
        </ul>
      ) : error ? (
        <Problem>
          <p className="min-w-0 flex-1">{failureMessage(error)}</p>
          <button type="button" className="btn" onClick={() => void refetch()}>
            Try again
          </button>
        </Problem>
      ) : (
        <div className="skeleton h-28" role="status" aria-label="Loading accounts" />
      )}
      {users?.length === 1 ? (
        <p className="text-sm text-soft">
          Nobody else has an account yet.{" "}
          <Link to="/invites" className="link">
            Invite someone
          </Link>
        </p>
      ) : null}
    </section>
  );
}

function UserRow({ user }: { user: UserView }) {
  const id = useId();
  const share = useShareAstra(user.id);
  // Shows the choice at once. If the server refuses, the switch goes back and says why.
  const isOn = share.isPending ? share.variables : user.sharedAstra;
  return (
    <li data-testid="astra-user">
      <div className="min-w-0">
        <p id={id} className="truncate font-semibold">
          {user.name}
        </p>
        <p className="truncate text-sm text-soft">{user.email}</p>
      </div>
      {user.admin ? (
        <span className="text-sm text-soft">Admin, always on</span>
      ) : (
        <button
          type="button"
          role="switch"
          className="switch"
          aria-checked={isOn}
          aria-labelledby={id}
          disabled={share.isPending}
          onClick={() => share.mutate(!user.sharedAstra)}
          data-testid="astra-user-switch"
        />
      )}
      {share.error ? (
        <div className="basis-full">
          <Problem>{failureMessage(share.error)}</Problem>
        </div>
      ) : null}
    </li>
  );
}
