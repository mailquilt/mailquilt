import type { Organization } from "@repo/domain";
import { useQueryClient } from "@tanstack/react-query";
import { Navigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef } from "react";

import { callApi } from "../api.ts";
import { authClient } from "../auth/auth-client.ts";
import {
  OrganizationsContext,
  useOrganizationsController,
} from "../organizations/organizations.tsx";
import { FrameLoading } from "./frame.tsx";
import { PageLoadFailed } from "./page-states.tsx";
import { AccountContext } from "./session-gates.tsx";

type SettledOrganizations =
  | { readonly ok: true; readonly value: readonly Organization[] }
  | { readonly ok: false; readonly error: unknown };

interface BootOrganizationsFetch {
  readonly controller: AbortController;
  readonly settled: Promise<SettledOrganizations>;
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

const startBootOrganizationsFetch = () => {
  const controller = new AbortController();

  return {
    controller,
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
    error: sessionError,
    isPending: sessionPending,
    isRefetching: sessionRefetching,
    refetch: refetchSession,
  } = authClient.useSession();

  const queryClient = useQueryClient();
  const account = session?.user ?? null;
  const signedOut = !sessionPending && !session && !sessionError;

  const bootFetchRef = useRef<BootOrganizationsFetch | null>(null);
  const previousUserIdRef = useRef<string | null>(null);

  const abortBootFetch = useCallback(() => {
    bootFetchRef.current?.controller.abort();
    bootFetchRef.current = null;
  }, []);

  useEffect(() => {
    if (sessionPending && bootFetchRef.current === null) {
      bootFetchRef.current = startBootOrganizationsFetch();
    }
  }, [sessionPending]);

  useEffect(() => abortBootFetch, [abortBootFetch]);

  // WARNING: discard any unconsumed boot fetch if another session request starts mid-load, so a response fetched under an earlier cookie can never populate a different account's cache.
  useEffect(() => {
    const signal = authClient.$store.atoms.$sessionSignal;

    if (!signal) {
      return;
    }

    return signal.listen(() => {
      abortBootFetch();
    });
  }, [abortBootFetch]);

  useEffect(() => {
    const currentUserId = account?.id ?? null;

    if (signedOut) {
      previousUserIdRef.current = null;
      abortBootFetch();
      queryClient.clear();
    } else if (!session && sessionError) {
      abortBootFetch();
    } else if (currentUserId !== null) {
      if (
        previousUserIdRef.current !== null &&
        previousUserIdRef.current !== currentUserId
      ) {
        abortBootFetch();
        queryClient.clear();
      }

      previousUserIdRef.current = currentUserId;
    }
  }, [
    abortBootFetch,
    account?.id,
    queryClient,
    session,
    sessionError,
    signedOut,
  ]);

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
      account?.id ?? null,
      consumeBootFetch,
      sessionRefetching
    );

  const retrySession = useCallback(() => {
    abortBootFetch();
    void refetchSession();
    bootFetchRef.current = startBootOrganizationsFetch();
  }, [abortBootFetch, refetchSession]);

  if (sessionPending) {
    return <FrameLoading />;
  }

  if (!session && sessionError) {
    return (
      <PageLoadFailed
        description="Check your connection, then try again. You haven’t been signed out."
        onRetry={retrySession}
        title="Mailquilt couldn’t check your session"
      />
    );
  }

  if (!session) {
    return <Navigate replace to="/sign-in" />;
  }

  if (organizationsLoading) {
    return <FrameLoading />;
  }

  return (
    <AccountContext value={session.user}>
      <OrganizationsContext value={organizationsState}>
        {children}
      </OrganizationsContext>
    </AccountContext>
  );
};
