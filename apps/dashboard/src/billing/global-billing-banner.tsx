import { LinkButton } from "@cloudflare/kumo";
import { planSupportsExtraOrganizations } from "@repo/domain";
import type {
  BillingAccount,
  Organization,
  OrganizationBillingUsage,
} from "@repo/domain";
import { Link, useLocation } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import {
  BANNER_ACTION_CLASS,
  BANNER_SINGLE_ACTION_CLASS,
  ShellBanner,
} from "../layout/notice-banner.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import { useExtendTrial, useOrganizationBilling } from "./billing-api.ts";
import { billingActionErrorMessage } from "./billing-errors.ts";
import { BillingFeedbackDialog } from "./billing-feedback-dialog.tsx";
import {
  canExtendTrial,
  daysRemainingUntil,
  formatPastDueBannerCopy,
  formatReadOnlyBannerCopy,
  formatShortBillingDate,
  isTrialEndedReadOnly,
} from "./billing-plans.ts";
import {
  dismissUsageWarning,
  formatUsageAlertCopy,
  isUsageWarningDismissed,
  resolveUsageAlert,
  resolveUsageCta,
} from "./billing-usage.ts";
import type { UsageAlert, UsageCtaKind } from "./billing-usage.ts";

const globalUsage100ActionLabel = (
  kind: UsageCtaKind,
  t: NamespaceTranslator<"settings">
) => {
  if (kind === "upgrade-to-pro") {
    return t("billingBannerUpgradePro");
  }

  if (kind === "add-burst-block") {
    return t("billingBannerAddBurst");
  }

  if (kind === "add-volume-block") {
    return t("billingBannerAddVolume");
  }

  if (kind === "choose-trial-plan") {
    return t("billingChoosePlanTitle");
  }

  if (kind === "choose-paid-plan") {
    return t("billingBannerChoosePaidPlan");
  }

  return t("billingBannerReviewBilling");
};

const BILLING_BANNER_QUERY_OPTIONS = {
  refetchOnWindowFocus: false,
  staleTime: 30_000,
} as const;

const TRIAL_ENDING_BANNER_DAYS = 3;
const TRIAL_EXTEND_BANNER_DAYS = 2;

const formatTrialDaysRemaining = (
  days: number,
  t: NamespaceTranslator<"settings">
) => {
  if (days <= 0) {
    return t("billingBannerTrialEndsToday");
  }

  return days === 1
    ? t("billingBannerTrialEndsOneDay")
    : t("billingBannerTrialEndsManyDays", { days });
};

type GlobalBillingNotice =
  | {
      readonly kind: "read_only";
      readonly deleteShortDate: string | null;
    }
  | {
      readonly kind: "past_due";
      readonly graceDaysLeft: number | null;
      readonly graceShortDate: string | null;
    }
  | {
      readonly excessCount: number;
      readonly kind: "over_org_limit";
      readonly limit: number;
    }
  | {
      readonly kind: "organization_read_only";
    }
  | {
      readonly alert: UsageAlert;
      readonly kind: "usage_100";
    }
  | {
      readonly daysLeft: number;
      readonly kind: "trial_ending";
    }
  | {
      readonly alert: UsageAlert;
      readonly kind: "usage_80";
    };

/**
 * Resolves the highest-priority global billing banner for a hosted Billing
 * Account across the severity stack:
 * 1. `read_only` (non-dismissible error)
 * 2. `past_due` (non-dismissible alert)
 * 3. `over_org_limit` / `organization_read_only` (non-dismissible alert)
 * 4. `usage_100` (non-dismissible alert — 100% cap reached)
 * 5. `trial_ending` (non-dismissible alert — final 3 days of trial)
 * 6. `usage_80` (dismissible alert — 80% warning)
 */
