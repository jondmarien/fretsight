import type {
  AstraStatus,
  Promised,
  RearrangeRequest,
  SongDetail,
  UserChange,
  UserView,
} from "@fretsight/schema";
import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "./client.ts";
import {
  astraQuery,
  practiceQuery,
  songKey,
  songsQuery,
  storageQuery,
  usersQuery,
} from "./queries.ts";
import type { UploadOptions } from "./upload.ts";

function remember(client: QueryClient, song: SongDetail): void {
  client.setQueryData(songKey(song.id), song);
  void client.invalidateQueries({ queryKey: songsQuery.queryKey, exact: true });
}

export function useAttachAudio(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ file, ...options }: UploadOptions & { file: Blob; promise?: Promised }) =>
      api.attachAudio(id, file, options),
    onSuccess: (song) => remember(client, song),
  });
}

export function useRetrySong(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.retry(id),
    onSuccess: (song) => remember(client, song),
  });
}

export function useRearrange(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: RearrangeRequest & { revision: number }) => api.rearrange(id, request),
    onSuccess: (song) => remember(client, song),
    // A conflict means our copy is old. Fetch the new one so that the next try can work.
    onError: () => client.invalidateQueries({ queryKey: songKey(id) }),
  });
}

export function useDeleteSong(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.remove(id),
    onSuccess: async () => {
      client.removeQueries({ queryKey: songKey(id) });
      await client.invalidateQueries({ queryKey: songsQuery.queryKey, exact: true });
    },
  });
}

/** For every change to the saved loops of a song. */
export function useLoopChange<T, R>(songId: string, change: (input: T) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: () => client.invalidateQueries({ queryKey: practiceQuery(songId).queryKey }),
  });
}

/** For every change to the Astra settings. The server answers each one with the new status. */
export function useAstraChange<T = void>(change: (input: T) => Promise<AstraStatus>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: (status) => client.setQueryData(astraQuery.queryKey, status),
    // A key that was refused may still have changed what the server thinks of the old one.
    onError: () => client.invalidateQueries({ queryKey: astraQuery.queryKey }),
  });
}

export function useChangeUser(userId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: UserChange) => api.changeUser(userId, change),
    onSuccess: (user: UserView) =>
      client.setQueryData(usersQuery.queryKey, (users) =>
        users?.map((u) => (u.id === user.id ? user : u)),
      ),
  });
}

export function useRemoveAudio(songId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.removeAudio(songId),
    onSuccess: async () => {
      // It may be a song of the admin.
      void client.invalidateQueries({ queryKey: songKey(songId) });
      await client.invalidateQueries({ queryKey: storageQuery.queryKey });
    },
  });
}
