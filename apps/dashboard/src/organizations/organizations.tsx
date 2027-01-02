import type {
  AcquisitionAttribution,
  BrandKit,
  OnboardingGoal,
  Organization,
  OrganizationId,
  ProviderConnection,
  PublicArchiveSettingsInputValue,
  RecipientLocale,
  SendingDomain,
  SnoozePresetDay,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { DateTime, Option, Predicate, Schema } from "effect";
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
import { invalidateAllBillingQueries } from "../billing/billing-api.ts";
import { sendingDomainsKey } from "../domains/domains-api.ts";
import { useAccount } from "../layout/session-gates.tsx";
import { connectionsKey } from "../providers/providers-api.ts";
import {
  EMPTY_SIDEBAR_COUNTS,
  sidebarCountsKey,
} from "./sidebar-counts-api.ts";

export const organizationsQueryKey = (accountId: string) =>
  ["organizations", accountId] as const;

const STORAGE_KEY = "mailquilt.organization";
const REAUTH_STORAGE_KEY = "mailquilt.reauth-organization";

const RememberedOrganizationSchema = Schema.Struct({
  organizationId: Schema.String,
  userId: Schema.String,
});

const decodeRememberedOrganization = Schema.decodeUnknownOption(
  Schema.fromJsonString(RememberedOrganizationSchema)
);

const readRememberedFrom = (storage: Storage, userId: string | null) => {
  if (userId === null) {
    return null;
  }

  const raw = storage.getItem(STORAGE_KEY);

  if (raw === null) {
    return null;
  }

  const parsed = decodeRememberedOrganization(raw);

  if (Option.isSome(parsed) && parsed.value.userId === userId) {
    return parsed.value.organizationId;
  }

  return null;
};

const readRemembered = (userId: string | null) => {
  try {
    return (
      readRememberedFrom(sessionStorage, userId) ??
      readRememberedFrom(localStorage, userId)
    );
  } catch {
    return null;
  }
};

/**
 * Resolves the active Organization ID from already-cached `organizations`
 * queries without triggering a network request. Returns `null` before the
 * user's Organizations have loaded so route loaders never issue unauthenticated
 * prefetches.
 */
export const resolveCachedActiveOrganizationId = (queryClient: QueryClient) => {
  const entries = queryClient.getQueriesData<readonly Organization[]>({
    queryKey: ["organizations"],
  });

  let accountId: string | null = null;
  let organizations: readonly Organization[] | undefined;

  for (const [key, data] of entries) {
    if (
      key.length === 2 &&
      Predicate.isString(key[1]) &&
      data !== undefined &&
      data.length > 0
    ) {
      [, accountId] = key;
      organizations = data;
      break;
    }
  }

  if (organizations === undefined) {
    return null;
  }

  const remembered = readRemembered(accountId);

  const active =
    organizations.find((organization) => organization.id === remembered) ??
    organizations[0];

  return active?.id ?? null;
};

/**
 * Temporarily remembers the active Organization across a deliberate
 * "Sign out & return here" re-authentication flow, bound to `userId` so a
 * different person signing in on the same browser never inherits it.
 */
export const saveOrganizationForReauth = (
  userId: string,
  organizationId: string
) => {
  try {
    sessionStorage.setItem(
      REAUTH_STORAGE_KEY,
      JSON.stringify({ organizationId, userId })
    );

    return true;
  } catch {
    return false;
  }
};

/** Removes any pending re-authentication Organization handoff. */
export const clearOrganizationForReauth = () => {
  try {
    sessionStorage.removeItem(REAUTH_STORAGE_KEY);

    return true;
  } catch {
    return false;
  }
};

const ReauthOrganizationSchema = Schema.Struct({
  organizationId: Schema.String,
  userId: Schema.String,
});

const decodeReauthOrganization = Schema.decodeUnknownOption(
  Schema.fromJsonString(ReauthOrganizationSchema)
);

const peekOrganizationForReauth = (userId: string | null) => {
  if (userId === null) {
    return null;
  }

  try {
    const raw = sessionStorage.getItem(REAUTH_STORAGE_KEY);

    if (raw === null) {
      return null;
    }

    const parsed = decodeReauthOrganization(raw);

    if (Option.isSome(parsed) && parsed.value.userId === userId) {
      return parsed.value.organizationId;
    }

    return null;
  } catch {
    return null;
  }
};

/**
 * Remembers the active Organization in tab and browser storage, bound to
 * `userId` so another account signing in on the same browser never inherits it.
 */
export const rememberOrganization = (
  userId: string,
  organizationId: string
) => {
  try {
    const serialized = JSON.stringify({ organizationId, userId });
    sessionStorage.setItem(STORAGE_KEY, serialized);
    localStorage.setItem(STORAGE_KEY, serialized);

    return true;
  } catch {
    return false;
  }
};

const keepForThisTab = (userId: string, organizationId: string) => {
  try {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ organizationId, userId })
    );

    return true;
  } catch {
    return false;
  }
};

