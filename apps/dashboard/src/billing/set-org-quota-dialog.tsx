import { Banner, Button } from "@cloudflare/kumo";
import type { OrganizationHealthRow, OrganizationId, Plan } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { useId, useRef, useState } from "react";

import { formatCount } from "../audience/format.ts";
import { QuiltStatusBlock } from "../brand/quilt-block.tsx";
import { FormField } from "../forms/form-field.tsx";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { OrganizationPatch } from "../organizations/organization-patch.tsx";
import { useSetOrganizationSendQuota } from "./billing-api.ts";
import { billingActionErrorMessage } from "./billing-errors.ts";
import { planDefinition } from "./billing-plans.ts";
import {
  resolveOrganizationHealthBadge,
  validateOrgQuotaForm,
} from "./organizations-health.ts";

const STATUS_TEXT_CLASS = {
  critical: "font-medium text-kumo-danger",
  healthy: "text-kumo-subtle",
  warning: "font-medium text-(--mq-warning-text)",
} as const;

/**
 * Dialog for setting or clearing an Organization's optional monthly soft alert
 * threshold and hard send cap within the caller's hosted Billing Account.
 */
export const SetOrgQuotaDialog = ({
  billingOrganizationId,
  combinedAllowance,
  combinedSentCount,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
  plan,
}: {
  readonly billingOrganizationId: OrganizationId;
  readonly combinedAllowance: number;
  readonly combinedSentCount: number;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: OrganizationHealthRow;
  readonly plan: Plan;
}) => {
  const formId = useId();
  const softInputRef = useRef<HTMLInputElement>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const toasts = useConfirmationToast();
  const mutation = useSetOrganizationSendQuota(billingOrganizationId);

  const badge = resolveOrganizationHealthBadge(organization);
  const poolRemaining = Math.max(0, combinedAllowance - combinedSentCount);
  const poolLabel = `${planDefinition(plan).name} pool`;

  const form = useForm({
    defaultValues: {
      hardQuota:
        organization.monthlyHardSendQuota === null
          ? ""
          : String(organization.monthlyHardSendQuota),
      softQuota:
        organization.monthlySoftSendQuota === null
          ? ""
          : String(organization.monthlySoftSendQuota),
    },
    onSubmit: async ({ value }) => {
      const checked = validateOrgQuotaForm(value.softQuota, value.hardQuota);

      if (!checked.ok) {
        return;
      }

      setServerError(null);

      try {
        await mutation.mutateAsync({
          monthlyHardSendQuota: checked.payload.monthlyHardSendQuota,
          monthlySoftSendQuota: checked.payload.monthlySoftSendQuota,
          targetOrganizationId: organization.organizationId,
        });

        toasts.add({
          title:
            checked.payload.monthlySoftSendQuota === null &&
            checked.payload.monthlyHardSendQuota === null
              ? `Cleared monthly send quotas for ${organization.organizationName}.`
              : `Updated monthly send quota for ${organization.organizationName}.`,
        });

        onOpenChange(false);
      } catch (error) {
        setServerError(
          billingActionErrorMessage(
            error instanceof Error ? error : new Error("Quota update failed."),
            "Monthly send quota couldn’t be saved. Try again."
          )
        );
      }
    },
    validators: {
      onSubmit: ({ value }) => {
        const checked = validateOrgQuotaForm(value.softQuota, value.hardQuota);

        if (checked.ok) {
          return;
        }

        return {
          fields: {
            hardQuota:
              checked.hardError === null
                ? undefined
                : { message: checked.hardError },
            softQuota:
              checked.softError === null
                ? undefined
                : { message: checked.softError },
          },
        };
      },
    },
  });

  const handleClearFields = () => {
    setServerError(null);
    form.setFieldValue("softQuota", "");
    form.setFieldValue("hardQuota", "");
    softInputRef.current?.focus();
  };

  return (
    <ActionDialog
      actionLabel="Save quota"
      busy={mutation.isPending}
      busyLabel="Saving quota…"
      description="Visible only to the billing account owner. Hard caps stop sends for one organization without affecting sibling organizations."
      dismissLabel="Cancel"
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={softInputRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Monthly send quota"
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void form.handleSubmit();
        }}
      >
        <div className="flex flex-col gap-4 border-y border-kumo-hairline py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <OrganizationPatch
                className="mt-0.5 size-8 shrink-0"
                organizationId={organization.organizationId}
              />
              <div className="min-w-0">
                <p className="text-base font-semibold break-words text-kumo-strong">
                  {organization.organizationName}
                </p>
                <p
                  className={`mt-0.5 inline-flex items-center gap-1.5 text-sm ${STATUS_TEXT_CLASS[badge.severity]}`}
                >
                  <QuiltStatusBlock tone={badge.tone} />
                  <span>{badge.label}</span>
                </p>
              </div>
            </div>
            <span className="shrink-0 text-xs text-kumo-subtle">
              {poolLabel}
            </span>
          </div>

          <dl className="grid grid-cols-2 divide-x divide-kumo-hairline border-t border-kumo-hairline pt-3">
            <div className="pr-3">
              <dt className="text-xs text-kumo-subtle">Sent this month</dt>
              <dd className="mt-0.5 text-lg font-semibold text-kumo-strong tabular-nums">
                {formatCount(organization.monthlySentCount)}
              </dd>
            </div>
            <div className="pl-3">
              <dt className="text-xs text-kumo-subtle">
                Shared pool remaining
              </dt>
              <dd className="mt-0.5 text-lg font-semibold text-kumo-strong tabular-nums">
                {formatCount(poolRemaining)}{" "}
                <span className="text-xs font-normal text-kumo-subtle">
                  of {formatCount(combinedAllowance)}
                </span>
              </dd>
            </div>
          </dl>
        </div>

        <form.Field name="softQuota">
          {(field) => (
            <FormField
              autoComplete="off"
              className="w-full"
              description="Sends one email to the billing account owner per billing period. Does not block sending."
              disabled={mutation.isPending}
              field={field}
              inputMode="numeric"
              label="Monthly soft alert threshold"
              placeholder="e.g. 40000"
              ref={softInputRef}
              required={false}
            />
          )}
        </form.Field>

        <form.Field name="hardQuota">
          {(field) => (
            <FormField
              autoComplete="off"
              className="w-full"
              description={`Stops new campaign and transactional sends for ${organization.organizationName} once reached.`}
              disabled={mutation.isPending}
              field={field}
              inputMode="numeric"
              label="Monthly hard send cap"
              placeholder="e.g. 50000"
              required={false}
            />
          )}
        </form.Field>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-kumo-hairline pt-4 max-sm:flex-col max-sm:items-stretch">
          <p className="min-w-0 flex-1 text-xs text-pretty text-kumo-subtle">
            Clear both fields and click Save quota to remove per-organization
            limits and draw from the shared pool.
          </p>
          <Button
            className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
            disabled={mutation.isPending}
            onClick={handleClearFields}
            size="sm"
            type="button"
            variant="secondary"
          >
            Clear fields
          </Button>
        </div>

        {serverError === null ? null : (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={serverError}
            variant="error"
          />
        )}
      </form>
    </ActionDialog>
  );
};
