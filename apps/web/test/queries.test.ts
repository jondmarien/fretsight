import type { SongDetail } from "@fretsight/schema";
import { QueryClient } from "@tanstack/react-query";
import { expect, test } from "bun:test";
import { RequestError } from "../src/lib/api/errors.ts";
import { songKey, songQuery } from "../src/lib/api/queries.ts";
import { sessionQuery } from "../src/lib/auth.ts";
import { createQueryClient } from "../src/lib/query-client.ts";
import { demoSong } from "./demo-song.ts";

const detail = (revision: number, title: string): SongDetail => ({
  id: "s1",
  title,
  artist: null,
  status: "ready",
  source: "upload",
  youtube: null,
  durationMs: 41_250,
  error: null,
  job: null,
  createdAt: 1,
  updatedAt: 1,
  revision,
  analysis: { ...demoSong(), title },
  tracks: [],
  mediaExpiresAt: null,
  audioRemoved: false,
  shared: false,
  astra: null,
});

test("a slow poll that left before an edit was saved cannot bring the old song back", async () => {
  const client = new QueryClient();
  const { queryKey } = songQuery("s1");
  const poll = Promise.withResolvers<SongDetail>();
  const polling = client.fetchQuery({ ...songQuery("s1"), queryFn: () => poll.promise });
  client.setQueryData(queryKey, detail(5, "Edited"));
  poll.resolve(detail(4, "Before the edit"));
  await polling;
  expect(client.getQueryData(queryKey)).toMatchObject({ revision: 5, title: "Edited" });
});

test("an unchanged poll keeps the same objects, so nothing is drawn again", () => {
  const client = new QueryClient();
  const { queryKey } = songQuery("s1");
  client.setQueryDefaults(queryKey, songQuery("s1") as object);
  const first = client.setQueryData(queryKey, detail(5, "Song"));
  const second = client.setQueryData(queryKey, { ...detail(5, "Song"), shared: true });
  expect(second?.shared).toBe(true);
  expect(Object.is(second?.analysis, first?.analysis)).toBe(true);
});

test("a session that ran out signs out, any other failure does not", async () => {
  let signedOut = 0;
  const client = createQueryClient(() => void signedOut++);
  const user = { id: "u1", name: "Sam", email: "sam@example.com", isAdmin: false };
  client.setQueryData(sessionQuery.queryKey, user);
  const failWith = (error: RequestError) =>
    client
      .fetchQuery({ queryKey: songKey("s1"), queryFn: () => Promise.reject(error), retry: false })
      .catch(() => null);

  await failWith(new RequestError("offline", 0, "down"));
  expect(signedOut).toBe(0);
  expect(client.getQueryData(sessionQuery.queryKey)).toEqual(user);

  await failWith(new RequestError("unauthorized", 401, "expired"));
  expect(signedOut).toBe(1);
  expect(client.getQueryData(sessionQuery.queryKey)).toBeNull();
});
