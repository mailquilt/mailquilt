import { Banner, Button, LinkButton } from "@cloudflare/kumo";
import {
  excessOrganizationsAfterCheckout,
  includedOrganizationsForPlan,
  planSupportsExtraBurstBlocks,
  planSupportsExtraOrganizations,
  planSupportsExtraVolumeBlocks,
  requiresHighVolumeVerification,
} from "@repo/domain";
import type {
  BillingAccount,
  BillingInterval,
  Organization,
  OrganizationBilling,
  OrganizationBillingUsage,
  OrganizationId,
  Plan,
} from "@repo/domain";
import { useQueryClient } from "@tanstack/react-query";
import { DateTime } from "effect";
import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import { isApiErrorTag } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { formatCount } from "../audience/format.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import {
  ArrowSquareOutIcon,
  DownloadSimpleIcon,
  WarningCircleIcon,
  WarningIcon,
} from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import {
  BANNER_SINGLE_ACTION_CLASS,
  NoticeBanner,
} from "../layout/notice-banner.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { AgencyUsageBreakdownSection } from "./agency-usage-breakdown.tsx";
import {
  invalidateSiblingBillingQueries,
  useCreateBillingCheckout,
  useCreateBillingPortal,
  useExtendTrial,
  useOrganizationBilling,
  useRequestHighVolumeVerification,
} from "./billing-api.ts";
import {
  AdjustBurstBlocksDialog,
  AdjustExtraOrganizationsDialog,
  AdjustVolumeBlocksDialog,
  ChangePlanDialog,
} from "./billing-dialogs.tsx";
import { billingActionErrorMessage } from "./billing-errors.ts";
import { BillingFeedbackDialog } from "./billing-feedback-dialog.tsx";
import {
  billingTotalBreakdown,
  canExtendTrial,
  daysRemainingUntil,
  EXTRA_BURST_BLOCK_PRICE,
  EXTRA_ORG_PRICE,
  EXTRA_VOLUME_BLOCK_PRICE,
  formatBillingDate,
  formatOrganizationsIncluded,
  formatPastDueBannerCopy,
  formatPlanPrice,
  formatReadOnlyBannerCopy,
  formatSendAllowance,
  formatShortBillingDate,
  formatUsd,
  initialEligiblePlan,
  intervalLabel,
  isPlanSelectableForCheckout,
  isTrialEndedReadOnly,
  navigateToBillingUrl,
  openBillingPortalUrl,
  planDefinition,
} from "./billing-plans.ts";
import { BillingTwoFactorRequiredState } from "./billing-two-factor-required.tsx";
import {
  formatUsageAlertCopy,
  resolveUsageAlert,
  resolveUsageCta,
} from "./billing-usage.ts";
import type { UsageAlert, UsageCtaKind } from "./billing-usage.ts";
import { MonthlySendsSection } from "./monthly-sends-section.tsx";
import { PlanChooser } from "./plan-chooser.tsx";

const BillingTabLoading = () => (
  <div className="mt-8 flex justify-center py-12">
    <output aria-label="Loading billing">
      <PatchLoader />
    </output>
  </div>
);

const DetailRow = ({
  children,
  label,
}: {
  readonly children: React.ReactNode;
  readonly label: string;
}) => (
  <>
    <dt className="text-sm leading-5 text-kumo-subtle">{label}</dt>
    <dd className="min-w-0 text-base leading-5 break-words text-kumo-strong">
      {children}
    </dd>
  </>
);

const OwnerOnlyNote = ({
  sharedBillingAccount = false,
}: {
  readonly sharedBillingAccount?: boolean;
}) => (
  <p className="text-sm text-kumo-subtle">
    {sharedBillingAccount
      ? "Only the billing account owner can change the plan or open billing."
      : "Only an organization owner can change the plan or open billing."}
  </p>
);

const BillingNotConfiguredBanner = ({
  billingConfigured,
  isOwner,
  message,
}: {
  readonly billingConfigured: boolean;
  readonly isOwner: boolean;
  readonly message: string;
}) => {
  if (!isOwner || billingConfigured) {
    return null;
  }

  return <Banner icon={<WarningIcon />} title={message} variant="alert" />;
};

const formatDaysLeft = (days: number) => {
  if (days === 0) {
    return "ends today";
  }

  return days === 1 ? "1 day left" : `${formatCount(days)} days left`;
};

const PaymentAndInvoicesSection = ({
  billingConfigured,
  hasProviderCustomer,
  onOpenPortal,
  portalBusy,
  portalError,
}: {
  readonly billingConfigured: boolean;
  readonly hasProviderCustomer: boolean;
  readonly onOpenPortal: () => void;
  readonly portalBusy: boolean;
  readonly portalError: string | null;
}) => {
  const t = useT("settings");

  return (
    <SettingsSection
      about={t("billingPaymentInvoicesAbout")}
      title={t("billingPaymentInvoicesTitle")}
    >
      <div className="flex flex-col gap-4">
        {hasProviderCustomer ? (
          <>
            <p className="text-base text-pretty text-kumo-subtle">
              Update your payment method, billing email, tax details, cancel
              your plan, or download past receipts in the Creem billing portal.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <BusyButton
                busy={portalBusy}
                busyLabel={t("billingOpeningPortal")}
                className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
                disabled={!billingConfigured}
                onClick={onOpenPortal}
                type="button"
                variant="secondary"
              >
                {t("billingOpenPortalAction")}
                <ArrowSquareOutIcon aria-hidden="true" className="size-4" />
              </BusyButton>
            </div>
            {billingConfigured ? null : (
              <p className="text-xs text-pretty text-kumo-subtle">
                The billing portal is disabled until an administrator configures
                the billing provider on this install.
              </p>
            )}
          </>
        ) : (
          <p className="text-base text-pretty text-kumo-subtle">
            Your billing portal and invoice history become available after you
            complete checkout.
          </p>
        )}
        {portalError === null ? null : (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={portalError}
            variant="error"
          />
        )}
      </div>
    </SettingsSection>
  );
};

const UsageAlertBanner = ({
  account,
  alert,
  billingConfigured,
  isOwner,
  onAction,
  organizationName,
  requestVerificationBusy,
  usage,
}: {
  readonly account: BillingAccount;
  readonly alert: UsageAlert;
  readonly billingConfigured: boolean;
  readonly isOwner: boolean;
  readonly onAction?: (kind: UsageCtaKind, trigger: HTMLButtonElement) => void;
  readonly organizationName: string;
  readonly requestVerificationBusy?: boolean;
  readonly usage: OrganizationBillingUsage;
}) => {
  const copy = formatUsageAlertCopy({
    account,
    alert,
    detailed: alert.kind === "usage_100",
    organizationName,
  });

  const cta = resolveUsageCta({ account, alert, isOwner, usage });

  const canAct =
    isOwner &&
    onAction !== undefined &&
    cta.kind !== "review-billing" &&
    (cta.kind === "request-verification" ||
      cta.kind === "choose-trial-plan" ||
      billingConfigured);

  const isPrimary = alert.kind === "usage_100";

  let actionControl: React.ReactNode = null;

  if (canAct && cta.kind === "request-verification") {
    actionControl = (
      <BusyButton
        busy={requestVerificationBusy ?? false}
        busyLabel="Requesting…"
        className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
        onClick={(event) => onAction(cta.kind, event.currentTarget)}
        size="sm"
        type="button"
        variant={isPrimary ? "primary" : "secondary"}
      >
        {cta.label}
      </BusyButton>
    );
  } else if (canAct) {
    actionControl = (
      <Button
        className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
        onClick={(event) => onAction(cta.kind, event.currentTarget)}
        size="sm"
        type="button"
        variant={isPrimary ? "primary" : "secondary"}
      >
        {cta.label}
      </Button>
    );
  }

  return (
    <Banner icon={<WarningIcon />} variant="alert">
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="text-sm leading-snug font-medium">{copy.title}</p>
          <p className="text-sm leading-snug text-pretty">{copy.description}</p>
        </div>
        {actionControl}
      </div>
    </Banner>
  );
};

const ExtendTrialStrip = ({
  account,
  organization,
}: {
  readonly account: BillingAccount;
  readonly organization: Organization;
}) => {
  const extendTrial = useExtendTrial(organization.id);
  const toasts = useConfirmationToast();

  if (!canExtendTrial(account, organization.role)) {
    return null;
  }

  const extendError = extendTrial.isError
    ? billingActionErrorMessage(
        extendTrial.error,
        "Mailquilt couldn’t extend your trial. Check your connection, then try again."
      )
    : null;

  const handleExtend = () => {
    if (extendTrial.isPending) {
      return;
    }

    extendTrial.mutate(undefined, {
      onSuccess: (updated) => {
        const nextEnd = updated.billingAccount?.trialEndsAt ?? null;
        toasts.add({
          description:
            nextEnd === null
              ? undefined
              : `Your trial now ends on ${formatShortBillingDate(nextEnd)}.`,
          title: "Trial extended by 7 days",
        });
        requestAnimationFrame(() => {
          document
            .querySelector<HTMLElement>("#main")
            ?.focus({ preventScroll: true });
        });
      },
    });
  };

  return (
    <div className="flex flex-col gap-3 border-t border-kumo-hairline pt-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="min-w-0 text-sm leading-5 text-pretty text-kumo-subtle">
          <span className="font-semibold text-kumo-strong">
            Need more time?
          </span>{" "}
          Since you haven’t sent any emails yet, you can add 7 more days once.
        </p>
        <BusyButton
          busy={extendTrial.isPending}
          busyLabel="Extending…"
          className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
          onClick={handleExtend}
          size="sm"
          type="button"
          variant="secondary"
        >
          Extend 7 days
        </BusyButton>
      </div>
      {extendError === null ? null : (
        <Banner
          icon={<WarningCircleIcon />}
          role="alert"
          title={extendError}
          variant="error"
        />
      )}
    </div>
  );
};

