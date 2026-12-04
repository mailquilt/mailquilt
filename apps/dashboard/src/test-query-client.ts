import { createQueryClient } from "./router.tsx";

/**
 * Builds a dashboard `QueryClient` through `createQueryClient()` so tests keep
 * production's `SignInRequired` session re-check and error caches, while
 * disabling query retries by default (or running them with zero delay when
 * `retry: true`).
 */
export const createTestQueryClient = ({
  retry = false,
}: {
  readonly retry?: boolean;
} = {}) => {
  const queryClient = createQueryClient();
  const defaults = queryClient.getDefaultOptions();

  queryClient.setDefaultOptions({
    ...defaults,
    queries: {
      ...defaults.queries,
      retry: retry ? defaults.queries?.retry : false,
      retryDelay: 0,
    },
  });

  return queryClient;
};
