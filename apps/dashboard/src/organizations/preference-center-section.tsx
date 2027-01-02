import { Banner, Checkbox, Switch } from "@cloudflare/kumo";
import { ALLOWED_SNOOZE_PRESET_DAYS, hasRole } from "@repo/domain";
import type { Organization, SnoozePresetDay } from "@repo/domain";
import { Array as Arr, Order } from "effect";
import { useId, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { useSyncedDraft } from "../forms/use-synced-draft.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useUpdatePreferenceCenterSettings } from "./organizations.tsx";

interface PreferenceCenterDraft {
  readonly preferenceCenterShowBrandLogo: boolean;
  readonly preferenceCenterShowFrequency: boolean;
  readonly snoozePresetsDays: readonly SnoozePresetDay[];
}

const samePresets = (
  left: readonly SnoozePresetDay[],
  right: readonly SnoozePresetDay[]
) =>
  left.length === right.length &&
  left.every((value, index) => value === right[index]);

const draftsEqual = (
  left: PreferenceCenterDraft,
  right: PreferenceCenterDraft
) =>
  left.preferenceCenterShowBrandLogo === right.preferenceCenterShowBrandLogo &&
  left.preferenceCenterShowFrequency === right.preferenceCenterShowFrequency &&
  samePresets(left.snoozePresetsDays, right.snoozePresetsDays);

const sortPresets = (values: readonly SnoozePresetDay[]) =>
  Arr.sort([...new Set(values)], Order.Number);

const saveErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save preference center settings. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can change preference center settings.",
    },
  });

/**
 * Organization settings section configuring the cookieless Preference Center:
 * selectable Snooze duration presets, email frequency cadence selector
 * visibility, and Brand Kit logo rendering on recipient public pages.
 */
export const PreferenceCenterSection = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const update = useUpdatePreferenceCenterSettings(organization.id);
  const toasts = useConfirmationToast();
  const t = useT("settings");
  const tCommon = useT("common");
  const formId = useId();
  const presetsLabelId = useId();
  const [presetsError, setPresetsError] = useState<string | null>(null);

  const savedValue: PreferenceCenterDraft = {
    preferenceCenterShowBrandLogo: organization.preferenceCenterShowBrandLogo,
    preferenceCenterShowFrequency: organization.preferenceCenterShowFrequency,
    snoozePresetsDays: sortPresets(organization.snoozePresetsDays),
  };

  const synced = useSyncedDraft(savedValue, {
    isEqual: draftsEqual,
    resetKey: organization.id,
  });

  if (!canManage) {
    return (
      <SettingsSection
        about={t("prefCenterAbout")}
        title={t("prefCenterTitle")}
      >
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-kumo-subtle">{t("prefCenterSnoozePresets")}</dt>
            <dd className="mt-0.5 font-medium text-kumo-strong tabular-nums">
              {savedValue.snoozePresetsDays
                .map((days) => t("prefCenterSnoozeDays", { days }))
                .join(", ")}
            </dd>
          </div>
          <div>
            <dt className="text-kumo-subtle">
              {t("prefCenterFrequencyLabel")}
            </dt>
            <dd className="mt-0.5 font-medium text-kumo-strong">
              {savedValue.preferenceCenterShowFrequency
                ? t("prefCenterShown")
                : t("prefCenterHidden")}
            </dd>
          </div>
          <div>
            <dt className="text-kumo-subtle">
              {t("prefCenterBrandLogoLabel")}
            </dt>
            <dd className="mt-0.5 font-medium text-kumo-strong">
              {savedValue.preferenceCenterShowBrandLogo
                ? t("prefCenterShown")
                : t("prefCenterHidden")}
            </dd>
          </div>
        </dl>
      </SettingsSection>
    );
  }

  const togglePreset = (days: SnoozePresetDay, checked: boolean) => {
    setPresetsError(null);

    if (update.isError) {
      update.reset();
    }

    synced.setDraft((current) => {
      const next = checked
        ? sortPresets([...current.snoozePresetsDays, days])
        : current.snoozePresetsDays.filter((item) => item !== days);

      return { ...current, snoozePresetsDays: next };
    });
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (update.isPending) {
      return;
    }

    const sorted = sortPresets(synced.draft.snoozePresetsDays);
    const [first, ...rest] = sorted;

    if (first === undefined) {
      setPresetsError(t("prefCenterSnoozeRequiredError"));

      return;
    }

    setPresetsError(null);

    update.mutate(
      {
        preferenceCenterShowBrandLogo:
          synced.draft.preferenceCenterShowBrandLogo,
        preferenceCenterShowFrequency:
          synced.draft.preferenceCenterShowFrequency,
        snoozePresetsDays: [first, ...rest],
      },
      {
        onSuccess: (saved) => {
          synced.markSaved({
            preferenceCenterShowBrandLogo: saved.preferenceCenterShowBrandLogo,
            preferenceCenterShowFrequency: saved.preferenceCenterShowFrequency,
            snoozePresetsDays: sortPresets(saved.snoozePresetsDays),
          });
          toasts.add({ title: t("prefCenterSavedToast") });
        },
      }
    );
  };

  return (
    <SettingsSection
      about={t("prefCenterAbout")}
      footer={
        <BusyButton
          busy={update.isPending}
          busyLabel={t("orgSaving")}
          form={formId}
          type="submit"
          variant="primary"
        >
          {tCommon("saveChanges")}
        </BusyButton>
      }
      title={t("prefCenterTitle")}
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        <fieldset
          aria-labelledby={presetsLabelId}
          className="flex flex-col gap-2.5"
        >
          <legend
            className="text-base font-medium text-kumo-strong"
            id={presetsLabelId}
          >
            {t("prefCenterSnoozePresets")}
          </legend>
          <p className="text-sm text-kumo-subtle">
            {t("prefCenterSnoozePresetsHelp")}
          </p>
          <div className="flex flex-wrap gap-x-5 gap-y-2.5 pt-1">
            {ALLOWED_SNOOZE_PRESET_DAYS.map((days) => (
              <Checkbox
                checked={synced.draft.snoozePresetsDays.includes(days)}
                key={days}
                label={t("prefCenterSnoozeDays", { days })}
                onCheckedChange={(checked) => togglePreset(days, checked)}
              />
            ))}
          </div>
          {presetsError === null ? null : (
            <p className="text-sm text-kumo-danger" role="alert">
              {presetsError}
            </p>
          )}
        </fieldset>

        <div className="flex flex-col gap-3 border-t border-kumo-hairline pt-4">
          <Switch
            checked={synced.draft.preferenceCenterShowFrequency}
            label={t("prefCenterFrequencySwitch")}
            onCheckedChange={(checked) => {
              if (update.isError) {
                update.reset();
              }

              synced.setDraft((current) => ({
                ...current,
                preferenceCenterShowFrequency: checked,
              }));
            }}
          />
          <Switch
            checked={synced.draft.preferenceCenterShowBrandLogo}
            label={t("prefCenterBrandLogoSwitch")}
            onCheckedChange={(checked) => {
              if (update.isError) {
                update.reset();
              }

              synced.setDraft((current) => ({
                ...current,
                preferenceCenterShowBrandLogo: checked,
              }));
            }}
          />
        </div>

        {update.isError ? (
          <Banner
            role="alert"
            title={saveErrorMessage(update.error)}
            variant="error"
          />
        ) : null}
      </form>
    </SettingsSection>
  );
};
