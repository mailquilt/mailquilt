import type { OrganizationId } from "@repo/domain";
import { useLocation } from "@tanstack/react-router";

import {
  useContactFields,
  useContactPage,
  useLists,
  useSegments,
  useSuppressionPage,
  useTags,
} from "../audience/audience-api.ts";
import { AccountMenu } from "../auth/account-menu.tsx";
import { useAutomations } from "../automations/automations-api.ts";
import { GlobalBillingBanner } from "../billing/global-billing-banner.tsx";
import { useCampaignPage } from "../campaigns/campaigns-api.ts";
import { useSendingDomains } from "../domains/domains-api.ts";
import { UpdateAvailableBanner } from "../instance/update-available-banner.tsx";
import { OrganizationSwitcher } from "../organizations/organization-switcher.tsx";
import { OrganizationsUnavailable } from "../organizations/organizations-unavailable.tsx";
import {
  useOrganizations,
  useOrganizationsStatus,
} from "../organizations/organizations.tsx";
import { useProviderConnections } from "../providers/providers-api.ts";
import { useTemplatePage } from "../templates/templates-api.ts";
import { CrashPlaceContext } from "./crash-place.ts";
import { Frame, Navigation } from "./frame.tsx";
import { useAccount } from "./session-gates.tsx";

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

  const blockedByOrganizations =
    status === "failed" && !isNonOrganizationRoute(pathname);

  return (
    <Frame
      account={<AccountMenu account={account} />}
      navigation={
        active ? (
          <OrganizationNavigation key={active.id} organizationId={active.id} />
        ) : (
          <Navigation counts={{}} />
        )
      }
      notice={account.instanceAdmin ? <UpdateAvailableBanner /> : null}
      organization={active}
      switcher={<OrganizationSwitcher />}
    >
      <CrashPlaceContext value="page">
        {active && !blockedByOrganizations ? (
          <GlobalBillingBanner key={active.id} organization={active} />
        ) : null}
        {blockedByOrganizations ? <OrganizationsUnavailable /> : children}
      </CrashPlaceContext>
    </Frame>
  );
};
