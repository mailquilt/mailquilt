import { LinkProvider, Toasty } from "@cloudflare/kumo";
import type { Organization } from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DateTime } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import {
  GlobalBillingBanner,
  resolveGlobalBillingNotice,
} from "./global-billing-banner.tsx";
import {
  BASE_BILLING_USAGE_JSON,
  BILLING_URL,
  billingInstanceStatus,
  billingPayload,
  buildBillingAccount,
  buildBillingUsage,
  OWNER_ORG,
} from "./test-billing.ts";

const renderBannerAt = (
  initialPath: string,
  organization: Organization = OWNER_ORG
) => {
  const root = createRootRoute({
    component: () => (
      <main id="main" tabIndex={-1}>
        <GlobalBillingBanner organization={organization} />
        <Outlet />
      </main>
    ),
  });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [initialPath] }),
    routeTree: root.addChildren([
      createRoute({
        component: () => <p>Campaigns page</p>,
        getParentRoute: () => root,
        path: "/campaigns",
      }),
      createRoute({
        component: () => <p>Billing page</p>,
        getParentRoute: () => root,
        path: "/billing",
      }),
      createRoute({
        component: () => <p>Settings page</p>,
        getParentRoute: () => root,
        path: "/settings",
      }),
      createRoute({
        component: () => <p>Contacts page</p>,
        getParentRoute: () => root,
        path: "/contacts",
      }),
    ]),
  });

  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <LinkProvider component={RouterLink}>
        <Toasty>
          <RouterProvider router={router} />
        </Toasty>
      </LinkProvider>
    </QueryClientProvider>
  );
};

