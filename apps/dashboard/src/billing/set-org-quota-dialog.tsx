import { Banner } from "@cloudflare/kumo";
import type { OrganizationHealthRow, OrganizationId, Plan } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { useId, useRef, useState } from "react";

import { formatCount } from "../audience/format.ts";
import { QuiltStatusBlock } from "../brand/quilt-block.tsx";
import { FormField } from "../forms/form-field.tsx";
import { useT } from "../i18n/i18n-context.tsx";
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
  const t = useT("settings");
  const tCommon = useT("common");
  const formId = useId();
  const softInputRef = useRef<HTMLInputElement>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const toasts = useConfirmationToast();
  const mutation = useSetOrganizationSendQuota(billingOrganizationId);

  const badge = resolveOrganizationHealthBadge(organization);
  const poolRemaining = Math.max(0, combinedAllowance - combinedSentCount);

  const poolLabel = t("billingQuotaPoolLabel", {
    plan: planDefinition(plan).name,
  });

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
              ? t("billingQuotaClearedToast", {
                  organization: organization.organizationName,
                })
              : t("billingQuotaUpdatedToast", {
                  organization: organization.organizationName,
                }),
        });

        onOpenChange(false);
      } catch (error) {
        setServerError(
          billingActionErrorMessage(
            error instanceof Error ? error : new Error("Quota update failed."),
            t("billingQuotaSaveErrorFallback")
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

  return (
    <ActionDialog
      actionLabel={t("billingQuotaSaveAction")}
      busy={mutation.isPending}
      busyLabel={t("billingQuotaSaving")}
      description={t("billingQuotaDescription")}
      dismissLabel={tCommon("cancel")}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={softInputRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={t("billingQuotaTitle")}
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
        <div className="flex flex-col gap-2 rounded-lg border border-kumo-hairline bg-kumo-elevated px-3.5 py-3">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <OrganizationPatch
                className="size-6 shrink-0"
                organizationId={organization.organizationId}
              />
              <p className="min-w-0 text-base font-semibold break-words text-kumo-strong">
                {organization.organizationName}
              </p>
            </div>
            {badge.severity === "healthy" ? null : (
              <p
                className={`inline-flex items-start gap-1.5 text-sm ${STATUS_TEXT_CLASS[badge.severity]}`}
              >
                <QuiltStatusBlock className="mt-1" tone={badge.tone} />
                <span>{badge.label}</span>
              </p>
            )}
          </div>

          <p className="text-xs text-kumo-subtle tabular-nums">
            {t("billingQuotaSentSummary", {
              allowance: formatCount(combinedAllowance),
              pool: poolLabel,
              remaining: formatCount(poolRemaining),
              sent: formatCount(organization.monthlySentCount),
            })}
          </p>
        </div>

        <form.Field name="softQuota">
          {(field) => (
            <FormField
              autoComplete="off"
              className="w-full"
              description={t("billingQuotaSoftDesc")}
              disabled={mutation.isPending}
              field={field}
              inputMode="numeric"
              label={t("billingQuotaSoftLabel")}
              placeholder={t("billingQuotaSoftPlaceholder")}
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
              description={t("billingQuotaHardDesc")}
              disabled={mutation.isPending}
              field={field}
              inputMode="numeric"
              label={t("billingQuotaHardLabel")}
              placeholder={t("billingQuotaHardPlaceholder")}
              required={false}
            />
          )}
        </form.Field>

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