const formatTrialEndDetail = (daysLeft: number | null, extended: boolean) => {
  const parts: string[] = [];

  if (daysLeft !== null) {
    parts.push(formatDaysLeft(daysLeft));
  }

  if (extended) {
    parts.push("extended once");
  }

  if (parts.length === 0) {
    return null;
  }

  return `(${parts.join(", ")})`;
};

const TrialingBillingView = ({
  account,
  billingConfigured,
  isOwner,
  organization,
  usage,
}: {
  readonly account: BillingAccount;
  readonly billingConfigured: boolean;
  readonly isOwner: boolean;
  readonly organization: Organization;
  readonly usage: OrganizationBillingUsage | null;
}) => {
  const checkout = useCreateBillingCheckout(organization.id);
  const choosePlanRef = useRef<HTMLDivElement>(null);

  const [selectedPlan, setSelectedPlan] = useState<Plan>(() =>
    initialEligiblePlan(account)
  );

  const effectiveSelectedPlan = isPlanSelectableForCheckout(
    selectedPlan,
    account.organizationCount
  )
    ? selectedPlan
    : initialEligiblePlan({
        organizationCount: account.organizationCount,
        plan: selectedPlan,
      });

  const [selectedInterval, setSelectedInterval] = useState<BillingInterval>(
    account.billingInterval
  );

  const [urlError, setUrlError] = useState<string | null>(null);
  const t = useT("settings");

  const trialDaysLeft =
    account.trialEndsAt === null
      ? null
      : daysRemainingUntil(account.trialEndsAt);

  const trialEndLabel =
    account.trialEndsAt === null
      ? null
      : formatShortBillingDate(account.trialEndsAt);

  const trialEndDetail = formatTrialEndDetail(
    trialDaysLeft,
    account.trialExtendedAt !== null
  );

  const usageAlert = resolveUsageAlert(account, usage);

  const focusChoosePlan = () => {
    const container = choosePlanRef.current;

    if (!container) {
      return;
    }

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    container.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "start",
    });

    const target =
      container.querySelector<HTMLElement>(
        'input[type="radio"]:checked:not(:disabled), button:not(:disabled)'
      ) ?? container;

    target.focus({ preventScroll: true });
  };

  const handleCheckout = () => {
    if (checkout.isPending || !billingConfigured) {
      return;
    }

    setUrlError(null);
    checkout.mutate(
      {
        billingInterval: selectedInterval,
        plan: effectiveSelectedPlan,
      },
      {
        onSuccess: ({ checkoutUrl }) => {
          if (!navigateToBillingUrl(checkoutUrl)) {
            setUrlError(
              "Mailquilt received an invalid checkout link from the billing provider."
            );
          }
        },
      }
    );
  };

  const checkoutError =
    urlError ??
    (checkout.isError
      ? billingActionErrorMessage(
          checkout.error,
          "Mailquilt couldn’t start checkout. Check your connection, then try again."
        )
      : null);

  return (
    <div className="flex flex-col gap-6">
      {usageAlert !== null && usage !== null ? (
        <UsageAlertBanner
          account={account}
          alert={usageAlert}
          billingConfigured={billingConfigured}
          isOwner={isOwner}
          onAction={() => focusChoosePlan()}
          organizationName={organization.name}
          usage={usage}
        />
      ) : null}

      <div className="mq-trial-sections">
        <SettingsSection
          about={t("billingPlanAboutTrial")}
          title={t("billingPlanTitle")}
        >
          <div className="flex flex-col gap-3">
            <dl className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-4 gap-y-2 max-sm:grid-cols-1 max-sm:gap-y-0.5 sm:grid-cols-[8.5rem_minmax(0,1fr)]">
              <DetailRow label={t("billingRowPlan")}>
                <span className="font-medium text-kumo-strong">
                  {t("billingTrialPlanName")}
                </span>
              </DetailRow>
              {trialEndLabel === null ? null : (
                <DetailRow label={t("billingRowTrialEnds")}>
                  {trialEndLabel}
                  {trialEndDetail === null ? null : (
                    <span className="text-kumo-subtle"> {trialEndDetail}</span>
                  )}
                </DetailRow>
              )}
              <DetailRow label={t("billingRowSendAllowance")}>
                {formatSendAllowance(account)}
              </DetailRow>
              <DetailRow label={t("billingRowPayment")}>
                {t("billingNoCardOnFile")}
              </DetailRow>
            </dl>
            <ExtendTrialStrip account={account} organization={organization} />
            {isOwner ? null : (
              <OwnerOnlyNote
                sharedBillingAccount={!account.isBillingAccountOwner}
              />
            )}
          </div>
        </SettingsSection>

        <MonthlySendsSection
          account={account}
          organizationName={organization.name}
          usage={usage}
        />

        {isOwner ? (
          <SettingsSection
            about="Every core feature is included on every plan. Connect your own sending provider with no per-contact or per-email markup."
            footer={
              <BusyButton
                busy={checkout.isPending}
                busyLabel={t("billingStartingCheckout")}
                disabled={!billingConfigured}
                onClick={handleCheckout}
                type="button"
                variant="primary"
              >
                {t("billingContinueCheckoutAction")}
              </BusyButton>
            }
            title={t("billingChoosePlanTitle")}
          >
            <div
              className="flex flex-col gap-3 rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
              ref={choosePlanRef}
              tabIndex={-1}
            >
              {billingConfigured ? null : (
                <Banner
                  icon={<WarningIcon />}
                  title="Checkout isn’t configured on this install yet. Contact your administrator to activate a plan."
                  variant="alert"
                />
              )}
              <PlanChooser
                disabled={checkout.isPending || !billingConfigured}
                interval={selectedInterval}
                legend={t("billingChoosePlanTitle")}
                onIntervalChange={(next) => {
                  setSelectedInterval(next);
                  setUrlError(null);
                  checkout.reset();
                }}
                onPlanChange={(next) => {
                  setSelectedPlan(next);
                  setUrlError(null);
                  checkout.reset();
                }}
                organizationCount={account.organizationCount}
                plan={effectiveSelectedPlan}
              />
              {checkoutError === null ? null : (
                <Banner
                  icon={<WarningCircleIcon />}
                  role="alert"
                  title={checkoutError}
                  variant="error"
                />
              )}
            </div>
          </SettingsSection>
        ) : null}

        <SettingsSection
          about="Nothing is charged automatically when your 14-day trial finishes."
          title={t("billingWhenTrialEndsTitle")}
        >
          <p className="text-base leading-6 text-pretty text-kumo-subtle">
            {trialEndLabel === null
              ? `If you haven’t chosen a plan when the trial finishes, ${organization.name} enters a 30-day read-only window where sending is paused and campaign reports and CSV exports remain open.`
              : `If you haven’t chosen a plan by ${trialEndLabel}, ${organization.name} enters a 30-day read-only window where sending is paused and campaign reports and CSV exports remain open.`}
          </p>
        </SettingsSection>
      </div>
    </div>
  );
};