describe(GlobalBillingBanner, () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it("stays completely inert on self-hosted installs without requesting billing", async () => {
    let billingRequests = 0;
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(false))
      ),
      http.get(BILLING_URL, () => {
        billingRequests += 1;

        return HttpResponse.json({
          billingAccount: null,
          billingConfigured: false,
          hosted: false,
          usage: null,
        });
      })
    );

    renderBannerAt("/campaigns");

    await expect(screen.findByText("Campaigns page")).resolves.toBeDefined();
    expect(billingRequests).toBe(0);
    expect(screen.queryByRole("link", { name: "Reactivate plan" })).toBeNull();
  });

  it("shows Priority 1 read_only banner with Export contacts and owner Reactivate plan link", async () => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            deleteAfter: "2027-01-19T00:00:00.000Z",
            organizationReadOnly: true,
            readOnlySince: "2026-12-20T00:00:00.000Z",
            status: "read_only",
          })
        )
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText(
        "Bolt Weekly is read-only, permanent deletion on Jan 19, 2027"
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Export contacts" }).getAttribute("href")
    ).toBe("/contacts");
    expect(
      screen.getByRole("link", { name: "Reactivate plan" }).getAttribute("href")
    ).toBe("/billing");
  });

  it("shows Priority 2 past_due banner with grace deadline and Update payment link", async () => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            graceEndsAt: "2026-12-24T00:00:00.000Z",
            status: "past_due",
          })
        )
      )
    );

    renderBannerAt("/campaigns");

    await expect(screen.findByText(/Payment failed/u)).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Update payment" }).getAttribute("href")
    ).toBe("/billing");
  });

  it("suppresses the global banner on /billing and legacy /settings?tab=billing to avoid duplicate banners", async () => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      )
    );

    renderBannerAt("/billing");

    await expect(screen.findByText("Billing page")).resolves.toBeDefined();
    expect(screen.queryByRole("link", { name: "Reactivate plan" })).toBeNull();

    cleanup();
    renderBannerAt("/settings?tab=billing");

    await expect(screen.findByText("Settings page")).resolves.toBeDefined();
    expect(screen.queryByRole("link", { name: "Reactivate plan" })).toBeNull();
  });

  it("shows Priority 3 non-dismissible 100% cap banner with role- and plan-aware CTA", async () => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {},
            {
              usage: {
                ...BASE_BILLING_USAGE_JSON,
                sentCount: 1_038_400,
              },
            }
          )
        )
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText("Monthly send cap reached, new campaigns are paused")
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Add +1M burst" }).getAttribute("href")
    ).toBe("/billing");
    expect(
      screen.queryByRole("button", { name: "Dismiss usage warning" })
    ).toBeNull();
  });

  it("shows Priority 4 dismissible 80% warning, moves focus to #main on dismiss, and persists per (organizationId, periodStart)", async () => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {
              monthlySendLimit: 10_000_000,
              organizationCount: 3,
              organizationLimit: 5,
              perOrganizationMonthlySendLimit: 1_000_000,
              plan: "agency",
            },
            {
              usage: {
                ...BASE_BILLING_USAGE_JSON,
                combinedAllowance: 10_000_000,
                combinedSentCount: 8_420_000,
                combinedSoftBufferLimit: 11_000_000,
                sentCount: 500_000,
              },
            }
          )
        )
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText("84% of your monthly send allowance used")
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Review billing" }).getAttribute("href")
    ).toBe("/billing");
    expect(
      screen.queryByRole("link", { name: "Request >10M verification" })
    ).toBeNull();

    const dismissButtons = screen.getAllByRole("button", {
      name: "Dismiss usage warning",
    });

    const [dismissButton] = dismissButtons;

    if (dismissButton === undefined) {
      throw new Error("Expected dismiss button to be present");
    }

    dismissButton.focus();
    fireEvent.click(dismissButton);

    expect({
      dismissButtonCount: dismissButtons.length,
      focusMovedToMain:
        document.activeElement === document.querySelector("#main"),
    }).toStrictEqual({
      dismissButtonCount: 1,
      focusMovedToMain: true,
    });

    cleanup();
    renderBannerAt("/campaigns");
    await screen.findByText("Campaigns page");
    expect(
      screen.queryByText("84% of your monthly send allowance used")
    ).toBeNull();
  });

  it("enforces priority across read_only, past_due, over_org_limit, organization_read_only, usage_100 (including Agency per-org cap), and usage_80", () => {
    expect(
      resolveGlobalBillingNotice(
        buildBillingAccount(),
        buildBillingUsage({ sentCount: 799_999 })
      )
    ).toBeNull();
    expect(
      resolveGlobalBillingNotice(
        buildBillingAccount(),
        buildBillingUsage({ sentCount: 800_000 })
      )?.kind
    ).toBe("usage_80");

    const agencyPerOrgCap = resolveGlobalBillingNotice(
      buildBillingAccount({
        monthlySendLimit: 10_000_000,
        perOrganizationMonthlySendLimit: 1_000_000,
        plan: "agency",
      }),
      buildBillingUsage({
        combinedAllowance: 10_000_000,
        combinedSentCount: 8_420_000,
        combinedSoftBufferLimit: 11_000_000,
        monthlyAllowance: 1_000_000,
        sentCount: 1_000_000,
        softBufferLimit: 1_100_000,
      })
    );

    const nowMs = Date.parse("2026-12-20T00:00:00.000Z");

    expect({
      agencyPerOrgCapKind: agencyPerOrgCap?.kind,
      agencyPerOrgCapScope:
        agencyPerOrgCap?.kind === "usage_100"
          ? agencyPerOrgCap.alert.scope
          : null,
      nonOwnerActive: resolveGlobalBillingNotice(
        buildBillingAccount({
          isBillingAccountOwner: false,
          monthlySendLimit: 1_000_000,
          organizationCount: 1,
          organizationLimit: 1,
          organizationReadOnly: false,
          ownerUserId: null,
          perOrganizationMonthlySendLimit: 1_000_000,
          plan: "agency",
          status: "active",
        })
      ),
      orgReadOnly: resolveGlobalBillingNotice(
        buildBillingAccount({
          isBillingAccountOwner: false,
          monthlySendLimit: 1_000_000,
          organizationCount: 1,
          organizationLimit: 1,
          organizationReadOnly: true,
          ownerUserId: null,
          perOrganizationMonthlySendLimit: 1_000_000,
          plan: "agency",
          status: "active",
        })
      ),
      overOrgLimit: resolveGlobalBillingNotice(
        buildBillingAccount({
          extraOrganizations: 0,
          organizationCount: 7,
          organizationLimit: 5,
          plan: "agency",
          status: "active",
        })
      ),
      pastDueKind: resolveGlobalBillingNotice(
        buildBillingAccount({
          graceEndsAt: DateTime.makeUnsafe("2026-12-24T00:00:00.000Z"),
          status: "past_due",
        }),
        buildBillingUsage({ sentCount: 1_000_000 })
      )?.kind,
      readOnlyKind: resolveGlobalBillingNotice(
        buildBillingAccount({
          deleteAfter: DateTime.makeUnsafe("2027-01-19T00:00:00.000Z"),
          organizationReadOnly: true,
          status: "read_only",
        }),
        buildBillingUsage({ sentCount: 1_000_000 })
      )?.kind,
      trialEndingDay3: resolveGlobalBillingNotice(
        buildBillingAccount({
          hasProviderCustomer: false,
          hasProviderSubscription: false,
          monthlySendLimit: 10_000,
          status: "trialing",
          trialEndsAt: DateTime.makeUnsafe("2026-12-23T00:00:00.000Z"),
        }),
        null,
        nowMs
      ),
      trialEndingDay4: resolveGlobalBillingNotice(
        buildBillingAccount({
          hasProviderCustomer: false,
          hasProviderSubscription: false,
          monthlySendLimit: 10_000,
          status: "trialing",
          trialEndsAt: DateTime.makeUnsafe("2026-12-24T00:00:00.000Z"),
        }),
        null,
        nowMs
      ),
      usage100Kind: resolveGlobalBillingNotice(
        buildBillingAccount(),
        buildBillingUsage({ sentCount: 1_000_000 })
      )?.kind,
    }).toStrictEqual({
      agencyPerOrgCapKind: "usage_100",
      agencyPerOrgCapScope: "organization",
      nonOwnerActive: null,
      orgReadOnly: { kind: "organization_read_only" },
      overOrgLimit: {
        excessCount: 2,
        kind: "over_org_limit",
        limit: 5,
      },
      pastDueKind: "past_due",
      readOnlyKind: "read_only",
      trialEndingDay3: { daysLeft: 3, kind: "trial_ending" },
      trialEndingDay4: null,
      usage100Kind: "usage_100",
    });
  });

  it("shows Extend 7 days beside Choose a plan on expired trial-ended read_only banner for eligible owners and confirms extension", async () => {
    let extended = false;
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            extended
              ? {
                  deleteAfter: null,
                  hasProviderCustomer: false,
                  hasProviderSubscription: false,
                  monthlySendLimit: 10_000,
                  readOnlySince: null,
                  status: "trialing",
                  trialEndsAt: "2026-12-30T00:00:00.000Z",
                  trialExtendedAt: "2026-12-23T12:00:00.000Z",
                }
              : {
                  deleteAfter: "2027-01-21T00:00:00.000Z",
                  hasProviderCustomer: false,
                  hasProviderSubscription: false,
                  monthlySendLimit: 10_000,
                  organizationReadOnly: true,
                  readOnlySince: "2026-12-22T00:00:00.000Z",
                  status: "read_only",
                  trialEndsAt: "2026-12-22T00:00:00.000Z",
                  trialExtendedAt: null,
                }
          )
        )
      ),
      http.post(`${BILLING_URL}/extend-trial`, () => {
        extended = true;

        return HttpResponse.json(
          billingPayload({
            deleteAfter: null,
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            monthlySendLimit: 10_000,
            readOnlySince: null,
            status: "trialing",
            trialEndsAt: "2026-12-30T00:00:00.000Z",
            trialExtendedAt: "2026-12-23T12:00:00.000Z",
          })
        );
      })
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText("Your 14-day free trial has ended")
    ).resolves.toBeDefined();
    expect({
      choosePlanHref: screen
        .getByRole("link", { name: "Choose a plan" })
        .getAttribute("href"),
      deletionDateShown: screen.queryByText("Jan 21, 2027") !== null,
      exportContactsHref: screen
        .getByRole("link", { name: "export contacts" })
        .getAttribute("href"),
    }).toStrictEqual({
      choosePlanHref: "/billing",
      deletionDateShown: true,
      exportContactsHref: "/contacts",
    });

    fireEvent.click(screen.getByRole("button", { name: "Extend 7 days" }));

    await expect(
      screen.findByText("Trial extended by 7 days")
    ).resolves.toBeDefined();
    expect(screen.queryByText("Your 14-day free trial has ended")).toBeNull();
  });

  it("shows a problem toast when extending the trial returns TrialExtensionNotEligible", async () => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            deleteAfter: "2027-01-21T00:00:00.000Z",
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            monthlySendLimit: 10_000,
            organizationReadOnly: true,
            readOnlySince: "2026-12-22T00:00:00.000Z",
            status: "read_only",
            trialEndsAt: "2026-12-22T00:00:00.000Z",
          })
        )
      ),
      http.post(`${BILLING_URL}/extend-trial`, () =>
        HttpResponse.json(
          {
            _tag: "TrialExtensionNotEligible",
            detail:
              "Trial extensions are only available before your first email is sent.",
          },
          { status: 409 }
        )
      )
    );

    renderBannerAt("/campaigns");

    fireEvent.click(
      await screen.findByRole("button", { name: "Extend 7 days" })
    );

    await expect(
      screen.findByText("Couldn’t extend trial")
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "Trial extensions are only available before your first email is sent."
      )
    ).toBeDefined();
  });

  it("shows a calm Day-3 trial_ending banner without Extend 7 days", async () => {
    const threeDaysOut = new Date(
      Date.now() + 3 * 24 * 60 * 60 * 1000
    ).toISOString();

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            monthlySendLimit: 10_000,
            status: "trialing",
            trialEndsAt: threeDaysOut,
          })
        )
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText("Your trial ends in 3 days")
    ).resolves.toBeDefined();
    expect(
      screen.getByText("Choose a plan to keep sending after your trial.")
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Extend 7 days" })).toBeNull();
    expect(
      screen.getByRole("link", { name: "Choose a plan" }).getAttribute("href")
    ).toBe("/billing");
  });

  it("shows Extend 7 days beside Choose a plan on Day-2 expiring-soon banner", async () => {
    const twoDaysOut = new Date(
      Date.now() + 2 * 24 * 60 * 60 * 1000
    ).toISOString();

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            monthlySendLimit: 10_000,
            status: "trialing",
            trialEndsAt: twoDaysOut,
          })
        )
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText("Your trial ends in 2 days")
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Extend 7 days" })).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Choose a plan" }).getAttribute("href")
    ).toBe("/billing");
  });

  it("surfaces an over-limit read-only banner when an active Agency account exceeds its organization limit", async () => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            extraOrganizations: 0,
            monthlySendLimit: 10_000_000,
            organizationCount: 7,
            organizationLimit: 5,
            perOrganizationMonthlySendLimit: 1_000_000,
            plan: "agency",
            status: "active",
          })
        )
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText(
        "2 organizations are over your plan limit and read-only"
      )
    ).resolves.toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "Add extra organizations" })
        .getAttribute("href")
    ).toBe("/billing");
  });

  it("shows a read-only banner without upgrade CTAs to non-owners in an excess Agency organization", async () => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            isBillingAccountOwner: false,
            monthlySendLimit: 1_000_000,
            organizationCount: 1,
            organizationLimit: 1,
            organizationReadOnly: true,
            ownerUserId: null,
            perOrganizationMonthlySendLimit: 1_000_000,
            plan: "agency",
            status: "active",
          })
        )
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText("This organization is read-only")
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "This organization exceeds the billing account’s plan limit. Sending and writes stay paused until the billing account owner updates the plan or removes excess organizations."
      )
    ).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Export contacts" }).getAttribute("href")
    ).toBe("/contacts");
    expect(
      screen.queryByRole("link", { name: /Add extra|Review billing|Choose/u })
    ).toBeNull();
  });

  it("shows primary Add 10M block link on usage_100 for verified Scale owners", async () => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {
              highVolumeVerifiedAt: "2026-12-01T00:00:00.000Z",
              monthlySendLimit: 10_000_000,
              plan: "scale",
              status: "active",
            },
            {
              usage: {
                ...BASE_BILLING_USAGE_JSON,
                alert100SentAt: "2026-12-20T00:00:00.000Z",
                monthlyAllowance: 10_000_000,
                sentCount: 10_000_000,
                softBufferLimit: 11_000_000,
              },
            }
          )
        )
      )
    );

    renderBannerAt("/campaigns");

    const link = await screen.findByRole("link", { name: "Add 10M block" });

    expect(link.getAttribute("href")).toBe("/billing");
    expect(screen.queryByRole("link", { name: "Review billing" })).toBeNull();
  });

  it("surfaces organization_read_only instead of claiming sending continues on past_due excess organizations", async () => {
    const account = buildBillingAccount({
      graceEndsAt: DateTime.makeUnsafe("2026-12-30T00:00:00.000Z"),
      isBillingAccountOwner: false,
      organizationReadOnly: true,
      ownerUserId: null,
      plan: "agency",
      status: "past_due",
    });

    expect(resolveGlobalBillingNotice(account, null)?.kind).toBe(
      "organization_read_only"
    );

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            graceEndsAt: "2026-12-30T00:00:00.000Z",
            isBillingAccountOwner: false,
            organizationReadOnly: true,
            ownerUserId: null,
            plan: "agency",
            status: "past_due",
          })
        )
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText("This organization is read-only")
    ).resolves.toBeDefined();
    expect(screen.queryByText(/Sending continues/u)).toBeNull();
    expect(
      screen.getByRole("link", { name: "Export contacts" }).getAttribute("href")
    ).toBe("/contacts");
    expect(screen.queryByRole("link", { name: "Update payment" })).toBeNull();
  });

  it("keeps Update payment beside Export contacts for owners on past_due excess organizations", async () => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            graceEndsAt: "2026-12-30T00:00:00.000Z",
            isBillingAccountOwner: true,
            organizationReadOnly: true,
            plan: "agency",
            status: "past_due",
          })
        )
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText("This organization is read-only")
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Export contacts" }).getAttribute("href")
    ).toBe("/contacts");
    expect(
      screen.getByRole("link", { name: "Update payment" }).getAttribute("href")
    ).toBe("/billing");
  });

  it("lets owners submit trial-expired feedback and preserves selection on error", async () => {
    const received: unknown[] = [];
    let failNext = true;

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            deleteAfter: "2027-01-20T00:00:00.000Z",
            firstSendAt: null,
            hasProviderSubscription: false,
            readOnlySince: "2026-12-21T00:00:00.000Z",
            status: "read_only",
            trialEndsAt: "2026-12-21T00:00:00.000Z",
            trialExtendedAt: null,
          })
        )
      ),
      http.post(`${BILLING_URL}/feedback`, async ({ request }) => {
        received.push(await request.json());

        if (failNext) {
          failNext = false;

          return HttpResponse.json(
            { _tag: "RateLimited", retryAfterSeconds: 60 },
            { status: 429 }
          );
        }

        return new HttpResponse(null, { status: 204 });
      })
    );

    renderBannerAt("/campaigns");

    const trigger = await screen.findByRole("button", {
      name: "share why you didn’t upgrade",
    });

    fireEvent.click(trigger);

    await expect(
      screen.findByRole("heading", { name: "What held you back?" })
    ).resolves.toBeDefined();

    fireEvent.click(
      screen.getByRole("radio", { name: "Pricing didn’t fit my send volume" })
    );
    fireEvent.change(screen.getByLabelText("Anything specific? (optional)"), {
      target: { value: "Too steep for monthly newsletter" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));

    await expect(
      screen.findByText(/Your selection is still here/u)
    ).resolves.toBeDefined();
    expect(
      screen
        .getByRole("radio", { name: "Pricing didn’t fit my send volume" })
        .getAttribute("aria-checked")
    ).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));

    await expect(
      screen.findByText("Thanks for the feedback")
    ).resolves.toBeDefined();
    expect(received).toStrictEqual([
      {
        context: "trial_expired",
        note: "Too steep for monthly newsletter",
        reasonCode: "pricing",
      },
      {
        context: "trial_expired",
        note: "Too steep for monthly newsletter",
        reasonCode: "pricing",
      },
    ]);
  });

  it("shows trial-expired feedback trigger when ineligible for owners and hides it for non-owners", async () => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            deleteAfter: "2027-01-20T00:00:00.000Z",
            firstSendAt: "2026-12-10T00:00:00.000Z",
            hasProviderSubscription: false,
            readOnlySince: "2026-12-21T00:00:00.000Z",
            status: "read_only",
            trialEndsAt: "2026-12-21T00:00:00.000Z",
            trialExtendedAt: "2026-12-14T00:00:00.000Z",
          })
        )
      )
    );

    renderBannerAt("/campaigns");
    await expect(
      screen.findByRole("button", { name: "share why you didn’t upgrade" })
    ).resolves.toBeDefined();

    cleanup();

    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            deleteAfter: "2027-01-20T00:00:00.000Z",
            firstSendAt: "2026-12-10T00:00:00.000Z",
            hasProviderSubscription: false,
            isBillingAccountOwner: false,
            ownerUserId: null,
            readOnlySince: "2026-12-21T00:00:00.000Z",
            status: "read_only",
            trialEndsAt: "2026-12-21T00:00:00.000Z",
            trialExtendedAt: "2026-12-14T00:00:00.000Z",
          })
        )
      )
    );

    renderBannerAt("/campaigns");
    await expect(
      screen.findByText(/Ask the billing account owner to choose a plan/u)
    ).resolves.toBeDefined();
    expect(
      screen.queryByRole("button", { name: "share why you didn’t upgrade" })
    ).toBeNull();
  });
});
