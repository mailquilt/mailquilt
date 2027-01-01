import { LinkProvider, Toasty } from "@cloudflare/kumo";
import { OrganizationIdSchema } from "@repo/domain";
import type { Organization } from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useMemo } from "react";
import { describe, expect, it, vi } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { AccountContext } from "../layout/session-gates.tsx";
import type { Account } from "../layout/session-gates.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { OrganizationSecurityTab } from "./organization-security-tab.tsx";
import { OrganizationsContext } from "./organizations.tsx";
import { ACME } from "./test-organizations.tsx";

const noop = vi.fn<() => void>();

const OWNER_ACCOUNT = {
  email: "owner@acme.example",
  id: "usr_owner",
  instanceAdmin: false,
  name: "Owner",
  signedInAt: new Date("2027-01-01T00:00:00.000Z"),
  twoFactorEnabled: true,
} satisfies Account;

const makeOrg = (overrides?: Partial<Organization>) => ({
  ...ACME,
  id: OrganizationIdSchema.make(ACME.id),
  ...overrides,
});

const SecurityTabHarness = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const organizationsValue = useMemo(
    () => ({
      acknowledgeFallback: noop,
      active: organization,
      choose: noop,
      clearChoice: noop,
      fallbackNotice: null,
      organizations: [organization],
      retry: noop,
      retrying: false,
      status: "ready" as const,
      suppressFallback: noop,
    }),
    [organization]
  );

  return (
    <OrganizationsContext.Provider value={organizationsValue}>
      <OrganizationSecurityTab
        filter={{}}
        onKindChange={noop}
        onPage={noop}
        organization={organization}
      />
    </OrganizationsContext.Provider>
  );
};

const renderSecurityTab = (
  organization: Organization,
  securityLogRetentionDays = 365
) => {
  const client = createTestQueryClient();

  server.use(
    http.get("*/api/instance", () =>
      HttpResponse.json({
        authCaptchaProvider: "none",
        domainConnectEnabled: false,
        hcaptchaSiteKey: null,
        hosted: false,
        imageUploadsEnabled: false,
        magicLinkEnabled: false,
        publicPagesOrigin: null,
        securityLogRetentionDays,
        setUp: true,
        signUp: "invite-only",
        socialProviders: { github: false, google: false },
        telemetryEnvDisabled: true,
        trackingCnameTarget: null,
        turnstileSiteKey: null,
      })
    ),
    http.get(`*/api/organizations/${organization.id}/security-policy`, () =>
      HttpResponse.json({
        enrolledMemberCount: 1,
        requireTwoFactor: false,
        totalMemberCount: 1,
      })
    ),
    http.get(`*/api/organizations/${organization.id}/security-events`, () =>
      HttpResponse.json({
        events: [],
        next: null,
        previous: null,
        start: 0,
        total: 0,
      })
    )
  );

  const router = createRouter({
    history: createMemoryHistory({
      initialEntries: ["/settings?tab=security"],
    }),
    routeTree: createRootRoute({
      component: () => (
        <LinkProvider component={RouterLink}>
          <QueryClientProvider client={client}>
            <Toasty>
              <AccountContext.Provider value={OWNER_ACCOUNT}>
                <SecurityTabHarness organization={organization} />
              </AccountContext.Provider>
            </Toasty>
          </QueryClientProvider>
        </LinkProvider>
      ),
    }),
  });

  return render(<RouterProvider router={router} />);
};

describe("OrganizationSecurityTab DPDPA controls", () => {
  it("renders Consent withdrawal controls, rotates the signing secret once, and displays dynamic retention days", async () => {
    let secretRequests = 0;

    server.use(
      http.get(`*/api/organizations/${ACME.id}/consent-manager/secret`, () => {
        secretRequests += 1;

        return HttpResponse.json({
          configured: true,
          prefix: "cmsec_ab12cd34",
        });
      }),
      http.post(
        `*/api/organizations/${ACME.id}/consent-manager/secret/rotate`,
        () =>
          HttpResponse.json({
            prefix: "cmsec_new12345",
            secret: "cmsec_new12345_full_secret_value",
          })
      )
    );

    renderSecurityTab(makeOrg(), 730);

    await expect(
      screen.findByText(/cmsec_ab12cd34••••••••••/u)
    ).resolves.toBeTruthy();

    await expect(
      screen.findByText(/Append-only 730-day audit trail/u)
    ).resolves.toBeTruthy();

    expect(secretRequests).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Rotate secret" }));

    const dialog = await screen.findByRole("dialog");

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Rotate secret" })
    );

    await expect(
      screen.findByText("cmsec_new12345_full_secret_value")
    ).resolves.toBeTruthy();
  });

  it("renders a read-only summary for members without calling admin secret endpoints", async () => {
    let secretRequests = 0;

    server.use(
      http.get(`*/api/organizations/${ACME.id}/consent-manager/secret`, () => {
        secretRequests += 1;

        return HttpResponse.json({
          configured: true,
          prefix: "cmsec_ab12cd34",
        });
      })
    );

    renderSecurityTab(makeOrg({ role: "member" }));

    await expect(
      screen.findByText("Consent Manager webhook")
    ).resolves.toBeTruthy();

    expect(screen.getByText("Admin managed")).toBeTruthy();

    await waitFor(() => {
      expect(secretRequests).toBe(0);
    });
  });
});
