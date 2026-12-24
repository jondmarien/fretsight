import { useMutation } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { CopyField } from "../../../components/ui/copy-field.tsx";
import { Problem } from "../../../components/ui/screens.tsx";
import { api } from "../../../lib/api/client.ts";
import { sessionQuery } from "../../../lib/auth.ts";
import { failureMessage } from "../../../lib/messages.ts";
import { useTitle } from "../../../lib/use-title.ts";

export const Route = createFileRoute("/_authed/_shell/invites")({
  beforeLoad: async ({ context }) => {
    const user = await context.queryClient.query(sessionQuery);
    if (!user?.isAdmin) redirect({ throw: true, to: "/" });
  },
  component: InvitesPage,
});

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "long" });

function InvitesPage() {
  useTitle("Invite someone");
  const create = useMutation({ mutationFn: () => api.createInvite() });
  const invite = create.data;
  return (
    <main className="mx-auto grid w-full max-w-5xl content-start gap-6 px-4 pt-6 pb-16 sm:px-6 sm:pt-10">
      <div className="grid gap-2">
        <h1 className="text-3xl">Invite someone</h1>
        <p className="max-w-[60ch] text-soft">
          Each invite makes one account. The new person gets a library of their own and cannot see
          your songs.
        </p>
      </div>
      {invite ? (
        <div className="grid max-w-2xl gap-3">
          <CopyField
            label="Invite link"
            value={`${window.location.origin}/sign-up#${invite.code}`}
            testId="invite-link"
          />
          <p className="text-sm text-soft">
            Copy it now, it is not shown again. It works once, until{" "}
            {dateFormat.format(invite.expiresAt)}.
          </p>
        </div>
      ) : null}
      {create.error ? <Problem>{failureMessage(create.error)}</Problem> : null}
      <button
        type="button"
        className={`btn justify-self-start ${invite ? "" : "btn-main"}`}
        disabled={create.isPending}
        onClick={() => create.mutate()}
        data-testid="create-invite"
      >
        {invite ? "Create another" : "Create an invite link"}
      </button>
    </main>
  );
}