export const resolveGlobalBillingNotice = (
  account: BillingAccount,
  usage: OrganizationBillingUsage | null = null,
  nowMs = Date.now()
) => {
  if (account.status === "read_only") {
    return {
      deleteShortDate:
        account.deleteAfter === null
          ? null
          : formatShortBillingDate(account.deleteAfter),
      kind: "read_only",
    } satisfies GlobalBillingNotice;
  }

  if (account.status === "past_due") {
    if (account.organizationReadOnly) {
      return {
        kind: "organization_read_only",
      } satisfies GlobalBillingNotice;
    }

    return {
      graceDaysLeft:
        account.graceEndsAt === null
          ? null
          : daysRemainingUntil(account.graceEndsAt, nowMs),
      graceShortDate:
        account.graceEndsAt === null
          ? null
          : formatShortBillingDate(account.graceEndsAt),
      kind: "past_due",
    } satisfies GlobalBillingNotice;
  }

  if (account.status === "active") {
    if (account.organizationCount > account.organizationLimit) {
      return {
        excessCount: account.organizationCount - account.organizationLimit,
        kind: "over_org_limit",
        limit: account.organizationLimit,
      } satisfies GlobalBillingNotice;
    }

    if (account.organizationReadOnly) {
      return {
        kind: "organization_read_only",
      } satisfies GlobalBillingNotice;
    }
  }

  const usageAlert = resolveUsageAlert(account, usage);

  if (usageAlert !== null && usageAlert.kind === "usage_100") {
    return {
      alert: usageAlert,
      kind: "usage_100",
    } satisfies GlobalBillingNotice;
  }

  if (account.status === "trialing" && account.trialEndsAt !== null) {
    const daysLeft = daysRemainingUntil(account.trialEndsAt, nowMs);

    if (daysLeft <= TRIAL_ENDING_BANNER_DAYS) {
      return {
        daysLeft,
        kind: "trial_ending",
      } satisfies GlobalBillingNotice;
    }
  }

  if (usageAlert !== null) {
    return {
      alert: usageAlert,
      kind: usageAlert.kind,
    } satisfies GlobalBillingNotice;
  }

  return null;
};

const isNonOrganizationPath = (pathname: string) =>
  pathname === "/account" ||
  pathname.startsWith("/account/") ||
  pathname === "/instance" ||
  pathname.startsWith("/instance/");

const isBillingRoute = (pathname: string, searchStr: string) => {
  if (pathname === "/billing" || pathname === "/billing/") {
    return true;
  }

  if (pathname !== "/settings" && pathname !== "/settings/") {
    return false;
  }

  return new URLSearchParams(searchStr).get("tab") === "billing";
};

const focusPageAfterDismiss = () => {
  const target =
    document.querySelector<HTMLElement>("#main") ??
    document.querySelector<HTMLElement>("main") ??
    document.querySelector<HTMLElement>("h1");

  if (target === null) {
    return;
  }

  if (target.tabIndex < 0 && !target.hasAttribute("tabindex")) {
    target.setAttribute("tabindex", "-1");
  }

  target.focus({ preventScroll: true });
};