const BetaBillingView = ({
  account,
  billingConfigured,
  isOwner,
  onOpenPortal,
  organization,
  portalBusy,
  portalError,
  usage,
}: {
  readonly account: BillingAccount;
  readonly billingConfigured: boolean;
  readonly isOwner: boolean;
  readonly onOpenPortal: () => void;
  readonly organization: Organization;
  readonly portalBusy: boolean;
  readonly portalError: string | null;
  readonly usage: OrganizationBillingUsage | null;
}) => {
  const changePlanDialog = useDialog();
  const t = useT("settings");
  const triggerRef = useRef<HTMLElement | null>(null);
  const usageAlert = resolveUsageAlert(account, usage);

  let betaAction: React.ReactNode = null;

  if (!isOwner) {
    betaAction = (
      <OwnerOnlyNote sharedBillingAccount={!account.isBillingAccountOwner} />
    );
  } else if (billingConfigured) {
    betaAction = (
      <div className="flex flex-wrap items-center gap-2">
        <Button
          className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
          onClick={(event) => {
            triggerRef.current = event.currentTarget;
            changePlanDialog.setOpen(true);
          }}
          type="button"
          variant="secondary"
        >
          Choose a paid plan
        </Button>
      </div>
    );
  } else {
    betaAction = (
      <BillingNotConfiguredBanner
        billingConfigured={billingConfigured}
        isOwner={isOwner}
        message={
          account.hasProviderCustomer
            ? "Billing provider isn’t configured on this install yet. Paid plans and the billing portal are unavailable until an administrator configures billing."
            : "Billing provider isn’t configured on this install yet. Paid plans are unavailable until an administrator configures billing."
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {usageAlert !== null && usage !== null ? (
        <UsageAlertBanner
          account={account}
          alert={usageAlert}
          billingConfigured={billingConfigured}
          isOwner={isOwner}
          onAction={(_, trigger) => {
            triggerRef.current = trigger;
            changePlanDialog.setOpen(true);
          }}
          organizationName={organization.name}
          usage={usage}
        />
      ) : null}

      <div>
        <SettingsSection
          about={t("billingPlanAboutBeta")}
          title={t("billingPlanTitle")}
        >
          <div className="flex flex-col gap-4">
            <dl className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-4 gap-y-2.5 max-sm:grid-cols-1 max-sm:gap-y-0.5 sm:grid-cols-[8.5rem_minmax(0,1fr)]">
              <DetailRow label={t("billingRowPlan")}>
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span className="font-medium text-kumo-strong">
                    {t("billingBetaPlanName")}
                  </span>
                  <SquareChip>Beta</SquareChip>
                </span>
              </DetailRow>
              <DetailRow label={t("billingRowSendAllowance")}>
                {formatSendAllowance(account)}
              </DetailRow>
              {account.organizationLimit > 1 ||
              account.organizationCount > 1 ? (
                <DetailRow label={t("billingRowOrganizations")}>
                  {formatOrganizationsIncluded(account)}
                </DetailRow>
              ) : null}
            </dl>
            {betaAction}
          </div>
        </SettingsSection>

        <MonthlySendsSection
          account={account}
          organizationName={organization.name}
          usage={usage}
        />

        {isOwner && account.hasProviderCustomer ? (
          <PaymentAndInvoicesSection
            billingConfigured={billingConfigured}
            hasProviderCustomer={account.hasProviderCustomer}
            onOpenPortal={onOpenPortal}
            portalBusy={portalBusy}
            portalError={portalError}
          />
        ) : null}
      </div>

      <ChangePlanDialog
        account={account}
        defaultInterval={account.billingInterval}
        finalFocus={triggerRef}
        key={changePlanDialog.key}
        onExited={changePlanDialog.handleExited}
        onOpenChange={changePlanDialog.handleOpenChange}
        open={changePlanDialog.open}
        organizationId={organization.id}
        usage={usage}
      />
    </div>
  );
};

const ReadOnlyBanner = ({
  deleteShortDate,
  isOwner,
  onReactivate,
  organizationCount,
  organizationName,
}: {
  readonly deleteShortDate: string | null;
  readonly isOwner: boolean;
  readonly onReactivate: () => void;
  readonly organizationCount: number;
  readonly organizationName: string;
}) => {
  const copy = formatReadOnlyBannerCopy({
    deleteShortDate,
    organizationCount,
    organizationName,
  });

  return (
    <Banner icon={<WarningCircleIcon />} variant="error">
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="text-sm leading-snug font-medium">{copy.title}</p>
          <p className="text-sm leading-snug text-pretty">{copy.description}</p>
        </div>
        {isOwner ? (
          <Button
            className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
            onClick={onReactivate}
            size="sm"
            type="button"
            variant="primary"
          >
            Reactivate plan
          </Button>
        ) : null}
      </div>
    </Banner>
  );
};

const ReadOnlyExportSection = ({
  deleteLongDate,
  organizationCount,
  organizationName,
}: {
  readonly deleteLongDate: string | null;
  readonly organizationCount: number;
  readonly organizationName: string;
}) => {
  const t = useT("settings");
  const isSharedAccount = organizationCount > 1;

  const deletionTarget = isSharedAccount
    ? `all ${formatCount(organizationCount)} organizations on this billing account (including ${organizationName}), their contacts, campaigns, and uploaded images are`
    : `${organizationName}, its contacts, campaigns, and uploaded images are`;

  return (
    <SettingsSection
      about="Download your contacts, suppression list, and campaign reports before permanent deletion."
      title={t("billingExportDataTitle")}
    >
      <div className="flex flex-col gap-4">
        <p className="text-base leading-6 text-pretty text-kumo-subtle">
          {deleteLongDate === null
            ? `Once the 30-day read-only window ends, ${deletionTarget} permanently deleted and cannot be recovered.`
            : `After ${deleteLongDate}, ${deletionTarget} permanently deleted and cannot be recovered.`}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <LinkButton
            className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
            href="/contacts"
            variant="secondary"
          >
            <DownloadSimpleIcon aria-hidden="true" className="size-4" />
            {t("billingExportContactsAction")}
          </LinkButton>
          <LinkButton
            className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
            href="/suppressions"
            variant="secondary"
          >
            {t("billingViewSuppressionsAction")}
          </LinkButton>
          <LinkButton
            className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
            href="/campaigns"
            variant="secondary"
          >
            {t("billingViewCampaignReportsAction")}
          </LinkButton>
        </div>
      </div>
    </SettingsSection>
  );
};

const ReadOnlyReactivateSection = ({
  account,
  billingConfigured,
  deleteLongDate,
  onOpenPortal,
  organizationId,
  portalBusy,
  portalError,
  sectionRef,
}: {
  readonly account: BillingAccount;
  readonly billingConfigured: boolean;
  readonly deleteLongDate: string | null;
  readonly onOpenPortal: () => void;
  readonly organizationId: Organization["id"];
  readonly portalBusy: boolean;
  readonly portalError: string | null;
  readonly sectionRef: RefObject<HTMLDivElement | null>;
}) => {
  const checkout = useCreateBillingCheckout(organizationId);

  const [selectedPlan, setSelectedPlan] = useState<Plan>(() =>
    initialEligiblePlan(account)
  );

  const effectiveSelectedPlan = isPlanSelectableForCheckout(
    selectedPlan,
    account.organizationCount
  )
    ? selectedPlan
    : initialEligiblePlan({
        organizationCount: account.organizationCount,
        plan: selectedPlan,
      });

  const [selectedInterval, setSelectedInterval] = useState<BillingInterval>(
    account.billingInterval
  );

  const [urlError, setUrlError] = useState<string | null>(null);
  const t = useT("settings");

  const checkoutPrice = formatPlanPrice(
    effectiveSelectedPlan,
    selectedInterval
  );

  const excessAfterCheckout = planSupportsExtraOrganizations(
    effectiveSelectedPlan
  )
    ? excessOrganizationsAfterCheckout(
        effectiveSelectedPlan,
        account.organizationCount
      )
    : 0;

  const selectedPlanBaseOrgs = includedOrganizationsForPlan(
    effectiveSelectedPlan
  );

  const selectedPlanName = planDefinition(effectiveSelectedPlan).name;

  const hadAddOns =
    account.extraOrganizations > 0 ||
    account.extraBurstBlocks > 0 ||
    account.extraVolumeBlocks > 0;

  const handleReactivate = () => {
    if (checkout.isPending || !billingConfigured) {
      return;
    }

    setUrlError(null);
    checkout.mutate(
      {
        billingInterval: selectedInterval,
        extraBurstBlocks: 0,
        extraOrganizations: 0,
        extraVolumeBlocks: 0,
        plan: effectiveSelectedPlan,
      },
      {
        onSuccess: ({ checkoutUrl }) => {
          if (!navigateToBillingUrl(checkoutUrl)) {
            setUrlError(
              "Mailquilt received an invalid checkout link from the billing provider."
            );
          }
        },
      }
    );
  };

  const reactivateError =
    urlError ??
    (checkout.isError
      ? billingActionErrorMessage(
          checkout.error,
          "Mailquilt couldn’t start reactivation checkout. Check your connection, then try again."
        )
      : null);

  return (
    <SettingsSection
      about={
        excessAfterCheckout > 0
          ? `Pick a plan to reactivate your billing account and cancel scheduled deletion. Organizations above the ${formatCount(selectedPlanBaseOrgs)}-organization base limit stay read-only until extra organizations are added.`
          : "Pick a plan to reactivate your billing account and cancel scheduled deletion."
      }
      footer={
        <>
          {account.hasProviderCustomer ? (
            <BusyButton
              busy={portalBusy}
              busyLabel={t("billingOpeningPortal")}
              disabled={!billingConfigured}
              onClick={onOpenPortal}
              type="button"
              variant="secondary"
            >
              {t("billingViewPastInvoicesAction")}
              <ArrowSquareOutIcon aria-hidden="true" className="size-4" />
            </BusyButton>
          ) : null}
          <BusyButton
            busy={checkout.isPending}
            busyLabel={t("billingStartingCheckout")}
            disabled={!billingConfigured}
            onClick={handleReactivate}
            type="button"
            variant="primary"
          >
            {t("billingReactivateAction")}
          </BusyButton>
        </>
      }
      title={t("billingReactivateTitle")}
    >
      <div
        className="flex flex-col gap-4 rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
        ref={sectionRef}
        tabIndex={-1}
      >
        <p className="text-base leading-6 text-pretty text-kumo-subtle">
          {deleteLongDate === null
            ? "Your contacts, lists, templates, sending domains, and provider connections stay intact during the 30-day export window."
            : `Your contacts, lists, templates, sending domains, and provider connections are intact until ${deleteLongDate}.`}
        </p>
        {billingConfigured ? null : (
          <Banner
            icon={<WarningIcon />}
            title="Checkout isn’t configured on this install yet. Contact your administrator to reactivate."
            variant="alert"
          />
        )}
        <PlanChooser
          disabled={checkout.isPending || !billingConfigured}
          interval={selectedInterval}
          legend="Reactivate plan"
          onIntervalChange={(next) => {
            setSelectedInterval(next);
            setUrlError(null);
            checkout.reset();
          }}
          onPlanChange={(next) => {
            setSelectedPlan(next);
            setUrlError(null);
            checkout.reset();
          }}
          organizationCount={account.organizationCount}
          plan={effectiveSelectedPlan}
        />
        <div className="flex flex-col gap-1 border-t border-kumo-hairline pt-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <span className="text-kumo-subtle">Checkout total</span>
            <span className="font-medium text-kumo-strong tabular-nums">
              {checkoutPrice}
            </span>
          </div>
          {excessAfterCheckout > 0 ? (
            <Banner icon={<WarningIcon />} variant="alert">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="text-sm leading-snug font-medium">
                  {excessAfterCheckout === 1
                    ? "1 organization stays read-only after checkout"
                    : `${formatCount(excessAfterCheckout)} organizations stay read-only after checkout`}
                </p>
                <p className="text-sm leading-snug text-pretty">
                  Checkout resets add-ons to 0.{" "}
                  {formatCount(excessAfterCheckout)}{" "}
                  {excessAfterCheckout === 1 ? "organization" : "organizations"}{" "}
                  above the {formatCount(selectedPlanBaseOrgs)}-organization{" "}
                  {selectedPlanName} base limit will remain read-only (with
                  sending paused) until you add extra organizations under
                  Add-ons.
                </p>
              </div>
            </Banner>
          ) : null}
          {hadAddOns && excessAfterCheckout === 0 ? (
            <p className="text-xs text-pretty text-kumo-subtle">
              Extra organizations, +1M burst packs, or +10M volume blocks can be
              added after checkout under Add-ons.
            </p>
          ) : null}
        </div>
        {reactivateError === null ? null : (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={reactivateError}
            variant="error"
          />
        )}
        {portalError === null ? null : (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={portalError}
            variant="error"
          />
        )}
      </div>
    </SettingsSection>
  );
};

const ReadOnlyBillingView = ({
  account,
  billingConfigured,
  isOwner,
  onOpenPortal,
  organization,
  portalBusy,
  portalError,
}: {
  readonly account: BillingAccount;
  readonly billingConfigured: boolean;
  readonly isOwner: boolean;
  readonly onOpenPortal: () => void;
  readonly organization: Organization;
  readonly portalBusy: boolean;
  readonly portalError: string | null;
}) => {
  const reactivateSectionRef = useRef<HTMLDivElement>(null);

  const def = planDefinition(account.plan);

  const deleteLongDate =
    account.deleteAfter === null
      ? null
      : formatBillingDate(account.deleteAfter);

  const deleteShortDate =
    account.deleteAfter === null
      ? null
      : formatShortBillingDate(account.deleteAfter);

  const readOnlyDate =
    account.readOnlySince === null
      ? null
      : formatBillingDate(account.readOnlySince);

  const t = useT("settings");

  const daysRemaining =
    account.deleteAfter === null
      ? null
      : daysRemainingUntil(account.deleteAfter);

  const focusReactivate = () => {
    const container = reactivateSectionRef.current;

    if (!container) {
      return;
    }

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    container.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "start",
    });

    const target =
      container.querySelector<HTMLElement>(
        'input[type="radio"]:checked:not(:disabled), button:not(:disabled)'
      ) ?? container;

    target.focus({ preventScroll: true });
  };

  return (
    <div className="flex flex-col gap-6">
      <ReadOnlyBanner
        deleteShortDate={deleteShortDate}
        isOwner={isOwner}
        onReactivate={focusReactivate}
        organizationCount={account.organizationCount}
        organizationName={organization.name}
      />

      <div>
        <SettingsSection
          about={
            account.organizationCount > 1
              ? `Your hosted plan is inactive and sending is paused across all ${formatCount(account.organizationCount)} organizations on this billing account until a plan is reactivated.`
              : "Your hosted plan is inactive and sending is paused until a plan is reactivated."
          }
          title={t("billingPlanTitle")}
        >
          <div className="flex flex-col gap-4">
            <dl className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-4 gap-y-2.5 max-sm:grid-cols-1 max-sm:gap-y-0.5 sm:grid-cols-[9.5rem_minmax(0,1fr)]">
              <DetailRow label={t("billingRowPlan")}>
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span className="font-medium text-kumo-strong">
                    {isTrialEndedReadOnly(account)
                      ? "14-day free trial (ended)"
                      : `${def.name} (cancelled)`}
                  </span>
                  <SquareChip tone="danger">
                    {t("billingStatusReadOnly")}
                  </SquareChip>
                </span>
              </DetailRow>
              {readOnlyDate === null ? null : (
                <DetailRow label="Read-only since">{readOnlyDate}</DetailRow>
              )}
              <DetailRow label="Sending & writes">
                Blocked across campaigns, automations, imports, and API keys
              </DetailRow>
              {deleteLongDate === null ? null : (
                <DetailRow label="Reports & exports">
                  Open until {deleteLongDate}
                  {daysRemaining === null ? null : (
                    <span className="text-kumo-subtle">
                      {" "}
                      ({formatDaysLeft(daysRemaining)})
                    </span>
                  )}
                </DetailRow>
              )}
              <DetailRow label="Deletion reminders">
                Sent to the billing account owner on day 1, day 23, and day 29
              </DetailRow>
            </dl>
            <ExtendTrialStrip account={account} organization={organization} />
            {isOwner ? null : (
              <OwnerOnlyNote
                sharedBillingAccount={!account.isBillingAccountOwner}
              />
            )}
          </div>
        </SettingsSection>

        <ReadOnlyExportSection
          deleteLongDate={deleteLongDate}
          organizationCount={account.organizationCount}
          organizationName={organization.name}
        />

        {isOwner ? (
          <ReadOnlyReactivateSection
            account={account}
            billingConfigured={billingConfigured}
            deleteLongDate={deleteLongDate}
            onOpenPortal={onOpenPortal}
            organizationId={organization.id}
            portalBusy={portalBusy}
            portalError={portalError}
            sectionRef={reactivateSectionRef}
          />
        ) : null}
      </div>
    </div>
  );
};

