import { Sidebar } from "@cloudflare/kumo";
import type { Organization, OrganizationId } from "@repo/domain";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { sentenceEnd } from "../audience/format.ts";
import { AccountMenu } from "../auth/account-menu.tsx";
import { useOrganizationBilling } from "../billing/billing-api.ts";
import { daysRemainingUntil } from "../billing/billing-plans.ts";
import { GlobalBillingBanner } from "../billing/global-billing-banner.tsx";
import {
  CreditCardIcon,
  GearSixIcon,
  HardDrivesIcon,
} from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { useAvailableUpdate } from "../instance/update-available-banner.tsx";
import { OrganizationSwitcher } from "../organizations/organization-switcher.tsx";
import { OrganizationsUnavailable } from "../organizations/organizations-unavailable.tsx";
import {
  parentRouteForOrganizationSwitch,
  useOrganizationFallback,
  useOrganizations,
  useOrganizationsStatus,
} from "../organizations/organizations.tsx";
import { useSidebarCounts } from "../organizations/sidebar-counts-api.ts";
import { CrashPlaceContext } from "./crash-place.ts";
import { Frame, Navigation } from "./frame.tsx";
import { ShellBanner } from "./notice-banner.tsx";
import { useAccount } from "./session-gates.tsx";
import { useConfirmationToast } from "./toast.tsx";

const isNonOrganizationRoute = (pathname: string) =>
  pathname === "/account" ||
  pathname.startsWith("/account/") ||
  pathname === "/instance" ||
  pathname.startsWith("/instance/");

const OrganizationNavigation = ({
  organizationId,
}: {
  organizationId: OrganizationId;
}) => {
  const { data } = useSidebarCounts(organizationId);

  return (
    <Navigation
      capped={{
        campaigns: data?.campaignsCapped,
        contacts: data?.contactsCapped,
        suppressions: data?.suppressionsCapped,
        templates: data?.templatesCapped,
      }}
      counts={{
        automations: data?.automations,
        campaigns: data?.campaigns,
        contactFields: data?.contactFields,
        contacts: data?.contacts,
        domains: data?.domains,
        lists: data?.lists,
        providers: data?.providers,
        segments: data?.segments,
        suppressions: data?.suppressions,
        tags: data?.tags,
        templates: data?.templates,
      }}
    />
  );
};

const isOrganizationSettingsPath = (pathname: string) =>
  pathname === "/settings" ||
  pathname === "/settings/" ||
  pathname.startsWith("/settings/webhooks/");

const BILLING_NAV_QUERY_OPTIONS = {
  refetchOnWindowFocus: false,
  staleTime: 30_000,
} as const;

const BillingSidebarItem = ({
  active,
  organizationId,
}: {
  readonly active: boolean;
  readonly organizationId: OrganizationId;
}) => {
  const billing = useOrganizationBilling(
    organizationId,
    BILLING_NAV_QUERY_OPTIONS
  );

  const account = billing.data?.hosted ? billing.data.billingAccount : null;

  const trialDaysLeft =
    account?.status === "trialing" && account.trialEndsAt !== null
      ? daysRemainingUntil(account.trialEndsAt)
      : null;

  const isTrialEndingSoon = trialDaysLeft !== null && trialDaysLeft <= 3;

  let trialText: string | null = null;

  if (trialDaysLeft !== null) {
    trialText =
      trialDaysLeft <= 0 ? "Trial ends today" : `Trial, ${trialDaysLeft}d left`;
  }

  const label =
    trialText === null
      ? "Billing (billing account)"
      : `Billing (billing account), ${trialText}`;

  const trailContent =
    trialText === null ? (
      <span className="text-xs text-kumo-subtle">Account</span>
    ) : (
      <span
        className={`inline-flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap tabular-nums ${
          isTrialEndingSoon
            ? "font-medium text-(--mq-warning-text)"
            : "text-kumo-subtle"
        }`}
      >
        {isTrialEndingSoon ? (
          <span
            aria-hidden="true"
            className="size-1.5 shrink-0 rounded-xs bg-(--mq-warn)"
          />
        ) : null}
        {trialText}
      </span>
    );

  return (
    <Sidebar.MenuButton
      active={active}
      aria-label={label}
      href="/billing"
      icon={<CreditCardIcon className="mq-nav-icon" />}
      tooltip={label}
    >
      <span className="flex flex-1 items-center justify-between gap-2">
        <span>Billing</span>
        {trailContent}
      </span>
    </Sidebar.MenuButton>
  );
};

const isInstancePath = (pathname: string) =>
  pathname === "/instance" || pathname.startsWith("/instance/");

const InstanceSidebarItem = ({ active }: { readonly active: boolean }) => {
  const { available } = useAvailableUpdate(true);
  const latestVersion = available?.latestVersion ?? null;

  const label =
    latestVersion === null
      ? "Instance"
      : `Instance, version ${latestVersion} available`;

  const icon = (
    <span className="relative inline-flex shrink-0">
      <HardDrivesIcon className="mq-nav-icon" />
      {latestVersion === null ? null : (
        <span
          aria-hidden="true"
          className="absolute -top-0.5 -right-0.5 hidden size-1.5 rounded-xs bg-(--mq-accent) ring-2 ring-(--mq-frame) group-data-[active]/menu-button:ring-(--mq-frame-active) group-data-[mobile=true]/sidebar:hidden group-data-[state=collapsed]/sidebar:block"
        />
      )}
    </span>
  );

  return (
    <Sidebar.MenuButton
      active={active}
      aria-label={label}
      href="/instance"
      icon={icon}
      tooltip={label}
    >
      {latestVersion === null ? (
        "Instance"
      ) : (
        <span className="flex flex-1 items-center justify-between gap-2">
          <span>Instance</span>
          <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium whitespace-nowrap text-kumo-strong tabular-nums">
            <span
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-xs bg-(--mq-accent)"
            />
            {latestVersion}
          </span>
        </span>
      )}
    </Sidebar.MenuButton>
  );
};