export const clearRemembered = () => {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(STORAGE_KEY);

    return true;
  } catch {
    return false;
  }
};

const replaceRememberedIfMatching = (
  userId: string,
  previousId: string,
  nextId: string
) => {
  try {
    if (readRememberedFrom(localStorage, userId) === previousId) {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ organizationId: nextId, userId })
      );
    }

    return true;
  } catch {
    return false;
  }
};

export interface OrganizationFallbackNotice {
  readonly nextName: string;
  readonly previousId: string;
  readonly previousName: string | null;
}

interface SwitchRedirectTarget {
  readonly search?: { readonly tab: "incoming-webhooks" };
  readonly to:
    | "/automations"
    | "/campaigns"
    | "/contacts"
    | "/domains"
    | "/lists"
    | "/providers"
    | "/segments"
    | "/settings"
    | "/templates";
}

const TENANT_DETAIL_ROUTES: readonly {
  readonly pattern: RegExp;
  readonly target: SwitchRedirectTarget;
}[] = [
  {
    pattern: /^\/automations\/[^/]+(?:\/.*)?$/u,
    target: { to: "/automations" },
  },
  {
    pattern: /^\/campaigns\/(?!new(?:\/|$))[^/]+(?:\/.*)?$/u,
    target: { to: "/campaigns" },
  },
  {
    pattern:
      /^\/contacts\/(?!(?:fields|import|sunset)(?:\/|$))[^/]+(?:\/.*)?$/u,
    target: { to: "/contacts" },
  },
  {
    pattern: /^\/domains\/(?!new(?:\/|$))[^/]+(?:\/.*)?$/u,
    target: { to: "/domains" },
  },
  {
    pattern: /^\/lists\/[^/]+(?:\/.*)?$/u,
    target: { to: "/lists" },
  },
  {
    pattern: /^\/providers\/(?!new(?:\/|$))[^/]+(?:\/.*)?$/u,
    target: { to: "/providers" },
  },
  {
    pattern: /^\/segments\/(?!new(?:\/|$))[^/]+(?:\/.*)?$/u,
    target: { to: "/segments" },
  },
  {
    pattern: /^\/settings\/webhooks\/[^/]+(?:\/.*)?$/u,
    target: { search: { tab: "incoming-webhooks" }, to: "/settings" },
  },
  {
    pattern: /^\/templates\/(?!new(?:\/|$))[^/]+(?:\/.*)?$/u,
    target: { to: "/templates" },
  },
];

/**
 * Maps a tenant-scoped detail route (or sub-route) to its parent list route
 * so switching Organizations never leaves the user on a 404 for the old
 * Organization's resource ID. Returns `null` for top-level, list, and `/new`
 * routes that should stay in place.
 */
export const parentRouteForOrganizationSwitch = (pathname: string) => {
  for (const entry of TENANT_DETAIL_ROUTES) {
    if (entry.pattern.test(pathname)) {
      return entry.target;
    }
  }

  return null;
};