const PastDueBanner = ({
  billingConfigured,
  graceDaysLeft,
  graceShortDate,
  hasProviderCustomer,
  isOwner,
  onOpenPortal,
  organizationCount,
  portalBusy,
}: {
  readonly billingConfigured: boolean;
  readonly graceDaysLeft: number | null;
  readonly graceShortDate: string | null;
  readonly hasProviderCustomer: boolean;
  readonly isOwner: boolean;
  readonly onOpenPortal: () => void;
  readonly organizationCount: number;
  readonly portalBusy: boolean;
}) => {
  const copy = formatPastDueBannerCopy({
    graceDaysLeft,
    graceShortDate,
    organizationCount,
  });

  return (
    <Banner icon={<WarningIcon />} variant="alert">
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="text-sm leading-snug font-medium">{copy.title}</p>
          <p className="text-sm leading-snug text-pretty">{copy.description}</p>
        </div>
        {isOwner && hasProviderCustomer ? (
          <BusyButton
            busy={portalBusy}
            busyLabel="Opening billing portal…"
            className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
            disabled={!billingConfigured}
            onClick={onOpenPortal}
            size="sm"
            type="button"
            variant="secondary"
          >
            Update payment method
          </BusyButton>
        ) : null}
      </div>
    </Banner>
  );
};

const ExtraOrganizationsAddOnRow = ({
  account,
  billingConfigured,
  extraOrgPrice,
  isOwner,
  onOpenExtraOrgs,
  unit,
}: {
  readonly account: BillingAccount;
  readonly billingConfigured: boolean;
  readonly extraOrgPrice: number;
  readonly isOwner: boolean;
  readonly onOpenExtraOrgs: (trigger: HTMLButtonElement) => void;
  readonly unit: "month" | "year";
}) => (
  <div className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0">
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <p className="text-base font-medium text-kumo-strong">
        Extra organizations
      </p>
      <p className="text-sm text-pretty text-kumo-subtle">
        {formatCount(account.extraOrganizations)} active,{" "}
        {formatUsd(extraOrgPrice)}/{unit} each,{" "}
        {formatCount(account.organizationLimit)} total organizations
      </p>
    </div>
    {isOwner ? (
      <Button
        aria-label="Adjust extra organizations"
        className="shrink-0 max-sm:h-9"
        disabled={!billingConfigured}
        onClick={(event) => onOpenExtraOrgs(event.currentTarget)}
        size="sm"
        type="button"
        variant="secondary"
      >
        Adjust
      </Button>
    ) : null}
  </div>
);

const BurstBlocksAddOnRow = ({
  account,
  billingConfigured,
  extraBurstPrice,
  isOwner,
  isVerificationPending,
  isVerified,
  onOpenBurstBlocks,
  onRequestVerification,
  requestVerificationBusy,
  requestVerificationError,
  showProBurstVerification,
  supportsVolumeBlocks,
  unit,
  verificationRequestedAt,
  volumeStatusRef,
}: {
  readonly account: BillingAccount;
  readonly billingConfigured: boolean;
  readonly extraBurstPrice: number;
  readonly isOwner: boolean;
  readonly isVerificationPending: boolean;
  readonly isVerified: boolean;
  readonly onOpenBurstBlocks: (trigger: HTMLButtonElement) => void;
  readonly onRequestVerification: () => void;
  readonly requestVerificationBusy: boolean;
  readonly requestVerificationError: string | null;
  readonly showProBurstVerification: boolean;
  readonly supportsVolumeBlocks: boolean;
  readonly unit: "month" | "year";
  readonly verificationRequestedAt: DateTime.Utc | null;
  readonly volumeStatusRef: React.RefObject<HTMLDivElement | null>;
}) => {
  let burstStatusLine =
    "Self-serve up to 10M emails/month; past 10M requires one-time verification.";

  if (isVerified) {
    burstStatusLine =
      "Verified for high-volume capacity past 10M emails/month.";
  } else if (
    showProBurstVerification &&
    isVerificationPending &&
    verificationRequestedAt !== null
  ) {
    burstStatusLine = `Verification requested on ${formatShortBillingDate(verificationRequestedAt)}, pending review. Mailquilt emails the billing account owner when verification is reviewed.`;
  }

  return (
    <div
      className="flex flex-col gap-3 rounded-sm py-4 outline-none first:pt-0 last:pb-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
      ref={supportsVolumeBlocks ? undefined : volumeStatusRef}
      tabIndex={supportsVolumeBlocks ? undefined : -1}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-base font-medium text-kumo-strong">
              Extra send volume (+1M burst packs)
            </p>
            {showProBurstVerification && isVerificationPending ? (
              <SquareChip tone="warn">Verification requested</SquareChip>
            ) : null}
          </div>
          <p className="text-sm text-pretty text-kumo-subtle">
            {formatCount(account.extraBurstBlocks)} active,{" "}
            {formatUsd(extraBurstPrice)}/{unit} per 1M emails/month.{" "}
            {burstStatusLine}
          </p>
        </div>
        {isOwner ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {showProBurstVerification && !isVerificationPending ? (
              <BusyButton
                busy={requestVerificationBusy}
                busyLabel="Requesting…"
                className="shrink-0 max-sm:h-9"
                onClick={onRequestVerification}
                size="sm"
                type="button"
                variant="secondary"
              >
                Request verification
              </BusyButton>
            ) : null}
            <Button
              aria-label="Adjust +1M burst packs"
              className="shrink-0 max-sm:h-9"
              disabled={!billingConfigured}
              onClick={(event) => onOpenBurstBlocks(event.currentTarget)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Adjust
            </Button>
          </div>
        ) : null}
      </div>
      {!supportsVolumeBlocks && requestVerificationError !== null ? (
        <Banner
          icon={<WarningCircleIcon />}
          role="alert"
          title={requestVerificationError}
          variant="error"
        />
      ) : null}
    </div>
  );
};

