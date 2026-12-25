import { UserSwitches } from "./user-switches.tsx";

const SETTING = {
  name: "astra",
  isOn: (user: { sharedAstra: boolean }) => user.sharedAstra,
  change: (sharedAstra: boolean) => ({ sharedAstra }),
};

/** For the admin: whose songs and questions the server's own key pays for. */
export function ServerKeyUsers({ hasServerKey }: { hasServerKey: boolean }) {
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
      <UserSwitches setting={SETTING} />
    </section>
  );
}
