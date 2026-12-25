import type { UserChange, UserView } from "@fretsight/schema";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId } from "react";
import { useChangeUser } from "../../lib/api/mutations.ts";
import { usersQuery } from "../../lib/api/queries.ts";
import { failureMessage } from "../../lib/messages.ts";
import { Problem } from "../ui/screens.tsx";

interface Setting {
  /** Names the test ids. */
  name: string;
  isOn: (user: UserView) => boolean;
  change: (on: boolean) => UserChange;
  /** Shown below the name, over the full width. */
  details?: (user: UserView) => ReactNode;
}

/** For the admin: everyone with an account, and one switch for each of them. */
export function UserSwitches({ setting }: { setting: Setting }) {
  const { data: users, error, refetch } = useQuery(usersQuery);
  return (
    <>
      {users ? (
        <ul className="user-list" data-testid={`${setting.name}-users`}>
          {users.map((user) => (
            <UserRow key={user.id} user={user} setting={setting} />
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
    </>
  );
}

function UserRow({ user, setting }: { user: UserView; setting: Setting }) {
  const id = useId();
  const change = useChangeUser(user.id);
  // Shows the choice at once. If the server refuses, the switch goes back and says why.
  const isOn = setting.isOn(change.isPending ? { ...user, ...change.variables } : user);
  return (
    <li data-testid={`${setting.name}-user`}>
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
          disabled={change.isPending}
          onClick={() => change.mutate(setting.change(!setting.isOn(user)))}
          data-testid={`${setting.name}-user-switch`}
        />
      )}
      {setting.details ? <div className="basis-full">{setting.details(user)}</div> : null}
      {change.error ? (
        <div className="basis-full">
          <Problem>{failureMessage(change.error)}</Problem>
        </div>
      ) : null}
    </li>
  );
}
