import type { Organization } from "@repo/domain";
import type { QueryClient } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { callApi } from "../api.ts";
import {
  authClient,
  onSessionFetchStart,
  useRetryableSession,
} from "../auth/auth-client.ts";
import {
  clearSignInReturnPath,
  peekSignInReturnPath,
} from "../auth/next-path.ts";
import { clearVerificationEmail } from "../auth/verification-email-storage.ts";
import { useI18n, useT } from "../i18n/i18n-context.tsx";
import {
  clearRemembered,
  OrganizationsContext,
  useOrganizationsController,
} from "../organizations/organizations.tsx";
import { FrameLoading } from "./frame.tsx";
import { PageLoadFailed } from "./page-states.tsx";
import { Redirect } from "./redirect.tsx";
import { AccountContext } from "./session-gates.tsx";

const BETTER_AUTH_BROADCAST_KEY = "better-auth.message";

interface ClientAccountStore {
  lastUserId: string | null;
  readonly listeners: Set<() => void>;
}

const accountStores = new WeakMap<QueryClient, ClientAccountStore>();

const getAccountStore = (queryClient: QueryClient) => {
  let store = accountStores.get(queryClient);

  if (!store) {
    store = { lastUserId: null, listeners: new Set() };
    accountStores.set(queryClient, store);
  }

  return store;
};

const setLastAuthenticatedUser = (
  queryClient: QueryClient,
  userId: string | null
) => {
  const store = getAccountStore(queryClient);

  if (store.lastUserId === userId) {
    return;
  }

  store.lastUserId = userId;

  for (const listener of store.listeners) {
    listener();
  }
};

type SettledOrganizations =
  | { readonly ok: true; readonly value: readonly Organization[] }
  | { readonly ok: false; readonly error: unknown };

interface BootOrganizationsFetch {
  readonly controller: AbortController;
  readonly settled: Promise<SettledOrganizations>;
  pairedSessionFetchStarted: boolean;
}

const settleOrganizationsFetch = async (signal: AbortSignal) => {
  try {
    const value = await callApi(
      (client) => client.organizations.list(),
      signal
    );

    return { ok: true, value } satisfies SettledOrganizations;
  } catch (error) {
    return { error, ok: false } satisfies SettledOrganizations;
  }
};

const startBootOrganizationsFetch = (pairedSessionFetchStarted: boolean) => {
  const controller = new AbortController();

  return {
    controller,
    pairedSessionFetchStarted,
    settled: settleOrganizationsFetch(controller.signal),
  } satisfies BootOrganizationsFetch;
};

const awaitBootFetch = async (
  boot: BootOrganizationsFetch,
  signal: AbortSignal
) => {
  const onAbort = () => {
    boot.controller.abort();
  };

  if (signal.aborted) {
    boot.controller.abort();
  } else {
    signal.addEventListener("abort", onAbort, { once: true });
  }

  const result = await boot.settled;

  signal.removeEventListener("abort", onAbort);

  if (result.ok) {
    return result.value;
  }

  throw result.error;
};

/**
 * Loads the session and the Organizations list together behind one mounted
 * `FrameLoading` instance. Always waits for the session check to settle before
 * showing an error or redirecting, and clears cached data when signed out so
 * nothing from a previous account carries over.
 */
