import { Banner, Button, LinkButton } from "@cloudflare/kumo";
import type {
  BillingAccount,
  Organization,
  OrganizationBillingUsage,
} from "@repo/domain";
import { Link, useLocation } from "@tanstack/react-router";
import { useState } from "react";

import { WarningCircleIcon, WarningIcon, XIcon } from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { BusyButton } from "../layout/busy-button.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import { useExtendTrial, useOrganizationBilling } from "./billing-api.ts";
import { billingActionErrorMessage } from "./billing-errors.ts";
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

const globalUsage100ActionLabel = (kind: UsageCtaKind) => {
  if (kind === "upgrade-to-scale") {
    return "Upgrade to Scale";
  }

  if (kind === "choose-trial-plan") {
    return "Choose a plan";
  }

  if (kind === "choose-paid-plan") {
    return "Choose a paid plan";
  }

  return "Review billing";
};

const BILLING_BANNER_QUERY_OPTIONS = {
  refetchOnWindowFocus: false,
  staleTime: 30_000,
} as const;

const TRIAL_ENDING_BANNER_DAYS = 2;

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
 * 5. `trial_ending` (non-dismissible alert — final 2 days of trial)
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
  role,
}: {
  readonly account: BillingAccount;
  readonly deleteShortDate: string | null;
  readonly extending: boolean;
  readonly isOwner: boolean;
  readonly onExtendTrial: () => void;
  readonly role: Organization["role"];
}) => {
  const eligible = canExtendTrial(account, role);

  const isSharedAccount = account.organizationCount > 1;

  let title = isOwner
    ? "Your 14-day free trial has ended"
    : "Your organization’s 14-day free trial has ended";

  if (isSharedAccount) {
    title = `This billing account’s 14-day free trial has ended (${account.organizationCount} organizations)`;
  }

  const deletionPhrase =
    deleteShortDate === null ? null : (
      <>
        {" "}
        and data will be deleted on{" "}
        <strong className="font-semibold">{deleteShortDate}</strong>
      </>
    );

  if (eligible) {
    return (
      <div className="mq-shell-banner mx-auto w-full max-w-[96rem] px-(--gutter) pt-5 max-sm:pt-4">
        <Banner icon={<WarningCircleIcon />} role="alert" variant="error">
          <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="text-sm leading-snug font-medium">{title}</p>
              <p className="text-sm leading-snug text-pretty">
                Sending is paused{deletionPhrase}. You haven’t sent any emails
                yet, so you can extend once by 7 days or{" "}
                <Link
                  className="inline-flex min-h-6 items-center font-medium underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
                  to="/contacts"
                >
                  Export contacts
                </Link>
                .
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full">
              <BusyButton
                busy={extending}
                busyLabel="Extending…"
                className="text-kumo-strong max-sm:h-10 max-sm:min-w-fit max-sm:flex-1 max-sm:justify-center max-sm:text-base max-sm:whitespace-nowrap"
                onClick={onExtendTrial}
                size="sm"
                type="button"
                variant="secondary"
              >
                Extend 7 days
              </BusyButton>
              <LinkButton
                className="max-sm:h-10 max-sm:min-w-fit max-sm:flex-1 max-sm:justify-center max-sm:text-base max-sm:whitespace-nowrap"
                href="/billing"
                size="sm"
                variant="primary"
              >
                Choose a plan
              </LinkButton>
            </div>
          </div>
        </Banner>
      </div>
    );
  }

  return (
    <div className="mq-shell-banner mx-auto w-full max-w-[96rem] px-(--gutter) pt-5 max-sm:pt-4">
      <Banner icon={<WarningCircleIcon />} role="alert" variant="error">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="text-sm leading-snug font-medium">{title}</p>
            <p className="text-sm leading-snug text-pretty">
              Sending is paused{deletionPhrase}.{" "}
              {isOwner
                ? "Choose a plan to keep your data and resume sending."
                : "Ask the billing account owner to choose a plan."}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full">
            <LinkButton
              className="text-kumo-strong max-sm:h-10 max-sm:min-w-fit max-sm:flex-1 max-sm:justify-center max-sm:text-base max-sm:whitespace-nowrap"
              href="/contacts"
              size="sm"
              variant="secondary"
            >
              Export contacts
            </LinkButton>
            {isOwner ? (
              <LinkButton
                className="max-sm:h-10 max-sm:min-w-fit max-sm:flex-1 max-sm:justify-center max-sm:text-base max-sm:whitespace-nowrap"
                href="/billing"
                size="sm"
                variant="primary"
              >
                Choose a plan
              </LinkButton>
            ) : null}
          </div>
        </div>
      </Banner>
    </div>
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
  const eligible = canExtendTrial(account, role);
  const title = formatTrialDaysRemaining(daysLeft);

  let description =
    "Ask the billing account owner to choose a plan to keep sending.";

  if (eligible) {
    description =
      "You haven’t sent any emails yet, so you can extend once by 7 days or choose a plan to keep sending.";
  } else if (isOwner) {
    description = "Choose a plan to keep sending after your trial.";
  }

  return (
    <div className="mq-shell-banner mx-auto w-full max-w-[96rem] px-(--gutter) pt-5 max-sm:pt-4">
      <Banner icon={<WarningIcon />} role="alert" variant="alert">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="text-sm leading-snug font-medium">{title}</p>
            <p className="text-sm leading-snug text-pretty">{description}</p>
          </div>
          {isOwner ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full">
              {eligible ? (
                <BusyButton
                  busy={extending}
                  busyLabel="Extending…"
                  className="text-kumo-strong max-sm:h-10 max-sm:min-w-fit max-sm:flex-1 max-sm:justify-center max-sm:text-base max-sm:whitespace-nowrap"
                  onClick={onExtendTrial}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Extend 7 days
                </BusyButton>
              ) : null}
              <LinkButton
                className="max-sm:h-10 max-sm:min-w-fit max-sm:flex-1 max-sm:justify-center max-sm:text-base max-sm:whitespace-nowrap"
                href="/billing"
                size="sm"
                variant="primary"
              >
                Choose a plan
              </LinkButton>
            </div>
          ) : null}
        </div>
      </Banner>
    </div>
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
}) => (
  <div className="mq-shell-banner mx-auto w-full max-w-[96rem] px-(--gutter) pt-5 max-sm:pt-4">
    <Banner icon={<WarningIcon />} role="alert" variant="alert">
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="text-sm leading-snug font-medium">
            {excessCount === 1
              ? "1 organization is over your plan limit and read-only"
              : `${excessCount} organizations are over your plan limit and read-only`}
          </p>
          <p className="text-sm leading-snug text-pretty">
            Sending and writes stay paused for organizations above your {limit}
            -organization limit until you add extra organizations in Billing or
            remove excess organizations.
          </p>
        </div>
        <LinkButton
          className="shrink-0 max-sm:h-10 max-sm:w-full max-sm:justify-center max-sm:text-base"
          href="/billing"
          size="sm"
          variant="secondary"
        >
          {canAddExtraOrgs ? "Add extra organizations" : "Review billing"}
        </LinkButton>
      </div>
    </Banner>
  </div>
);

