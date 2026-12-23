import { Banner, Switch } from "@cloudflare/kumo";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import {
  callApi,
  failedWithoutRealData,
  loadingFirstTime,
  retryUnlessSignedOut,
  updateQueryData,
} from "../api.ts";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";

const ONBOARDING_EMAILS_QUERY_KEY = ["account", "onboarding-emails"] as const;

/**
 * Hosted-only preference toggle for onboarding lifecycle emails (Welcome,
 * Stalled Setup check-ins, and Trial Ending reminders).
 */
export const OnboardingEmailsSection = () => {
  const queryClient = useQueryClient();
  const toasts = useConfirmationToast();
  const [pendingValue, setPendingValue] = useState<boolean | null>(null);
  const switchId = useId();
  const labelId = useId();
  const descriptionId = useId();

  const preferences = useQuery({
    queryFn: ({ signal }) =>
      callApi(
        (client) => client.account.getOnboardingEmailPreferences(),
        signal
      ),
    queryKey: ONBOARDING_EMAILS_QUERY_KEY,
    retry: retryUnlessSignedOut,
  });

  const update = useMutation({
    mutationFn: (enabled: boolean) =>
      callApi((client) =>
        client.account.updateOnboardingEmailPreferences({
          payload: { enabled },
        })
      ),
    onSuccess: (next) => {
      updateQueryData(queryClient, ONBOARDING_EMAILS_QUERY_KEY, () => next);
      toasts.add({
        title: next.enabled
          ? "Onboarding emails turned on"
          : "Onboarding emails turned off",
      });
    },
  });

  const title = "Onboarding emails";

  const about =
    "Choose whether Mailquilt Cloud sends welcome messages, setup check-ins for organization owners and admins, and trial ending reminders. Security alerts and billing notices still arrive.";

  if (loadingFirstTime(preferences)) {
    return (
      <div className="pt-2">
        <SettingsSection about={about} title={title}>
          <PatchLoader />
        </SettingsSection>
      </div>
    );
  }

  if (failedWithoutRealData(preferences) || preferences.data === undefined) {
    return (
      <div className="pt-2">
        <SettingsSection about={about} title={title}>
          <LoadFailed
            onRetry={() => {
              void preferences.refetch();
            }}
            retrying={preferences.isFetching}
            title="Mailquilt couldn’t load your email preferences"
          />
        </SettingsSection>
      </div>
    );
  }

  if (!preferences.data.hosted) {
    return null;
  }

  const checked = pendingValue ?? preferences.data.enabled;

  return (
    <div className="pt-2">
      <SettingsSection about={about} title={title}>
        <div className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-6">
            <div className="flex min-w-0 flex-col gap-1">
              <label
                className="cursor-pointer text-base font-medium text-kumo-strong"
                htmlFor={switchId}
                id={labelId}
              >
                Receive onboarding emails
              </label>
              <p
                className="text-sm leading-5 text-pretty text-kumo-subtle"
                id={descriptionId}
              >
                Includes welcome emails, 24–48 hour setup check-ins when a
                provider or domain isn’t ready yet, and reminders 3–5 days and
                1–2 days before your trial ends.
              </p>
            </div>
            <div className="shrink-0 pt-0.5">
              <Switch
                aria-describedby={descriptionId}
                aria-labelledby={labelId}
                checked={checked}
                className="relative after:absolute after:-inset-x-2 after:-inset-y-2.5"
                id={switchId}
                transitioning={update.isPending}
                onCheckedChange={(enabled) => {
                  if (update.isPending) {
                    return;
                  }

                  if (update.isError) {
                    update.reset();
                  }

                  setPendingValue(enabled);
                  update.mutate(enabled, {
                    onSettled: () => setPendingValue(null),
                  });
                }}
              />
            </div>
          </div>
          {update.isError ? (
            <Banner
              icon={<WarningCircleIcon />}
              role="alert"
              title="Mailquilt couldn’t save your email preference. Try again."
              variant="error"
            />
          ) : null}
        </div>
      </SettingsSection>
    </div>
  );
};
