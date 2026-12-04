import type {
  Organization,
  OrganizationId,
  ProviderConnection,
  SendingDomain,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Predicate } from "effect";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import { callApi, loadingFirstTime } from "../api.ts";
import { sendingDomainsKey } from "../domains/domains-api.ts";
import { FrameLoading } from "../layout/frame.tsx";
import { useAccount } from "../layout/session-gates.tsx";
import { connectionsKey } from "../providers/providers-api.ts";

export const organizationsQueryKey = (accountId: string) =>
  ["organizations", accountId] as const;

const STORAGE_KEY = "mailquilt.organization";

const readRemembered = () => {
  try {
    return (
      sessionStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(STORAGE_KEY)
    );
  } catch {
    return null;
  }
};

const remember = (organizationId: string) => {
  try {
    sessionStorage.setItem(STORAGE_KEY, organizationId);
    localStorage.setItem(STORAGE_KEY, organizationId);

    return true;
  } catch {
    return false;
  }
};

const keepForThisTab = (organizationId: string) => {
  try {
    sessionStorage.setItem(STORAGE_KEY, organizationId);

    return true;
  } catch {
    return false;
  }
};

interface OrganizationsState {
  readonly status: "ready" | "failed";
  readonly organizations: readonly Organization[];
  readonly active: Organization | null;
  readonly choose: (organizationId: string) => void;
  readonly retry: () => void;
  readonly retrying: boolean;
}

const NO_ORGANIZATIONS_KNOWN: readonly Organization[] = [];

export const OrganizationsContext = createContext<OrganizationsState | null>(
  null
);

const useOrganizationsState = () => {
  const state = useContext(OrganizationsContext);

  if (!state) {
    throw new Error(
      "Organizations are only known inside OrganizationsProvider"
    );
  }

  return state;
};

/**
 * Loads the signed-in person's Organizations and holds which one this tab
 * works in. When `accountId` is `null`, the query stays idle until the session
 * resolves; `consumeBootFetch` lets the signed-in app hand off an in-flight
 * Organizations request started in parallel with the session check.
 */
export const useOrganizationsController = (
  accountId: string | null,
  consumeBootFetch?: (
    signal: AbortSignal
  ) => Promise<readonly Organization[]> | null,
  sessionRefetching = false
) => {
  const [chosenId, setChosenId] = useState(readRemembered);

  const query = useQuery({
    enabled: accountId !== null,
    queryFn: ({ signal }) => {
      const boot = consumeBootFetch?.(signal);

      if (boot !== null && boot !== undefined) {
        return boot;
      }

      return callApi((client) => client.organizations.list(), signal);
    },
    queryKey: organizationsQueryKey(accountId ?? ""),
  });

  const choose = useCallback((organizationId: string) => {
    remember(organizationId);
    setChosenId(organizationId);
  }, []);

  const organizations = query.data;

  const active =
    organizations?.find((organization) => organization.id === chosenId) ??
    organizations?.[0] ??
    null;

  const activeId = active?.id;

  useEffect(() => {
    if (activeId !== undefined) {
      keepForThisTab(activeId);
    }
  }, [activeId]);

  const { refetch } = query;

  const retry = useCallback(() => {
    refetch();
  }, [refetch]);

  const retrying = query.isFetching;

  const state = useMemo(
    () =>
      ({
        active,
        choose,
        organizations: organizations ?? NO_ORGANIZATIONS_KNOWN,
        retry,
        retrying,
        status: organizations === undefined ? "failed" : "ready",
      }) satisfies OrganizationsState,
    [active, choose, organizations, retry, retrying]
  );

  // WARNING: keep showing the loading frame only while a 401 SignInRequired is actively re-checking the session, so OrganizationsUnavailable never flashes before sign-in, yet recovers with Try again if the re-check fails.
  const awaitingSignOut =
    organizations === undefined &&
    Predicate.isTagged(query.error, "SignInRequired") &&
    sessionRefetching;

  const loading = loadingFirstTime(query) || awaitingSignOut;

  return { loading, state };
};

