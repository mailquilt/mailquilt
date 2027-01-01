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
import { Predicate } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { AccountContext } from "../layout/session-gates.tsx";
import type { Account } from "../layout/session-gates.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { OrganizationSecurityTab } from "./organization-security-tab.tsx";
import { OrganizationsContext } from "./organizations.tsx";
import { ACME } from "./test-organizations.tsx";

const TWO_FACTOR_POLICY_URL = `*/api/organizations/${ACME.id}/security-policy`;
const TRACKING_PRIVACY_URL = `*/api/organizations/${ACME.id}/tracking-privacy`;
const SECURITY_EVENTS_URL = `*/api/organizations/${ACME.id}/security-events`;

const noop = vi.fn<() => void>();

const makeAccount = () =>
  ({
    email: "ada@example.com",
    id: "usr_ada",
    instanceAdmin: false,
    name: "Ada Lovelace",
    signedInAt: new Date("2027-01-01T00:00:00.000Z"),
    twoFactorEnabled: true,
  }) satisfies Account;

const renderSecurityTab = (organization: Organization) => {
  const queryClient = createTestQueryClient();

  const router = createRouter({
    history: createMemoryHistory({
      initialEntries: ["/settings?tab=security"],
    }),
    routeTree: createRootRoute({
      component: () => (
        <LinkProvider component={RouterLink}>
          <Toasty>
            <AccountContext value={makeAccount()}>
              <OrganizationsContext
                value={{
                  acknowledgeFallback: noop,
                  active: organization,
                  choose: noop,
                  clearChoice: noop,
                  fallbackNotice: null,
                  organizations: [organization],
                  retry: noop,
                  retrying: false,
                  status: "ready",
                  suppressFallback: noop,
                }}
              >
                <OrganizationSecurityTab
                  filter={{}}
                  onPage={noop}
                  organization={organization}
                />
              </OrganizationsContext>
            </AccountContext>
          </Toasty>
        </LinkProvider>
      ),
    }),
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
};

describe("OrganizationSecurityTab tracking privacy", () => {
  it("allows admins/owners to switch to strict default-off and save changes", async () => {
    let savedProfile: string | undefined;

    server.use(
      http.get(TWO_FACTOR_POLICY_URL, () =>
        HttpResponse.json({
          enrolledMemberCount: 1,
          requireTwoFactor: false,
          totalMemberCount: 1,
        })
      ),
      http.get(`*/api/organizations/${ACME.id}/consent-manager/secret`, () =>
        HttpResponse.json({
          configured: false,
          prefix: null,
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
      ),
      http.put(TRACKING_PRIVACY_URL, async ({ request }) => {
        const raw: unknown = await request.json();

        if (
          Predicate.isObject(raw) &&
          "trackingPrivacyProfile" in raw &&
          (raw.trackingPrivacyProfile === "standard" ||
            raw.trackingPrivacyProfile === "strict_default_off")
        ) {
          savedProfile = raw.trackingPrivacyProfile;
        }

        return HttpResponse.json({
          ...ACME,
          trackingPrivacyProfile: savedProfile ?? "standard",
        });
      })
    );

    renderSecurityTab({
      ...ACME,
      id: OrganizationIdSchema.make(ACME.id),
      role: "admin",
      trackingPrivacyProfile: "standard",
    });

    await expect(
      screen.findByText("Quebec Law 25 / CNIL")
    ).resolves.toBeDefined();

    fireEvent.click(
      screen.getByRole("radio", { name: /Strict default-off/iu })
    );
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(savedProfile).toBe("strict_default_off");
    });
  });

  it("renders a read-only tracking privacy row for members", async () => {
    renderSecurityTab({
      ...ACME,
      id: OrganizationIdSchema.make(ACME.id),
      role: "member",
      trackingPrivacyProfile: "strict_default_off",
    });

    await expect(
      screen.findByText("Tracking privacy profile")
    ).resolves.toBeDefined();
    expect(screen.getByText("Strict default-off")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});
