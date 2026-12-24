import type { RearrangeRequest, SongDetail } from "@fretsight/schema";
import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "./client.ts";
import { songKey, songsQuery } from "./queries.ts";
import type { UploadOptions } from "./upload.ts";

function remember(client: QueryClient, song: SongDetail): void {
  client.setQueryData(songKey(song.id), song);
  void client.invalidateQueries({ queryKey: songsQuery.queryKey, exact: true });
}

export function useAttachAudio(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ file, ...options }: UploadOptions & { file: Blob }) =>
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