const TrialEndedReadOnlyBanner = ({
  account,
  deleteShortDate,
  extending,
  isOwner,
  onExtendTrial,
  onOpenFeedback,
  role,
}: {
  readonly account: BillingAccount;
  readonly deleteShortDate: string | null;
  readonly extending: boolean;
  readonly isOwner: boolean;
  readonly onExtendTrial: () => void;
  readonly onOpenFeedback: (trigger: HTMLButtonElement) => void;
  readonly role: Organization["role"];
}) => {
  const t = useT("settings");
  const eligible = canExtendTrial(account, role);

  const isSharedAccount = account.organizationCount > 1;

  let title = isOwner
    ? t("billingBannerTrialEndedOwnerTitle")
    : t("billingBannerTrialEndedMemberTitle");

  if (isSharedAccount) {
    title = t("billingBannerTrialEndedSharedTitle", {
      count: account.organizationCount,
    });
  }

  const deletionPhrase =
    deleteShortDate === null ? null : (
      <>
        {t("billingBannerDeletionPrefix")}
        <strong className="font-semibold">{deleteShortDate}</strong>
      </>
    );

  const feedbackTrigger = (
    <button
      className="inline-flex min-h-6 cursor-pointer items-center font-medium underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
      onClick={(event) => onOpenFeedback(event.currentTarget)}
      type="button"
    >
      {t("billingBannerFeedbackLink")}
    </button>
  );

  if (eligible) {
    return (
      <ShellBanner
        actions={
          <>
            <BusyButton
              busy={extending}
              busyLabel={t("billingBannerExtending")}
              className={`text-kumo-strong ${BANNER_ACTION_CLASS}`}
              onClick={onExtendTrial}
              size="sm"
              type="button"
              variant="secondary"
            >
              {t("billingBannerExtend7Days")}
            </BusyButton>
            <LinkButton
              className={BANNER_ACTION_CLASS}
              href="/billing"
              size="sm"
              variant="primary"
            >
              {t("billingChoosePlanTitle")}
            </LinkButton>
          </>
        }
        description={
          <>
            {t("billingBannerTrialEndedSendingPaused")}
            {deletionPhrase}
            {t("billingBannerTrialEndedEligibleMiddle")}
            <Link
              className="inline-flex min-h-6 items-center font-medium underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
              to="/contacts"
            >
              {t("billingBannerTrialEndedExportLink")}
            </Link>
            {t("billingBannerTrialEndedOr")}
            {feedbackTrigger}.
          </>
        }
        role="alert"
        title={title}
        variant="error"
      />
    );
  }

  return (
    <ShellBanner
      actions={
        <>
          <LinkButton
            className={`text-kumo-strong ${BANNER_ACTION_CLASS}`}
            href="/contacts"
            size="sm"
            variant="secondary"
          >
            {t("billingExportContactsAction")}
          </LinkButton>
          {isOwner ? (
            <LinkButton
              className={BANNER_ACTION_CLASS}
              href="/billing"
              size="sm"
              variant="primary"
            >
              {t("billingChoosePlanTitle")}
            </LinkButton>
          ) : null}
        </>
      }
      description={
        <>
          {t("billingBannerTrialEndedSendingPaused")}
          {deletionPhrase}.{" "}
          {isOwner ? (
            <>
              {t("billingBannerTrialEndedOwnerResumePrefix")}
              {feedbackTrigger}.
            </>
          ) : (
            t("billingBannerTrialEndedMemberAsk")
          )}
        </>
      }
      role="alert"
      title={title}
      variant="error"
    />
  );
};

const TrialEndingBanner = ({
  account,
  daysLeft,
  extending,
  isOwner,
  onExtendTrial,
  role,
}: {
  readonly account: BillingAccount;
  readonly daysLeft: number;
  readonly extending: boolean;
  readonly isOwner: boolean;
  readonly onExtendTrial: () => void;
  readonly role: Organization["role"];
}) => {
  const t = useT("settings");

  const eligible =
    daysLeft <= TRIAL_EXTEND_BANNER_DAYS && canExtendTrial(account, role);

  const title = formatTrialDaysRemaining(daysLeft, t);

  let description = t("billingBannerTrialEndingMemberDesc");

  if (eligible) {
    description = t("billingBannerTrialEndingEligibleDesc");
  } else if (isOwner) {
    description = t("billingBannerTrialEndingOwnerDesc");
  }

  return (
    <ShellBanner
      actions={
        isOwner ? (
          <>
            {eligible ? (
              <BusyButton
                busy={extending}
                busyLabel={t("billingBannerExtending")}
                className={`text-kumo-strong ${BANNER_ACTION_CLASS}`}
                onClick={onExtendTrial}
                size="sm"
                type="button"
                variant="secondary"
              >
                {t("billingBannerExtend7Days")}
              </BusyButton>
            ) : null}
            <LinkButton
              className={
                eligible
                  ? `text-kumo-strong ${BANNER_ACTION_CLASS}`
                  : `text-kumo-strong ${BANNER_SINGLE_ACTION_CLASS}`
              }
              href="/billing"
              size="sm"
              variant="secondary"
            >
              {t("billingChoosePlanTitle")}
            </LinkButton>
          </>
        ) : undefined
      }
      description={description}
      role="alert"
      title={title}
      variant="alert"
    />
  );
};