const VolumeBlocksAddOnRow = ({
  account,
  billingConfigured,
  extraBlockPrice,
  isOwner,
  isVerificationPending,
  isVerified,
  onOpenVolumeBlocks,
  onRequestVerification,
  requestVerificationBusy,
  requestVerificationError,
  unit,
  verificationRequestedAt,
  volumeStatusRef,
}: {
  readonly account: BillingAccount;
  readonly billingConfigured: boolean;
  readonly extraBlockPrice: number;
  readonly isOwner: boolean;
  readonly isVerificationPending: boolean;
  readonly isVerified: boolean;
  readonly onOpenVolumeBlocks: (trigger: HTMLButtonElement) => void;
  readonly onRequestVerification: () => void;
  readonly requestVerificationBusy: boolean;
  readonly requestVerificationError: string | null;
  readonly unit: "month" | "year";
  readonly verificationRequestedAt: DateTime.Utc | null;
  readonly volumeStatusRef: React.RefObject<HTMLDivElement | null>;
}) => {
  let volumeStatusLine =
    "First block past 10M requires a quick one-time account check.";

  if (isVerified) {
    volumeStatusLine =
      "Verified for high-volume capacity past 10M emails/month.";
  } else if (isVerificationPending && verificationRequestedAt !== null) {
    volumeStatusLine = `Verification requested on ${formatShortBillingDate(verificationRequestedAt)}, pending review. Mailquilt emails the billing account owner when verification is reviewed.`;
  }

  let volumeAction: React.ReactNode = null;

  const canAdjustVolume =
    isOwner && (isVerified || account.extraVolumeBlocks > 0);

  const canRequestVerification =
    isOwner && !isVerified && !isVerificationPending;

  if (canAdjustVolume || canRequestVerification) {
    volumeAction = (
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {canRequestVerification ? (
          <BusyButton
            busy={requestVerificationBusy}
            busyLabel="Requesting…"
            className="shrink-0 max-sm:h-9"
            onClick={onRequestVerification}
            size="sm"
            type="button"
            variant="secondary"
          >
            Request verification
          </BusyButton>
        ) : null}
        {canAdjustVolume ? (
          <Button
            aria-label="Adjust +10M volume blocks"
            className="shrink-0 max-sm:h-9"
            disabled={!billingConfigured}
            onClick={(event) => onOpenVolumeBlocks(event.currentTarget)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Adjust
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <div
      className="flex flex-col gap-3 rounded-sm py-4 outline-none first:pt-0 last:pb-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
      ref={volumeStatusRef}
      tabIndex={-1}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-base font-medium text-kumo-strong">
              Extra send volume (+10M blocks)
            </p>
            {isVerificationPending ? (
              <SquareChip tone="warn">Verification requested</SquareChip>
            ) : null}
          </div>
          <p className="text-sm text-pretty text-kumo-subtle">
            {formatCount(account.extraVolumeBlocks)} active,{" "}
            {formatUsd(extraBlockPrice)}/{unit} per 10M emails/month.{" "}
            {volumeStatusLine}
          </p>
        </div>
        {volumeAction}
      </div>
      {requestVerificationError === null ? null : (
        <Banner
          icon={<WarningCircleIcon />}
          role="alert"
          title={requestVerificationError}
          variant="error"
        />
      )}
    </div>
  );
};

const addOnsSectionAbout = (plan: Plan) => {
  if (plan === "agency") {
    return "Scale isolated organizations or pooled monthly send volume. Changes prorate through Creem.";
  }

  if (plan === "scale") {
    return "Add isolated organizations or 10M send-volume blocks. Changes prorate through Creem.";
  }

  return "Scale isolated organizations or monthly send volume. Changes prorate through Creem.";
};

const AddOnsSection = ({
  account,
  billingConfigured,
  isOwner,
  onOpenBurstBlocks,
  onOpenExtraOrgs,
  onOpenVolumeBlocks,
  onRequestVerification,
  requestVerificationBusy,
  requestVerificationError,
  usage,
  volumeStatusRef,
}: {
  readonly account: BillingAccount;
  readonly billingConfigured: boolean;
  readonly isOwner: boolean;
  readonly onOpenBurstBlocks: (trigger: HTMLButtonElement) => void;
  readonly onOpenExtraOrgs: (trigger: HTMLButtonElement) => void;
  readonly onOpenVolumeBlocks: (trigger: HTMLButtonElement) => void;
  readonly onRequestVerification: () => void;
  readonly requestVerificationBusy: boolean;
  readonly requestVerificationError: string | null;
  readonly usage: OrganizationBillingUsage | null;
  readonly volumeStatusRef: React.RefObject<HTMLDivElement | null>;
}) => {
  const annual = account.billingInterval === "annual";
  const unit = annual ? "year" : "month";

  const extraOrgPrice = annual
    ? EXTRA_ORG_PRICE.annual
    : EXTRA_ORG_PRICE.monthly;

  const extraBurstPrice = annual
    ? EXTRA_BURST_BLOCK_PRICE.annual
    : EXTRA_BURST_BLOCK_PRICE.monthly;

  const extraBlockPrice = annual
    ? EXTRA_VOLUME_BLOCK_PRICE.annual
    : EXTRA_VOLUME_BLOCK_PRICE.monthly;

  const verificationRequestedAt =
    account.highVolumeVerificationRequestedAt ??
    usage?.highVolumeVerificationRequestedAt ??
    null;

  const isVerified = account.highVolumeVerifiedAt !== null;
  const isVerificationPending = !isVerified && verificationRequestedAt !== null;

  const supportsOrgs = planSupportsExtraOrganizations(account.plan);
  const supportsBursts = planSupportsExtraBurstBlocks(account.plan);
  const supportsVolumeBlocks = planSupportsExtraVolumeBlocks(account.plan);

  const nextBurstRequiresVerification =
    supportsBursts &&
    !isVerified &&
    requiresHighVolumeVerification({
      extraBurstBlocks: account.extraBurstBlocks + 1,
      extraVolumeBlocks: account.extraVolumeBlocks,
      plan: account.plan,
    });

  const showProBurstVerification =
    supportsBursts &&
    !supportsVolumeBlocks &&
    (nextBurstRequiresVerification || isVerificationPending);

  const t = useT("settings");

  return (
    <SettingsSection
      about={addOnsSectionAbout(account.plan)}
      title={t("billingAddOnsTitle")}
    >
      <div className="divide-y divide-kumo-hairline">
        {supportsOrgs ? (
          <ExtraOrganizationsAddOnRow
            account={account}
            billingConfigured={billingConfigured}
            extraOrgPrice={extraOrgPrice}
            isOwner={isOwner}
            onOpenExtraOrgs={onOpenExtraOrgs}
            unit={unit}
          />
        ) : null}

        {supportsBursts ? (
          <BurstBlocksAddOnRow
            account={account}
            billingConfigured={billingConfigured}
            extraBurstPrice={extraBurstPrice}
            isOwner={isOwner}
            isVerificationPending={isVerificationPending}
            isVerified={isVerified}
            onOpenBurstBlocks={onOpenBurstBlocks}
            onRequestVerification={onRequestVerification}
            requestVerificationBusy={requestVerificationBusy}
            requestVerificationError={requestVerificationError}
            showProBurstVerification={showProBurstVerification}
            supportsVolumeBlocks={supportsVolumeBlocks}
            unit={unit}
            verificationRequestedAt={verificationRequestedAt}
            volumeStatusRef={volumeStatusRef}
          />
        ) : null}

        {supportsVolumeBlocks ? (
          <VolumeBlocksAddOnRow
            account={account}
            billingConfigured={billingConfigured}
            extraBlockPrice={extraBlockPrice}
            isOwner={isOwner}
            isVerificationPending={isVerificationPending}
            isVerified={isVerified}
            onOpenVolumeBlocks={onOpenVolumeBlocks}
            onRequestVerification={onRequestVerification}
            requestVerificationBusy={requestVerificationBusy}
            requestVerificationError={requestVerificationError}
            unit={unit}
            verificationRequestedAt={verificationRequestedAt}
            volumeStatusRef={volumeStatusRef}
          />
        ) : null}
      </div>
    </SettingsSection>
  );
};

const ActivePlanDetailsSection = ({
  account,
  billingConfigured,
  graceDaysLeft,
  graceLongDate,
  isOwner,
  isPastDue,
  onChangePlan,
  onRequestCancel,
  onSwitchToAnnual,
  organizationName,
}: {
  readonly account: BillingAccount;
  readonly billingConfigured: boolean;
  readonly graceDaysLeft: number | null;
  readonly graceLongDate: string | null;
  readonly isOwner: boolean;
  readonly isPastDue: boolean;
  readonly onChangePlan: (trigger: HTMLButtonElement) => void;
  readonly onRequestCancel: (trigger: HTMLButtonElement) => void;
  readonly onSwitchToAnnual: (trigger: HTMLButtonElement) => void;
  readonly organizationName: string;
}) => {
  const t = useT("settings");
  const def = planDefinition(account.plan);
  const total = billingTotalBreakdown(account);
  const isSharedAccount = account.organizationCount > 1;

  const showOrganizationsRow =
    isOwner &&
    (planSupportsExtraOrganizations(account.plan) || isSharedAccount);

  const planAbout =
    account.plan === "agency" || isSharedAccount
      ? t("billingPlanAboutShared")
      : t("billingPlanAboutSingle");

  const cancellationScope = isSharedAccount
    ? `all ${formatCount(account.organizationCount)} organizations on this billing account enter`
    : `${organizationName} enters`;

  return (
    <SettingsSection about={planAbout} title={t("billingPlanTitle")}>
      <div className="flex flex-col gap-4">
        <dl className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-4 gap-y-2.5 max-sm:grid-cols-1 max-sm:gap-y-0.5 sm:grid-cols-[8.5rem_minmax(0,1fr)]">
          <DetailRow label={t("billingRowPlan")}>
            <span className="inline-flex flex-wrap items-center gap-2">
              <span>
                <span className="font-medium text-kumo-strong">{def.name}</span>
                <span className="text-kumo-subtle">
                  , {intervalLabel(account.billingInterval)}
                </span>
              </span>
              {isPastDue ? (
                <SquareChip tone="danger">
                  {t("billingStatusPastDue")}
                </SquareChip>
              ) : null}
            </span>
          </DetailRow>
          <DetailRow label={t("billingRowTotal")}>
            <span className="font-medium text-kumo-strong tabular-nums">
              {total.formattedTotal}
            </span>
            {total.breakdown === null ? null : (
              <span className="text-kumo-subtle"> ({total.breakdown})</span>
            )}
          </DetailRow>
          <DetailRow label={t("billingRowSendAllowance")}>
            {formatSendAllowance(account)}
          </DetailRow>
          {showOrganizationsRow ? (
            <DetailRow label={t("billingRowOrganizations")}>
              {formatOrganizationsIncluded(account)}
            </DetailRow>
          ) : null}
          {isPastDue && graceLongDate !== null ? (
            <DetailRow label={t("billingRowGracePeriod")}>
              Ends {graceLongDate}
              {graceDaysLeft === null ? null : (
                <span className="text-kumo-subtle">
                  {" "}
                  ({formatDaysLeft(graceDaysLeft)})
                </span>
              )}
            </DetailRow>
          ) : null}
        </dl>
        <p className="text-base leading-6 text-pretty text-kumo-subtle">
          Cancel anytime in the Creem billing portal
          {isOwner && account.hasProviderCustomer && billingConfigured ? (
            <>
              {" "}
              (
              <button
                className="inline-flex min-h-6 cursor-pointer items-center font-medium text-kumo-strong underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
                onClick={(event) => onRequestCancel(event.currentTarget)}
                type="button"
              >
                {t("billingCancelSubscriptionAction")}
              </button>
              )
            </>
          ) : null}
          . After cancellation, {cancellationScope} a 30-day read-only window
          where sending stops and reports and exports stay open, then{" "}
          {isSharedAccount ? "are" : "is"} permanently deleted (with billing
          account owner reminders on days 1, 23, and 29).
        </p>
        {isOwner ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
              disabled={!billingConfigured}
              onClick={(event) => onChangePlan(event.currentTarget)}
              type="button"
              variant="secondary"
            >
              {t("billingChangePlanAction")}
            </Button>
            {account.billingInterval === "monthly" ? (
              <Button
                className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
                disabled={!billingConfigured}
                onClick={(event) => onSwitchToAnnual(event.currentTarget)}
                type="button"
                variant="secondary"
              >
                {t("billingSwitchAnnualAction")}
              </Button>
            ) : null}
          </div>
        ) : (
          <OwnerOnlyNote
            sharedBillingAccount={!account.isBillingAccountOwner}
          />
        )}
      </div>
    </SettingsSection>
  );
};

const resolveTopBannerError = ({
  isPastDue,
  portalError,
  portalErrorSource,
  requestVerificationError,
  verificationSource,
}: {
  readonly isPastDue: boolean;
  readonly portalError: string | null;
  readonly portalErrorSource: "banner" | "payment" | null;
  readonly requestVerificationError: string | null;
  readonly verificationSource: "addons" | "banner" | null;
}) => {
  if (isPastDue && portalErrorSource === "banner" && portalError !== null) {
    return portalError;
  }

  if (verificationSource === "banner" && requestVerificationError !== null) {
    return requestVerificationError;
  }

  return null;
};

const ActiveTopBanner = ({
  account,
  billingConfigured,
  graceDaysLeft,
  graceShortDate,
  isOwner,
  isPastDue,
  onAction,
  onOpenPortal,
  organizationName,
  portalBusy,
  requestVerificationBusy,
  usage,
  usageAlert,
}: {
  readonly account: BillingAccount;
  readonly billingConfigured: boolean;
  readonly graceDaysLeft: number | null;
  readonly graceShortDate: string | null;
  readonly isOwner: boolean;
  readonly isPastDue: boolean;
  readonly onAction: (kind: UsageCtaKind, trigger: HTMLButtonElement) => void;
  readonly onOpenPortal: () => void;
  readonly organizationName: string;
  readonly portalBusy: boolean;
  readonly requestVerificationBusy: boolean;
  readonly usage: OrganizationBillingUsage | null;
  readonly usageAlert: UsageAlert | null;
}) => {
  if (isPastDue) {
    return (
      <PastDueBanner
        billingConfigured={billingConfigured}
        graceDaysLeft={graceDaysLeft}
        graceShortDate={graceShortDate}
        hasProviderCustomer={account.hasProviderCustomer}
        isOwner={isOwner}
        onOpenPortal={onOpenPortal}
        organizationCount={account.organizationCount}
        portalBusy={portalBusy}
      />
    );
  }

  if (usageAlert !== null && usage !== null) {
    return (
      <UsageAlertBanner
        account={account}
        alert={usageAlert}
        billingConfigured={billingConfigured}
        isOwner={isOwner}
        onAction={onAction}
        organizationName={organizationName}
        requestVerificationBusy={requestVerificationBusy}
        usage={usage}
      />
    );
  }

  return null;
};

const resolveGraceDates = (account: BillingAccount) => ({
  graceDaysLeft:
    account.graceEndsAt === null
      ? null
      : daysRemainingUntil(account.graceEndsAt),
  graceLongDate:
    account.graceEndsAt === null
      ? null
      : formatBillingDate(account.graceEndsAt),
  graceShortDate:
    account.graceEndsAt === null
      ? null
      : formatShortBillingDate(account.graceEndsAt),
});

const OverOrgLimitAlert = ({
  account,
  billingConfigured,
  isOwner,
  onAddExtraOrgs,
}: {
  readonly account: BillingAccount;
  readonly billingConfigured: boolean;
  readonly isOwner: boolean;
  readonly onAddExtraOrgs: (trigger: HTMLButtonElement) => void;
}) => {
  const excessOrgCount = account.organizationCount - account.organizationLimit;

  if (excessOrgCount <= 0) {
    if (!account.organizationReadOnly || account.status === "read_only") {
      return null;
    }

    return (
      <NoticeBanner
        description="Sending and writes stay paused for this organization until the billing account owner updates the plan or removes excess organizations."
        role="alert"
        title="This organization is over the plan limit and read-only"
        variant="alert"
      />
    );
  }

  return (
    <NoticeBanner
      actions={
        isOwner && planSupportsExtraOrganizations(account.plan) ? (
          <Button
            className={`text-kumo-strong ${BANNER_SINGLE_ACTION_CLASS}`}
            disabled={!billingConfigured}
            onClick={(event) => onAddExtraOrgs(event.currentTarget)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Add extra organizations
          </Button>
        ) : undefined
      }
      description={`This billing account has ${formatCount(account.organizationCount)} organizations on a ${formatCount(account.organizationLimit)}-organization limit. Sending and writes stay paused for excess organizations until you add extra organizations under Add-ons or remove them.`}
      role="alert"
      title={
        excessOrgCount === 1
          ? "1 organization is over your plan limit and read-only"
          : `${formatCount(excessOrgCount)} organizations are over your plan limit and read-only`
      }
      variant="alert"
    />
  );
};

const ActiveOrPastDueBillingView = ({
  account,
  billingConfigured,
  isOwner,
  onOpenPortal,
  organization,
  portalBusy,
  portalError,
  portalErrorSource,
  usage,
}: {
  readonly account: BillingAccount;
  readonly billingConfigured: boolean;
  readonly isOwner: boolean;
  readonly onOpenPortal: (source: "banner" | "payment") => void;
  readonly organization: Organization;
  readonly portalBusy: boolean;
  readonly portalError: string | null;
  readonly portalErrorSource: "banner" | "payment" | null;
  readonly usage: OrganizationBillingUsage | null;
}) => {
  const changePlanDialog = useDialog();
  const extraOrgsDialog = useDialog();
  const burstBlocksDialog = useDialog();
  const volumeBlocksDialog = useDialog();
  const cancelFeedbackDialog = useDialog();
  const requestVerification = useRequestHighVolumeVerification(organization.id);
  const toasts = useConfirmationToast();

  const [changePlanDefaultInterval, setChangePlanDefaultInterval] =
    useState<BillingInterval>(account.billingInterval);

  const [changePlanDefaultPlan, setChangePlanDefaultPlan] = useState<
    Plan | undefined
  >(undefined);

  const changePlanTriggerRef = useRef<HTMLElement | null>(null);
  const extraOrgsTriggerRef = useRef<HTMLButtonElement>(null);
  const burstBlocksTriggerRef = useRef<HTMLElement | null>(null);
  const volumeBlocksTriggerRef = useRef<HTMLElement | null>(null);
  const cancelTriggerRef = useRef<HTMLButtonElement>(null);
  const volumeStatusRef = useRef<HTMLDivElement>(null);
  const topBannerRef = useRef<HTMLDivElement>(null);
  const verificationSourceRef = useRef<"addons" | "banner" | null>(null);

  const [verificationSource, setVerificationSource] = useState<
    "addons" | "banner" | null
  >(null);

  const isPastDue = account.status === "past_due";
  const usageAlert = resolveUsageAlert(account, usage);

  const verificationRequestedAt =
    account.highVolumeVerificationRequestedAt ??
    usage?.highVolumeVerificationRequestedAt ??
    null;

  // WARNING: requesting >10M verification unmounts the focused CTA button once the server marks the request pending; hand focus deliberately to the updated status container so it never drops to document.body.
  useEffect(() => {
    const source = verificationSourceRef.current;

    if (source === null || verificationRequestedAt === null) {
      return;
    }

    verificationSourceRef.current = null;

    const target =
      source === "addons"
        ? volumeStatusRef.current
        : (topBannerRef.current ??
          document.querySelector<HTMLElement>("#main"));

    target?.focus({ preventScroll: true });
  }, [verificationRequestedAt]);

  const { graceDaysLeft, graceLongDate, graceShortDate } =
    resolveGraceDates(account);

  const showAddOns = account.plan !== "starter";

  const handleRequestVerification = (source: "addons" | "banner") => {
    if (requestVerification.isPending) {
      return;
    }

    verificationSourceRef.current = source;
    setVerificationSource(source);

    requestVerification.mutate(undefined, {
      onError: () => {
        verificationSourceRef.current = null;
      },
      onSuccess: () => {
        setVerificationSource(null);
        toasts.add({
          description:
            "Pending review for capacity past 10M emails/month. Mailquilt emails the billing account owner when verification is reviewed.",
          title: "Verification request sent",
        });
      },
    });
  };

  const handleUsageBannerAction = (
    kind: UsageCtaKind,
    trigger: HTMLButtonElement
  ) => {
    if (kind === "upgrade-to-pro") {
      changePlanTriggerRef.current = trigger;
      setChangePlanDefaultPlan("pro");
      setChangePlanDefaultInterval(account.billingInterval);
      changePlanDialog.setOpen(true);

      return;
    }

    if (kind === "upgrade-to-scale") {
      changePlanTriggerRef.current = trigger;
      setChangePlanDefaultPlan("scale");
      setChangePlanDefaultInterval(account.billingInterval);
      changePlanDialog.setOpen(true);

      return;
    }

    if (kind === "add-burst-block") {
      burstBlocksTriggerRef.current = trigger;
      burstBlocksDialog.setOpen(true);

      return;
    }

    if (kind === "add-volume-block") {
      volumeBlocksTriggerRef.current = trigger;
      volumeBlocksDialog.setOpen(true);

      return;
    }

    if (kind === "request-verification") {
      handleRequestVerification("banner");
    }
  };

  const requestVerificationError = requestVerification.isError
    ? billingActionErrorMessage(
        requestVerification.error,
        "Mailquilt couldn’t send your verification request. Check your connection, then try again."
      )
    : null;

  const hasTopBanner = isPastDue || (usageAlert !== null && usage !== null);

  const topBannerError = resolveTopBannerError({
    isPastDue,
    portalError,
    portalErrorSource,
    requestVerificationError,
    verificationSource,
  });

  return (
    <div className="flex flex-col gap-6">
      <OverOrgLimitAlert
        account={account}
        billingConfigured={billingConfigured}
        isOwner={isOwner}
        onAddExtraOrgs={(trigger) => {
          extraOrgsTriggerRef.current = trigger;
          extraOrgsDialog.setOpen(true);
        }}
      />
      {hasTopBanner ? (
        <div
          className="flex flex-col gap-3 rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
          ref={topBannerRef}
          tabIndex={-1}
        >
          <ActiveTopBanner
            account={account}
            billingConfigured={billingConfigured}
            graceDaysLeft={graceDaysLeft}
            graceShortDate={graceShortDate}
            isOwner={isOwner}
            isPastDue={isPastDue}
            onAction={handleUsageBannerAction}
            onOpenPortal={() => onOpenPortal("banner")}
            organizationName={organization.name}
            portalBusy={portalBusy}
            requestVerificationBusy={requestVerification.isPending}
            usage={usage}
            usageAlert={usageAlert}
          />
          {topBannerError === null ? null : (
            <Banner
              icon={<WarningCircleIcon />}
              role="alert"
              title={topBannerError}
              variant="error"
            />
          )}
        </div>
      ) : null}

      <BillingNotConfiguredBanner
        billingConfigured={billingConfigured}
        isOwner={isOwner}
        message="Billing provider isn’t configured on this install yet. Plan changes, add-on updates, and the billing portal are disabled until an administrator configures billing."
      />

      <div>
        <ActivePlanDetailsSection
          account={account}
          billingConfigured={billingConfigured}
          graceDaysLeft={graceDaysLeft}
          graceLongDate={graceLongDate}
          isOwner={isOwner}
          isPastDue={isPastDue}
          onChangePlan={(trigger) => {
            changePlanTriggerRef.current = trigger;
            setChangePlanDefaultPlan(undefined);
            setChangePlanDefaultInterval(account.billingInterval);
            changePlanDialog.setOpen(true);
          }}
          onRequestCancel={(trigger) => {
            cancelTriggerRef.current = trigger;
            cancelFeedbackDialog.setOpen(true);
          }}
          onSwitchToAnnual={(trigger) => {
            changePlanTriggerRef.current = trigger;
            setChangePlanDefaultPlan(undefined);
            setChangePlanDefaultInterval("annual");
            changePlanDialog.setOpen(true);
          }}
          organizationName={organization.name}
        />

        <MonthlySendsSection
          account={account}
          organizationName={organization.name}
          usage={usage}
        />

        <AgencyUsageBreakdownSection
          breakdown={usage?.organizationBreakdown ?? null}
          key={organization.id}
          perOrganizationAllowance={account.perOrganizationMonthlySendLimit}
        />

        {isOwner && showAddOns ? (
          <AddOnsSection
            account={account}
            billingConfigured={billingConfigured}
            isOwner={isOwner}
            onOpenBurstBlocks={(trigger) => {
              burstBlocksTriggerRef.current = trigger;
              burstBlocksDialog.setOpen(true);
            }}
            onOpenExtraOrgs={(trigger) => {
              extraOrgsTriggerRef.current = trigger;
              extraOrgsDialog.setOpen(true);
            }}
            onOpenVolumeBlocks={(trigger) => {
              volumeBlocksTriggerRef.current = trigger;
              volumeBlocksDialog.setOpen(true);
            }}
            onRequestVerification={() => handleRequestVerification("addons")}
            requestVerificationBusy={requestVerification.isPending}
            requestVerificationError={
              verificationSource === "addons" ? requestVerificationError : null
            }
            usage={usage}
            volumeStatusRef={volumeStatusRef}
          />
        ) : null}

        {isOwner ? (
          <PaymentAndInvoicesSection
            billingConfigured={billingConfigured}
            hasProviderCustomer={account.hasProviderCustomer}
            onOpenPortal={() => onOpenPortal("payment")}
            portalBusy={portalBusy}
            portalError={portalErrorSource === "payment" ? portalError : null}
          />
        ) : null}
      </div>

      <ChangePlanDialog
        account={account}
        defaultInterval={changePlanDefaultInterval}
        defaultPlan={changePlanDefaultPlan}
        finalFocus={changePlanTriggerRef}
        key={changePlanDialog.key}
        onExited={changePlanDialog.handleExited}
        onOpenChange={changePlanDialog.handleOpenChange}
        open={changePlanDialog.open}
        organizationId={organization.id}
        usage={usage}
      />

      <AdjustExtraOrganizationsDialog
        account={account}
        finalFocus={extraOrgsTriggerRef}
        key={extraOrgsDialog.key}
        onExited={extraOrgsDialog.handleExited}
        onOpenChange={extraOrgsDialog.handleOpenChange}
        open={extraOrgsDialog.open}
        organizationId={organization.id}
      />

      <AdjustBurstBlocksDialog
        account={account}
        finalFocus={burstBlocksTriggerRef}
        key={burstBlocksDialog.key}
        onExited={burstBlocksDialog.handleExited}
        onOpenChange={burstBlocksDialog.handleOpenChange}
        open={burstBlocksDialog.open}
        organizationId={organization.id}
        usage={usage}
      />

      <AdjustVolumeBlocksDialog
        account={account}
        finalFocus={volumeBlocksTriggerRef}
        key={volumeBlocksDialog.key}
        onExited={volumeBlocksDialog.handleExited}
        onOpenChange={volumeBlocksDialog.handleOpenChange}
        open={volumeBlocksDialog.open}
        organizationId={organization.id}
        usage={usage}
      />

      {isOwner && account.hasProviderCustomer && billingConfigured ? (
        <BillingFeedbackDialog
          context="pre_cancel"
          finalFocus={cancelTriggerRef}
          key={cancelFeedbackDialog.key}
          onExited={cancelFeedbackDialog.handleExited}
          onOpenChange={cancelFeedbackDialog.handleOpenChange}
          onProceed={() => onOpenPortal("payment")}
          open={cancelFeedbackDialog.open}
          organizationId={organization.id}
        />
      ) : null}
    </div>
  );
};

const CHECKOUT_POLL_INTERVAL_MS = 2000;
const CHECKOUT_POLL_TIMEOUT_MS = 60_000;

const billingSnapshotKey = (billing: OrganizationBilling) => {
  const account = billing.billingAccount;

  if (account === null) {
    return "none";
  }

  return [
    account.status,
    account.plan,
    account.billingInterval,
    String(account.extraBurstBlocks),
    String(account.extraOrganizations),
    String(account.extraVolumeBlocks),
    DateTime.formatIso(account.updatedAt),
  ].join("|");
};

const hasActiveProviderSubscription = (billing: OrganizationBilling) =>
  billing.billingAccount?.status === "active" &&
  billing.billingAccount.hasProviderSubscription;

const hasCheckoutSettled = (
  initialSnapshot: string | null,
  latest: OrganizationBilling
) => {
  if (hasActiveProviderSubscription(latest)) {
    return true;
  }

  if (initialSnapshot === null) {
    return false;
  }

  return billingSnapshotKey(latest) !== initialSnapshot;
};

const CheckoutConfirmingBanner = ({
  onRefresh,
  refreshing,
  timedOut,
}: {
  readonly onRefresh: () => void;
  readonly refreshing: boolean;
  readonly timedOut: boolean;
}) => {
  if (timedOut) {
    return (
      <output className="block">
        <Banner
          action={
            <BusyButton
              busy={refreshing}
              busyLabel="Refreshing…"
              onClick={onRefresh}
              size="sm"
              type="button"
              variant="secondary"
            >
              Refresh billing
            </BusyButton>
          }
          description="Creem hasn’t confirmed your checkout yet. You can refresh billing manually in a moment."
          icon={<WarningIcon />}
          title="Still confirming your checkout"
          variant="alert"
        />
      </output>
    );
  }

  return (
    <output className="block">
      <Banner
        description="This usually takes a few seconds. Your updated plan will appear automatically."
        icon={<PatchLoader />}
        title="Confirming your checkout with Creem…"
        variant="default"
      />
    </output>
  );
};

const useCheckoutConfirmation = ({
  checkoutConfirming,
  onCheckoutConfirmed,
  organizationId,
}: {
  readonly checkoutConfirming: boolean;
  readonly onCheckoutConfirmed?: () => void;
  readonly organizationId: OrganizationId;
}) => {
  const queryClient = useQueryClient();
  const toasts = useConfirmationToast();
  const settledRef = useRef(false);

  const [checkoutBaseline, setCheckoutBaseline] = useState<{
    readonly orgId: OrganizationId;
    readonly snapshot: string;
  } | null>(null);

  const [checkoutTimedOut, setCheckoutTimedOut] = useState(false);

  const activeBaseline =
    checkoutBaseline?.orgId === organizationId
      ? checkoutBaseline.snapshot
      : null;

  const billingQuery = useOrganizationBilling(organizationId, {
    refetchInterval:
      checkoutConfirming && !checkoutTimedOut
        ? (query) => {
            const latest = query.state.data;

            if (
              latest !== undefined &&
              hasCheckoutSettled(activeBaseline, latest)
            ) {
              return false;
            }

            return CHECKOUT_POLL_INTERVAL_MS;
          }
        : false,
  });

  if (
    checkoutConfirming &&
    activeBaseline === null &&
    billingQuery.data !== undefined
  ) {
    setCheckoutBaseline({
      orgId: organizationId,
      snapshot: billingSnapshotKey(billingQuery.data),
    });
  } else if (
    !checkoutConfirming &&
    (checkoutBaseline !== null || checkoutTimedOut)
  ) {
    setCheckoutBaseline(null);
    setCheckoutTimedOut(false);
  }

  const checkoutSettled =
    checkoutConfirming &&
    billingQuery.data !== undefined &&
    hasCheckoutSettled(activeBaseline, billingQuery.data);

  useEffect(() => {
    if (!checkoutConfirming || checkoutTimedOut || checkoutSettled) {
      return;
    }

    const timer = globalThis.setTimeout(() => {
      setCheckoutTimedOut(true);
    }, CHECKOUT_POLL_TIMEOUT_MS);

    return () => {
      globalThis.clearTimeout(timer);
    };
  }, [checkoutConfirming, checkoutSettled, checkoutTimedOut]);

  useEffect(() => {
    if (!checkoutSettled || settledRef.current) {
      return;
    }

    settledRef.current = true;
    void invalidateSiblingBillingQueries(queryClient, organizationId);
    toasts.add({
      description: "Your billing changes are now active.",
      title: "Plan updated",
    });
    onCheckoutConfirmed?.();
  }, [
    checkoutSettled,
    onCheckoutConfirmed,
    organizationId,
    queryClient,
    toasts,
  ]);

  useEffect(() => {
    if (!checkoutConfirming) {
      settledRef.current = false;
    }
  }, [checkoutConfirming]);

  return { billingQuery, checkoutTimedOut };
};

/**
 * Billing page body (Direction 1 pure `SettingsSection` flow).
 * Hosted-only (ADR 0028); renders trial, comped beta, active, past-due, and
 * read-only states cleanly for owners and read-only for members/admins.
 */
export const OrganizationBillingTab = ({
  checkoutConfirming = false,
  onCheckoutConfirmed,
  organization,
}: {
  readonly checkoutConfirming?: boolean;
  readonly onCheckoutConfirmed?: () => void;
  readonly organization: Organization;
}) => {
  const t = useT("settings");

  const { billingQuery, checkoutTimedOut } = useCheckoutConfirmation({
    checkoutConfirming,
    onCheckoutConfirmed,
    organizationId: organization.id,
  });

  const portal = useCreateBillingPortal(organization.id);
  const [portalUrlError, setPortalUrlError] = useState<string | null>(null);

  const [portalErrorSource, setPortalErrorSource] = useState<
    "banner" | "payment" | null
  >(null);

  const isOwner =
    organization.role === "owner" &&
    (billingQuery.data?.billingAccount?.isBillingAccountOwner ?? false);

  const confirmingBanner = checkoutConfirming ? (
    <div className="mb-6">
      <CheckoutConfirmingBanner
        onRefresh={() => {
          void billingQuery.refetch();
        }}
        refreshing={billingQuery.isFetching}
        timedOut={checkoutTimedOut}
      />
    </div>
  ) : null;

  if (loadingFirstTime(billingQuery)) {
    return confirmingBanner ?? <BillingTabLoading />;
  }

  if (failedWithoutRealData(billingQuery) || billingQuery.data === undefined) {
    if (
      billingQuery.error !== null &&
      isApiErrorTag(billingQuery.error, "OrganizationTwoFactorRequired")
    ) {
      return (
        <>
          {confirmingBanner}
          <TableRegion label="Billing">
            <BillingTwoFactorRequiredState error={billingQuery.error} />
          </TableRegion>
        </>
      );
    }

    return (
      <>
        {confirmingBanner}
        <TableRegion label={t("billingRegionLabel")}>
          <LoadFailed
            onRetry={() => {
              void billingQuery.refetch();
            }}
            retrying={billingQuery.isFetching}
            title={t("billingLoadFailed")}
          />
        </TableRegion>
      </>
    );
  }

  const { billingAccount, billingConfigured, hosted, usage } =
    billingQuery.data;

  if (!hosted || billingAccount === null) {
    return (
      <>
        {confirmingBanner}
        <TableRegion label={t("billingRegionLabel")}>
          <EmptyState
            description={t("billingEmptyDescription")}
            title={t("billingEmptyTitle")}
          />
        </TableRegion>
      </>
    );
  }

  const handleOpenPortal = (source: "banner" | "payment" = "payment") => {
    if (portal.isPending || !billingConfigured) {
      return;
    }

    setPortalErrorSource(source);
    setPortalUrlError(null);
    portal.mutate(undefined, {
      onSuccess: ({ portalUrl }) => {
        if (!openBillingPortalUrl(portalUrl)) {
          setPortalUrlError(
            "Mailquilt received an invalid billing portal link from the billing provider."
          );

          return;
        }

        setPortalErrorSource(null);
      },
    });
  };

  const portalError =
    portalUrlError ??
    (portal.isError
      ? billingActionErrorMessage(
          portal.error,
          "Mailquilt couldn’t open the billing portal. Check your connection, then try again."
        )
      : null);

  let content: React.ReactNode;

  if (billingAccount.status === "trialing") {
    content = (
      <TrialingBillingView
        account={billingAccount}
        billingConfigured={billingConfigured}
        isOwner={isOwner}
        organization={organization}
        usage={usage}
      />
    );
  } else if (billingAccount.status === "beta") {
    content = (
      <BetaBillingView
        account={billingAccount}
        billingConfigured={billingConfigured}
        isOwner={isOwner}
        onOpenPortal={handleOpenPortal}
        organization={organization}
        portalBusy={portal.isPending}
        portalError={portalError}
        usage={usage}
      />
    );
  } else if (billingAccount.status === "read_only") {
    content = (
      <ReadOnlyBillingView
        account={billingAccount}
        billingConfigured={billingConfigured}
        isOwner={isOwner}
        onOpenPortal={handleOpenPortal}
        organization={organization}
        portalBusy={portal.isPending}
        portalError={portalError}
      />
    );
  } else {
    content = (
      <ActiveOrPastDueBillingView
        account={billingAccount}
        billingConfigured={billingConfigured}
        isOwner={isOwner}
        onOpenPortal={handleOpenPortal}
        organization={organization}
        portalBusy={portal.isPending}
        portalError={portalError}
        portalErrorSource={portalErrorSource}
        usage={usage}
      />
    );
  }

  return (
    <>
      {confirmingBanner}
      {content}
    </>
  );
};
