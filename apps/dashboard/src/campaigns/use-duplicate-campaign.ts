import type { CampaignId, OrganizationId } from "@repo/domain";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { matchApiError } from "../api-errors.ts";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import { useDuplicateCampaign } from "./campaigns-api.ts";

/**
 * Shared Campaign duplication flow for both the Campaigns list and the
 * Campaign detail/report view: guards concurrent clicks, shows accessible
 * error/confirmation toasts, restores focus if an error drops it, and
 * navigates directly to the new draft editor on success.
 */
export const useDuplicateCampaignAction = (
  organizationId: OrganizationId,
  options?: {
    readonly resetKey?: string | number | boolean | null;
    readonly toastId?: string;
  }
) => {
  const mutation = useDuplicateCampaign(organizationId);
  const navigate = useNavigate();
  const toasts = useConfirmationToast();

  const problem = useProblemToast(
    options?.toastId ?? `duplicate-campaign-${organizationId}`,
    options?.resetKey
  );

  const inFlight = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  const duplicate = (
    campaignId: CampaignId,
    returnFocusTo?: HTMLElement | null
  ) => {
    if (inFlight.current || mutation.isPending) {
      return;
    }

    inFlight.current = true;

    mutation.mutate(campaignId, {
      onError: (error) => {
        inFlight.current = false;

        if (!mounted.current) {
          return;
        }

        problem.show({
          description: matchApiError(error, {
            fallback:
              "Mailquilt couldn’t reach its server. Check your connection, then try again.",
            overrides: {
              CampaignNotFound:
                "This campaign isn’t here any more. Reload to see the latest list.",
              SignInRequired:
                "You’ve been signed out. Sign in again, then duplicate it.",
            },
          }),
          title: "Couldn’t duplicate campaign",
        });

        if (document.activeElement === document.body) {
          returnFocusTo?.focus();
        }
      },
      onSuccess: (copy) => {
        inFlight.current = false;

        if (!mounted.current) {
          return;
        }

        problem.clear();
        toasts.add({
          description: "You’re editing the new draft copy.",
          title: "Campaign duplicated",
        });
        void navigate({
          params: { campaignId: copy.id },
          to: "/campaigns/$campaignId/edit",
        });
      },
    });
  };

  return {
    duplicate,
    duplicatingId: mutation.isPending ? mutation.variables : undefined,
    isPending: mutation.isPending,
  };
};
