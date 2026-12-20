import { Banner, Button, LinkButton } from "@cloudflare/kumo";
import type {
  BillingAccount,
  Organization,
  OrganizationBillingUsage,
} from "@repo/domain";
import { useLocation } from "@tanstack/react-router";
import { useState } from "react";

import { WarningCircleIcon, WarningIcon, XIcon } from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { useOrganizationBilling } from "./billing-api.ts";
import {
  daysRemainingUntil,
  formatPastDueHeadline,
  formatShortBillingDate,
} from "./billing-plans.ts";
import {
  dismissUsageWarning,
  formatUsage80Copy,
  formatUsage100Copy,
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
      readonly alert: UsageAlert;
      readonly kind: "usage_100";
    }
  | {
      readonly alert: UsageAlert;
      readonly kind: "usage_80";
    };

/**
 * Resolves the highest-priority global billing banner for a hosted Billing
 * Account across the 4-level severity stack:
 * 1. `read_only` (non-dismissible error)
 * 2. `past_due` (non-dismissible alert)
 * 3. `usage_100` (non-dismissible alert — 100% cap reached)
 * 4. `usage_80` (dismissible alert — 80% warning)
 */
export const resolveGlobalBillingNotice = (
  account: BillingAccount,
  usage: OrganizationBillingUsage | null = null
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
          : daysRemainingUntil(account.graceEndsAt),
      graceShortDate:
        account.graceEndsAt === null
          ? null
          : formatShortBillingDate(account.graceEndsAt),
      kind: "past_due",
    } satisfies GlobalBillingNotice;
  }

  const usageAlert = resolveUsageAlert(account, usage);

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

const isBillingTabRoute = (pathname: string, searchStr: string) => {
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

const HostedOrganizationBillingBanner = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const billing = useOrganizationBilling(
    organization.id,
    BILLING_BANNER_QUERY_OPTIONS
  );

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

  const isOwner = organization.role === "owner";

  if (notice.kind === "read_only") {
    const title =
      notice.deleteShortDate === null
        ? `${organization.name} is read-only`
        : `${organization.name} is read-only — permanent deletion on ${notice.deleteShortDate}`;

    return (
      <div className="mx-auto w-full max-w-[96rem] px-(--gutter) pt-5 max-sm:pt-4">
        <Banner icon={<WarningCircleIcon />} variant="error">
          <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="text-sm leading-snug font-medium">{title}</p>
              <p className="text-sm leading-snug text-pretty">
                Sending, imports, and edits are blocked. Reports and CSV exports
                stay open for 30 days.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full">
              <LinkButton
                className="max-sm:h-10 max-sm:flex-1 max-sm:justify-center"
                href="/contacts"
                size="sm"
                variant="secondary"
              >
                Export contacts
              </LinkButton>
              {isOwner ? (
                <LinkButton
                  className="max-sm:h-10 max-sm:flex-1 max-sm:justify-center"
                  href="/settings?tab=billing"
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
  }

  if (notice.kind === "past_due") {
    return (
      <div className="mx-auto w-full max-w-[96rem] px-(--gutter) pt-5 max-sm:pt-4">
        <Banner icon={<WarningIcon />} variant="alert">
          <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="text-sm leading-snug font-medium">
                {formatPastDueHeadline(notice.graceDaysLeft)}
              </p>
              <p className="text-sm leading-snug text-pretty">
                {notice.graceShortDate === null
                  ? "Sending continues during your 7-day grace period. Update your payment method to avoid read-only mode."
                  : `Sending continues until ${notice.graceShortDate}. Update your payment method to avoid read-only mode.`}
              </p>
            </div>
            {isOwner ? (
              <LinkButton
                className="shrink-0 max-sm:h-10 max-sm:w-full max-sm:justify-center"
                href="/settings?tab=billing"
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
    const copy = formatUsage100Copy({
      account,
      alert: notice.alert,
      organizationName: organization.name,
    });

    const linkLabel = globalUsage100ActionLabel(cta.kind);
    const usePrimaryEmphasis = isOwner && linkLabel !== "Review billing";

    return (
      <div className="mx-auto w-full max-w-[96rem] px-(--gutter) pt-5 max-sm:pt-4">
        <Banner icon={<WarningIcon />} variant="alert">
          <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="text-sm leading-snug font-medium">{copy.title}</p>
              <p className="text-sm leading-snug text-pretty">
                {copy.description}
              </p>
            </div>
            <LinkButton
              className="shrink-0 max-sm:h-10 max-sm:w-full max-sm:justify-center"
              href="/settings?tab=billing"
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

  const copy = formatUsage80Copy({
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
    <div className="mx-auto w-full max-w-[96rem] px-(--gutter) pt-5 max-sm:pt-4">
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
              className="max-sm:h-10 max-sm:flex-1 max-sm:justify-center"
              href="/settings?tab=billing"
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
    isBillingTabRoute(pathname, searchStr)
  ) {
    return null;
  }

  return <HostedOrganizationBillingBanner organization={organization} />;
};
