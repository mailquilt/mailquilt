import { Banner, Button } from "@cloudflare/kumo";
import { EmailAddress, RECENT_SIGN_IN_WINDOW_MINUTES } from "@repo/domain";
import type {
  BillingStatus,
  Organization,
  OrganizationTransfer,
  Plan,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { DateTime, Schema } from "effect";
import { useId, useRef } from "react";

import {
  isApiErrorTag,
  matchApiError,
  recentSignInMessage,
} from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import {
  RecentSignInDisclosure,
  RecentSignInErrorBanner,
} from "../auth/recent-sign-in-notice.tsx";
import { useOrganizationBilling } from "../billing/billing-api.ts";
import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import {
  BANNER_SINGLE_ACTION_CLASS,
  NoticeBanner,
} from "../layout/notice-banner.tsx";
import { CardRadioGroup, Radio } from "../layout/radio.tsx";
import { useOptionalAccount } from "../layout/session-gates.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  useCancelOrganizationTransfer,
  useInitiateOrganizationTransfer,
  usePendingOrganizationTransfer,
} from "./organization-transfers-api.ts";

const PLAN_LABELS: Record<Plan, string> = {
  agency: "Agency",
  pro: "Pro",
  scale: "Scale",
  starter: "Starter",
};

const billingPlanChipLabel = (plan: Plan, status: BillingStatus) => {
  if (status === "trialing") {
    return "Trial";
  }

  if (status === "beta") {
    return "Beta";
  }

  return PLAN_LABELS[plan];
};

const formatExpiryDate = (dt: DateTime.Utc) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    DateTime.toDateUtc(dt)
  );

const TransferFormSchema = Schema.Struct({
  accessMode: Schema.Literals(["admin", "leave"]),
  targetOwnerEmail: EmailAddress,
});

const TRANSFER_NOT_ELIGIBLE_MESSAGE =
  "This billing account can’t accept another organization right now. Ask the receiving owner to check their plan’s organization limit or billing status.";

const initiateTransferErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t send the ownership transfer request. Check your connection, then try again.",
    overrides: {
      BillingNotConfigured:
        "Organization ownership transfers are only available on hosted Mailquilt Cloud.",
      InsufficientRole:
        "Only the billing account owner can transfer ownership of this organization.",
      OrganizationSuspended:
        "This organization is suspended and cannot be transferred until unsuspended.",
      OrganizationTransferAlreadyPending:
        "An ownership transfer is already pending for this organization. Cancel the existing request before sending another.",
      OrganizationTransferNotEligible: TRANSFER_NOT_ELIGIBLE_MESSAGE,
      RecentSignInRequired: recentSignInMessage("Transferring an organization"),
    },
  });

const cancelTransferErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t cancel the ownership transfer. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only the billing account owner can cancel this ownership transfer.",
    },
  });

interface TransferFormValues {
  readonly accessMode: "admin" | "leave";
  readonly targetOwnerEmail: string;
}

const INITIAL_TRANSFER_FORM: TransferFormValues = {
  accessMode: "admin",
  targetOwnerEmail: "",
};

const TransferOwnershipDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLButtonElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const initiate = useInitiateOrganizationTransfer(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const emailRef = useRef<HTMLInputElement>(null);

  const form = useForm({
    defaultValues: INITIAL_TRANSFER_FORM,
    onSubmit: ({ value }) => {
      if (initiate.isPending) {
        return;
      }

      const decoded = Schema.decodeSync(TransferFormSchema)(value);

      initiate.mutate(
        {
          initiatorStaysAsAdmin: decoded.accessMode === "admin",
          targetOwnerEmail: decoded.targetOwnerEmail,
        },
        {
          onSuccess: (created) => {
            toasts.add({
              description: `Sent an expiring transfer link to ${created.targetOwnerEmail}.`,
              title: "Transfer request sent",
            });
            onOpenChange(false);
          },
        }
      );
    },
    validators: {
      onSubmit: Schema.toStandardSchemaV1(TransferFormSchema),
    },
  });

  const errorBanner = (() => {
    if (!initiate.isError) {
      return null;
    }

    const message = initiateTransferErrorMessage(initiate.error);

    return isApiErrorTag(initiate.error, "RecentSignInRequired") ? (
      <RecentSignInErrorBanner message={message} />
    ) : (
      <Banner
        icon={<WarningCircleIcon />}
        role="alert"
        title={message}
        variant="error"
      />
    );
  })();

  return (
    <ActionDialog
      actionLabel="Send transfer request"
      busy={initiate.isPending}
      busyLabel="Sending transfer request…"
      description={`Send an expiring transfer request for ${organization.name} to the owner of the receiving billing account.`}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={emailRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Transfer organization ownership"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field
          listeners={{
            onChange: () => {
              if (initiate.isError) {
                initiate.reset();
              }
            },
          }}
          name="targetOwnerEmail"
        >
          {(field) => (
            <FormField
              autoComplete="email"
              description="Must match an existing Mailquilt billing account owner."
              disabled={initiate.isPending}
              field={field}
              label="Receiving billing account owner email"
              placeholder="owner@clientcompany.com"
              ref={emailRef}
              required
              type="email"
            />
          )}
        </form.Field>

        <form.Field name="accessMode">
          {(field) => (
            <fieldset className="m-0 flex flex-col border-0 p-0">
              <legend className="mb-2 text-base font-medium text-kumo-default">
                Your access after transfer
              </legend>
              <CardRadioGroup
                disabled={initiate.isPending}
                name="accessMode"
                onValueChange={(nextValue) => {
                  if (nextValue === "admin" || nextValue === "leave") {
                    field.handleChange(nextValue);
                  }
                }}
                value={field.state.value}
              >
                <Radio.Item
                  description="Keep admin access for campaigns and templates after handoff."
                  label="Stay as an admin"
                  value="admin"
                />
                <Radio.Item
                  description="Remove your membership automatically once accepted."
                  label="Leave organization after transfer"
                  value="leave"
                />
              </CardRadioGroup>
            </fieldset>
          )}
        </form.Field>

        <RecentSignInDisclosure action="Transferring an organization" />
        {errorBanner}

        <p className="text-xs leading-relaxed text-pretty text-kumo-subtle">
          All data, domains, providers, automations, and existing members stay
          intact. Any per-organization send cap is cleared, and future sends
          bill to the receiving account.
        </p>
      </form>
    </ActionDialog>
  );
};

const CancelTransferDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
  transfer,
}: {
  readonly finalFocus: React.RefObject<HTMLButtonElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly transfer: OrganizationTransfer | null;
}) => {
  const cancel = useCancelOrganizationTransfer(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  return (
    <ActionDialog
      actionLabel="Cancel transfer"
      busy={cancel.isPending}
      busyLabel="Cancelling transfer…"
      description={
        transfer === null
          ? "Cancel this pending ownership transfer request."
          : `Cancel the pending ownership transfer of ${organization.name} to ${transfer.targetOwnerEmail}. The emailed link will stop working immediately.`
      }
      destructive
      dismissLabel="Keep pending"
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Cancel ownership transfer?"
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();

          if (cancel.isPending || transfer === null) {
            return;
          }

          cancel.mutate(transfer.id, {
            onSuccess: () => {
              toasts.add({ title: "Cancelled ownership transfer" });
              onOpenChange(false);
            },
          });
        }}
      >
        {cancel.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={cancelTransferErrorMessage(cancel.error)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

/**
 * Hosted-only Organization ownership transfer section rendered on Settings →
 * General directly above `Delete organization` for Billing Account owners.
 */
export const TransferOwnershipSection = ({
  hosted,
  organization,
}: {
  readonly hosted: boolean;
  readonly organization: Organization;
}) => {
  const t = useT("settings");
  const account = useOptionalAccount();

  const canTransfer =
    hosted && organization.role === "owner" && organization.ownBillingAccount;

  const billingQuery = useOrganizationBilling(organization.id, {
    enabled: canTransfer,
  });

  const pendingQuery = usePendingOrganizationTransfer(
    organization.id,
    canTransfer
  );

  const transferDialog = useDialog();
  const cancelDialog = useDialog();
  const transferButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  if (!canTransfer) {
    return null;
  }

  const billingAccount = billingQuery.data?.billingAccount ?? null;

  if (billingAccount !== null && !billingAccount.isBillingAccountOwner) {
    return null;
  }

  const sectionAbout = `Hand off ${organization.name} to another billing account owner. Contacts, domains, campaigns, and history move intact.`;

  if (loadingFirstTime(pendingQuery)) {
    return (
      <SettingsSection about={sectionAbout} title={t("transferTitle")}>
        <div className="flex justify-center py-6">
          <output aria-label="Loading ownership transfer status">
            <PatchLoader />
          </output>
        </div>
      </SettingsSection>
    );
  }

  if (failedWithoutRealData(pendingQuery) || pendingQuery.data === undefined) {
    return (
      <SettingsSection about={sectionAbout} title={t("transferTitle")}>
        <div className="rounded-xl bg-kumo-base px-4 py-3.5 ring ring-kumo-hairline">
          <LoadFailed
            onRetry={() => {
              void pendingQuery.refetch();
            }}
            retrying={pendingQuery.isFetching}
            title="Ownership transfer status didn’t load"
          />
        </div>
      </SettingsSection>
    );
  }

  const pendingTransfer = pendingQuery.data;

  const billingOwnerLabel =
    account !== null && account.name.trim().length > 0
      ? account.name.trim()
      : "your billing account";

  const planChip =
    billingAccount === null
      ? null
      : billingPlanChipLabel(billingAccount.plan, billingAccount.status);

  return (
    <>
      <SettingsSection about={sectionAbout} title={t("transferTitle")}>
        <div className="flex min-w-0 flex-col gap-4">
          {pendingTransfer === null ? (
            <div className="flex flex-col gap-4 rounded-xl bg-kumo-base px-4 py-3.5 ring ring-kumo-hairline sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium text-kumo-strong">
                    Billed to {billingOwnerLabel}
                  </p>
                  {planChip === null ? null : (
                    <SquareChip>{planChip}</SquareChip>
                  )}
                </div>
                <p className="text-sm text-pretty text-kumo-subtle">
                  Sends an expiring transfer link to the receiving owner.
                  Requires a sign-in within the last{" "}
                  {RECENT_SIGN_IN_WINDOW_MINUTES} minutes.
                </p>
              </div>
              <Button
                className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center"
                onClick={() => transferDialog.setOpen(true)}
                ref={transferButtonRef}
                type="button"
                variant="secondary"
              >
                {t("transferAction")}
              </Button>
            </div>
          ) : (
            <>
              <NoticeBanner
                actions={
                  <Button
                    className={BANNER_SINGLE_ACTION_CLASS}
                    onClick={() => cancelDialog.setOpen(true)}
                    ref={cancelButtonRef}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    {t("transferCancelAction")}
                  </Button>
                }
                description={`Expires ${formatExpiryDate(pendingTransfer.expiresAt)}. Cancel anytime before the receiving owner accepts.`}
                title={t("transferPendingTitle")}
                variant="alert"
              />
              <dl className="m-0 divide-y divide-kumo-hairline border-t border-kumo-hairline text-sm">
                <div className="flex flex-col gap-0.5 py-2.5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <dt className="text-kumo-subtle">
                    {t("transferStatusLabel")}
                  </dt>
                  <dd className="inline-flex items-center gap-2 font-medium text-kumo-strong">
                    <QuiltStatusBlock tone="slot-warn" />
                    <span>{t("transferAwaitingAcceptance")}</span>
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 py-2.5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <dt className="text-kumo-subtle">
                    {t("transferReceivingOwnerLabel")}
                  </dt>
                  <dd className="font-medium wrap-anywhere text-kumo-strong">
                    {pendingTransfer.targetOwnerEmail}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 py-2.5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <dt className="text-kumo-subtle">
                    Your access after acceptance
                  </dt>
                  <dd className="font-medium text-kumo-strong">
                    {pendingTransfer.initiatorStaysAsAdmin
                      ? "Stay as an admin"
                      : "Leave organization after transfer"}
                  </dd>
                </div>
              </dl>
            </>
          )}
        </div>
      </SettingsSection>

      <TransferOwnershipDialog
        finalFocus={transferButtonRef}
        key={transferDialog.key}
        onExited={transferDialog.handleExited}
        onOpenChange={transferDialog.handleOpenChange}
        open={transferDialog.open}
        organization={organization}
      />

      <CancelTransferDialog
        finalFocus={cancelButtonRef}
        key={cancelDialog.key}
        onExited={cancelDialog.handleExited}
        onOpenChange={cancelDialog.handleOpenChange}
        open={cancelDialog.open}
        organization={organization}
        transfer={pendingTransfer}
      />
    </>
  );
};
