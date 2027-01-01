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
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { AccountContext } from "../layout/session-gates.tsx";
import type { Account } from "../layout/session-gates.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { OrganizationSecurityTab } from "./organization-security-tab.tsx";
import { OrganizationTwoFactorGate } from "./organization-two-factor-gate.tsx";
import { OrganizationsContext } from "./organizations.tsx";
import { ACME, BOLT, organizationsHandler } from "./test-organizations.tsx";

const POLICY_URL = `*/api/organizations/${BOLT.id}/security-policy`;
const SECURITY_EVENTS_URL = `*/api/organizations/${BOLT.id}/security-events`;
const LEAVE_URL = `*/api/organizations/${BOLT.id}/members/me`;

const makeAccount = (overrides?: Partial<Account>) =>
  ({
    email: "ada@example.com",
    id: "usr_ada",
    instanceAdmin: false,
    name: "Ada Lovelace",
    signedInAt: new Date("2027-01-01T00:00:00.000Z"),
    twoFactorEnabled: false,
    ...overrides,
  }) satisfies Account;

const noop = vi.fn<() => void>();

const makeOrg = (
  fixture: typeof ACME | typeof BOLT,
  overrides?: Partial<Organization>
) => ({
  ...fixture,
  id: OrganizationIdSchema.make(fixture.id),
  ...overrides,
});

const renderWithAccount = (
  ui: React.ReactNode,
  options: {
    readonly account: Account;
    readonly active?: Organization;
    readonly organizations?: readonly Organization[];
  }
) => {
  const organizations = options.organizations ?? [
    options.active ?? makeOrg(BOLT),
  ];

  const active = options.active ?? makeOrg(BOLT);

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
        securityLogRetentionDays: 365,
        setUp: true,
        signUp: "invite-only",
        socialProviders: { github: false, google: false },
        telemetryEnvDisabled: true,
        trackingCnameTarget: null,
        turnstileSiteKey: null,
      })
    ),
    http.get("*/api/organizations/:organizationId/consent-manager/secret", () =>
      HttpResponse.json({ configured: false, prefix: null })
    )
  );

  const router = createRouter({
    history: createMemoryHistory({
      initialEntries: ["/settings?tab=security"],
    }),
    routeTree: createRootRoute({
      component: () => (
        <LinkProvider component={RouterLink}>
          <Toasty>
            <AccountContext value={options.account}>
              <OrganizationsContext
                value={{
                  active,
                  acknowledgeFallback: noop,
                  choose: noop,
                  clearChoice: noop,
                  fallbackNotice: null,
                  organizations,
                  retry: noop,
                  retrying: false,
                  status: "ready",
                  suppressFallback: noop,
                }}
              >
                {ui}
              </OrganizationsContext>
            </AccountContext>
          </Toasty>
        </LinkProvider>
      ),
    }),
  });

  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
};

