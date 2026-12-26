import { type AstraStatus, endpointUrl } from "@fretsight/schema";
import { useMutation } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { api } from "../../lib/api/client.ts";
import { useAstraChange } from "../../lib/api/mutations.ts";
import { formText } from "../../lib/forms.ts";
import { failureMessage } from "../../lib/messages.ts";
import { BAD_ADDRESS, isSameAddress, PRESETS, testResult } from "../../lib/own-ai.ts";
import { Field } from "../ui/field.tsx";
import { Problem } from "../ui/screens.tsx";
import { UseButton } from "./use-button.tsx";

/** With more than these, a list to type in is faster than buttons. */
const MAX_BUTTONS = 12;

function inUse({ source, endpoint }: AstraStatus): string {
  if (source === "endpoint" && endpoint) return `Plucky uses your own AI: ${endpoint.model}.`;
  if (source === "own")
    return endpoint
      ? "Plucky uses your OpenAI key right now."
      : "Plucky uses your OpenAI key right now. Saving your own AI switches to it.";
  return "Your own AI is not set up yet.";
}

/** Set up an AI that somebody runs on their own computer, or any server that speaks the same. */
export function OwnAi({ status }: { status: AstraStatus }) {
  const { endpoint, source } = status;
  const form = useRef<HTMLFormElement>(null);
  const listId = useId();
  const checkId = useId();
  const [url, setUrl] = useState(endpoint?.url ?? "");
  const [model, setModel] = useState(endpoint?.model ?? "");
  const [checkSongs, setCheckSongs] = useState(endpoint?.checkSongs ?? false);
  const [badAddress, setBadAddress] = useState(false);
  const [noModel, setNoModel] = useState(false);
  const [news, setNews] = useState("");

  // Both read the key when they run: passed as input, it would stay in the mutation cache.
  const typedKey = (): { key?: string } => {
    const key = form.current ? formText(new FormData(form.current), "endpoint-key") : "";
    return key === "" ? {} : { key };
  };
  const test = useMutation({
    mutationFn: async (asked: { url: string; model: string }) =>
      api.testEndpoint({ url: asked.url, model: asked.model || null, ...typedKey() }),
  });
  const save = useAstraChange(() =>
    api.saveEndpoint({ url, model: model.trim(), checkSongs, ...typedKey() }),
  );
  const forgetKey = useAstraChange(() => api.deleteEndpointKey());
  const remove = useAstraChange(() => api.deleteEndpoint());
  const busy = test.isPending || save.isPending || forgetKey.isPending || remove.isPending;

  /** What was said before was about something else. */
  const changed = (): void => {
    test.reset();
    save.reset();
    forgetKey.reset();
    setNews("");
    setBadAddress(false);
    setNoModel(false);
  };
  const hasAddress = (): boolean => {
    const good = endpointUrl(url) !== null;
    setBadAddress(!good);
    return good;
  };
  const submit = (): void => {
    setNews("");
    setNoModel(model.trim() === "");
    if (!hasAddress() || model.trim() === "") return;
    save.mutate(undefined, {
      onSuccess: (next) => {
        form.current?.reset();
        setUrl(next.endpoint?.url ?? url);
        setNews("Saved. Plucky uses your own AI from now on.");
      },
    });
  };

  const models = test.data?.models ?? [];
  // An answer about one model says nothing about the next one.
  const tested = test.variables?.model;
  const result = test.data && tested === model.trim() ? testResult(test.data, tested) : null;
  const keyStays = isSameAddress(url, endpoint?.url);
  return (
    <div className="grid max-w-xl gap-4" data-testid="own-ai">
      <p data-testid="own-ai-state" data-source={source}>
        {inUse(status)}
      </p>
      {endpoint && source !== "endpoint" ? <UseButton provider="endpoint" /> : null}
      <form
        ref={form}
        className="grid gap-5"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="grid gap-2">
          <Field
            label="Address"
            name="endpoint-url"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={500}
            placeholder={PRESETS[0].url}
            value={url}
            error={badAddress ? BAD_ADDRESS : null}
            hint="As seen from the computer that runs Plucksight. If that is in Docker, write host.docker.internal instead of localhost."
            onChange={(event) => {
              setUrl(event.target.value);
              changed();
            }}
            data-testid="own-ai-url"
          />
          <div className="chips" role="group" aria-label="Usual addresses">
            {PRESETS.map((preset) => (
              <button
                key={preset.name}
                type="button"
                className="chip"
                aria-pressed={url === preset.url}
                onClick={() => {
                  setUrl(preset.url);
                  changed();
                }}
              >
                {preset.name}
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-2">
          <Field
            label="Key, if it needs one"
            name="endpoint-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            maxLength={1000}
            hint={
              !endpoint?.hasKey
                ? "Ollama, LM Studio and llama.cpp need none unless you set one there."
                : keyStays
                  ? "A key is saved for this address. Leave this empty to keep it."
                  : "The saved key belongs to the old address. It is deleted when you save, so enter it again if this one needs it."
            }
            onChange={changed}
            data-testid="own-ai-key"
          />
          {endpoint?.hasKey && keyStays ? (
            <button
              type="button"
              className="link justify-self-start text-sm"
              disabled={busy}
              onClick={() => {
                setNews("");
                forgetKey.mutate(undefined, {
                  onSuccess: () => setNews("The key is deleted from this server."),
                });
              }}
              data-testid="own-ai-key-delete"
            >
              Delete the saved key
            </button>
          ) : null}
        </div>
        <div className="grid gap-2">
          <Field
            label="Model"
            name="endpoint-model"
            list={listId}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={200}
            placeholder="qwen3.5:4b"
            value={model}
            error={noModel ? "Write the name of a model. A test shows which ones there are." : null}
            hint="Its name on that server. It needs a context length of 8,192 tokens or more."
            onChange={(event) => {
              setModel(event.target.value);
              // The list of models stays, because choosing from it is no news about the server.
              setNoModel(false);
              setNews("");
            }}
            data-testid="own-ai-model"
          />
          <datalist id={listId}>
            {models.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          {models.length > 0 && models.length <= MAX_BUTTONS ? (
            <div className="chips" role="group" aria-label="Models on this server">
              {models.map((name) => (
                <button
                  key={name}
                  type="button"
                  className="chip"
                  aria-pressed={model === name}
                  onClick={() => {
                    setModel(name);
                    setNoModel(false);
                  }}
                  data-testid="own-ai-found"
                >
                  {name}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="promise">
          <input
            id={checkId}
            type="checkbox"
            checked={checkSongs}
            aria-describedby={`${checkId}-note`}
            onChange={(event) => {
              setCheckSongs(event.target.checked);
              setNews("");
            }}
            data-testid="own-ai-songs"
          />
          <label htmlFor={checkId}>Let it go over the chords and notes of new songs too</label>
          <p id={`${checkId}-note`} className="text-sm text-soft">
            Better left off with a small model: in our test none of three gave a usable answer, and
            a wrong one can make a tab worse. Without a graphics card a whole song will not finish
            in time.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn btn-main" disabled={busy} data-testid="own-ai-save">
            {save.isPending ? "Saving…" : "Save"}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              setNews("");
              if (hasAddress()) test.mutate({ url, model: model.trim() });
            }}
            data-testid="own-ai-test"
          >
            {test.isPending ? "Testing…" : "Test connection"}
          </button>
          {endpoint ? (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: (next) => {
                    form.current?.reset();
                    setUrl("");
                    setModel("");
                    setCheckSongs(false);
                    setNews(
                      next.source === "own"
                        ? "Your own AI is deleted here. Plucky uses your OpenAI key again."
                        : "Your own AI is deleted here, so Plucky is off.",
                    );
                  },
                })
              }
              data-testid="own-ai-delete"
            >
              {remove.isPending ? "Deleting…" : "Delete"}
            </button>
          ) : null}
        </div>
      </form>
      {test.error ? <Problem>{failureMessage(test.error)}</Problem> : null}
      {save.error ? <Problem>{failureMessage(save.error)}</Problem> : null}
      {forgetKey.error ? <Problem>{failureMessage(forgetKey.error)}</Problem> : null}
      {remove.error ? <Problem>{failureMessage(remove.error)}</Problem> : null}
      {result?.tone === "bad" ? (
        <Problem testId="own-ai-problem">
          <p className="min-w-0 flex-1">{result.message}</p>
        </Problem>
      ) : null}
      <p role="status" className="text-sm" data-testid="own-ai-news">
        {test.isPending
          ? "Asking the server. The first answer can take a while, because the model has to be loaded."
          : news || (result?.tone === "good" ? result.message : "")}
      </p>
    </div>
  );
}
