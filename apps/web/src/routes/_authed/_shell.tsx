import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, Outlet, useNavigate } from "@tanstack/react-router";
import { BrandMark } from "../../components/ui/brand-mark.tsx";
import { SettingsIcon, TuningIcon } from "../../components/ui/icons.tsx";
import { Problem } from "../../components/ui/screens.tsx";
import { ThemeButton } from "../../components/ui/theme-button.tsx";
import { sessionQuery, signOut } from "../../lib/auth.ts";
import { DEMO } from "../../lib/demo.ts";

export const Route = createFileRoute("/_authed/_shell")({ component: ShellLayout });

function ShellLayout() {
  const { data: user } = useSuspenseQuery(sessionQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const leave = useMutation({
    mutationFn: signOut,
    onSuccess: async () => {
      queryClient.removeQueries();
      await navigate({ to: "/sign-in" });
    },
  });

  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr]">
      <header className="app-header flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2 max-sm:gap-x-0 max-sm:px-2.5 sm:px-6">
        <Link
          to="/"
          className="mr-auto flex items-center gap-2.5 rounded-sm py-1 text-lg font-bold"
        >
          <BrandMark />
          {/* A phone has no room for it beside the links. */}
          <span className={DEMO ? undefined : "max-sm:sr-only"}>Plucksight</span>
        </Link>
        {user?.isAdmin ? (
          <Link to="/invites" className="btn btn-quiet max-sm:px-2.5" data-testid="nav-invites">
            Invite
          </Link>
        ) : null}
        <Link
          to="/tuner"
          className="btn btn-quiet max-sm:px-2.5"
          title="Tuner"
          data-testid="nav-tuner"
        >
          <span className="sm:hidden">
            <TuningIcon />
          </span>
          <span className="max-sm:sr-only">Tuner</span>
        </Link>
        {DEMO ? null : (
          <>
            <Link
              to="/settings"
              className="btn btn-quiet max-sm:px-2.5"
              title="Settings"
              data-testid="nav-settings"
            >
              <span className="sm:hidden">
                <SettingsIcon />
              </span>
              <span className="max-sm:sr-only">Settings</span>
            </Link>
            <button
              type="button"
              className="btn btn-quiet max-sm:px-2.5"
              disabled={leave.isPending}
              onClick={() => leave.mutate()}
              data-testid="sign-out"
            >
              Sign out
            </button>
          </>
        )}
        <ThemeButton />
        {leave.error ? (
          <div className="basis-full">
            <Problem>You are still signed in. {leave.error.message}</Problem>
          </div>
        ) : null}
      </header>
      <Outlet />
    </div>
  );
}