const SidebarFooterNav = ({
  instanceAdmin,
  organizationId,
}: {
  readonly instanceAdmin: boolean;
  readonly organizationId: OrganizationId | null;
}) => {
  const { pathname } = useLocation();
  const instanceStatus = useInstanceStatus();

  const showBilling =
    organizationId !== null && instanceStatus.data?.hosted === true;

  const billingActive =
    showBilling && (pathname === "/billing" || pathname === "/billing/");

  const settingsActive =
    organizationId !== null && isOrganizationSettingsPath(pathname);

  const instanceActive = instanceAdmin && isInstancePath(pathname);

  return (
    <nav
      aria-label={organizationId === null ? "Instance" : "Organization"}
      className="group-data-[state=collapsed]/sidebar:px-0.75"
    >
      <Sidebar.Menu>
        {organizationId === null ? null : (
          <Sidebar.MenuButton
            active={settingsActive}
            href="/settings"
            icon={<GearSixIcon className="mq-nav-icon" />}
            tooltip="Settings"
          >
            Settings
          </Sidebar.MenuButton>
        )}
        {showBilling ? (
          <BillingSidebarItem
            active={billingActive}
            organizationId={organizationId}
          />
        ) : null}
        {instanceAdmin ? <InstanceSidebarItem active={instanceActive} /> : null}
      </Sidebar.Menu>
    </nav>
  );
};

const OrganizationSuspendedBanner = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  if (organization.suspendedAt === null) {
    return null;
  }

  const reason = organization.suspendedReason?.trim() ?? "";

  const description =
    reason === ""
      ? "Sending and team invitations are paused until an instance administrator lifts the suspension."
      : `Reason: ${sentenceEnd(reason)} Sending and team invitations are paused until an instance administrator lifts the suspension.`;

  return (
    <ShellBanner
      description={description}
      role="alert"
      title="This organization is suspended"
      variant="error"
    />
  );
};

const OrganizationFallbackNotifier = () => {
  const { acknowledgeFallback, fallbackNotice } = useOrganizationFallback();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const toasts = useConfirmationToast();
  const toastedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (fallbackNotice === null) {
      toastedKeyRef.current = null;

      return;
    }

    const noticeKey = `${fallbackNotice.previousId}:${fallbackNotice.nextName}`;

    if (toastedKeyRef.current !== noticeKey) {
      toastedKeyRef.current = noticeKey;
      toasts.add({
        description:
          fallbackNotice.previousName === null
            ? "Your previous organization is no longer available."
            : `${fallbackNotice.previousName} is no longer available.`,
        title: `Switched to ${fallbackNotice.nextName}`,
      });

      const redirectTarget = parentRouteForOrganizationSwitch(pathname);

      if (redirectTarget !== null) {
        void navigate({ ...redirectTarget, replace: true });
      }
    }

    acknowledgeFallback();
  }, [acknowledgeFallback, fallbackNotice, navigate, pathname, toasts]);

  return null;
};

/**
 * Everything a signed-in person sees: the page in the frame (`Frame`), with
 * their Organization, its navigation counts and their account. Pages own
 * their own layout.
 */
export const AppShell = ({ children }: { children: React.ReactNode }) => {
  const account = useAccount();
  const { active } = useOrganizations();
  const { status } = useOrganizationsStatus();
  const { pathname } = useLocation();
  const onNonOrganizationRoute = isNonOrganizationRoute(pathname);

  const blockedByOrganizations = status === "failed" && !onNonOrganizationRoute;

  return (
    <Frame
      account={<AccountMenu account={account} />}
      footerNav={
        active !== null || account.instanceAdmin ? (
          <SidebarFooterNav
            instanceAdmin={account.instanceAdmin}
            organizationId={active?.id ?? null}
          />
        ) : null
      }
      mobileSwitcher={active ? <OrganizationSwitcher variant="topbar" /> : null}
      navigation={
        active ? (
          <OrganizationNavigation key={active.id} organizationId={active.id} />
        ) : (
          <Navigation
            counts={{}}
            hasOrganization={false}
            showEmptyOrganizationHint={status !== "failed"}
          />
        )
      }
      organization={active}
      switcher={<OrganizationSwitcher />}
    >
      <OrganizationFallbackNotifier />
      <CrashPlaceContext value="page">
        {active && !blockedByOrganizations && !onNonOrganizationRoute ? (
          <>
            <OrganizationSuspendedBanner organization={active} />
            <GlobalBillingBanner key={active.id} organization={active} />
          </>
        ) : null}
        {blockedByOrganizations ? <OrganizationsUnavailable /> : children}
      </CrashPlaceContext>
    </Frame>
  );
};
