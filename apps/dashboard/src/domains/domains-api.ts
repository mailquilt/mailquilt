import type {
  CloudflareDnsRecordInput,
  NewSendingDomain,
  OrganizationId,
  SendingDomain,
  SendingDomainChanges,
  SendingDomainId,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Array as Arr, Effect, Order } from "effect";
import type { Redacted } from "effect";

import { callApi, retryUnlessSignedOut, updateQueryData } from "../api.ts";
import { invalidateSidebarCounts } from "../organizations/sidebar-counts-api.ts";

/** Where the Organization's Sending Domains are kept in the query cache. Creating an Organization seeds it with an empty list. */
export const sendingDomainsKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "sending-domains"] as const;

/**
 * Every Sending Domain in the Organization, in the order of their domains,
 * each with what its last check found. With `retryWhenFailed: false`, a
 * failure isn't retried.
 */
export const useSendingDomains = (
  organizationId: OrganizationId,
  {
    enabled = true,
    refetchOnWindowFocus,
    retryWhenFailed = true,
    staleTime,
  }: {
    readonly enabled?: boolean;
    readonly refetchOnWindowFocus?: boolean;
    readonly retryWhenFailed?: boolean;
    readonly staleTime?: number;
  } = {}
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) => client.sendingDomains.list({ params: { organizationId } }),
        signal
      ),
    queryKey: sendingDomainsKey(organizationId),
    refetchOnWindowFocus: refetchOnWindowFocus ?? true,
    retry: retryWhenFailed ? retryUnlessSignedOut : false,
    staleTime,
  });

const byDomain = (domains: readonly SendingDomain[]) =>
  Arr.sort(
    domains,
    Order.mapInput(Order.String, (domain: SendingDomain) => domain.domain)
  );

// WARNING: write the change into the cached list first; a page navigated to next would otherwise draw the old list, then the new one.
const useChangeDomains = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const queryKey = sendingDomainsKey(organizationId);

  return async (
    change: (domains: readonly SendingDomain[]) => readonly SendingDomain[]
  ) => {
    await updateQueryData<readonly SendingDomain[]>(
      queryClient,
      queryKey,
      (cached) => (cached === undefined ? cached : change(cached))
    );

    void queryClient.invalidateQueries({ queryKey });
  };
};

/** Adds a Sending Domain, not checked yet. */
export const useAddSendingDomain = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const changeDomains = useChangeDomains(organizationId);

  return useMutation({
    mutationFn: (domain: typeof NewSendingDomain.Type) =>
      callApi((client) =>
        client.sendingDomains.create({
          params: { organizationId },
          payload: domain,
        })
      ),
    onSuccess: async (added) => {
      await changeDomains((domains) => byDomain([...domains, added]));
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

/** Updates a Sending Domain's DKIM selectors and return path. */
export const useUpdateSendingDomain = (
  organizationId: OrganizationId,
  sendingDomainId: SendingDomainId
) => {
  const changeDomains = useChangeDomains(organizationId);

  return useMutation({
    mutationFn: (changes: typeof SendingDomainChanges.Type) =>
      callApi((client) =>
        client.sendingDomains.update({
          params: { organizationId, sendingDomainId },
          payload: changes,
        })
      ),
    onSuccess: (updated) =>
      changeDomains((domains) =>
        domains.map((domain) => (domain.id === updated.id ? updated : domain))
      ),
  });
};

/** Checks a Sending Domain's DNS now; what it found replaces the last check in the cached list. */
export const useCheckSendingDomain = (
  organizationId: OrganizationId,
  sendingDomainId: SendingDomainId
) => {
  const changeDomains = useChangeDomains(organizationId);

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.sendingDomains.check({
          params: { organizationId, sendingDomainId },
        })
      ),
    onSuccess: (checked) =>
      changeDomains((domains) =>
        domains.map((domain) => (domain.id === checked.id ? checked : domain))
      ),
  });
};

/** Previews or applies ephemeral non-destructive Cloudflare DNS records for a Sending Domain. */
export const usePublishCloudflareDns = (
  organizationId: OrganizationId,
  sendingDomainId: SendingDomainId
) => {
  const changeDomains = useChangeDomains(organizationId);

  return useMutation({
    mutationFn: (payload: {
      readonly apiToken: Redacted.Redacted<string>;
      readonly dmarcPolicy?: "none" | "quarantine";
      readonly mode: "preview" | "apply";
      readonly records?: readonly (typeof CloudflareDnsRecordInput.Type)[];
    }) =>
      callApi((client) =>
        client.sendingDomains.publishCloudflareDns({
          params: { organizationId, sendingDomainId },
          payload,
        })
      ),
    onSuccess: async (result) => {
      if (result.mode === "apply") {
        await changeDomains((domains) =>
          domains.map((domain) =>
            domain.id === result.domain.id ? result.domain : domain
          )
        );
      }
    },
  });
};

const DOMAIN_CONNECT_STALE_MS = 5 * 60 * 1000;

/** Checks whether Domain Connect Sync UX is available for a Sending Domain. */
export const useSendingDomainConnect = (
  organizationId: OrganizationId,
  sendingDomainId: SendingDomainId,
  enabled: boolean
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.sendingDomains.getDomainConnect({
            params: { organizationId, sendingDomainId },
          }),
        signal
      ),
    queryKey: [
      "organizations",
      organizationId,
      "sending-domains",
      sendingDomainId,
      "domain-connect",
    ] as const,
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: DOMAIN_CONNECT_STALE_MS,
  });

/** Starts Domain Connect Sync UX for a Sending Domain, returning the signed HTTPS redirect URL. */
export const useStartSendingDomainConnect = (
  organizationId: OrganizationId,
  sendingDomainId: SendingDomainId
) =>
  useMutation({
    mutationFn: (dmarcPolicy: "none" | "quarantine") =>
      callApi((client) =>
        client.sendingDomains.startDomainConnect({
          params: { organizationId, sendingDomainId },
          payload: { dmarcPolicy },
        })
      ),
  });

/** Completes a Domain Connect return callback for a Sending Domain by running a live DNS check. */
export const useCompleteSendingDomainConnect = (
  organizationId: OrganizationId,
  sendingDomainId: SendingDomainId
) => {
  const changeDomains = useChangeDomains(organizationId);

  return useMutation({
    mutationFn: (state: string) =>
      callApi((client) =>
        client.sendingDomains.completeDomainConnect({
          params: { organizationId, sendingDomainId },
          payload: { state },
        })
      ),
    onSuccess: async (result) => {
      await changeDomains((domains) =>
        domains.map((domain) =>
          domain.id === result.domain.id ? result.domain : domain
        )
      );
    },
  });
};

/** Removes a Sending Domain. One someone else already removed counts as removed. */
export const useRemoveSendingDomain = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const changeDomains = useChangeDomains(organizationId);

  return useMutation({
    mutationFn: (sendingDomainId: SendingDomainId) =>
      callApi((client) =>
        client.sendingDomains
          .remove({ params: { organizationId, sendingDomainId } })
          .pipe(Effect.catchTag("SendingDomainNotFound", () => Effect.void))
      ),
    onSuccess: async (_, removed) => {
      await changeDomains((domains) =>
        domains.filter((domain) => domain.id !== removed)
      );
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};