const OverOrgLimitBanner = ({
  canAddExtraOrgs,
  excessCount,
  limit,
}: {
  readonly canAddExtraOrgs: boolean;
  readonly excessCount: number;
  readonly limit: number;
}) => {
  const t = useT("settings");

  return (
    <ShellBanner
      actions={
        <LinkButton
          className={`text-kumo-strong ${BANNER_SINGLE_ACTION_CLASS}`}
          href="/billing"
          size="sm"
          variant="secondary"
        >
          {canAddExtraOrgs
            ? t("billingBannerAddExtraOrgs")
            : t("billingBannerReviewBilling")}
        </LinkButton>
      }
      description={t("billingBannerOverOrgLimitDesc", { limit })}
      role="alert"
      title={
        excessCount === 1
          ? t("billingBannerOverOrgLimitTitleOne")
          : t("billingBannerOverOrgLimitTitleMany", { count: excessCount })
      }
      variant="alert"
    />
  );
};

const OrganizationReadOnlyBanner = ({
  showUpdatePayment,
}: {
  readonly showUpdatePayment: boolean;
}) => {
  const t = useT("settings");

  return (
    <ShellBanner
      actions={
        <>
          <LinkButton
            className={`text-kumo-strong ${
              showUpdatePayment
                ? BANNER_ACTION_CLASS
                : BANNER_SINGLE_ACTION_CLASS
            }`}
            href="/contacts"
            size="sm"
            variant="secondary"
          >
            {t("billingExportContactsAction")}
          </LinkButton>
          {showUpdatePayment ? (
            <LinkButton
              className={`text-kumo-strong ${BANNER_ACTION_CLASS}`}
              href="/billing"
              size="sm"
              variant="secondary"
            >
              {t("billingBannerUpdatePayment")}
            </LinkButton>
          ) : null}
        </>
      }
      description={t("billingBannerOrgReadOnlyDesc")}
      role="alert"
      title={t("billingBannerOrgReadOnlyTitle")}
      variant="alert"
    />
  );
};

const OrganizationLimitBanner = ({
  canAddExtraOrgs,
  notice,
  showUpdatePayment,
}: {
  readonly canAddExtraOrgs: boolean;
  readonly notice:
    | {
        readonly excessCount: number;
        readonly kind: "over_org_limit";
        readonly limit: number;
      }
    | {
        readonly kind: "organization_read_only";
      };
  readonly showUpdatePayment: boolean;
}) =>
  notice.kind === "organization_read_only" ? (
    <OrganizationReadOnlyBanner showUpdatePayment={showUpdatePayment} />
  ) : (
    <OverOrgLimitBanner
      canAddExtraOrgs={canAddExtraOrgs}
      excessCount={notice.excessCount}
      limit={notice.limit}
    />
  );

const AccountReadOnlyBanner = ({
  account,
  deleteShortDate,
  extending,
  isOwner,
  onExtendTrial,
  onOpenFeedback,
  organizationName,
  role,
}: {
  readonly account: BillingAccount;
  readonly deleteShortDate: string | null;
  readonly extending: boolean;
  readonly isOwner: boolean;
  readonly onExtendTrial: () => void;
  readonly onOpenFeedback: (trigger: HTMLButtonElement) => void;
  readonly organizationName: string;
  readonly role: Organization["role"];
}) => {
  const t = useT("settings");

  if (isTrialEndedReadOnly(account)) {
    return (
      <TrialEndedReadOnlyBanner
        account={account}
        deleteShortDate={deleteShortDate}
        extending={extending}
        isOwner={isOwner}
        onExtendTrial={onExtendTrial}
        onOpenFeedback={onOpenFeedback}
        role={role}
      />
    );
  }

  const copy = formatReadOnlyBannerCopy({
    deleteShortDate,
    organizationCount: account.organizationCount,
    organizationName,
  });

  return (
    <ShellBanner
      actions={
        <>
          <LinkButton
            className={`text-kumo-strong ${BANNER_ACTION_CLASS}`}
            href="/contacts"
            size="sm"
            variant="secondary"
          >
            {t("billingExportContactsAction")}
          </LinkButton>
          {isOwner ? (
            <LinkButton
              className={BANNER_ACTION_CLASS}
              href="/billing"
              size="sm"
              variant="primary"
            >
              {t("billingReactivateAction")}
            </LinkButton>
          ) : null}
        </>
      }
      description={copy.description}
      role="alert"
      title={copy.title}
      variant="error"
    />
  );
};