interface OrganizationsState {
  readonly acknowledgeFallback: () => void;
  readonly active: Organization | null;
  readonly choose: (organizationId: string) => void;
  readonly clearChoice: () => void;
  readonly fallbackNotice: OrganizationFallbackNotice | null;
  readonly organizations: readonly Organization[];
  readonly retry: () => void;
  readonly retrying: boolean;
  readonly status: "ready" | "failed";
  readonly suppressFallback: (organizationId: string) => void;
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

const mergeKnownOrganizationNames = (
  current: ReadonlyMap<string, string>,
  organizations: readonly Organization[]
) => {
  let changed = false;
  const next = new Map(current);

  for (const organization of organizations) {
    if (next.get(organization.id) !== organization.name) {
      next.set(organization.id, organization.name);
      changed = true;
    }
  }

  return changed ? next : current;
};

const reconcileSelection = ({
  active,
  chosenId,
  knownNames,
  organizations,
  suppressedFallbackIds,
}: {
  readonly active: Organization | null;
  readonly chosenId: string | null;
  readonly knownNames: ReadonlyMap<string, string>;
  readonly organizations: readonly Organization[] | undefined;
  readonly suppressedFallbackIds: ReadonlySet<string>;
}) => {
  if (organizations === undefined) {
    return null;
  }

  if (organizations.length === 0) {
    return chosenId === null ? null : { kind: "clear" as const };
  }

  const chosenMissing =
    active !== null &&
    chosenId !== null &&
    !organizations.some((organization) => organization.id === chosenId);

  if (chosenMissing && !suppressedFallbackIds.has(chosenId)) {
    return {
      fallbackNotice: {
        nextName: active.name,
        previousId: chosenId,
        previousName: knownNames.get(chosenId) ?? null,
      } satisfies OrganizationFallbackNotice,
      kind: "fallback" as const,
      nextChosenId: active.id,
    };
  }

  const mergedNames = mergeKnownOrganizationNames(knownNames, organizations);

  let nextChosenId: string | null = null;

  if ((chosenId === null || chosenMissing) && active !== null) {
    nextChosenId = active.id;
  }

  if (mergedNames !== knownNames || nextChosenId !== null) {
    return {
      kind: "sync" as const,
      mergedNames: mergedNames === knownNames ? null : mergedNames,
      nextChosenId,
    };
  }

  return null;
};

const syncReconciliation = (
  reconciliation: ReturnType<typeof reconcileSelection>,
  setters: {
    readonly setChosenId: (next: string | null) => void;
    readonly setFallbackNotice: (notice: OrganizationFallbackNotice) => void;
    readonly setKnownNames: (names: ReadonlyMap<string, string>) => void;
  }
) => {
  if (reconciliation === null) {
    return;
  }

  if (reconciliation.kind === "clear") {
    setters.setChosenId(null);

    return;
  }

  if (reconciliation.kind === "fallback") {
    setters.setFallbackNotice(reconciliation.fallbackNotice);
    setters.setChosenId(reconciliation.nextChosenId);

    return;
  }

  if (reconciliation.nextChosenId !== null) {
    setters.setChosenId(reconciliation.nextChosenId);
  }

  if (reconciliation.mergedNames !== null) {
    setters.setKnownNames(reconciliation.mergedNames);
  }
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
  const [chosenId, setChosenId] = useState(
    () => peekOrganizationForReauth(accountId) ?? readRemembered(accountId)
  );

  const [trackedAccountId, setTrackedAccountId] = useState(accountId);

  const [knownNames, setKnownNames] = useState<ReadonlyMap<string, string>>(
    () => new Map()
  );

  const [suppressedFallbackIds, setSuppressedFallbackIds] = useState<
    ReadonlySet<string>
  >(() => new Set());

  const [fallbackNotice, setFallbackNotice] =
    useState<OrganizationFallbackNotice | null>(null);

  if (trackedAccountId !== accountId) {
    setTrackedAccountId(accountId);
    setKnownNames(new Map());
    setSuppressedFallbackIds(new Set());
    setFallbackNotice(null);

    const restored = peekOrganizationForReauth(accountId);

    if (restored !== null) {
      setChosenId(restored);
    } else if (trackedAccountId === null) {
      setChosenId(readRemembered(accountId));
    } else {
      setChosenId(null);
    }
  }

  useEffect(() => {
    if (accountId !== null) {
      clearOrganizationForReauth();
    }
  }, [accountId]);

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

  const choose = useCallback(
    (organizationId: string) => {
      if (accountId !== null) {
        rememberOrganization(accountId, organizationId);
      }

      setChosenId(organizationId);
    },
    [accountId]
  );

  const clearChoice = useCallback(() => {
    clearRemembered();
    setChosenId(null);
  }, []);

  const suppressFallback = useCallback((organizationId: string) => {
    setSuppressedFallbackIds((current) => {
      if (current.has(organizationId)) {
        return current;
      }

      const next = new Set(current);
      next.add(organizationId);

      return next;
    });
  }, []);

  const acknowledgeFallback = useCallback(() => {
    setFallbackNotice(null);
  }, []);

  const organizations = query.data;

  const active =
    organizations?.find((organization) => organization.id === chosenId) ??
    organizations?.[0] ??
    null;

  const reconciliation = reconcileSelection({
    active,
    chosenId,
    knownNames,
    organizations,
    suppressedFallbackIds,
  });

  syncReconciliation(reconciliation, {
    setChosenId,
    setFallbackNotice,
    setKnownNames,
  });

  const activeId = active?.id;
  const organizationCount = organizations?.length;

  useEffect(() => {
    if (accountId !== null && activeId !== undefined) {
      keepForThisTab(accountId, activeId);
    } else if (accountId !== null && organizationCount === 0) {
      clearRemembered();
    }
  }, [accountId, activeId, organizationCount]);

  useEffect(() => {
    if (
      accountId !== null &&
      fallbackNotice !== null &&
      activeId !== undefined
    ) {
      replaceRememberedIfMatching(
        accountId,
        fallbackNotice.previousId,
        activeId
      );
    }
  }, [accountId, activeId, fallbackNotice]);

  const { refetch } = query;

  const retry = useCallback(() => {
    refetch();
  }, [refetch]);

  const retrying = query.isFetching;

  const state = useMemo(
    () =>
      ({
        acknowledgeFallback,
        active,
        choose,
        clearChoice,
        fallbackNotice,
        organizations: organizations ?? NO_ORGANIZATIONS_KNOWN,
        retry,
        retrying,
        status: organizations === undefined ? "failed" : "ready",
        suppressFallback,
      }) satisfies OrganizationsState,
    [
      acknowledgeFallback,
      active,
      choose,
      clearChoice,
      fallbackNotice,
      organizations,
      retry,
      retrying,
      suppressFallback,
    ]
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

/** Fallback notice emitted when the previously active Organization disappears. */
export const useOrganizationFallback = () => {
  const { acknowledgeFallback, fallbackNotice } = useOrganizationsState();

  return { acknowledgeFallback, fallbackNotice };
};

/** Whether the list loaded, for the app shell; and Try again when it didn't. */
export const useOrganizationsStatus = () => {
  const { retry, retrying, status } = useOrganizationsState();

  return { retry, retrying, status };
};

interface CreateOrganizationPayload {
  acquisitionAttribution?: AcquisitionAttribution;
  name: string;
  onboardingGoal?: OnboardingGoal;
}

/** Creates an Organization and switches this tab to it. */
export const useCreateOrganization = () => {
  const queryClient = useQueryClient();
  const { choose, clearChoice } = useOrganizationsState();
  const queryKey = organizationsQueryKey(useAccount().id);

  return useMutation({
    mutationFn: (input: {
      readonly acquisitionAttribution?: AcquisitionAttribution | null;
      readonly name: string;
      readonly onboardingGoal?: OnboardingGoal | null;
    }) => {
      const payload: CreateOrganizationPayload = { name: input.name };

      if (input.onboardingGoal !== null && input.onboardingGoal !== undefined) {
        payload.onboardingGoal = input.onboardingGoal;
      }

      if (
        input.acquisitionAttribution !== null &&
        input.acquisitionAttribution !== undefined
      ) {
        payload.acquisitionAttribution = input.acquisitionAttribution;
      }

      return callApi((client) => client.organizations.create({ payload }));
    },
    onSuccess: async (created) => {
      // WARNING: record that the new Organization has no Provider Connections, Sending Domains, Contacts, or Campaigns before choosing it, or Home swaps to its loader and loses the setup step's focus move.
      await Promise.all([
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
        updateQueryData(
          queryClient,
          ["organizations", created.id, "audience", "contacts", {}],
          {
            contacts: [],
            next: null,
            previous: null,
            start: 0,
            total: 0,
          }
        ),
        updateQueryData(
          queryClient,
          ["organizations", created.id, "campaigns", "overview"],
          {
            delivered: { campaigns: 0, sent: 0, total: 0 },
            drafts: 0,
            hasActiveCampaign: false,
            nextScheduled: null,
            total: 0,
          }
        ),
        updateQueryData(
          queryClient,
          ["organizations", created.id, "api-keys"],
          []
        ),
        updateQueryData(
          queryClient,
          sidebarCountsKey(created.id),
          EMPTY_SIDEBAR_COUNTS
        ),
        updateQueryData(
          queryClient,
          ["organizations", created.id, "transactional", "pages", {}],
          {
            messages: [],
            next: null,
            previous: null,
            start: 0,
            total: 0,
          }
        ),
      ]);

      // WARNING: clear a missing/empty choice before inserting the new Organization so no intermediate render sees the new org alongside a stale missing chosenId.
      const existing =
        queryClient.getQueryData<readonly Organization[]>(queryKey) ?? [];

      if (existing.length === 0) {
        clearChoice();
      }

      await updateQueryData<readonly Organization[]>(
        queryClient,
        queryKey,
        (organizations = []) =>
          organizations.some((organization) => organization.id === created.id)
            ? organizations.map((organization) =>
                organization.id === created.id ? created : organization
              )
            : [...organizations, created]
      );
      choose(created.id);
      // WARNING: don't await the reload, or the dialog stays busy, and can't be closed, after the Organization already exists.
      void queryClient.invalidateQueries({ queryKey });
      void invalidateAllBillingQueries(queryClient);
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
 * Saves the Organization's onboarding goal (`null` for the default campaigns
 * track, `"transactional_api"` for the API track) and writes the saved
 * Organization into the cached list immediately so Home switches tracks
 * without waiting for a reload.
 */
export const useUpdateOnboardingGoal = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const queryKey = organizationsQueryKey(useAccount().id);
  const keep = useKeepOrganization();

  return useMutation({
    mutationFn: (onboardingGoal: OnboardingGoal | null) =>
      callApi((client) =>
        client.organizations.updateOnboardingGoal({
          params: { organizationId },
          payload: { onboardingGoal },
        })
      ),
    onSuccess: async (saved) => {
      await keep(saved);
      void queryClient.invalidateQueries({ queryKey });
    },
  });
};

const invalidateCampaignPreviews = (
  queryClient: QueryClient,
  organizationId: OrganizationId
) => {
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
};

/**
 * Renames the Organization and writes the saved Organization into the cached
 * list immediately so the sidebar switcher and page headers reflect the new
 * name without a reload.
 */
export const useUpdateOrganizationName = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const keep = useKeepOrganization();

  return useMutation({
    mutationFn: (name: string) =>
      callApi((client) =>
        client.organizations.updateName({
          params: { organizationId },
          payload: { name },
        })
      ),
    onSuccess: async (saved) => {
      await keep(saved);
      void invalidateAllBillingQueries(queryClient);
      invalidateCampaignPreviews(queryClient, organizationId);
    },
  });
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
      invalidateCampaignPreviews(queryClient, organizationId);
    },
  });
};

/**
 * Saves the Organization's recipient-facing locale and optional statutory
 * legal footer, updating the cached Organization and refreshing campaign
 * previews immediately.
 */
export const useUpdateRecipientSettings = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const keep = useKeepOrganization();

