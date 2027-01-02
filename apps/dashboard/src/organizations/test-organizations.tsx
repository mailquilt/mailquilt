import { LinkProvider, Sidebar, Toasty } from "@cloudflare/kumo";
import { QueryClientProvider } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { http, HttpResponse } from "msw";

import { FrameLoading } from "../layout/frame.tsx";
import { RouterLink } from "../layout/router-link.tsx";
import { AccountContext, useAccount } from "../layout/session-gates.tsx";
import type { Account } from "../layout/session-gates.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import {
  OrganizationsContext,
  useOrganizationsController,
} from "./organizations.tsx";

export const TestOrganizationsProvider = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  const account = useAccount();
  const { loading, state } = useOrganizationsController(account.id);

  if (loading) {
    return <FrameLoading />;
  }

  return <OrganizationsContext value={state}>{children}</OrganizationsContext>;
};

export const ACME = {
  brandKit: null,
  id: "org_01h455vb4pex5vsknk084sn02q",
  grievanceOfficerContact: null,
  legalFooter: null,
  privacyNoticeUrl: null,
  name: "Acme Newsletter",
  onboardingGoal: null,
  ownBillingAccount: true,
  requireTwoFactor: false,
  trackingPrivacyProfile: "standard",
  postalAddress: "14 Mill Lane\nBristol BS1 4XE",
  preferenceCenterShowBrandLogo: false,
  preferenceCenterShowFrequency: true,
  publicArchiveDescription: null,
  publicArchiveEnabled: false,
  publicArchiveSlug: null,
  publicArchiveTitle: null,
  publicPagesDomain: null,
  publicPagesDomainLastCheck: null,
  publicPagesDomainVerifiedAt: null,
  recipientLocale: "en",
  role: "owner",
  snoozePresetsDays: [7, 30, 60],
  suspendedAt: null,
  suspendedReason: null,
  trackingDomain: null,
  trackingDomainLastCheck: null,
  trackingDomainVerifiedAt: null,
  transactionalBodyRetentionDays: 30,
} as const;

export const BOLT = {
  brandKit: null,
  id: "org_01h455vb4pex5vsknk084sn02r",
  grievanceOfficerContact: null,
  legalFooter: null,
  privacyNoticeUrl: null,
  name: "Bolt Weekly",
  onboardingGoal: null,
  ownBillingAccount: true,
  requireTwoFactor: false,
  trackingPrivacyProfile: "standard",
  postalAddress: null,
  preferenceCenterShowBrandLogo: false,
  preferenceCenterShowFrequency: true,
  publicArchiveDescription: null,
  publicArchiveEnabled: false,
  publicArchiveSlug: null,
  publicArchiveTitle: null,
  publicPagesDomain: null,
  publicPagesDomainLastCheck: null,
  publicPagesDomainVerifiedAt: null,
  recipientLocale: "en",
  role: "owner",
  snoozePresetsDays: [7, 30, 60],
  suspendedAt: null,
  suspendedReason: null,
  trackingDomain: null,
  trackingDomainLastCheck: null,
  trackingDomainVerifiedAt: null,
  transactionalBodyRetentionDays: 30,
} as const;

export const LATE = {
  brandKit: null,
  id: "org_01h455vb4pex5vsknk084sn02s",
  grievanceOfficerContact: null,
  legalFooter: null,
  privacyNoticeUrl: null,
  name: "Late Gazette",
  onboardingGoal: null,
  ownBillingAccount: true,
  requireTwoFactor: false,
  trackingPrivacyProfile: "standard",
  postalAddress: null,
  preferenceCenterShowBrandLogo: false,
  preferenceCenterShowFrequency: true,
  publicArchiveDescription: null,
  publicArchiveEnabled: false,
  publicArchiveSlug: null,
  publicArchiveTitle: null,
  publicPagesDomain: null,
  publicPagesDomainLastCheck: null,
  publicPagesDomainVerifiedAt: null,
  recipientLocale: "en",
  role: "owner",
  snoozePresetsDays: [7, 30, 60],
  suspendedAt: null,
  suspendedReason: null,
  trackingDomain: null,
  trackingDomainLastCheck: null,
  trackingDomainVerifiedAt: null,
  transactionalBodyRetentionDays: 30,
} as const;

/** MSW handler for `GET /api/organizations` returning the given list (defaults to `[ACME]`). */
export const organizationsHandler = (
  organizations: readonly object[] = [ACME]
) => http.get("*/api/organizations", () => HttpResponse.json(organizations));

const ADA = {
  email: "ada@example.com",
  id: "u",
  instanceAdmin: false,
  name: "Ada",
} as const;

/**
 * Renders `ui` inside the router, Kumo links, toasts, and a test QueryClient,
 * without wrapping in `TestOrganizationsProvider` or `AccountContext`. Use this
 * for tests that mount `SignedInApp` directly so its real session and
 * Organizations loading gates execute.
 */
export const renderInAppRouter = (
  ui: React.ReactNode,
  options?: {
    readonly initialEntries?: string[];
    readonly queryClient?: QueryClient;
  }
) => {
  const router = createRouter({
    history: createMemoryHistory(
      options?.initialEntries === undefined
        ? undefined
        : { initialEntries: options.initialEntries }
    ),
    routeTree: createRootRoute({
      component: () => (
        <LinkProvider component={RouterLink}>
          <Toasty>{ui}</Toasty>
        </LinkProvider>
      ),
    }),
  });

  render(
    <QueryClientProvider
      client={options?.queryClient ?? createTestQueryClient()}
    >
      <RouterProvider router={router} />
    </QueryClientProvider>
  );

  return router;
};

/**
 * Renders `ui` as signed-in pages see it: inside the router, with Kumo's
 * links routed through it, the query client, toasts, the signed-in account
 * and the tab's Organization. Returns the router, so a test can see where a
 * link went.
 */
export const renderWithOrganizations = (
  ui: React.ReactNode,
  options?: {
    readonly account?: Account;
    readonly initialEntries?: string[];
    readonly queryClient?: QueryClient;
  }
) =>
  renderInAppRouter(
    <AccountContext value={options?.account ?? ADA}>
      <TestOrganizationsProvider>
        <Sidebar.Provider>{ui}</Sidebar.Provider>
      </TestOrganizationsProvider>
    </AccountContext>,
    options
  );