const isOrganizationLimitNotice = (
  notice: GlobalBillingNotice
): notice is
  | {
      readonly excessCount: number;
      readonly kind: "over_org_limit";
      readonly limit: number;
    }
  | {
      readonly kind: "organization_read_only";
    } =>
  notice.kind === "over_org_limit" || notice.kind === "organization_read_only";

const AccountReadOnlyNotice = ({
  account,
  deleteShortDate,
  extending,
  isOwner,
  onExtendTrial,
  organization,
}: {
  readonly account: BillingAccount;
  readonly deleteShortDate: string | null;
  readonly extending: boolean;
  readonly isOwner: boolean;
  readonly onExtendTrial: () => void;
  readonly organization: Organization;
}) => {
  const feedbackDialog = useDialog();
  const feedbackTriggerRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      <AccountReadOnlyBanner
        account={account}
        deleteShortDate={deleteShortDate}
        extending={extending}
        isOwner={isOwner}
        onExtendTrial={onExtendTrial}
        onOpenFeedback={(trigger) => {
          feedbackTriggerRef.current = trigger;
          feedbackDialog.setOpen(true);
        }}
        organizationName={organization.name}
        role={organization.role}
      />
      {isOwner ? (
        <BillingFeedbackDialog
          context="trial_expired"
          deleteShortDate={deleteShortDate}
          finalFocus={feedbackTriggerRef}
          key={feedbackDialog.key}
          onExited={feedbackDialog.handleExited}
          onOpenChange={feedbackDialog.handleOpenChange}
          open={feedbackDialog.open}
          organizationId={organization.id}
        />
      ) : null}
    </>
  );
};