  return useMutation({
    mutationFn: (settings: {
      readonly grievanceOfficerContact?: string | null;
      readonly legalFooter: string | null;
      readonly privacyNoticeUrl?: string | null;
      readonly recipientLocale: RecipientLocale;
    }) =>
      callApi((client) =>
        client.organizations.updateRecipientSettings({
          params: { organizationId },
          payload: settings,
        })
      ),
    onSuccess: async (saved) => {
      await keep(saved);
      invalidateCampaignPreviews(queryClient, organizationId);
    },
  });
};

/**
 * Saves the Organization's default Transactional Message body retention window
 * (`0-365` days) and updates the cached Organization immediately.
 */
export const useUpdateTransactionalSettings = (
  organizationId: OrganizationId
) => {
  const keep = useKeepOrganization();

  return useMutation({
    mutationFn: (settings: { readonly bodyRetentionDays: number }) =>
      callApi((client) =>
        client.organizations.updateTransactionalSettings({
          params: { organizationId },
          payload: settings,
        })
      ),
    onSuccess: (saved) => keep(saved),
  });
};

/**
 * Saves the Organization's Preference Center settings (Snooze duration presets,
 * email frequency visibility, and Brand Kit logo visibility) and updates the
 * cached Organization immediately.
 */
export const useUpdatePreferenceCenterSettings = (
  organizationId: OrganizationId
) => {
  const keep = useKeepOrganization();

  return useMutation({
    mutationFn: (settings: {
      readonly preferenceCenterShowBrandLogo: boolean;
      readonly preferenceCenterShowFrequency: boolean;
      readonly snoozePresetsDays: readonly [
        SnoozePresetDay,
        ...SnoozePresetDay[],
      ];
    }) =>
      callApi((client) =>
        client.organizations.updatePreferenceCenterSettings({
          params: { organizationId },
          payload: settings,
        })
      ),
    onSuccess: (saved) => keep(saved),
  });
};

