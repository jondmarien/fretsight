import type { UserStorage, UserView } from "@fretsight/schema";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useRemoveAudio } from "../../lib/api/mutations.ts";
import { RequestError } from "../../lib/api/errors.ts";
import { configQuery, storageQuery } from "../../lib/api/queries.ts";
import { formatBytes, keptFor } from "../../lib/format.ts";
import { failureMessage } from "../../lib/messages.ts";
import { Dialog } from "../ui/dialog.tsx";
import { Problem } from "../ui/screens.tsx";
import { UserSwitches } from "./user-switches.tsx";

type StoredSong = UserStorage["songs"][number];

const SETTING = {
  name: "keep-audio",
  isOn: (user: UserView) => user.keepAudio,
  change: (keepAudio: boolean) => ({ keepAudio }),
  details: (user: UserView) => <Usage user={user} />,
};
const total = (songs: StoredSong[]): number => songs.reduce((sum, song) => sum + song.bytes, 0);

/** For the admin: how much audio everybody has, whose stays for good, and what can go. */
export function AudioStorage() {
  const { data: config } = useQuery(configQuery);
  const { data: storage, error } = useQuery(storageQuery);
  const time = keptFor(config?.mediaTtlHours);
  return (
    <section className="grid max-w-xl gap-4" aria-labelledby="audio-storage">
      <h2 id="audio-storage" className="text-xl font-bold">
        Audio storage
      </h2>
      {storage ? (
        <p data-testid="storage-total">
          <strong>{formatBytes(total(storage.flatMap(({ songs }) => songs)))}</strong> of audio on
          this server.
        </p>
      ) : null}
      {error ? <Problem>{failureMessage(error)}</Problem> : null}
      <p className="max-w-[62ch]">
        Recordings are deleted after {time}. For everyone you switch on here they stay until the
        song is deleted, or you delete the audio below. A song of 4 minutes takes about 25 MB.
      </p>
      {config ? (
        <p className="max-w-[62ch]">
          Everybody but you can have {formatBytes(config.maxAudioBytes)} of audio. After that they
          cannot add new songs or recordings until there is room again. Nothing is deleted for it.
        </p>
      ) : null}
      <UserSwitches setting={SETTING} />
      <p className="text-sm text-soft">
        If you switch someone off, the audio they have now stays for another {time}. Tabs and edits
        always stay.
      </p>
    </section>
  );
}

function Usage({ user }: { user: UserView }) {
  const { data: storage } = useQuery(storageQuery);
  const { data: config } = useQuery(configQuery);
  if (!storage) return null;
  const songs = storage.find(({ userId }) => userId === user.id)?.songs ?? [];
  if (songs.length === 0) return <p className="text-sm text-soft">No audio</p>;
  return (
    <details data-testid="storage-user">
      <summary className="cursor-pointer text-sm">
        <strong>{formatBytes(total(songs))}</strong>
        {config && !user.admin ? ` of ${formatBytes(config.maxAudioBytes)}` : ""} in{" "}
        {songs.length === 1 ? "one song" : `${songs.length} songs`}
      </summary>
      <ul className="stored-songs">
        {songs.map((song) => (
          <SongRow key={song.id} song={song} user={user} />
        ))}
      </ul>
    </details>
  );
}

function SongRow({ song, user }: { song: StoredSong; user: UserView }) {
  const [asking, setAsking] = useState(false);
  return (
    <li data-testid="stored-song">
      <span className="min-w-0 flex-1 truncate">
        {song.title}
        {song.artist ? <span className="text-soft">, {song.artist}</span> : null}
      </span>
      <span className="text-sm text-soft tabular-nums">{formatBytes(song.bytes)}</span>
      <button
        type="button"
        className="btn"
        onClick={() => setAsking(true)}
        aria-label={`Delete the audio of ${song.title}`}
        data-testid="remove-audio"
      >
        Delete audio
      </button>
      {asking ? <RemoveDialog song={song} user={user} onClose={() => setAsking(false)} /> : null}
    </li>
  );
}

const removeProblem = (error: Error): string =>
  error instanceof RequestError && error.code === "conflict"
    ? "This song is being worked on. Try again when it is done."
    : failureMessage(error);

interface RemoveDialogProps {
  song: StoredSong;
  user: UserView;
  onClose: () => void;
}

function RemoveDialog({ song, user, onClose }: RemoveDialogProps) {
  const remove = useRemoveAudio(song.id);
  return (
    <Dialog title="Delete this audio?" onClose={onClose}>
      <div className="grid gap-5">
        <p>
          The audio of <strong>{song.title}</strong> goes away and frees {formatBytes(song.bytes)}.
          The tab and all edits stay.
        </p>
        {user.admin ? (
          <p>You can add the recording again later.</p>
        ) : (
          <p>
            The song tells {user.name} that you deleted the audio to save space. They can add the
            recording again.
          </p>
        )}
        {remove.error ? <Problem>{removeProblem(remove.error)}</Problem> : null}
        <div className="flex flex-wrap justify-end gap-3">
          <button type="button" className="btn" onClick={onClose}>
            Keep it
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
            data-testid="confirm-remove-audio"
          >
            {remove.isPending ? "Deleting\u2026" : "Delete audio"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
