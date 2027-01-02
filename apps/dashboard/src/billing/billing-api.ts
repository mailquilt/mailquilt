import type {
  BillingAccountOrganizationsHealth,
  BillingFeedbackContext,
  BillingFeedbackReason,
  BillingInterval,
  OrganizationBilling,
  OrganizationId,
  OrganizationSendQuota,
  Plan,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Query, QueryClient } from "@tanstack/react-query";
import type { DateTime } from "effect";

import { isApiErrorTag } from "../api-errors.ts";
import { callApi, updateQueryData } from "../api.ts";

const billingQueryKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "billing"] as const;

const billingOrganizationsHealthQueryKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "billing", "organizations-health"] as const;

const isBillingQuery = (query: Query) =>
  query.queryKey.length >= 3 &&
  query.queryKey[0] === "organizations" &&
  query.queryKey[2] === "billing";

const isActiveOrgBillingSummaryQuery = (
  organizationId: OrganizationId,
  query: Query
) =>
  query.queryKey.length === 3 &&
  query.queryKey[0] === "organizations" &&
  query.queryKey[1] === organizationId &&
  query.queryKey[2] === "billing";

const isSiblingBillingQuery = (organizationId: OrganizationId, query: Query) =>
  isBillingQuery(query) &&
  !isActiveOrgBillingSummaryQuery(organizationId, query);

/** Invalidates cached billing state for every Organization in this tab. */
export const invalidateAllBillingQueries = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({
    predicate: isBillingQuery,
  });

/** Invalidates sibling Organization billing caches and active-Organization billing sub-queries (such as `organizations-health`). */
export const invalidateSiblingBillingQueries = (
  queryClient: QueryClient,
  organizationId: OrganizationId
) =>
  queryClient.invalidateQueries({
    predicate: (query) => isSiblingBillingQuery(organizationId, query),
  });

/** Reads the hosted Billing Account attached to `organizationId`. */
export const useOrganizationBilling = (
  organizationId: OrganizationId | undefined,
  options?: {
    readonly enabled?: boolean;
    readonly refetchInterval?:
      | false
      | number
      | ((
          query: Query<
            OrganizationBilling,
            Error,
            OrganizationBilling,
            | ReturnType<typeof billingQueryKey>
            | readonly ["organizations", "none", "billing"]
          >
        ) => false | number | undefined);
    readonly refetchOnWindowFocus?: boolean;
    readonly staleTime?: number;
  }
) =>
  useQuery({
    enabled: organizationId !== undefined && (options?.enabled ?? true),
    queryFn: ({ signal }) => {
      if (organizationId === undefined) {
        throw new Error("Organization ID is required to fetch billing.");
      }

      return callApi(
        (client) => client.billing.get({ params: { organizationId } }),
        signal
      );
    },
    queryKey:
      organizationId === undefined
        ? (["organizations", "none", "billing"] as const)
        : billingQueryKey(organizationId),
    refetchInterval: options?.refetchInterval,
    refetchOnWindowFocus: options?.refetchOnWindowFocus,
    staleTime: options?.staleTime,
  });

/** Creates a Merchant of Record checkout session for subscribing or reactivating. */
export const useCreateBillingCheckout = (organizationId: OrganizationId) =>
  useMutation({
    mutationFn: (payload: {
      readonly billingInterval: BillingInterval;
      readonly extraBurstBlocks?: 0;
      readonly extraOrganizations?: 0;
      readonly extraVolumeBlocks?: 0;
      readonly plan: Plan;
    }) =>
      callApi((client) =>
        client.billing.createCheckout({
          params: { organizationId },
          payload,
        })
      ),
  });

/** Creates a Merchant of Record customer billing portal URL. */
export const useCreateBillingPortal = (organizationId: OrganizationId) =>
  useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.billing.createPortal({
          params: { organizationId },
        })
      ),
  });

/** Updates an active or past-due hosted Plan, interval, or add-on quantities. */
export const useUpdateBillingPlan = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: {
      readonly billingInterval: BillingInterval;
      readonly expectedUpdatedAt?: DateTime.Utc;
      readonly extraBurstBlocks?: number;
      readonly extraOrganizations: number;
      readonly extraVolumeBlocks: number;
      readonly plan: Plan;
    }) =>
      callApi((client) =>
        client.billing.updatePlan({
          params: { organizationId },
          payload,
        })
      ),
    onError: (error) => {
      if (isApiErrorTag(error, "BillingPlanChangeNotAllowed")) {
        void invalidateAllBillingQueries(queryClient);
      }
    },
    onSuccess: async (updated: OrganizationBilling) => {
      await updateQueryData<OrganizationBilling>(
        queryClient,
        billingQueryKey(organizationId),
        () => updated
      );

      // WARNING: Agency Billing Accounts span multiple Organizations; invalidate sibling caches so switching Organizations never displays stale plan or add-on counts.
      void invalidateSiblingBillingQueries(queryClient, organizationId);
    },
  });
};