/**
 * Saves or clears the Organization's Brand Kit and updates the cached
 * Organization immediately.
 */
export const useUpdateBrandKit = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const keep = useKeepOrganization();

  return useMutation({
    mutationFn: (brandKit: BrandKit | null) =>
      callApi((client) =>
        client.organizations.updateBrandKit({
          params: { organizationId },
          payload: { brandKit },
        })
      ),
    onSuccess: async (saved) => {
      await keep(saved);
      invalidateCampaignPreviews(queryClient, organizationId);
    },
  });
};

const trackingDomainWriteGenerations = new Map<string, number>();

const currentTrackingDomainGeneration = (organizationId: OrganizationId) =>
  trackingDomainWriteGenerations.get(organizationId) ?? 0;

const bumpTrackingDomainGeneration = (organizationId: OrganizationId) => {
  const next = currentTrackingDomainGeneration(organizationId) + 1;
  trackingDomainWriteGenerations.set(organizationId, next);

  return next;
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
    onMutate: () => {
      bumpTrackingDomainGeneration(organizationId);
    },
    onSuccess: keep,
  });
};

const isNewerTrackingDomainCheck = (
  current: Organization["trackingDomainLastCheck"],
  incoming: Organization["trackingDomainLastCheck"]
) => {
  if (current === null) {
    return false;
  }

  if (incoming === null) {
    return true;
  }

  return (
    DateTime.toEpochMillis(current.checkedAt) >
    DateTime.toEpochMillis(incoming.checkedAt)
  );
};

