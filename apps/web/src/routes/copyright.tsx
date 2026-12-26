import type { ServerConfig } from "@fretsight/schema";
import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { BrandMark } from "../components/ui/brand-mark.tsx";
import { NotFoundScreen } from "../components/ui/screens.tsx";
import { ThemeButton } from "../components/ui/theme-button.tsx";
import { configQuery } from "../lib/api/queries.ts";
import { useTitle } from "../lib/use-title.ts";

export const Route = createFileRoute("/copyright")({ component: CopyrightPage });

type Contact = NonNullable<ServerConfig["copyrightContact"]>;

/** Open to everybody: the people who complain have no account. */
function CopyrightPage() {
  useTitle("Copyright and complaints");
  const { data: config } = useSuspenseQuery(configQuery);
  if (!config.copyrightContact) return <NotFoundScreen />;
  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr]">
      <header className="flex min-h-11 items-center justify-between px-4 pt-2 sm:px-6">
        <Link to="/" className="flex items-center gap-2.5 text-lg font-bold">
          <BrandMark />
          Plucksight
        </Link>
        <ThemeButton />
      </header>
      <main className="mx-auto w-full max-w-5xl px-4 pt-6 pb-16 sm:px-6 sm:pt-10">
        <CopyrightText contact={config.copyrightContact} />
      </main>
    </div>
  );
}

/** What the law in Canada and the United States wants to see in a complaint. */
const NEEDED = [
  "Your name, address and email, and for whom you write.",
  "The work it is about, and what your right in it is.",
  "Where it is: the title, the name on the account, or anything else that helps us to find it.",
  "What is wrong, and the date and time when you noticed it.",
  "That you believe in good faith that nobody who may decide about it, and no law, allows this use.",
  "That what you write is true and, under penalty of perjury, that you may act for the owner. Sign it: typing your full name is enough.",
];

function mailLink(email: string): string {
  const body = NEEDED.map((line, index) => `${index + 1}. ${line}\n\n`).join("\n");
  return `mailto:${email}?subject=${encodeURIComponent("Copyright complaint")}&body=${encodeURIComponent(body)}`;
}

function CopyrightText({ contact }: { contact: Contact }) {
  return (
    <article className="legal">
      <h1 className="text-3xl">Copyright and complaints</h1>
      <p>
        We respect the work of musicians, and the people who use this service have to do so too.
        Recordings and tabs are private here: nobody but the person who added a song can open it.
      </p>

      <h2>If your rights are concerned</h2>
      <p>
        Write to{" "}
        <a className="link" href={mailLink(contact.email)} data-testid="copyright-email">
          {contact.email}
        </a>
        . Please include:
      </p>
      <ol>
        {NEEDED.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ol>
      <p>Please leave out offers to settle and requests for money.</p>

      <h2>What we do</h2>
      <ul>
        <li>
          We pass your message on to the person who added the song, without delay. We tell you when
          that is done, or why it was not possible.
        </li>
        <li>
          If the complaint is complete and we have no reason to doubt it, we also remove the song.
        </li>
        <li>We keep a record of it for at least 6 months.</li>
        <li>People who keep breaking the rules lose their account.</li>
      </ul>

      <h2>If your song was removed</h2>
      <p>
        If you think that it was a mistake, write to the same address. Say which song it was, why
        you may use it, and how we can reach you. We pass this on to the person who complained.
      </p>
      <p>Please do not send false complaints or false answers. That can make you liable.</p>

      {contact.name || contact.address ? (
        <>
          <h2>Who runs this server</h2>
          <address data-testid="copyright-operator">
            {contact.name ? <span>{contact.name}</span> : null}
            {contact.address ? <span>{contact.address}</span> : null}
          </address>
        </>
      ) : null}
    </article>
  );
}