/**
 * Loads the signed-in person's Organizations and holds which one this tab
 * works in. Wraps the signed-in pages, and shows them only once the list has
 * loaded, so no page draws "no Organization yet" and then changes its mind.
 * If it can't be loaded, the app shell stays and its page area says so
 * (`OrganizationsUnavailable`), with Try again.
 *
 * The choice is remembered per tab in session storage, so two tabs can work
 * in two Organizations (ADR 0007), and as the last choice in local storage,
 * for new tabs. A tab keeps whichever Organization it shows, chosen or not,
 * so another tab's later choice never moves it on reload. Where storage is
 * blocked, the choice lasts until the page reloads.
 */
export const OrganizationsProvider = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  const account = useAccount();
  const { loading, state } = useOrganizationsController(account.id);

  if (loading) {
    return <FrameLoading />;
  }

  return <OrganizationsContext value={state}>{children}</OrganizationsContext>;
};

/**
 * The signed-in person's Organizations and the one this tab works in: the
 * last one chosen, or their first if that one is gone. `null` until they
 * have one.
 */
export const useOrganizations = () => {
  const { active, choose, organizations } = useOrganizationsState();

  return { active, organizations, switchTo: choose };
};

/** Whether the list loaded, for the app shell; and Try again when it didn't. */
export const useOrganizationsStatus = () => {
  const { retry, retrying, status } = useOrganizationsState();

  return { retry, retrying, status };
};

/** Creates an Organization and switches this tab to it. */
export const useCreateOrganization = () => {
  const queryClient = useQueryClient();
  const { choose } = useOrganizationsState();
  const queryKey = organizationsQueryKey(useAccount().id);

  return useMutation({
    mutationFn: (name: string) =>
      callApi((client) => client.organizations.create({ payload: { name } })),
    onSuccess: (created) => {
      queryClient.setQueryData<readonly Organization[]>(
        queryKey,
        (organizations = []) => [...organizations, created]
      );
      // WARNING: record that the new Organization has no Provider Connections or Sending Domains before choosing it, or Home swaps to its loader and loses the setup step's focus move.
      queryClient.setQueryData<readonly ProviderConnection[]>(
        connectionsKey(created.id),
        []
      );
      queryClient.setQueryData<readonly SendingDomain[]>(
        sendingDomainsKey(created.id),
        []
      );
      choose(created.id);
      // WARNING: don't await the reload, or the dialog stays busy, and can't be closed, after the Organization already exists.
      void queryClient.invalidateQueries({ queryKey });
    },
  });
};

const useKeepOrganization = () => {
  const queryClient = useQueryClient();
  const queryKey = organizationsQueryKey(useAccount().id);

  return async (saved: Organization) => {
    // WARNING: a list request sent before the save would answer with the old Organization and undo this write, so it's cancelled first.
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData<readonly Organization[]>(
      queryKey,
      (organizations = []) =>
        organizations.map((organization) =>
          organization.id === saved.id ? saved : organization
        )
    );
  };
};

/**
 * Saves the postal address every Campaign of the Organization ends with, and
 * writes the saved Organization into the cached list, so a page that checks
 * for it, such as a Campaign's, sees it at once.
 */
export const useUpdatePostalAddress = (organizationId: OrganizationId) => {
  const keep = useKeepOrganization();

  return useMutation({
    mutationFn: (postalAddress: string) =>
      callApi((client) =>
        client.organizations.updatePostalAddress({
          params: { organizationId },
          payload: { postalAddress },
        })
      ),
    onSuccess: keep,
  });
};

/**
 * Saves or clears the custom hostname used for open and click tracking links,
 * and writes the saved Organization into the cached list so the Campaign form
 * sees the change at once.
 */
export const useUpdateTrackingDomain = (organizationId: OrganizationId) => {
  const keep = useKeepOrganization();

  return useMutation({
    mutationFn: (trackingDomain: string | null) =>
      callApi((client) =>
        client.organizations.updateTrackingDomain({
          params: { organizationId },
          payload: { trackingDomain },
        })
      ),
    onSuccess: keep,
  });
};

/**
 * Permanently deletes an Organization (owner-only, requires a recent sign-in),
 * removes it from the cached Organizations list, and invalidates the list.
 */
export const useDeleteOrganization = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const queryKey = organizationsQueryKey(useAccount().id);

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.organizations.delete({ params: { organizationId } })
      ),
    onSuccess: async () => {
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<readonly Organization[]>(
        queryKey,
        (organizations = []) =>
          organizations.filter(
            (organization) => organization.id !== organizationId
          )
      );
      void queryClient.invalidateQueries({ queryKey });
    },
  });
};