/**
 * Runs live CNAME verification for the Organization's configured Tracking
 * Domain and writes the updated Organization into the cached list.
 */
export const useVerifyTrackingDomain = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const queryKey = organizationsQueryKey(useAccount().id);

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.organizations.verifyTrackingDomain({
          params: { organizationId },
        })
      ),
    onMutate: () => ({
      generation: currentTrackingDomainGeneration(organizationId),
    }),
    onSuccess: async (verified, _variables, context) => {
      if (
        context.generation !== currentTrackingDomainGeneration(organizationId)
      ) {
        return;
      }

      await updateQueryData<readonly Organization[]>(
        queryClient,
        queryKey,
        (organizations = []) =>
          organizations.map((organization) => {
            if (organization.id !== verified.id) {
              return organization;
            }

            if (organization.trackingDomain !== verified.trackingDomain) {
              return organization;
            }

            if (
              isNewerTrackingDomainCheck(
                organization.trackingDomainLastCheck,
                verified.trackingDomainLastCheck
              )
            ) {
              return organization;
            }

            return {
              ...organization,
              trackingDomainLastCheck: verified.trackingDomainLastCheck,
              trackingDomainVerifiedAt: verified.trackingDomainVerifiedAt,
            };
          })
      );
    },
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
    onMutate: (payload) => {
      if (payload.mode === "apply") {
        bumpTrackingDomainGeneration(organizationId);
      }
    },
    onSuccess: async (result) => {
      if (result.mode === "apply") {
        await keep(result.organization);
      }
    },
  });
};

