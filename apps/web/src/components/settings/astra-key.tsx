import { type AstraStatus, SaveAstraKeySchema } from "@fretsight/schema";
import { useRef, useState } from "react";
import { api } from "../../lib/api/client.ts";
import { RequestError } from "../../lib/api/errors.ts";
import { useAstraChange } from "../../lib/api/mutations.ts";
import { failureMessage } from "../../lib/messages.ts";
import { Field } from "../ui/field.tsx";
import { Problem } from "../ui/screens.tsx";
import { UseButton } from "./use-button.tsx";

function payer({ source, keyHint }: AstraStatus): string {
  if (source === "own") return "Your own key pays for your songs and questions.";
  if (source === "endpoint")
    return keyHint === null
      ? "Plucky uses your own AI right now. Saving a key switches to OpenAI."
      : "Plucky uses your own AI right now, so this key pays for nothing.";
  return keyHint === null
    ? "There is no key for your account yet, so Plucky is off."
    : "Plucky is off. Your key is still here.";
}

/** Add, replace or delete the key. What was typed goes to the server and is kept nowhere else. */
export function AstraKey({ status }: { status: AstraStatus }) {
  const hasOwnKey = status.keyHint !== null;
  const [replacing, setReplacing] = useState(false);
  const remove = useAstraChange(() => api.deleteAstraKey());
  const [news, setNews] = useState("");

  return (
    <div className="grid max-w-xl gap-4">
      <p data-testid="astra-source" data-source={status.source}>
        {payer(status)}
      </p>
      {hasOwnKey && status.source !== "own" ? <UseButton provider="openai" /> : null}
      {hasOwnKey ? (
        <div className="key-row" data-testid="astra-key">
          <p>
            <span className="field-label">Your key</span>
            <span className="key-hint" data-testid="astra-key-hint">
              <span aria-hidden="true">••••••••</span>
              <span className="sr-only">ends in </span>
              {status.keyHint}
            </span>
          </p>
          {replacing ? null : (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setNews("");
                  setReplacing(true);
                }}
                data-testid="astra-key-replace"
              >
                Replace
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate(undefined, {
                    onSuccess: () => setNews("Your key is deleted from this server."),
                  })
                }
                data-testid="astra-key-delete"
              >
                {remove.isPending ? "Deleting…" : "Delete"}
              </button>
            </div>
          )}
        </div>
      ) : null}
      {remove.error ? <Problem>{failureMessage(remove.error)}</Problem> : null}
      {!hasOwnKey || replacing ? (
        <KeyForm
          isReplacing={hasOwnKey}
          onSaved={() => {
            setReplacing(false);
            setNews("OpenAI accepted the key. It is saved.");
          }}
          onCancel={hasOwnKey ? () => setReplacing(false) : null}
        />
      ) : null}
      <p role="status" className="text-sm" data-testid="astra-key-news">
        {news}
      </p>
    </div>
  );
}

interface KeyFormProps {
  isReplacing: boolean;
  onSaved: () => void;
  onCancel: (() => void) | null;
}

function KeyForm({ isReplacing, onSaved, onCancel }: KeyFormProps) {
  const form = useRef<HTMLFormElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Reads the field when it runs: a key passed as input would stay in the mutation cache.
  const save = useAstraChange(() => {
    const parsed = SaveAstraKeySchema.safeParse({
      key: form.current && new FormData(form.current).get("key"),
    });
    return parsed.success ? api.saveAstraKey(parsed.data.key) : Promise.reject(new NotAKey());
  });

  return (
    <form
      ref={form}
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        setProblem(null);
        save.mutate(undefined, {
          onSuccess: () => {
            form.current?.reset();
            onSaved();
          },
          onError: (error) => setProblem(keyFormMessage(error)),
        });
      }}
    >
      <Field
        label={isReplacing ? "New key" : "Your OpenAI key"}
        name="key"
        type="password"
        required
        // Keeps browsers from offering to save it as the password for this site.
        autoComplete="off"
        spellCheck={false}
        maxLength={400}
        placeholder="sk-…"
        error={problem}
        hint="We ask OpenAI whether it works before saving it. That is free."
        onChange={() => setProblem(null)}
        data-testid="astra-key-input"
      />
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          className="btn btn-main"
          disabled={save.isPending}
          data-testid="astra-key-save"
        >
          {save.isPending ? "Checking with OpenAI…" : "Save key"}
        </button>
        {onCancel ? (
          <button type="button" className="btn" onClick={onCancel}>
            Keep the old one
          </button>
        ) : null}
      </div>
    </form>
  );
}

class NotAKey extends Error {}

function keyFormMessage(error: unknown): string {
  if (error instanceof NotAKey)
    return "That does not look like an OpenAI key. They start with sk- and are quite long.";
  const code = error instanceof RequestError ? error.code : null;
  if (code === "astra_key_rejected")
    return "OpenAI did not accept this key for GPT-6.3 Astra and GPT-6.2 Sol. Check that all of it is there, and that its project may use both models.";
  if (code === "astra_failed")
    return "OpenAI could not be reached to check the key, so it was not saved. Try again.";
  return failureMessage(error);
}