/** Requests one-time >10M/month high-volume account verification from the Mailquilt team. */
export const useRequestHighVolumeVerification = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.billing.requestHighVolumeVerification({
          params: { organizationId },
        })
      ),
    onSuccess: async (updated: OrganizationBilling) => {
      await updateQueryData<OrganizationBilling>(
        queryClient,
        billingQueryKey(organizationId),
        () => updated
      );

      // WARNING: Agency Billing Accounts share verification state across Organizations, and instance admins read it on /instance.
      void queryClient.invalidateQueries({
        predicate: (query) =>
          isSiblingBillingQuery(organizationId, query) ||
          (query.queryKey.length === 2 &&
            query.queryKey[0] === "instance" &&
            query.queryKey[1] === "billing-accounts"),
      });
    },
  });
};

/** Grants a one-time 7-day extension to an eligible 0-send hosted trial. */
export const useExtendTrial = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.billing.extendTrial({
          params: { organizationId },
        })
      ),
    onSuccess: async (updated: OrganizationBilling) => {
      await updateQueryData<OrganizationBilling>(
        queryClient,
        billingQueryKey(organizationId),
        () => updated
      );

      // WARNING: Agency Billing Accounts share trial state across Organizations; invalidate sibling caches so banners and sidebars stay in sync.
      void invalidateSiblingBillingQueries(queryClient, organizationId);
    },
  });
};

/** Reads the multi-Organization deliverability health and monthly quota table for the Billing Account owner. */
export const useBillingOrganizationsHealth = (
  organizationId: OrganizationId | undefined,
  options?: {
    readonly enabled?: boolean;
    readonly refetchOnWindowFocus?: boolean;
    readonly staleTime?: number;
  }
) =>
  useQuery({
    enabled: organizationId !== undefined && (options?.enabled ?? true),
    queryFn: ({ signal }) => {
      if (organizationId === undefined) {
        throw new Error(
          "Organization ID is required to fetch organizations health."
        );
      }

      return callApi(
        (client) =>
          client.billing.organizationsHealth({ params: { organizationId } }),
        signal
      );
    },
    queryKey:
      organizationId === undefined
        ? ([
            "organizations",
            "none",
            "billing",
            "organizations-health",
          ] as const)
        : billingOrganizationsHealthQueryKey(organizationId),
    refetchOnWindowFocus: options?.refetchOnWindowFocus,
    staleTime: options?.staleTime,
  });

/** Submits voluntary hosted trial-expiry or pre-cancellation feedback. */
export const useSubmitBillingFeedback = (organizationId: OrganizationId) =>
  useMutation({
    mutationFn: (payload: {
      readonly context: BillingFeedbackContext;
      readonly note?: string | null;
      readonly reasonCode: BillingFeedbackReason;
    }) =>
      callApi((client) =>
        client.billing.submitFeedback({
          params: { organizationId },
          payload,
        })
      ),
  });

/** Updates an Organization's optional monthly soft alert threshold and hard send cap. */
export const useSetOrganizationSendQuota = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: {
      readonly monthlyHardSendQuota: number | null;
      readonly monthlySoftSendQuota: number | null;
      readonly targetOrganizationId: OrganizationId;
    }) =>
      callApi((client) =>
        client.billing.setOrganizationQuota({
          params: {
            organizationId,
            targetOrganizationId: input.targetOrganizationId,
          },
          payload: {
            monthlyHardSendQuota: input.monthlyHardSendQuota,
            monthlySoftSendQuota: input.monthlySoftSendQuota,
          },
        })
      ),
    onSuccess: async (updated: OrganizationSendQuota) => {
      await updateQueryData<BillingAccountOrganizationsHealth>(
        queryClient,
        billingOrganizationsHealthQueryKey(organizationId),
        (current) =>
          current === undefined
            ? undefined
            : {
                ...current,
                organizations: current.organizations.map((row) =>
                  row.organizationId === updated.organizationId
                    ? {
                        ...row,
                        monthlyHardSendQuota: updated.monthlyHardSendQuota,
                        monthlySoftSendQuota: updated.monthlySoftSendQuota,
                        orgSoftQuotaAlertSentAt:
                          updated.orgSoftQuotaAlertSentAt,
                      }
                    : row
                ),
              }
      );

      // WARNING: Per-Organization quotas affect sibling Organization caches and Billing sidebar alert counts; invalidate all billing queries in this tab.
      void invalidateAllBillingQueries(queryClient);
    },
  });
};
