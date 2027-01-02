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
import { useT } from "../i18n/i18n-context.tsx";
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
  const t = useT("homeAuth");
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
          ? t("accountOnboardingEmailsTurnedOnToast")
          : t("accountOnboardingEmailsTurnedOffToast"),
      });
    },
  });

  const title = t("accountOnboardingEmailsTitle");
  const about = t("accountOnboardingEmailsAbout");

  if (loadingFirstTime(preferences)) {
    return (
      <SettingsSection about={about} title={title}>
        <PatchLoader />
      </SettingsSection>
    );
  }

  if (failedWithoutRealData(preferences) || preferences.data === undefined) {
    return (
      <SettingsSection about={about} title={title}>
        <LoadFailed
          onRetry={() => {
            void preferences.refetch();
          }}
          retrying={preferences.isFetching}
          title={t("accountOnboardingEmailsLoadFailed")}
        />
      </SettingsSection>
    );
  }

  if (!preferences.data.hosted) {
    return null;
  }

  const checked = pendingValue ?? preferences.data.enabled;

  return (
    <SettingsSection about={about} title={title}>
      <div className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-6">
          <div className="flex min-w-0 flex-col gap-1">
            <label
              className="cursor-pointer text-base font-medium text-kumo-strong"
              htmlFor={switchId}
              id={labelId}
            >
              {t("accountOnboardingEmailsToggleLabel")}
            </label>
            <p
              className="text-sm leading-5 text-pretty text-kumo-subtle"
              id={descriptionId}
            >
              {t("accountOnboardingEmailsDescription")}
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
            title={t("accountOnboardingEmailsSaveError")}
            variant="error"
          />
        ) : null}
      </div>
    </SettingsSection>
  );
};