const HostedOrganizationBillingBanner = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const t = useT("settings");

  const billing = useOrganizationBilling(
    organization.id,
    BILLING_BANNER_QUERY_OPTIONS
  );

  const extendTrial = useExtendTrial(organization.id);
  const toasts = useConfirmationToast();
  const problemToast = useProblemToast("billing-extend-trial");

  const [dismissedPeriods, setDismissedPeriods] = useState<ReadonlySet<string>>(
    () => new Set()
  );

  if (
    billing.data === undefined ||
    !billing.data.hosted ||
    billing.data.billingAccount === null
  ) {
    return null;
  }

  const account = billing.data.billingAccount;
  const { usage } = billing.data;
  const notice = resolveGlobalBillingNotice(account, usage);

  if (notice === null) {
    return null;
  }

  const isOwner =
    organization.role === "owner" && account.isBillingAccountOwner;

  const handleExtendTrial = () => {
    if (extendTrial.isPending) {
      return;
    }

    extendTrial.mutate(undefined, {
      onError: (err) => {
        problemToast.show({
          description: billingActionErrorMessage(
            err,
            t("billingBannerExtendErrorFallback")
          ),
          title: t("billingBannerExtendErrorTitle"),
        });
      },
      onSuccess: (updated) => {
        problemToast.clear();
        const nextEnd = updated.billingAccount?.trialEndsAt ?? null;
        toasts.add({
          description:
            nextEnd === null
              ? undefined
              : t("billingBannerExtendedToastDesc", {
                  date: formatShortBillingDate(nextEnd),
                }),
          title: t("billingBannerExtendedToastTitle"),
        });
        focusPageAfterDismiss();
      },
    });
  };

  if (notice.kind === "read_only") {
    return (
      <AccountReadOnlyNotice
        account={account}
        deleteShortDate={notice.deleteShortDate}
        extending={extendTrial.isPending}
        isOwner={isOwner}
        onExtendTrial={handleExtendTrial}
        organization={organization}
      />
    );
  }

  if (notice.kind === "trial_ending") {
    return (
      <TrialEndingBanner
        account={account}
        daysLeft={notice.daysLeft}
        extending={extendTrial.isPending}
        isOwner={isOwner}
        onExtendTrial={handleExtendTrial}
        role={organization.role}
      />
    );
  }

  if (isOrganizationLimitNotice(notice)) {
    return (
      <OrganizationLimitBanner
        canAddExtraOrgs={
          isOwner && planSupportsExtraOrganizations(account.plan)
        }
        notice={notice}
        showUpdatePayment={isOwner && account.status === "past_due"}
      />
    );
  }

  if (notice.kind === "past_due") {
    const copy = formatPastDueBannerCopy({
      graceDaysLeft: notice.graceDaysLeft,
      graceShortDate: notice.graceShortDate,
      organizationCount: account.organizationCount,
    });

    return (
      <ShellBanner
        actions={
          isOwner ? (
            <LinkButton
              className={`text-kumo-strong ${BANNER_SINGLE_ACTION_CLASS}`}
              href="/billing"
              size="sm"
              variant="secondary"
            >
              {t("billingBannerUpdatePayment")}
            </LinkButton>
          ) : undefined
        }
        description={copy.description}
        role="alert"
        title={copy.title}
        variant="alert"
      />
    );
  }

  if (usage === null) {
    return null;
  }

  const cta = resolveUsageCta({
    account,
    alert: notice.alert,
    isOwner,
    usage,
  });

  if (notice.kind === "usage_100") {
    const copy = formatUsageAlertCopy({
      account,
      alert: notice.alert,
      organizationName: organization.name,
    });

    const linkLabel = globalUsage100ActionLabel(cta.kind, t);
    const usePrimaryEmphasis = isOwner && cta.kind !== "review-billing";

    return (
      <ShellBanner
        actions={
          <LinkButton
            className={
              usePrimaryEmphasis
                ? BANNER_SINGLE_ACTION_CLASS
                : `text-kumo-strong ${BANNER_SINGLE_ACTION_CLASS}`
            }
            href="/billing"
            size="sm"
            variant={usePrimaryEmphasis ? "primary" : "secondary"}
          >
            {linkLabel}
          </LinkButton>
        }
        description={copy.description}
        role="alert"
        title={copy.title}
        variant="alert"
      />
    );
  }

  const periodKey = `${organization.id}:${notice.alert.periodStartIso}`;

  if (
    dismissedPeriods.has(periodKey) ||
    isUsageWarningDismissed(organization.id, notice.alert.periodStartIso)
  ) {
    return null;
  }

  const copy = formatUsageAlertCopy({
    account,
    alert: notice.alert,
    organizationName: organization.name,
  });

  const handleDismiss = () => {
    dismissUsageWarning(organization.id, notice.alert.periodStartIso);
    setDismissedPeriods((current) => {
      const next = new Set(current);
      next.add(periodKey);

      return next;
    });
    focusPageAfterDismiss();
  };

  return (
    <ShellBanner
      actions={
        <LinkButton
          className={`text-kumo-strong ${BANNER_SINGLE_ACTION_CLASS}`}
          href="/billing"
          size="sm"
          variant="secondary"
        >
          {t("billingBannerReviewBilling")}
        </LinkButton>
      }
      description={copy.description}
      dismissLabel={t("billingBannerDismissUsage")}
      onDismiss={handleDismiss}
      title={copy.title}
      variant="alert"
    />
  );
};

/**
 * Hosted-only global billing banner rendered inside `.mq-page` above
 * `PageFrame`. Waits for instance status and billing status to settle so it
 * never flashes or causes layout shift on self-hosted or healthy accounts.
 */
export const GlobalBillingBanner = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const instanceStatus = useInstanceStatus();
  const { pathname, searchStr } = useLocation();

  if (
    instanceStatus.data?.hosted !== true ||
    isNonOrganizationPath(pathname) ||
    isBillingRoute(pathname, searchStr)
  ) {
    return null;
  }

  return <HostedOrganizationBillingBanner organization={organization} />;
};
