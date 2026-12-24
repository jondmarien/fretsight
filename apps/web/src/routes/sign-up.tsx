import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useLocation, useNavigate } from "@tanstack/react-router";
import { AuthPage } from "../components/auth/auth-page.tsx";
import { Field } from "../components/ui/field.tsx";
import { Problem } from "../components/ui/screens.tsx";
import { signUp } from "../lib/auth.ts";
import { formText } from "../lib/forms.ts";
import { useTitle } from "../lib/use-title.ts";

export const Route = createFileRoute("/sign-up")({ component: SignUpPage });

function SignUpPage() {
  // Invite links carry the code after the #, which browsers never send to a server or its logs.
  const code = useLocation({ select: (location) => location.hash });
  useTitle("Create your account");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const register = useMutation({
    mutationFn: signUp,
    onSuccess: async () => {
      // Everything, because the last person here may have been someone else.
      queryClient.removeQueries();
      await navigate({ to: "/" });
    },
  });

  return (
    <AuthPage
      title="Create your account"
      intro="This is a private server. You need an invite code from the person who runs it."
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          register.mutate({
            inviteCode: formText(form, "inviteCode"),
            name: formText(form, "name"),
            email: formText(form, "email"),
            password: formText(form, "password"),
          });
        }}
      >
        <Field
          label="Invite code"
          name="inviteCode"
          defaultValue={code}
          autoComplete="off"
          spellCheck={false}
          required
          data-testid="invite-code"
        />
        <Field label="Name" name="name" autoComplete="name" required data-testid="name" />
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
          autoComplete="new-password"
          minLength={8}
          maxLength={128}
          required
          hint="At least 8 characters."
          data-testid="password"
        />
        {register.error ? <Problem testId="auth-error">{register.error.message}</Problem> : null}
        <button
          type="submit"
          className="btn btn-main mt-1 min-h-12"
          disabled={register.isPending}
          data-testid="sign-up-submit"
        >
          {register.isPending ? "Creating…" : "Create account"}
        </button>
      </form>
      <p>
        Already have one?{" "}
        <Link to="/sign-in" className="link">
          Sign in
        </Link>
      </p>
    </AuthPage>
  );
}