const publicPagesDomainWriteGenerations = new Map<string, number>();

const currentPublicPagesDomainGeneration = (organizationId: OrganizationId) =>
  publicPagesDomainWriteGenerations.get(organizationId) ?? 0;

const bumpPublicPagesDomainGeneration = (organizationId: OrganizationId) => {
  const next = currentPublicPagesDomainGeneration(organizationId) + 1;
  publicPagesDomainWriteGenerations.set(organizationId, next);

  return next;
};

/**
 * Saves or clears the custom hostname used for an Organization's public pages,
 * updating the cached Organization immediately.
 */
export const useUpdatePublicPagesDomain = (organizationId: OrganizationId) => {
  const keep = useKeepOrganization();

  return useMutation({
    mutationFn: (publicPagesDomain: string | null) =>
      callApi((client) =>
        client.organizations.updatePublicPagesDomain({
          params: { organizationId },
          payload: { publicPagesDomain },
        })
      ),
    onMutate: () => {
      bumpPublicPagesDomainGeneration(organizationId);
    },
    onSuccess: keep,
  });
};

/** Removes the Organization's custom public pages domain via `DELETE /public-pages-domain`. */
export const useRemovePublicPagesDomain = (organizationId: OrganizationId) => {
  const keep = useKeepOrganization();

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.organizations.removePublicPagesDomain({
          params: { organizationId },
        })
      ),
    onMutate: () => {
      bumpPublicPagesDomainGeneration(organizationId);
    },
    onSuccess: keep,
  });
};

/**
 * Runs live CNAME verification for the Organization's configured Public Pages
 * Domain and writes the updated Organization into the cached list.
 */
export const useVerifyPublicPagesDomain = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const queryKey = organizationsQueryKey(useAccount().id);

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.organizations.verifyPublicPagesDomain({
          params: { organizationId },
        })
      ),
    onMutate: () => ({
      generation: currentPublicPagesDomainGeneration(organizationId),
    }),
    onSuccess: async (verified, _variables, context) => {
      if (
        context.generation !==
        currentPublicPagesDomainGeneration(organizationId)
      ) {
        return;
      }

      await updateQueryData<readonly Organization[]>(
        queryClient,
        queryKey,
        (organizations = []) =>
          organizations.map((organization) => {
            if (organization.id !== verified.id) {
              return organization;
            }

            if (organization.publicPagesDomain !== verified.publicPagesDomain) {
              return organization;
            }

            if (
              isNewerTrackingDomainCheck(
                organization.publicPagesDomainLastCheck,
                verified.publicPagesDomainLastCheck
              )
            ) {
              return organization;
            }

            return {
              ...organization,
              publicPagesDomainLastCheck: verified.publicPagesDomainLastCheck,
              publicPagesDomainVerifiedAt: verified.publicPagesDomainVerifiedAt,
            };
          })
      );
    },
  });
};

/**
 * Previews or publishes the Public Pages Domain CNAME record to Cloudflare DNS
 * using a one-time API token (never stored), and updates the cached
 * Organization after apply.
 */
