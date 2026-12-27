import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { createRouter as createTanStackRouter } from "@tanstack/react-router";

import { isApiErrorTag } from "./api-errors.ts";
import { retryUnlessSignedOut } from "./api.ts";
import { notifySignInRequired } from "./auth/auth-client.ts";
import { Crash } from "./layout/crash.tsx";
import { routeTree } from "./routeTree.gen";
import { parseRawSearch, stringifyRawSearch } from "./search-in-url.ts";

const sessionEnded = (error: Error) => isApiErrorTag(error, "SignInRequired");

const checkSessionIfEnded = (error: Error) => {
  if (sessionEnded(error)) {
    notifySignInRequired();
  }
};

const DEFAULT_QUERY_STALE_MS = 15_000;

/**
 * The dashboard's one query client. A request the API refuses with
 * `SignInRequired` isn't retried, and has the session checked again, so a
 * session that ended anywhere sends the person to sign in through
 * `SignedInOnly` instead of leaving a page or form to report a failure.
 */
export const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        retry: retryUnlessSignedOut,
        staleTime: DEFAULT_QUERY_STALE_MS,
      },
    },
    mutationCache: new MutationCache({ onError: checkSessionIfEnded }),
    queryCache: new QueryCache({ onError: checkSessionIfEnded }),
  });

export const getRouter = () => {
  const queryClient = createQueryClient();

  const router = createTanStackRouter({
    context: { queryClient },
    routeTree,
    scrollRestoration: true,
    defaultErrorComponent: Crash,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    parseSearch: parseRawSearch,
    stringifySearch: stringifyRawSearch,
    Wrap: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });

  return router;
};

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }

  interface HistoryState {
    /**
     * The address a verification link was just sent to. Kept in history
     * state, not the URL, so it never reaches server logs.
     */
    verificationEmail?: string;
    /** Set on the way from first-run setup, to Instance settings (which then welcomes the new instance admin) or, when its sign-in failed, to sign-in. */
    justSetUp?: boolean;
  }
}
