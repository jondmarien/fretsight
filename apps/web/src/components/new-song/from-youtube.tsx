import type { Promised, ServerConfig } from "@fretsight/schema";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../lib/api/client.ts";
import { songsQuery } from "../../lib/api/queries.ts";
import { looksLikeYouTube } from "../../lib/forms.ts";
import { failureMessage } from "../../lib/messages.ts";
import type { UploadPromise } from "../library/promise-check.tsx";
import { Field } from "../ui/field.tsx";

export interface NewSongProps {
  promise: UploadPromise;
  config: ServerConfig | undefined;
  onCreated: (songId: string) => void;
}

export function FromYouTube({ config, promise, onCreated }: NewSongProps) {
  const [url, setUrl] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const client = useQueryClient();
  const create = useMutation({
    mutationFn: ({ link, promise }: { link: string; promise: Promised }) =>
      api.createFromYouTube(link, promise),
    onSuccess: () => client.invalidateQueries({ queryKey: songsQuery.queryKey, exact: true }),
  });

  return (
    <form
      className="grid items-start gap-3 sm:grid-cols-[1fr_auto]"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!looksLikeYouTube(url)) {
          setProblem("That is not a link to a YouTube video.");
          return;
        }
        const promised = promise.use();
        if (promised)
          create.mutate(
            { link: url.trim(), promise: promised },
            { onSuccess: (song) => onCreated(song.id) },
          );
      }}
    >
      <Field
        label="YouTube link"
        type="url"
        inputMode="url"
        autoComplete="off"
        placeholder="https://www.youtube.com/watch?v=…"
        value={url}
        onChange={(event) => {
          setUrl(event.target.value);
          setProblem(null);
          create.reset();
        }}
        error={problem ?? (create.error ? failureMessage(create.error) : null)}
        hint={
          config?.ytdlpEnabled === false
            ? "This server does not download audio, so you will be asked for a file of the song next."
            : "If YouTube refuses the audio, you can add a file of the song instead."
        }
        data-testid="youtube-url"
      />
      <button
        type="submit"
        className="btn btn-main sm:mt-[1.875rem]"
        disabled={create.isPending || url.trim() === ""}
        data-testid="youtube-submit"
      >
        {create.isPending ? "Looking it up…" : "Use this link"}
      </button>
    </form>
  );
}
