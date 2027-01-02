import type {
  OrganizationId,
  SunsetPolicyConfigInputValue,
  SunsetPolicyState,
  UpdateSunsetPolicyInputValue,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { callApi, updateQueryData } from "../../api.ts";

const sunsetPolicyKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "sunset-policy"] as const;

const sunsetPreviewKey = (
  organizationId: OrganizationId,
  input: SunsetPolicyConfigInputValue
) =>
  [
    "organizations",
    organizationId,
    "sunset-policy",
    "preview",
    input.inactivityDays,
    input.minEmailsDelivered,
    input.engagementBasis,
    input.warningDaysBefore,
    input.action,
    input.tagId,
    input.excludedListIds.join(","),
  ] as const;

/** Loads the Organization's Automated Sunset Policy and recent evaluation runs. */
export const useSunsetPolicy = (
  organizationId: OrganizationId,
  enabled = true
) =>
  useQuery({
    enabled,
    queryFn: () =>
      callApi((client) =>
        client.sunsetPolicies.get({ params: { organizationId } })
      ),
    queryKey: sunsetPolicyKey(organizationId),
  });

/** Runs a live dry-run preview for the current Sunset Policy rule draft. */
export const useSunsetPolicyPreview = (
  organizationId: OrganizationId,
  input: SunsetPolicyConfigInputValue | null,
  enabled = true
) =>
  useQuery({
    enabled: enabled && input !== null,
    placeholderData: (previous) => previous,
    queryFn: () => {
      if (input === null) {
        throw new Error("Expected Sunset Policy preview input.");
      }

      return callApi((client) =>
        client.sunsetPolicies.preview({
          params: { organizationId },
          payload: input,
        })
      );
    },
    queryKey:
      input === null
        ? ([
            "organizations",
            organizationId,
            "sunset-policy",
            "preview",
            "idle",
          ] as const)
        : sunsetPreviewKey(organizationId, input),
  });

/** Upserts the Organization's Automated Sunset Policy. */
export const useUpdateSunsetPolicy = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: UpdateSunsetPolicyInputValue) =>
      callApi((client) =>
        client.sunsetPolicies.update({
          params: { organizationId },
          payload,
        })
      ),
    onSuccess: (updated) => {
      updateQueryData<SunsetPolicyState>(
        queryClient,
        sunsetPolicyKey(organizationId),
        (existing) =>
          existing === undefined ? undefined : { ...existing, policy: updated }
      );
      void queryClient.invalidateQueries({
        queryKey: ["organizations", organizationId, "sunset-policy", "preview"],
      });
    },
  });
};

/** 1-click creates a starter draft Automation triggered by `mailquilt.sunset_warning`. */
export const useCreateSunsetWinBackAutomation = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.sunsetPolicies.createWinBackAutomation({
          params: { organizationId },
        })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["organizations", organizationId, "automations"],
      });
    },
  });
};
