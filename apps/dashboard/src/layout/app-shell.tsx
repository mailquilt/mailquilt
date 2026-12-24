import { Banner, Sidebar } from "@cloudflare/kumo";
import type { Organization, OrganizationId } from "@repo/domain";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import {
  useContactFields,
  useContactPage,
  useLists,
  useSegments,
  useSuppressionPage,
  useTags,
} from "../audience/audience-api.ts";
import { sentenceEnd } from "../audience/format.ts";
import { AccountMenu } from "../auth/account-menu.tsx";
import { useAutomations } from "../automations/automations-api.ts";
import { useOrganizationBilling } from "../billing/billing-api.ts";
import { daysRemainingUntil } from "../billing/billing-plans.ts";
import { GlobalBillingBanner } from "../billing/global-billing-banner.tsx";
import { useCampaignPage } from "../campaigns/campaigns-api.ts";
import { useSendingDomains } from "../domains/domains-api.ts";
import {
  CreditCardIcon,
  GearSixIcon,
  WarningCircleIcon,
} from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { UpdateAvailableBanner } from "../instance/update-available-banner.tsx";
import { OrganizationSwitcher } from "../organizations/organization-switcher.tsx";
import { OrganizationsUnavailable } from "../organizations/organizations-unavailable.tsx";
import {
  parentRouteForOrganizationSwitch,
  useOrganizationFallback,
  useOrganizations,
  useOrganizationsStatus,
} from "../organizations/organizations.tsx";
import { useProviderConnections } from "../providers/providers-api.ts";
import { useTemplatePage } from "../templates/templates-api.ts";
import { CrashPlaceContext } from "./crash-place.ts";
import { Frame, Navigation } from "./frame.tsx";
import { useAccount } from "./session-gates.tsx";
import { useConfirmationToast } from "./toast.tsx";

const EMPTY_SEARCH = {} as const;

const NAV_COUNT_OPTIONS = {
  refetchOnWindowFocus: false,
  staleTime: 30_000,
} as const;

const NAV_SETUP_COUNT_OPTIONS = {
  ...NAV_COUNT_OPTIONS,
  retryWhenFailed: false,
} as const;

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
  const automations = useAutomations(organizationId, NAV_COUNT_OPTIONS);

  const campaigns = useCampaignPage(
    organizationId,
    EMPTY_SEARCH,
    true,
    NAV_COUNT_OPTIONS
  );

  const contacts = useContactPage(
    organizationId,
    EMPTY_SEARCH,
    true,
    NAV_COUNT_OPTIONS
  );

  const contactFields = useContactFields(organizationId, NAV_COUNT_OPTIONS);
  const lists = useLists(organizationId, NAV_COUNT_OPTIONS);
  const segments = useSegments(organizationId, NAV_COUNT_OPTIONS);
  const tags = useTags(organizationId, NAV_COUNT_OPTIONS);
  const domains = useSendingDomains(organizationId, NAV_SETUP_COUNT_OPTIONS);

  const providers = useProviderConnections(
    organizationId,
    NAV_SETUP_COUNT_OPTIONS
  );

  const suppressions = useSuppressionPage(
    organizationId,
    EMPTY_SEARCH,
    NAV_COUNT_OPTIONS
  );

  const templates = useTemplatePage(
    organizationId,
    EMPTY_SEARCH,
    NAV_COUNT_OPTIONS
  );

  return (
    <Navigation
      capped={{
        campaigns: campaigns.data?.totalCapped,
        contacts: contacts.data?.totalCapped,
        suppressions: suppressions.data?.totalCapped,
        templates: templates.data?.totalCapped,
      }}
      counts={{
        automations: automations.data?.length,
        campaigns: campaigns.data?.total,
        contactFields: contactFields.data?.length,
        contacts: contacts.data?.total,
        domains: domains.data?.length,
        lists: lists.data?.length,
        providers: providers.data?.length,
        segments: segments.data?.length,
        suppressions: suppressions.data?.total,
        tags: tags.data?.length,
        templates: templates.data?.total,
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

const OrganizationFooterNav = ({
  organizationId,
}: {
  readonly organizationId: OrganizationId;
}) => {
  const { pathname } = useLocation();
  const instanceStatus = useInstanceStatus();
  const showBilling = instanceStatus.data?.hosted === true;

  const billingActive =
    showBilling && (pathname === "/billing" || pathname === "/billing/");

  const settingsActive = isOrganizationSettingsPath(pathname);

  return (
    <nav
      aria-label="Organization"
      className="group-data-[state=collapsed]/sidebar:px-0.75"
    >
      <Sidebar.Menu>
        <Sidebar.MenuButton
          active={settingsActive}
          href="/settings"
          icon={<GearSixIcon className="mq-nav-icon" />}
          tooltip="Settings"
        >
          Settings
        </Sidebar.MenuButton>
        {showBilling ? (
          <BillingSidebarItem
            active={billingActive}
            organizationId={organizationId}
          />
        ) : null}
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
    <div className="mq-shell-banner mx-auto w-full max-w-[96rem] px-(--gutter) pt-5 max-sm:pt-4">
      <Banner
        description={description}
        icon={<WarningCircleIcon />}
        role="alert"
        title="This organization is suspended"
        variant="error"
      />
    </div>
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
        active ? <OrganizationFooterNav organizationId={active.id} /> : null
      }
      mobileSwitcher={active ? <OrganizationSwitcher variant="topbar" /> : null}
      navigation={
        active ? (
          <OrganizationNavigation key={active.id} organizationId={active.id} />
        ) : (
          <Navigation counts={{}} hasOrganization={false} />
        )
      }
      notice={account.instanceAdmin ? <UpdateAvailableBanner /> : null}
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