describe(OrganizationSecurityTab, () => {
  it("renders read-only policy and own 2FA summary for members without fetching policy or security log", async () => {
    let policyFetches = 0;
    let securityEventFetches = 0;

    server.use(
      http.get(POLICY_URL, () => {
        policyFetches += 1;

        return HttpResponse.json({
          enrolledMemberCount: 2,
          requireTwoFactor: false,
          trackingPrivacyProfile: "standard",
          totalMemberCount: 4,
        });
      }),
      http.get(SECURITY_EVENTS_URL, () => {
        securityEventFetches += 1;

        return HttpResponse.json({
          events: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        });
      })
    );

    renderWithAccount(
      <OrganizationSecurityTab
        filter={{}}
        onPage={noop}
        organization={makeOrg(BOLT, {
          requireTwoFactor: false,
          trackingPrivacyProfile: "standard",
          role: "member",
        })}
      />,
      { account: makeAccount({ twoFactorEnabled: false }) }
    );

    await screen.findByText("Organization policy");
    expect(screen.getByText("Optional")).toBeDefined();
    expect(screen.getByText("Not enrolled")).toBeDefined();
    expect(
      screen.getByText(
        "Only organization owners and admins can change this policy."
      )
    ).toBeDefined();
    expect(policyFetches).toBe(0);
    expect(securityEventFetches).toBe(0);
  });

  it("shows live enrollment counts and disabled switch with amber callout for admins without 2FA", async () => {
    let securityEventFetches = 0;

    server.use(
      http.get(POLICY_URL, () =>
        HttpResponse.json({
          enrolledMemberCount: 3,
          requireTwoFactor: false,
          trackingPrivacyProfile: "standard",
          totalMemberCount: 5,
        })
      ),
      http.get(SECURITY_EVENTS_URL, () => {
        securityEventFetches += 1;

        return HttpResponse.json({
          events: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        });
      })
    );

    renderWithAccount(
      <OrganizationSecurityTab
        filter={{}}
        onPage={noop}
        organization={makeOrg(BOLT, {
          requireTwoFactor: false,
          trackingPrivacyProfile: "standard",
          role: "admin",
        })}
      />,
      { account: makeAccount({ twoFactorEnabled: false }) }
    );

    await screen.findByText(
      "3 of 5 members currently have two-factor authentication enabled. 2 members will be prompted to enroll."
    );

    const toggle = screen.getByRole("switch", {
      name: "Require two-factor authentication for all members",
    });

    expect(toggle.hasAttribute("disabled")).toBeTruthy();
    expect(
      screen.getByText(
        "Enable two-factor authentication on your own account before requiring it for everyone."
      )
    ).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Set up 2FA" }).getAttribute("href")
    ).toBe("/account?tab=two-factor&next=%2Fsettings%3Ftab%3Dsecurity");
    expect(securityEventFetches).toBe(0);
  });

  it("toggles 2FA policy for enrolled admins and surfaces RecentSignInRequired step-up banner", async () => {
    let attempts = 0;

    server.use(
      organizationsHandler([{ ...BOLT, role: "admin" }]),
      http.get(POLICY_URL, () =>
        HttpResponse.json({
          enrolledMemberCount: 5,
          requireTwoFactor: false,
          trackingPrivacyProfile: "standard",
          totalMemberCount: 5,
        })
      ),
      http.put(POLICY_URL, () => {
        attempts += 1;

        if (attempts === 1) {
          return HttpResponse.json(
            { _tag: "RecentSignInRequired" },
            { status: 403 }
          );
        }

        return HttpResponse.json({
          enrolledMemberCount: 5,
          requireTwoFactor: true,
          trackingPrivacyProfile: "standard",
          totalMemberCount: 5,
        });
      })
    );

    renderWithAccount(
      <OrganizationSecurityTab
        filter={{}}
        onPage={noop}
        organization={makeOrg(BOLT, {
          requireTwoFactor: false,
          trackingPrivacyProfile: "standard",
          role: "admin",
        })}
      />,
      { account: makeAccount({ twoFactorEnabled: true }) }
    );

    await screen.findByText(
      "5 of 5 members currently have two-factor authentication enabled."
    );

    const toggle = screen.getByRole("switch", {
      name: "Require two-factor authentication for all members",
    });

    fireEvent.click(toggle);

    await screen.findByRole("button", { name: "Confirm sign-in" });

    fireEvent.click(toggle);

    await screen.findByText(
      "Required two-factor authentication for all members"
    );
    expect(screen.getByText("Enforced")).toBeDefined();
  });

  it("renders both 2FA policy and Security log for owners", async () => {
    server.use(
      http.get(POLICY_URL, () =>
        HttpResponse.json({
          enrolledMemberCount: 1,
          requireTwoFactor: true,
          trackingPrivacyProfile: "standard",
          totalMemberCount: 1,
        })
      ),
      http.get(SECURITY_EVENTS_URL, () =>
        HttpResponse.json({
          events: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      )
    );

    renderWithAccount(
      <OrganizationSecurityTab
        filter={{}}
        onPage={noop}
        organization={makeOrg(BOLT, {
          requireTwoFactor: true,
          trackingPrivacyProfile: "standard",
          role: "owner",
        })}
      />,
      { account: makeAccount({ twoFactorEnabled: true }) }
    );

    await screen.findByText(
      "1 of 1 member currently has two-factor authentication enabled."
    );
    await expect(
      screen.findByText("No security events yet")
    ).resolves.toBeDefined();
  });

  it("surfaces server TwoFactorEnrollmentRequired detail when an owner or billing owner lacks 2FA", async () => {
    const ownerLockoutDetail =
      "At least one organization owner must enable two-factor authentication before requiring it for everyone.";

    server.use(
      http.get(POLICY_URL, () =>
        HttpResponse.json({
          enrolledMemberCount: 1,
          requireTwoFactor: false,
          totalMemberCount: 2,
          trackingPrivacyProfile: "standard",
        })
      ),
      http.put(POLICY_URL, () =>
        HttpResponse.json(
          {
            _tag: "TwoFactorEnrollmentRequired",
            detail: ownerLockoutDetail,
          },
          { status: 409 }
        )
      )
    );

    renderWithAccount(
      <OrganizationSecurityTab
        filter={{}}
        onPage={noop}
        organization={makeOrg(BOLT, {
          requireTwoFactor: false,
          role: "admin",
          trackingPrivacyProfile: "standard",
        })}
      />,
      { account: makeAccount({ twoFactorEnabled: true }) }
    );

    await screen.findByText(
      "1 of 2 members currently have two-factor authentication enabled. 1 member will be prompted to enroll."
    );

    fireEvent.click(
      screen.getByRole("switch", {
        name: "Require two-factor authentication for all members",
      })
    );

    await expect(screen.findByText(ownerLockoutDetail)).resolves.toBeDefined();
    expect(
      screen.queryByText(
        "Enable two-factor authentication on your own account before requiring it for everyone."
      )
    ).toBeNull();
  });
});

describe(OrganizationTwoFactorGate, () => {
  it("renders org summary, enroll link, org switch, and leave confirmation with LastOwnerRequired error", async () => {
    const onSelectOrganization = vi.fn<(organizationId: string) => void>();
    let leaveAttempts = 0;

    server.use(
      organizationsHandler([
        { ...BOLT, requireTwoFactor: true },
        { ...ACME, requireTwoFactor: false },
      ]),
      http.delete(LEAVE_URL, () => {
        leaveAttempts += 1;

        if (leaveAttempts === 1) {
          return HttpResponse.json(
            { _tag: "LastOwnerRequired" },
            { status: 409 }
          );
        }

        return new HttpResponse(null, { status: 204 });
      })
    );

    const enforcedOrg = makeOrg(BOLT, {
      requireTwoFactor: true,
      trackingPrivacyProfile: "standard",
      role: "member",
    });

    const otherOrg = makeOrg(ACME, {
      requireTwoFactor: false,
      trackingPrivacyProfile: "standard",
      role: "member",
    });

    renderWithAccount(
      <OrganizationTwoFactorGate
        account={makeAccount({ email: "member@fernhill.example" })}
        onSelectOrganization={onSelectOrganization}
        organization={enforcedOrg}
        organizations={[enforcedOrg, otherOrg]}
      />,
      {
        account: makeAccount({ email: "member@fernhill.example" }),
        active: enforcedOrg,
        organizations: [enforcedOrg, otherOrg],
      }
    );

    await screen.findByRole("heading", {
      name: "Two-factor authentication required",
    });
    expect(screen.getByText("Still accessible without 2FA")).toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "Set up two-factor authentication" })
        .getAttribute("href")
    ).toBe("/account?tab=two-factor&next=%2Fsettings%3Ftab%3Dsecurity");

    fireEvent.click(screen.getByRole("button", { name: "Leave organization" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Leave organization" }));

    await screen.findByText(
      "You can’t leave because you’re the last owner or the billing account owner for this organization. Set up 2FA to manage ownership or transfer billing first."
    );

    fireEvent.click(screen.getByRole("button", { name: "Leave organization" }));

    await waitFor(() => {
      expect(leaveAttempts).toBe(2);
    });
  });

  it("treats 404 OrganizationNotFound on leave as already left and exits the 2FA gate cleanly", async () => {
    const onLeftOrganization = vi.fn<() => void>();

    server.use(
      organizationsHandler([{ ...ACME, requireTwoFactor: false }]),
      http.delete(LEAVE_URL, () =>
        HttpResponse.json({ _tag: "OrganizationNotFound" }, { status: 404 })
      )
    );

    const enforcedOrg = makeOrg(BOLT, {
      requireTwoFactor: true,
      role: "member",
      trackingPrivacyProfile: "standard",
    });

    const otherOrg = makeOrg(ACME, {
      requireTwoFactor: false,
      role: "member",
      trackingPrivacyProfile: "standard",
    });

    renderWithAccount(
      <OrganizationTwoFactorGate
        account={makeAccount({ email: "member@fernhill.example" })}
        onLeftOrganization={onLeftOrganization}
        onSelectOrganization={noop}
        organization={enforcedOrg}
        organizations={[enforcedOrg, otherOrg]}
      />,
      {
        account: makeAccount({ email: "member@fernhill.example" }),
        active: enforcedOrg,
        organizations: [enforcedOrg, otherOrg],
      }
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Leave organization" })
    );
    await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: "Leave organization" }));

    await screen.findByText(`Left ${enforcedOrg.name}`);
    expect(onLeftOrganization).toHaveBeenCalledOnce();
  });
});
