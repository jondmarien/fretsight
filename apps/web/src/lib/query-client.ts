import { QueryCache, QueryClient } from "@tanstack/react-query";
import { RequestError } from "./api/errors.ts";
import { shouldRetry } from "./api/queries.ts";
import { sessionQuery } from "./auth.ts";

/**
 * `onSignedOut` runs when the server no longer knows us, for example because the session ran out.
 * Failed edits are left out: they stay on screen and can be sent again after signing in elsewhere.
 */
export function createQueryClient(onSignedOut: () => void): QueryClient {
  const client: QueryClient = new QueryClient({
    defaultOptions: { queries: { retry: shouldRetry, staleTime: 5000 } },
    queryCache: new QueryCache({
      onError: (error) => {
        if (!(error instanceof RequestError && error.code === "unauthorized")) return;
        client.setQueryData(sessionQuery.queryKey, null);
        onSignedOut();
      },
    }),
  });
  return client;
}