const OrganizationReadOnlyBanner = () => (
  <div className="mq-shell-banner mx-auto w-full max-w-[96rem] px-(--gutter) pt-5 max-sm:pt-4">
    <Banner icon={<WarningIcon />} role="alert" variant="alert">
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="text-sm leading-snug font-medium">
            This organization is read-only
          </p>
          <p className="text-sm leading-snug text-pretty">
            This organization exceeds the billing account’s plan limit. Sending
            and writes stay paused until the billing account owner updates the
            plan or removes excess organizations.
          </p>
        </div>
        <LinkButton
          className="shrink-0 text-kumo-strong max-sm:h-10 max-sm:w-full max-sm:justify-center max-sm:text-base"
          href="/contacts"
          size="sm"
          variant="secondary"
        >
          Export contacts
        </LinkButton>
      </div>
    </Banner>
  </div>
);

const OrganizationLimitBanner = ({
  canAddExtraOrgs,
  notice,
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
}) =>
  notice.kind === "organization_read_only" ? (
    <OrganizationReadOnlyBanner />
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
  organizationName,
  role,
}: {
  readonly account: BillingAccount;
  readonly deleteShortDate: string | null;
  readonly extending: boolean;
  readonly isOwner: boolean;
  readonly onExtendTrial: () => void;
  readonly organizationName: string;
  readonly role: Organization["role"];
}) => {
  if (isTrialEndedReadOnly(account)) {
    return (
      <TrialEndedReadOnlyBanner
        account={account}
        deleteShortDate={deleteShortDate}
        extending={extending}
        isOwner={isOwner}
        onExtendTrial={onExtendTrial}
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
    <div className="mq-shell-banner mx-auto w-full max-w-[96rem] px-(--gutter) pt-5 max-sm:pt-4">
      <Banner icon={<WarningCircleIcon />} role="alert" variant="error">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="text-sm leading-snug font-medium">{copy.title}</p>
            <p className="text-sm leading-snug text-pretty">
              {copy.description}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full">
            <LinkButton
              className="text-kumo-strong max-sm:h-10 max-sm:min-w-fit max-sm:flex-1 max-sm:justify-center max-sm:text-base max-sm:whitespace-nowrap"
              href="/contacts"
              size="sm"
              variant="secondary"
            >
              Export contacts
            </LinkButton>
            {isOwner ? (
              <LinkButton
                className="max-sm:h-10 max-sm:min-w-fit max-sm:flex-1 max-sm:justify-center max-sm:text-base max-sm:whitespace-nowrap"
                href="/billing"
                size="sm"
                variant="primary"
              >
                Reactivate plan
              </LinkButton>
            ) : null}
          </div>
        </div>
      </Banner>
    </div>
  );
};

const HostedOrganizationBillingBanner = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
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
            "Mailquilt couldn’t extend your trial. Check your connection, then try again."
          ),
          title: "Couldn’t extend trial",
        });
      },
      onSuccess: (updated) => {
        problemToast.clear();
        const nextEnd = updated.billingAccount?.trialEndsAt ?? null;
        toasts.add({
          description:
            nextEnd === null
              ? undefined
              : `Your trial now ends on ${formatShortBillingDate(nextEnd)}.`,
          title: "Trial extended by 7 days",
        });
        focusPageAfterDismiss();
      },
    });
  };

  if (notice.kind === "read_only") {
    return (
      <AccountReadOnlyBanner
        account={account}
        deleteShortDate={notice.deleteShortDate}
        extending={extendTrial.isPending}
        isOwner={isOwner}
        onExtendTrial={handleExtendTrial}
        organizationName={organization.name}
        role={organization.role}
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

  if (
    notice.kind === "over_org_limit" ||
    notice.kind === "organization_read_only"
  ) {
    return (
      <OrganizationLimitBanner
        canAddExtraOrgs={isOwner && account.plan === "agency"}
        notice={notice}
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
      <div className="mq-shell-banner mx-auto w-full max-w-[96rem] px-(--gutter) pt-5 max-sm:pt-4">
        <Banner icon={<WarningIcon />} role="alert" variant="alert">
          <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="text-sm leading-snug font-medium">{copy.title}</p>
              <p className="text-sm leading-snug text-pretty">
                {copy.description}
              </p>
            </div>
            {isOwner ? (
              <LinkButton
                className="shrink-0 max-sm:h-10 max-sm:w-full max-sm:justify-center max-sm:text-base"
                href="/billing"
                size="sm"
                variant="secondary"
              >
                Update payment
              </LinkButton>
            ) : null}
          </div>
        </Banner>
      </div>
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

    const linkLabel = globalUsage100ActionLabel(cta.kind);
    const usePrimaryEmphasis = isOwner && linkLabel !== "Review billing";

    return (
      <div className="mq-shell-banner mx-auto w-full max-w-[96rem] px-(--gutter) pt-5 max-sm:pt-4">
        <Banner icon={<WarningIcon />} role="alert" variant="alert">
          <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="text-sm leading-snug font-medium">{copy.title}</p>
              <p className="text-sm leading-snug text-pretty">
                {copy.description}
              </p>
            </div>
            <LinkButton
              className="shrink-0 max-sm:h-10 max-sm:w-full max-sm:justify-center max-sm:text-base"
              href="/billing"
              size="sm"
              variant={usePrimaryEmphasis ? "primary" : "secondary"}
            >
              {linkLabel}
            </LinkButton>
          </div>
        </Banner>
      </div>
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
    <div className="mq-shell-banner mx-auto w-full max-w-[96rem] px-(--gutter) pt-5 max-sm:pt-4">
      <Banner icon={<WarningIcon />} variant="alert">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="text-sm leading-snug font-medium">{copy.title}</p>
            <p className="text-sm leading-snug text-pretty">
              {copy.description}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 max-sm:w-full">
            <LinkButton
              className="max-sm:h-10 max-sm:flex-1 max-sm:justify-center max-sm:text-base"
              href="/billing"
              size="sm"
              variant="secondary"
            >
              Review billing
            </LinkButton>
            <Button
              aria-label="Dismiss usage warning"
              className="size-8 shrink-0 justify-center px-0 max-sm:size-10"
              onClick={handleDismiss}
              size="xs"
              type="button"
              variant="ghost"
            >
              <XIcon aria-hidden="true" className="size-4" />
            </Button>
          </div>
        </div>
      </Banner>
    </div>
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

const formatTrialDaysRemaining = (days: number) => {
  if (days <= 0) {
    return "Your trial ends today";
  }

  return days === 1
    ? "Your trial ends in 1 day"
    : `Your trial ends in ${days} days`;
};

/**
 * Compact notice shown on Home during the final 3 days of a hosted trial so
 * owners can pick a plan without a heavy full-width banner dominating the setup
 * checklist. Fills its parent column.
 */
export const TrialEndingNotice = ({
  className,
  organization,
}: {
  readonly className?: string;
  readonly organization: Organization;
}) => {
  const instanceStatus = useInstanceStatus();

  const billing = useOrganizationBilling(organization.id, {
    ...BILLING_BANNER_QUERY_OPTIONS,
    enabled: instanceStatus.data?.hosted === true,
  });

  if (
    instanceStatus.data?.hosted !== true ||
    billing.data?.hosted !== true ||
    billing.data.billingAccount?.status !== "trialing" ||
    billing.data.billingAccount.trialEndsAt === null
  ) {
    return null;
  }

  const daysLeft = daysRemainingUntil(billing.data.billingAccount.trialEndsAt);

  if (daysLeft > 3 || daysLeft <= TRIAL_ENDING_BANNER_DAYS) {
    return null;
  }

  const isOwner =
    organization.role === "owner" &&
    billing.data.billingAccount.isBillingAccountOwner;

  return (
    <aside
      aria-label="Trial ending soon"
      className={`flex flex-col items-start gap-2.5 rounded-xl border border-(--mq-warning-border) bg-(--mq-warning-bg) px-4 py-3 text-sm text-(--mq-warning-text) sm:flex-row sm:items-center sm:justify-between${className ? ` ${className}` : ""}`}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <span className="flex h-lh shrink-0 items-center">
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-xs bg-(--mq-warn)"
          />
        </span>
        <p className="min-w-0 leading-snug text-pretty">
          <span className="font-semibold">
            {formatTrialDaysRemaining(daysLeft)}.
          </span>{" "}
          {isOwner
            ? "Choose a plan to keep sending after your trial."
            : "Ask the billing account owner to choose a plan to keep sending."}
        </p>
      </div>
      {isOwner ? (
        <LinkButton
          className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
          href="/billing"
          size="sm"
          variant="secondary"
        >
          Choose a plan
        </LinkButton>
      ) : null}
    </aside>
  );
};
