import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { failureMessage } from "../../lib/messages.ts";
import { WarnIcon } from "./icons.tsx";

export function NotFoundScreen() {
  return (
    <main className="mx-auto grid min-h-[60dvh] max-w-xl content-center gap-4 p-6">
      <h1 className="text-3xl">Nothing here</h1>
      <p className="text-lg text-soft">This page or song does not exist, or it is not yours.</p>
      <Link to="/" className="btn btn-main justify-self-start">
        Go to your songs
      </Link>
    </main>
  );
}

export function ErrorScreen({ error, reset }: { error: unknown; reset?: () => void }) {
  return (
    <main className="mx-auto grid min-h-[60dvh] max-w-xl content-center gap-4 p-6" role="alert">
      <h1 className="text-3xl">This page did not load</h1>
      <p className="text-lg text-soft">{failureMessage(error)}</p>
      <button
        type="button"
        className="btn btn-main justify-self-start"
        onClick={() => (reset ? reset() : window.location.reload())}
      >
        Try again
      </button>
    </main>
  );
}

export function Problem({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <div className="notice" data-tone="danger" role="alert" data-testid={testId}>
      <span className="text-danger">
        <WarnIcon />
      </span>
      {children}
    </div>
  );
}
