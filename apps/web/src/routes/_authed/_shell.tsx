import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, Outlet, useNavigate } from "@tanstack/react-router";
import { BrandMark } from "../../components/ui/brand-mark.tsx";
import { ThemeButton } from "../../components/ui/theme-button.tsx";
import { sessionQuery, signOut } from "../../lib/auth.ts";

export const Route = createFileRoute("/_authed/_shell")({ component: ShellLayout });

function ShellLayout() {
  const { data: user } = useSuspenseQuery(sessionQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const leave = async (): Promise<void> => {
    await signOut();
    queryClient.clear();
    await navigate({ to: "/sign-in" });
  };

  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr]">
      <header className="app-header flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2 sm:px-6">
        <Link
          to="/"
          className="mr-auto flex items-center gap-2.5 rounded-sm py-1 text-lg font-bold"
        >
          <BrandMark />
          Fretsight
        </Link>
        {user?.isAdmin ? (
          <Link to="/invites" className="btn btn-quiet" data-testid="nav-invites">
            Invite
          </Link>
        ) : null}
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() => void leave()}
          data-testid="sign-out"
        >
          Sign out
        </button>
        <ThemeButton />
      </header>
      <Outlet />
    </div>
  );
}
