import { Banner } from "@cloudflare/kumo";
import { hasRole } from "@repo/domain";
import type {
  AddressCheckAction,
  AddressCheckSettings,
  Organization,
} from "@repo/domain";
import { useId } from "react";

import { matchApiError } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import { useSyncedDraft } from "../forms/use-synced-draft.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { Radio, RadioGroup } from "../layout/radio.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  useAddressCheckSettings,
  useAddressVerificationIntegration,
  useUpdateAddressCheckSettings,
} from "./address-checks-api.ts";
import { AddressVerificationIntegrationCard } from "./address-verification-integration-card.tsx";

type CheckKey = keyof AddressCheckSettings;

interface PolicyRow {
  readonly desc: string;
  readonly key: CheckKey;
  readonly name: string;
}

const POLICY_ROWS: readonly PolicyRow[] = [
  {
    desc: "Verify the email domain publishes MX (or A/AAAA) records. Fails open on DNS timeouts.",
    key: "mx",
    name: "Domain MX check",
  },
  {
    desc: "Check public signup submissions against the bundled disposable-domain list.",
    key: "disposableSignup",
    name: "Throwaway domains on signup forms",
  },
  {
    desc: "Check CSV imports and API writes. Flagging imports the contact and records a flag.",
    key: "disposableImport",
    name: "Throwaway domains on imports and API",
  },
  {
    desc: "Detect shared inboxes such as info@, sales@, support@, billing@, and admin@.",
    key: "role",
    name: "Role addresses",
  },
];

const ACTION_OPTIONS: readonly AddressCheckAction[] = ["block", "flag", "off"];

const ACTION_LABELS: Record<AddressCheckAction, string> = {
  block: "Block",
  flag: "Flag",
  off: "Off",
};

const saveErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save address check policies. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization admin or owner can change address check policies.",
    },
  });

const EMPTY_ADDRESS_CHECK_SETTINGS: AddressCheckSettings = {
  disposableImport: "off",
  disposableSignup: "off",
  mx: "off",
  role: "off",
};

const areAddressCheckSettingsEqual = (
  left: AddressCheckSettings,
  right: AddressCheckSettings
) =>
  left.disposableImport === right.disposableImport &&
  left.disposableSignup === right.disposableSignup &&
  left.mx === right.mx &&
  left.role === right.role;

const PolicySegmentedControl = ({
  disabled,
  label,
  onChange,
  value,
}: {
  readonly disabled: boolean;
  readonly label: string;
  readonly onChange: (next: AddressCheckAction) => void;
  readonly value: AddressCheckAction;
}) => {
  const groupName = useId();

  return (
    <RadioGroup
      appearance="segmented"
      className="shrink-0"
      disabled={disabled}
      name={groupName}
      onValueChange={(next) => {
        const parsed = ACTION_OPTIONS.find((option) => option === next);

        if (parsed !== undefined && parsed !== value) {
          onChange(parsed);
        }
      }}
      value={value}
    >
      <Radio.Legend className="sr-only">{label}</Radio.Legend>
      {ACTION_OPTIONS.map((option) => (
        <Radio.Item key={option} label={ACTION_LABELS[option]} value={option} />
      ))}
    </RadioGroup>
  );
};

/**
 * Organization Settings → Address checks tab (#504).
 * Admins and owners edit per-check Block / Flag / Off rules; members see a
 * calm read-only view.
 */
export const AddressChecksTab = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const settingsQuery = useAddressCheckSettings(organization.id);
  const integrationQuery = useAddressVerificationIntegration(organization.id);
  const update = useUpdateAddressCheckSettings(organization.id);
  const toasts = useConfirmationToast();
  const t = useT("settings");
  const tCommon = useT("common");

  const synced = useSyncedDraft<AddressCheckSettings>(
    settingsQuery.data ?? EMPTY_ADDRESS_CHECK_SETTINGS,
    {
      isEqual: areAddressCheckSettingsEqual,
      resetKey: settingsQuery.data === undefined ? "loading" : organization.id,
    }
  );

  if (loadingFirstTime(settingsQuery) || loadingFirstTime(integrationQuery)) {
    return (
      <div className="mt-8 flex justify-center py-12">
        <output aria-label={t("addressChecksLoading")}>
          <PatchLoader />
        </output>
      </div>
    );
  }

  if (
    failedWithoutRealData(settingsQuery) ||
    settingsQuery.data === undefined
  ) {
    return (
      <TableRegion label={t("addressChecksTitle")}>
        <LoadFailed
          onRetry={() => {
            void settingsQuery.refetch();
          }}
          retrying={settingsQuery.isFetching}
          title={t("addressChecksLoadFailed")}
        />
      </TableRegion>
    );
  }

  const saved = settingsQuery.data;
  const current = synced.draft;

  const isDirty = POLICY_ROWS.some(
    (row) => current[row.key] !== saved[row.key]
  );

  const setPolicy = (key: CheckKey, next: AddressCheckAction) => {
    if (update.isError) {
      update.reset();
    }

    synced.setDraft((previous) => ({ ...previous, [key]: next }));
  };

  const handleSave = () => {
    if (!isDirty || update.isPending) {
      return;
    }

    update.mutate(current, {
      onSuccess: (nextSaved) => {
        synced.markSaved(nextSaved);
        toasts.add({ title: "Saved address check policies" });
      },
    });
  };

  let footerMessage: string;

  if (!canManage) {
    footerMessage =
      "Only an organization admin or owner can change address check policies.";
  } else if (isDirty) {
    footerMessage = "You have unsaved policy changes.";
  } else {
    footerMessage =
      "Flagged contacts stay subscribed and can be excluded in Segments.";
  }

  return (
    <div>
      <SettingsSection
        about={t("addressChecksAbout")}
        footer={
          canManage ? (
            <>
              <p className="mr-auto text-sm text-kumo-subtle">
                {footerMessage}
              </p>
              <BusyButton
                busy={update.isPending}
                busyLabel={t("orgSaving")}
                disabled={!isDirty}
                onClick={handleSave}
                type="button"
                variant="primary"
              >
                {tCommon("saveChanges")}
              </BusyButton>
            </>
          ) : undefined
        }
        title={t("addressChecksTitle")}
      >
        {update.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={saveErrorMessage(update.error)}
            variant="error"
          />
        ) : null}
        <div className="divide-y divide-kumo-hairline">
          {POLICY_ROWS.map((row) => {
            const value = current[row.key];

            return (
              <div
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 py-3.5 first:pt-0 last:pb-0"
                key={row.key}
              >
                <div className="min-w-48 flex-1">
                  <p className="text-base font-medium text-kumo-strong">
                    {row.name}
                  </p>
                  <p className="mt-0.5 text-sm text-pretty text-kumo-subtle">
                    {row.desc}
                  </p>
                </div>
                {canManage ? (
                  <PolicySegmentedControl
                    disabled={update.isPending}
                    label={row.name}
                    onChange={(next) => setPolicy(row.key, next)}
                    value={value}
                  />
                ) : (
                  <SquareChip>{ACTION_LABELS[value]}</SquareChip>
                )}
              </div>
            );
          })}
        </div>
        {canManage ? null : (
          <p className="text-sm text-kumo-subtle">{footerMessage}</p>
        )}
      </SettingsSection>
      <AddressVerificationIntegrationCard organization={organization} />
    </div>
  );
};
