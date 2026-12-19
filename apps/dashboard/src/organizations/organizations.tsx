import type {
  Organization,
  OrganizationId,
  ProviderConnection,
  SendingDomain,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Redacted } from "effect";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import { isApiErrorTag } from "../api-errors.ts";
import { callApi, loadingFirstTime, updateQueryData } from "../api.ts";
import { sendingDomainsKey } from "../domains/domains-api.ts";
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
    throw new Error("Organizations are only known inside SignedInApp");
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
    isApiErrorTag(query.error, "SignInRequired") &&
    sessionRefetching;

  const loading = loadingFirstTime(query) || awaitingSignOut;

  return { loading, state };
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
    onSuccess: async (created) => {
      // WARNING: record that the new Organization has no Provider Connections or Sending Domains before choosing it, or Home swaps to its loader and loses the setup step's focus move.
      await Promise.all([
        updateQueryData<readonly Organization[]>(
          queryClient,
          queryKey,
          (organizations = []) =>
            organizations.some((organization) => organization.id === created.id)
              ? organizations.map((organization) =>
                  organization.id === created.id ? created : organization
                )
              : [...organizations, created]
        ),
        updateQueryData<readonly ProviderConnection[]>(
          queryClient,
          connectionsKey(created.id),
          []
        ),
        updateQueryData<readonly SendingDomain[]>(
          queryClient,
          sendingDomainsKey(created.id),
          []
        ),
      ]);
      choose(created.id);
      // WARNING: don't await the reload, or the dialog stays busy, and can't be closed, after the Organization already exists.
      void queryClient.invalidateQueries({ queryKey });
    },
  });
};

const useKeepOrganization = () => {
  const queryClient = useQueryClient();
  const queryKey = organizationsQueryKey(useAccount().id);

  return (saved: Organization) =>
    // WARNING: a list request sent before the save would answer with the old Organization and undo this write, so it's cancelled first.
    updateQueryData<readonly Organization[]>(
      queryClient,
      queryKey,
      (organizations = []) =>
        organizations.map((organization) =>
          organization.id === saved.id ? saved : organization
        )
    );
};

/**
 * Saves the postal address every Campaign of the Organization ends with, and
 * writes the saved Organization into the cached list, so a page that checks
 * for it, such as a Campaign's, sees it at once.
 */
export const useUpdatePostalAddress = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const keep = useKeepOrganization();

  return useMutation({
    mutationFn: (postalAddress: string) =>
      callApi((client) =>
        client.organizations.updatePostalAddress({
          params: { organizationId },
          payload: { postalAddress },
        })
      ),
    onSuccess: async (saved) => {
      await keep(saved);
      void queryClient.invalidateQueries({
        predicate: (query) => {
          const [root, orgId, area, scope, , kind] = query.queryKey;

          return (
            root === "organizations" &&
            orgId === organizationId &&
            area === "campaigns" &&
            scope === "one" &&
            kind === "preview"
          );
        },
      });
    },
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
 * Runs live CNAME verification for the Organization's configured Tracking
 * Domain and writes the updated Organization into the cached list.
 */
export const useVerifyTrackingDomain = (organizationId: OrganizationId) => {
  const keep = useKeepOrganization();

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.organizations.verifyTrackingDomain({
          params: { organizationId },
        })
      ),
    onSuccess: keep,
  });
};

/**
 * Previews or publishes the Tracking Domain CNAME record to Cloudflare DNS
 * using a one-time API token (never stored), and updates the cached
 * Organization after apply.
 */
export const usePublishTrackingDomainCloudflareDns = (
  organizationId: OrganizationId
) => {
  const keep = useKeepOrganization();

  return useMutation({
    mutationFn: (payload: {
      readonly apiToken: Redacted.Redacted<string>;
      readonly mode: "preview" | "apply";
    }) =>
      callApi((client) =>
        client.organizations.publishTrackingDomainCloudflareDns({
          params: { organizationId },
          payload,
        })
      ),
    onSuccess: async (result) => {
      if (result.mode === "apply") {
        await keep(result.organization);
      }
    },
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
      await updateQueryData<readonly Organization[]>(
        queryClient,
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