export const usePublishPublicPagesDomainCloudflareDns = (
  organizationId: OrganizationId
) => {
  const keep = useKeepOrganization();

  return useMutation({
    mutationFn: (payload: {
      readonly apiToken: Redacted.Redacted<string>;
      readonly mode: "preview" | "apply";
    }) =>
      callApi((client) =>
        client.organizations.publishPublicPagesDomainCloudflareDns({
          params: { organizationId },
          payload,
        })
      ),
    onMutate: (payload) => {
      if (payload.mode === "apply") {
        bumpPublicPagesDomainGeneration(organizationId);
      }
    },
    onSuccess: async (result) => {
      if (result.mode === "apply") {
        await keep(result.organization);
      }
    },
  });
};

const DOMAIN_CONNECT_STALE_MS = 5 * 60 * 1000;

/** Checks whether Domain Connect Sync UX is available for the Organization's Tracking Domain. */
export const useTrackingDomainConnect = (
  organizationId: OrganizationId,
  trackingDomain: string | null,
  enabled: boolean
) =>
  useQuery({
    enabled: enabled && trackingDomain !== null,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.organizations.getTrackingDomainConnect({
            params: { organizationId },
          }),
        signal
      ),
    queryKey: [
      "organizations",
      organizationId,
      "tracking-domain",
      "domain-connect",
      trackingDomain,
    ] as const,
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: DOMAIN_CONNECT_STALE_MS,
  });

/** Starts Domain Connect Sync UX for the Organization's Tracking Domain, returning the signed HTTPS redirect URL. */
export const useStartTrackingDomainConnect = (organizationId: OrganizationId) =>
  useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.organizations.startTrackingDomainConnect({
          params: { organizationId },
        })
      ),
  });

/** Completes a Domain Connect return callback for the Organization's Tracking Domain by running a live DNS check. */
export const useCompleteTrackingDomainConnect = (
  organizationId: OrganizationId
) => {
  const keep = useKeepOrganization();

  return useMutation({
    mutationFn: (state: string) =>
      callApi((client) =>
        client.organizations.completeTrackingDomainConnect({
          params: { organizationId },
          payload: { state },
        })
      ),
    onMutate: () => {
      bumpTrackingDomainGeneration(organizationId);
    },
    onSuccess: async (result) => {
      await keep(result.organization);
    },
  });
};

/** Active Organization ID if inside `OrganizationsContext`, else `null`. */
export const useOptionalActiveOrganizationId = () =>
  useContext(OrganizationsContext)?.active?.id ?? null;

/** Saves the Organization's opt-in public web archive settings and updates the cached Organization. */
export const useUpdatePublicArchiveSettings = (
  organizationId: OrganizationId
) => {
  const keep = useKeepOrganization();

  return useMutation({
    mutationFn: (payload: PublicArchiveSettingsInputValue) =>
      callApi((client) =>
        client.organizations.updateArchiveSettings({
          params: { organizationId },
          payload,
        })
      ),
    onSuccess: async (updated) => {
      await keep(updated);
    },
  });
};

/** Organizations context state when rendered inside `SignedInApp`, else `null`. */
export const useOptionalOrganizations = () => useContext(OrganizationsContext);

/**
 * Permanently deletes an Organization (owner-only, requires a recent sign-in),
 * removes it from the cached Organizations list, and invalidates the list.
 */
export const useDeleteOrganization = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const organizationsState = useContext(OrganizationsContext);
  const queryKey = organizationsQueryKey(useAccount().id);

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.organizations.delete({ params: { organizationId } })
      ),
    onSuccess: async () => {
      organizationsState?.suppressFallback(organizationId);

      const currentList =
        queryClient.getQueryData<readonly Organization[]>(queryKey) ?? [];

      if (organizationsState?.active?.id === organizationId) {
        const next = currentList.find(
          (organization) => organization.id !== organizationId
        );

        if (next) {
          organizationsState.choose(next.id);
        } else {
          organizationsState.clearChoice();
        }
      }

      await updateQueryData<readonly Organization[]>(
        queryClient,
        queryKey,
        (organizations = []) =>
          organizations.filter(
            (organization) => organization.id !== organizationId
          )
      );
      void queryClient.invalidateQueries({ queryKey });
      void invalidateAllBillingQueries(queryClient);
    },
  });
};
