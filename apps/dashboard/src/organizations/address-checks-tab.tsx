import { Badge, Banner, LayerCard } from "@cloudflare/kumo";
import type {
  AddressCheckAction,
  AddressCheckSettings,
  Organization,
} from "@repo/domain";
import { useId, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  useAddressCheckSettings,
  useUpdateAddressCheckSettings,
} from "./address-checks-api.ts";
import { AddressVerificationIntegrationCard } from "./address-verification-integration-card.tsx";
import { hasOrgRole } from "./roles.ts";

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

const activeToneClass = (action: AddressCheckAction) => {
  if (action === "block") {
    return "text-kumo-danger";
  }

  if (action === "flag") {
    return "text-(--mq-warn)";
  }

  return "text-kumo-strong";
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
    <fieldset
      className="m-0 inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-kumo-hairline bg-kumo-recessed p-0.5"
      disabled={disabled}
    >
      <legend className="sr-only">{label}</legend>
      {ACTION_OPTIONS.map((option) => {
        const selected = value === option;

        return (
          <label
            className={
              selected
                ? `inline-flex min-h-8 cursor-pointer items-center justify-center rounded-md bg-kumo-base px-3 text-sm font-medium shadow-xs focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-kumo-focus has-disabled:cursor-not-allowed max-sm:min-h-9 ${activeToneClass(option)}`
                : "inline-flex min-h-8 cursor-pointer items-center justify-center rounded-md bg-transparent px-3 text-sm font-medium text-kumo-subtle focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-kumo-focus hover:text-kumo-strong has-disabled:cursor-not-allowed has-disabled:hover:text-kumo-subtle max-sm:min-h-9"
            }
            key={option}
          >
            <input
              checked={selected}
              className="sr-only"
              name={groupName}
              onChange={() => {
                if (!selected) {
                  onChange(option);
                }
              }}
              type="radio"
              value={option}
            />
            {ACTION_LABELS[option]}
          </label>
        );
      })}
    </fieldset>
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
  const canManage = hasOrgRole(organization.role, "admin");
  const settingsQuery = useAddressCheckSettings(organization.id);
  const update = useUpdateAddressCheckSettings(organization.id);
  const toasts = useConfirmationToast();

  const [drafts, setDrafts] = useState<
    Partial<Record<CheckKey, AddressCheckAction>>
  >({});

  if (loadingFirstTime(settingsQuery)) {
    return (
      <div className="mt-8 flex justify-center py-12">
        <output aria-label="Loading address checks">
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
      <TableRegion label="Built-in address checks">
        <LoadFailed
          onRetry={() => {
            void settingsQuery.refetch();
          }}
          retrying={settingsQuery.isFetching}
          title="Address check settings didn’t load"
        />
      </TableRegion>
    );
  }

  const saved = settingsQuery.data;

  const current: Record<CheckKey, AddressCheckAction> = {
    disposableImport: drafts.disposableImport ?? saved.disposableImport,
    disposableSignup: drafts.disposableSignup ?? saved.disposableSignup,
    mx: drafts.mx ?? saved.mx,
    role: drafts.role ?? saved.role,
  };

  const isDirty = POLICY_ROWS.some(
    (row) => current[row.key] !== saved[row.key]
  );

  const setPolicy = (key: CheckKey, next: AddressCheckAction) => {
    if (update.isError) {
      update.reset();
    }

    setDrafts((previous) => ({ ...previous, [key]: next }));
  };

  const handleSave = () => {
    if (!isDirty || update.isPending) {
      return;
    }

    update.mutate(current, {
      onSuccess: () => {
        setDrafts({});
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
    <div className="flex flex-col gap-4">
      {update.isError ? (
        <Banner
          icon={<WarningCircleIcon />}
          role="alert"
          title={saveErrorMessage(update.error)}
          variant="error"
        />
      ) : null}
      <LayerCard>
        <LayerCard.Secondary className="flex-wrap justify-between gap-2">
          <span className="text-sm font-semibold text-kumo-strong">
            Built-in address checks
          </span>
          <span className="text-sm font-normal text-kumo-subtle">
            Syntax is always on. Never probes recipient SMTP servers on port 25.
          </span>
        </LayerCard.Secondary>
        <LayerCard.Primary className="gap-0 overflow-hidden p-0">
          <div className="divide-y divide-kumo-hairline">
            {POLICY_ROWS.map((row) => {
              const value = current[row.key];

              return (
                <div
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3.5"
                  key={row.key}
                >
                  <div className="min-w-48 flex-1">
                    <p className="text-sm font-semibold text-kumo-strong">
                      {row.name}
                    </p>
                    <p className="mt-0.5 text-sm text-kumo-subtle">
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
                    <Badge variant="outline">{ACTION_LABELS[value]}</Badge>
                  )}
                </div>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-kumo-hairline bg-kumo-canvas px-4 py-3">
            <span className="text-sm text-kumo-subtle">{footerMessage}</span>
            {canManage ? (
              <BusyButton
                busy={update.isPending}
                busyLabel="Saving…"
                disabled={!isDirty}
                onClick={handleSave}
                size="sm"
                type="button"
                variant="primary"
              >
                Save changes
              </BusyButton>
            ) : null}
          </div>
        </LayerCard.Primary>
      </LayerCard>
      <AddressVerificationIntegrationCard organization={organization} />
    </div>
  );
};