export const SignedInApp = ({ children }: { children: React.ReactNode }) => {
  const {
    data: session,
    isFailed: sessionFailed,
    isLoadingFirstTime: sessionLoadingFirstTime,
    isRefetching: sessionRefetching,
    isRetrying: sessionRetrying,
    isSignedOut: signedOut,
    retry: retrySessionCheck,
  } = useRetryableSession();

  const queryClient = useQueryClient();

  const account = useMemo(
    () =>
      session
        ? {
            ...session.user,
            signedInAt: session.session.createdAt,
          }
        : null,
    [session]
  );

  const currentUserId = account?.id ?? null;

  const bootFetchRef = useRef<BootOrganizationsFetch | null>(null);

  const subscribeAccountStore = useCallback(
    (listener: () => void) => {
      const store = getAccountStore(queryClient);
      store.listeners.add(listener);

      return () => {
        store.listeners.delete(listener);
      };
    },
    [queryClient]
  );

  const getLastAuthenticatedUser = useCallback(
    () => getAccountStore(queryClient).lastUserId,
    [queryClient]
  );

  const lastAuthenticatedUserId = useSyncExternalStore(
    subscribeAccountStore,
    getLastAuthenticatedUser,
    getLastAuthenticatedUser
  );

  const switchingAccounts =
    currentUserId !== null &&
    lastAuthenticatedUserId !== null &&
    lastAuthenticatedUserId !== currentUserId;

  const abortBootFetch = useCallback(() => {
    bootFetchRef.current?.controller.abort();
    bootFetchRef.current = null;
  }, []);

  useEffect(() => {
    if (sessionLoadingFirstTime && bootFetchRef.current === null) {
      const sessionFetchAlreadyInFlight =
        authClient.$store.atoms.session?.get().isRefetching === true;

      bootFetchRef.current = startBootOrganizationsFetch(
        sessionFetchAlreadyInFlight
      );
    }
  }, [sessionLoadingFirstTime]);

  useEffect(() => abortBootFetch, [abortBootFetch]);

  // WARNING: discard any unconsumed boot fetch if a replacement session fetch or cross-tab/focus/online refresh starts mid-load, so an earlier cookie's response never populates another account's cache.
  useEffect(() => {
    const signal = authClient.$store.atoms.$sessionSignal;

    const unsubscribeSignal = signal?.listen(() => {
      abortBootFetch();
    });

    const unsubscribeSessionFetch = onSessionFetchStart(() => {
      const boot = bootFetchRef.current;

      if (boot === null) {
        return;
      }

      if (!boot.pairedSessionFetchStarted) {
        boot.pairedSessionFetchStarted = true;

        return;
      }

      abortBootFetch();
    });

    const handleStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === BETTER_AUTH_BROADCAST_KEY) {
        abortBootFetch();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        abortBootFetch();
      }
    };

    const handleOnline = () => {
      abortBootFetch();
    };

    window.addEventListener("storage", handleStorage);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", handleOnline);

    return () => {
      unsubscribeSignal?.();
      unsubscribeSessionFetch();
      window.removeEventListener("storage", handleStorage);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", handleOnline);
    };
  }, [abortBootFetch]);

  const { syncAccountLocale } = useI18n();
  const t = useT("homeAuth");

  useEffect(() => {
    if (signedOut) {
      setLastAuthenticatedUser(queryClient, null);
      abortBootFetch();
      clearRemembered();
      clearVerificationEmail();
      syncAccountLocale(null);
      queryClient.clear();
      clearSignInReturnPath();
    } else if (sessionFailed && !sessionRetrying) {
      abortBootFetch();
    } else if (currentUserId !== null) {
      const previousUserId = getAccountStore(queryClient).lastUserId;

      if (previousUserId !== null && previousUserId !== currentUserId) {
        abortBootFetch();
        clearRemembered();
        clearSignInReturnPath();
        syncAccountLocale(null);
        queryClient.clear();
      }

      clearVerificationEmail();
      setLastAuthenticatedUser(queryClient, currentUserId);
    }
  }, [
    abortBootFetch,
    currentUserId,
    queryClient,
    sessionFailed,
    sessionRetrying,
    signedOut,
    syncAccountLocale,
  ]);

  useEffect(() => {
    if (account !== null && !switchingAccounts) {
      syncAccountLocale(account.uiLocale);
    }
  }, [account, switchingAccounts, syncAccountLocale]);

  const consumeBootFetch = useCallback((signal: AbortSignal) => {
    const boot = bootFetchRef.current;

    if (boot === null) {
      return null;
    }

    bootFetchRef.current = null;

    return awaitBootFetch(boot, signal);
  }, []);

  const { loading: organizationsLoading, state: organizationsState } =
    useOrganizationsController(
      switchingAccounts ? null : currentUserId,
      consumeBootFetch,
      sessionRefetching
    );

  // WARNING: if organizations were already fresh in cache on mount, queryFn skipped consuming bootFetchRef; discard it once loaded so a later invalidation fetches fresh data instead of replaying the stale boot response.
  useEffect(() => {
    if (
      !sessionLoadingFirstTime &&
      !organizationsLoading &&
      bootFetchRef.current !== null
    ) {
      abortBootFetch();
    }
  }, [abortBootFetch, organizationsLoading, sessionLoadingFirstTime]);

  const retrySession = useCallback(() => {
    abortBootFetch();
    retrySessionCheck();
    bootFetchRef.current = startBootOrganizationsFetch(false);
  }, [abortBootFetch, retrySessionCheck]);

  const [pendingReturnPath, setPendingReturnPath] = useState<string | null>(
    null
  );

  if (signedOut && pendingReturnPath === null) {
    const next = peekSignInReturnPath();

    if (next !== null) {
      setPendingReturnPath(next);
    }
  } else if (session && pendingReturnPath !== null) {
    setPendingReturnPath(null);
  }

  if (sessionLoadingFirstTime || switchingAccounts) {
    return <FrameLoading />;
  }

  if (sessionFailed) {
    return (
      <PageLoadFailed
        description={t("layoutSessionCheckFailedDescriptionSignedIn")}
        onRetry={retrySession}
        retrying={sessionRetrying}
        title={t("layoutSessionCheckFailedTitle")}
      />
    );
  }

  if (!session || account === null) {
    const returnTo = pendingReturnPath ?? peekSignInReturnPath();

    const signInHref =
      returnTo === null
        ? "/sign-in"
        : `/sign-in?next=${encodeURIComponent(returnTo)}`;

    return <Redirect href={signInHref} replace />;
  }

  if (organizationsLoading) {
    return <FrameLoading />;
  }

  return (
    <AccountContext value={account}>
      <OrganizationsContext value={organizationsState}>
        {children}
      </OrganizationsContext>
    </AccountContext>
  );
};
