import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { z } from "zod";
import { AuthPage } from "../components/auth/auth-page.tsx";
import { Field } from "../components/ui/field.tsx";
import { Problem } from "../components/ui/screens.tsx";
import { signIn } from "../lib/auth.ts";
import { formText, localPath } from "../lib/forms.ts";
import { useTitle } from "../lib/use-title.ts";

export const Route = createFileRoute("/sign-in")({
  validateSearch: z.object({ next: z.string().optional().catch(undefined) }),
  component: SignInPage,
});

function SignInPage() {
  const { next } = Route.useSearch();
  useTitle("Sign in");
  const router = useRouter();
  const queryClient = useQueryClient();
  const login = useMutation({
    mutationFn: signIn,
    onSuccess: () => {
      // Everything, because the last person here may have been someone else.
      queryClient.removeQueries();
      router.history.push(localPath(next));
    },
  });

  return (
    <AuthPage title="Welcome back" intro="Your songs are where you left them.">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          login.mutate({ email: formText(form, "email"), password: formText(form, "password") });
        }}
      >
        <Field
          label="Email"
          name="email"
          type="email"
          autoComplete="username"
          required
          data-testid="email"
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          data-testid="password"
        />
        {login.error ? <Problem testId="auth-error">{login.error.message}</Problem> : null}
        <button
          type="submit"
          className="btn btn-main mt-1 min-h-12"
          disabled={login.isPending}
          data-testid="sign-in-submit"
        >
          {login.isPending ? "Signing in…" : "Sign in"}
        </button>
      </form>
      <p>
        Got an invite code?{" "}
        <Link to="/sign-up" className="link">
          Create an account
        </Link>
      </p>
    </AuthPage>
  );
}
