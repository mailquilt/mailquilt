import { LinkProvider, Toasty } from "@cloudflare/kumo";
import type { Organization } from "@repo/domain";
import { UpdateBillingPlanInput } from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { DateTime, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { AccountContext } from "../layout/session-gates.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { OrganizationBillingTab } from "./organization-billing-tab.tsx";
import {
  ADMIN_ORG,
  BASE_BILLING_ACCOUNT_JSON as baseAccount,
  BILLING_URL,
  billingPayload,
  makeBillingSignal as makeSignal,
  MEMBER_ORG,
  OWNER_ORG,
  TEST_BILLING_USER as TEST_ACCOUNT,
} from "./test-billing.ts";

const decodeUpdateBillingPlanInput = Schema.decodeUnknownSync(
  Schema.toCodecJson(UpdateBillingPlanInput)
);

const AGENCY_BREAKDOWN_10 = (
  [
    ["org_01h455vb4pex5vsknk084sn02r", "Fernhill Coffee", 962_400],
    ["org_01h455vb4pex5vsknk084sn02s", "Harbor & Loom", 918_100],
    ["org_01h455vb4pex5vsknk084sn02t", "Kestrel Press", 894_500],
    ["org_01h455vb4pex5vsknk084sn02v", "Solstice Goods", 871_000],
    ["org_01h455vb4pex5vsknk084sn02w", "Bramble Audio", 846_200],
    ["org_01h455vb4pex5vsknk084sn02x", "Cinder Roasters", 812_000],
    ["org_01h455vb4pex5vsknk084sn02y", "Tidewater Books", 790_500],
    ["org_01h455vb4pex5vsknk084sn02z", "Northwind Bikes", 785_300],
    ["org_01h455vb4pex5vsknk084sn030", "Redwood Ceramic", 780_000],
    ["org_01h455vb4pex5vsknk084sn031", "Oakhaven Tea", 760_000],
  ] as const
).map(([organizationId, organizationName, sentCount]) => ({
  allowance: 1_000_000,
  organizationId,
  organizationName,
  sentCount,
}));

const renderSettingsBilling = ({
  checkoutConfirming = false,
  onCheckoutConfirmed,
  organization = OWNER_ORG,
  queryClient = createTestQueryClient(),
  retry = false,
}: {
  readonly checkoutConfirming?: boolean;
  readonly onCheckoutConfirmed?: () => void;
  readonly organization?: Organization;
  readonly queryClient?: ReturnType<typeof createTestQueryClient>;
  readonly retry?: boolean;
} = {}) => {
  const client = retry ? createTestQueryClient({ retry: true }) : queryClient;
  const root = createRootRoute({ component: Outlet });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/billing"] }),
    routeTree: root.addChildren([
      createRoute({
        component: () => (
          <OrganizationBillingTab
            checkoutConfirming={checkoutConfirming}
            onCheckoutConfirmed={onCheckoutConfirmed}
            organization={organization}
          />
        ),
        getParentRoute: () => root,
        path: "/billing",
      }),
      createRoute({
        component: () => <p>Contacts</p>,
        getParentRoute: () => root,
        path: "/contacts",
      }),
      createRoute({
        component: () => <p>Suppressions</p>,
        getParentRoute: () => root,
        path: "/suppressions",
      }),
      createRoute({
        component: () => <p>Campaigns</p>,
        getParentRoute: () => root,
        path: "/campaigns",
      }),
    ]),
  });

  render(
    <QueryClientProvider client={client}>
      <LinkProvider component={RouterLink}>
        <Toasty>
          <AccountContext value={TEST_ACCOUNT}>
            <RouterProvider router={router} />
          </AccountContext>
        </Toasty>
      </LinkProvider>
    </QueryClientProvider>
  );
};

describe("Organization Billing tab", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows No billing account when the API returns no billing account", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: null,
          billingConfigured: false,
          hosted: false,
          usage: null,
        })
      )
    );

    renderSettingsBilling();

    await expect(
      screen.findByText("No billing account")
    ).resolves.toBeDefined();
  });

  it("shows a focus-preserving Try again state when billing fails to load", async () => {
    let failing = true;
    server.use(
      http.get(BILLING_URL, () => {
        if (failing) {
          return HttpResponse.error();
        }

        return HttpResponse.json({
          billingAccount: baseAccount,
          billingConfigured: true,
          hosted: true,
          usage: null,
        });
      })
    );

    renderSettingsBilling();

    const retryButton = await screen.findByRole("button", {
      name: "Try again",
    });

    expect(
      screen.getByRole("heading", { name: "Billing details didn’t load" })
    ).toBeDefined();

    failing = false;
    retryButton.focus();
    fireEvent.click(retryButton);

    await expect(
      screen.findByRole("region", { name: "Plan" })
    ).resolves.toBeDefined();
    expect(screen.getByText("$49/month")).toBeDefined();
  });

  it("renders the 14-day free trial with Monthly/Annual toggle and starts checkout", async () => {
    const requested = makeSignal<unknown>();

    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...baseAccount,
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            monthlySendLimit: 10_000,
            status: "trialing",
            trialEndsAt: "2026-12-29T00:00:00.000Z",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      ),
      http.post(`${BILLING_URL}/checkout`, async ({ request }) => {
        requested.resolve(await request.json());

        return HttpResponse.json({
          checkoutUrl: "ftp://creem.io/unsafe",
        });
      })
    );

    renderSettingsBilling();

    await expect(screen.findByText("14-day free trial")).resolves.toBeDefined();

    const monthlyPrices = {
      extraOrg: screen.getAllByText(/\+\$15\/month each extra/u)[0]
        ?.textContent,
      extraVolume: screen.getByText(/\+\$150\/month per 10M block/u)
        .textContent,
      pro: screen.getByText("$49/month").textContent,
      starter: screen.getByText("$19/month").textContent,
    };

    fireEvent.click(screen.getByLabelText("Annual (2 months free)"));
    expect({
      annualExtraOrg: screen.getAllByText(/\+\$150\/year each extra/u)[0]
        ?.textContent,
      annualExtraVolume: screen.getByText(/\+\$1,500\/year per 10M block/u)
        .textContent,
      annualScale: screen.getByText("$2,490/year").textContent,
      monthlyPrices,
    }).toMatchObject({
      annualScale: "$2,490/year",
      monthlyPrices: { pro: "$49/month", starter: "$19/month" },
    });

    fireEvent.click(screen.getByText("Scale"));
    fireEvent.click(
      screen.getByRole("button", { name: "Continue to checkout" })
    );

    await expect(requested.promise).resolves.toStrictEqual({
      billingInterval: "annual",
      plan: "scale",
    });
    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Mailquilt received an invalid checkout link from the billing provider."
    );
  });

  it("renders Agency plan cost breakdown and adjusts extra organizations via dialog", async () => {
    const saved = makeSignal<unknown>();

    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...baseAccount,
            extraBurstBlocks: 0,
            extraOrganizations: 5,
            extraVolumeBlocks: 0,
            highVolumeVerifiedAt: null,
            monthlySendLimit: 5_000_000,
            organizationCount: 10,
            organizationLimit: 10,
            perOrganizationMonthlySendLimit: null,
            plan: "agency",
            status: "active",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      ),
      http.put(`${BILLING_URL}/plan`, async ({ request }) => {
        const body = decodeUpdateBillingPlanInput(await request.json());

        saved.resolve(body);

        return HttpResponse.json({
          billingAccount: {
            ...baseAccount,
            billingInterval: body.billingInterval,
            extraBurstBlocks: body.extraBurstBlocks ?? 0,
            extraOrganizations: body.extraOrganizations,
            extraVolumeBlocks: body.extraVolumeBlocks,
            monthlySendLimit: 5_000_000,
            organizationCount: 10,
            organizationLimit: 5 + body.extraOrganizations,
            perOrganizationMonthlySendLimit: null,
            plan: body.plan,
            status: "active",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        });
      })
    );

    renderSettingsBilling();

    const planRegion = await screen.findByRole("region", { name: "Plan" });

    expect(within(planRegion).getByText("$224/month")).toBeDefined();
    expect(planRegion.textContent).toContain(
      "10 of 10 included (5 base + 5 extra)"
    );

    const addOnsRegion = screen.getByRole("region", { name: "Add-ons" });

    expect(
      within(addOnsRegion).getByRole("button", {
        name: "Adjust extra organizations",
      })
    ).toBeDefined();

    fireEvent.click(
      within(addOnsRegion).getByRole("button", {
        name: "Adjust extra organizations",
      })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Extra organizations",
    });

    fireEvent.change(within(dialog).getByLabelText("Extra organizations"), {
      target: { value: "7" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save organizations" })
    );

    await expect(saved.promise).resolves.toStrictEqual({
      billingInterval: "monthly",
      expectedUpdatedAt: DateTime.makeUnsafe(baseAccount.updatedAt),
      extraBurstBlocks: 0,
      extraOrganizations: 7,
      extraVolumeBlocks: 0,
      plan: "agency",
    });
    await expect(
      screen.findByText("Updated extra organizations")
    ).resolves.toBeDefined();
  });

  it("allows switching to annual through the Change plan dialog", async () => {
    const saved = makeSignal<unknown>();

    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: baseAccount,
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      ),
      http.put(`${BILLING_URL}/plan`, async ({ request }) => {
        const body = decodeUpdateBillingPlanInput(await request.json());

        saved.resolve(body);

        return HttpResponse.json({
          billingAccount: {
            ...baseAccount,
            billingInterval: body.billingInterval,
            plan: body.plan,
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        });
      })
    );

    renderSettingsBilling();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Switch to annual (2 months free)",
      })
    );

    const dialog = await screen.findByRole("dialog", { name: "Change plan" });
    const liveRegion = dialog.querySelector('[aria-live="polite"]');

    expect(liveRegion).not.toBeNull();
    expect(liveRegion?.textContent).toBe("");
    expect(within(dialog).getAllByText("$490/year")).toHaveLength(2);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Update plan" })
    );

    await expect(saved.promise).resolves.toStrictEqual({
      billingInterval: "annual",
      expectedUpdatedAt: DateTime.makeUnsafe(baseAccount.updatedAt),
      extraBurstBlocks: 0,
      extraOrganizations: 0,
      extraVolumeBlocks: 0,
      plan: "pro",
    });
    await expect(screen.findByText("Updated your plan")).resolves.toBeDefined();
  });

  it("allows adjusting +10M volume blocks when highVolumeVerifiedAt is set", async () => {
    const saved = makeSignal<unknown>();

    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...baseAccount,
            extraVolumeBlocks: 1,
            highVolumeVerifiedAt: "2026-12-10T00:00:00.000Z",
            monthlySendLimit: 20_000_000,
            plan: "scale",
            status: "active",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      ),
      http.put(`${BILLING_URL}/plan`, async ({ request }) => {
        const body = decodeUpdateBillingPlanInput(await request.json());

        saved.resolve(body);

        return HttpResponse.json({
          billingAccount: {
            ...baseAccount,
            extraVolumeBlocks: body.extraVolumeBlocks,
            highVolumeVerifiedAt: "2026-12-10T00:00:00.000Z",
            monthlySendLimit: 10_000_000 + body.extraVolumeBlocks * 10_000_000,
            plan: "scale",
            status: "active",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        });
      })
    );

    renderSettingsBilling();

    const addOnsRegion = await screen.findByRole("region", { name: "Add-ons" });

    expect(addOnsRegion.textContent).toContain("Verified for high-volume");
    fireEvent.click(
      within(addOnsRegion).getByRole("button", {
        name: "Adjust +10M volume blocks",
      })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Extra send volume (+10M blocks)",
    });

    fireEvent.change(within(dialog).getByLabelText("Extra 10M blocks"), {
      target: { value: "2" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save send volume" })
    );

    await expect(saved.promise).resolves.toStrictEqual({
      billingInterval: "monthly",
      expectedUpdatedAt: DateTime.makeUnsafe(baseAccount.updatedAt),
      extraBurstBlocks: 0,
      extraOrganizations: 0,
      extraVolumeBlocks: 2,
      plan: "scale",
    });
  });

  it("renders past_due alert banner and requests the billing portal on Update payment method", async () => {
    const portalRequested = makeSignal<string>();
    const openSpy = vi.spyOn(window, "open");

    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...baseAccount,
            graceEndsAt: "2026-12-24T00:00:00.000Z",
            status: "past_due",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      ),
      http.post(`${BILLING_URL}/portal`, () => {
        portalRequested.resolve("requested");

        return HttpResponse.json({
          portalUrl: "https://creem.io/portal/cust_pastdue",
        });
      }),
      http.get(
        "https://creem.io/portal/cust_pastdue",
        () => new HttpResponse(null, { status: 200 })
      )
    );

    renderSettingsBilling();

    await expect(screen.findByText(/Payment failed/u)).resolves.toBeDefined();
    expect(screen.getByText("Past due")).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Update payment method" })
    );

    await expect(portalRequested.promise).resolves.toBe("requested");
    await screen.findByRole("button", { name: "Update payment method" });
    expect(openSpy).toHaveBeenCalledWith(
      "https://creem.io/portal/cust_pastdue",
      "_blank",
      "noopener,noreferrer"
    );
  });

  it("renders read_only state with Export your data links and Reactivate plan checkout", async () => {
    const requested = makeSignal<unknown>();

    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...baseAccount,
            deleteAfter: "2027-01-19T00:00:00.000Z",
            hasProviderSubscription: false,
            organizationReadOnly: true,
            readOnlySince: "2026-12-20T00:00:00.000Z",
            status: "read_only",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      ),
      http.post(`${BILLING_URL}/checkout`, async ({ request }) => {
        requested.resolve(await request.json());

        return HttpResponse.json({
          checkoutUrl: "ftp://creem.io/unsafe",
        });
      })
    );

    renderSettingsBilling();

    await expect(
      screen.findByText(
        /Bolt Weekly is read-only, permanent deletion on Jan 19, 2027/u
      )
    ).resolves.toBeDefined();

    const exportRegion = screen.getByRole("region", {
      name: "Export your data",
    });

    expect(
      within(exportRegion)
        .getByRole("link", { name: "Export contacts" })
        .getAttribute("href")
    ).toBe("/contacts");
    expect(
      within(exportRegion)
        .getByRole("link", { name: "View suppressions" })
        .getAttribute("href")
    ).toBe("/suppressions");
    expect(
      within(exportRegion)
        .getByRole("link", { name: "View campaign reports" })
        .getAttribute("href")
    ).toBe("/campaigns");

    const reactivateRegion = screen.getByRole("region", { name: "Reactivate" });

    fireEvent.click(
      within(reactivateRegion).getByRole("button", { name: "Reactivate plan" })
    );

    await expect(requested.promise).resolves.toStrictEqual({
      billingInterval: "monthly",
      extraBurstBlocks: 0,
      extraOrganizations: 0,
      extraVolumeBlocks: 0,
      plan: "pro",
    });
  });

  it("shows an inline error banner on portal failure without clearing loaded billing data", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: baseAccount,
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      ),
      http.post(`${BILLING_URL}/portal`, () =>
        HttpResponse.json(
          { _tag: "BillingProviderUnavailable", detail: "Creem unavailable" },
          { status: 502 }
        )
      )
    );

    renderSettingsBilling();

    const portalButton = await screen.findByRole("button", {
      name: "Open billing portal",
    });

    fireEvent.click(portalButton);

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Mailquilt couldn’t reach the billing provider. Wait a moment, then try again."
    );
    expect(screen.getByText("$49/month")).toBeDefined();
  });

  it("shows Export your data to non-owner admins in read_only mode without Reactivate controls", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...baseAccount,
            deleteAfter: "2027-01-19T00:00:00.000Z",
            organizationReadOnly: true,
            readOnlySince: "2026-12-20T00:00:00.000Z",
            status: "read_only",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      )
    );

    renderSettingsBilling({ organization: ADMIN_ORG });

    await expect(
      screen.findByRole("region", { name: "Export your data" })
    ).resolves.toBeDefined();
    expect(screen.queryByRole("region", { name: "Reactivate" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Reactivate plan" })
    ).toBeNull();
  });

  it("keeps unopened dialogs synced with updated account values after a sibling edit", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            extraOrganizations: 2,
            monthlySendLimit: 10_000_000,
            organizationCount: 6,
            organizationLimit: 7,
            perOrganizationMonthlySendLimit: 1_000_000,
            plan: "agency",
            status: "active",
          })
        )
      ),
      http.put(`${BILLING_URL}/plan`, async ({ request }) => {
        const body = decodeUpdateBillingPlanInput(await request.json());

        return HttpResponse.json(
          billingPayload({
            billingInterval: body.billingInterval,
            extraOrganizations: body.extraOrganizations,
            extraVolumeBlocks: body.extraVolumeBlocks,
            monthlySendLimit: 10_000_000,
            organizationCount: 6,
            organizationLimit: 5 + body.extraOrganizations,
            perOrganizationMonthlySendLimit: 1_000_000,
            plan: body.plan,
            status: "active",
          })
        );
      })
    );

    renderSettingsBilling();

    const addOnsRegion = await screen.findByRole("region", { name: "Add-ons" });

    fireEvent.click(
      within(addOnsRegion).getByRole("button", {
        name: "Adjust extra organizations",
      })
    );

    const orgsDialog = await screen.findByRole("dialog", {
      name: "Extra organizations",
    });

    fireEvent.change(within(orgsDialog).getByLabelText("Extra organizations"), {
      target: { value: "5" },
    });
    fireEvent.click(
      within(orgsDialog).getByRole("button", { name: "Save organizations" })
    );

    await expect(
      screen.findByText("Updated extra organizations")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Change plan" }));

    const planDialog = await screen.findByRole("dialog", {
      name: "Change plan",
    });

    expect(within(planDialog).getByText("$224/month")).toBeDefined();
    expect(planDialog.textContent).toContain("5 extra organizations");
  });

  it("submits zero add-ons and quotes base plan price when reactivating a read-only account with prior add-ons", async () => {
    const requested = makeSignal<unknown>();

    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            deleteAfter: "2027-01-19T00:00:00.000Z",
            extraOrganizations: 2,
            extraVolumeBlocks: 1,
            hasProviderSubscription: false,
            highVolumeVerifiedAt: "2026-12-05T00:00:00.000Z",
            monthlySendLimit: 20_000_000,
            organizationCount: 6,
            organizationLimit: 7,
            organizationReadOnly: true,
            perOrganizationMonthlySendLimit: 1_000_000,
            plan: "agency",
            readOnlySince: "2026-12-20T00:00:00.000Z",
            status: "read_only",
          })
        )
      ),
      http.post(`${BILLING_URL}/checkout`, async ({ request }) => {
        requested.resolve(await request.json());

        return HttpResponse.json({
          checkoutUrl: "ftp://creem.io/unsafe",
        });
      })
    );

    renderSettingsBilling();

    const reactivateRegion = await screen.findByRole("region", {
      name: "Reactivate",
    });

    expect(reactivateRegion.textContent).toContain("Checkout total");
    expect(reactivateRegion.textContent).toContain("$149/month");
    expect(reactivateRegion.textContent).not.toContain("$329/month");
    expect(reactivateRegion.textContent).toMatch(
      /1 organization stays read-only after checkout.*above the 5-organization Agency base limit will remain read-only/u
    );

    fireEvent.click(
      within(reactivateRegion).getByRole("button", { name: "Reactivate plan" })
    );

    await expect(requested.promise).resolves.toStrictEqual({
      billingInterval: "monthly",
      extraBurstBlocks: 0,
      extraOrganizations: 0,
      extraVolumeBlocks: 0,
      plan: "agency",
    });
  });

  it("submits zero add-ons and quotes base plan price in checkout-based Change plan dialog", async () => {
    const requested = makeSignal<unknown>();

    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            betaMonthlyLimit: 2_500_000,
            extraOrganizations: 2,
            extraVolumeBlocks: 1,
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            highVolumeVerifiedAt: "2026-12-05T00:00:00.000Z",
            monthlySendLimit: 2_500_000,
            organizationCount: 6,
            organizationLimit: 7,
            plan: "agency",
            status: "beta",
          })
        )
      ),
      http.post(`${BILLING_URL}/checkout`, async ({ request }) => {
        requested.resolve(await request.json());

        return HttpResponse.json({
          checkoutUrl: "ftp://creem.io/unsafe",
        });
      })
    );

    renderSettingsBilling();

    await expect(screen.findByText("Beta (comped)")).resolves.toBeDefined();

    const hasBetaAllowance =
      screen.queryByText(/Up to 2,500,000 emails\/month/u) !== null;

    fireEvent.click(screen.getByRole("button", { name: "Choose a paid plan" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Choose a paid plan",
    });

    expect({
      hasBetaAllowance,
      hasCheckoutTotal: dialog.textContent?.includes("Checkout total") ?? false,
      hasOldTotal: dialog.textContent?.includes("$329/month") ?? false,
      hasReadOnlyWarning:
        /1 organization stays read-only after checkout.*above the 5-organization Agency base limit will stay read-only/u.test(
          dialog.textContent ?? ""
        ),
      monthlyPriceCount: within(dialog).getAllByText("$149/month").length,
    }).toStrictEqual({
      hasBetaAllowance: true,
      hasCheckoutTotal: true,
      hasOldTotal: false,
      hasReadOnlyWarning: true,
      monthlyPriceCount: 2,
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Continue to checkout" })
    );

    await expect(requested.promise).resolves.toStrictEqual({
      billingInterval: "monthly",
      extraBurstBlocks: 0,
      extraOrganizations: 0,
      extraVolumeBlocks: 0,
      plan: "agency",
    });
  });

  it("renders 100% cap banner, active 10% soft buffer breakdown, and opens Scale upgrade dialog on click", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {},
            {
              usage: {
                alert80SentAt: "2026-12-12T00:00:00.000Z",
                alert100SentAt: "2026-12-18T00:00:00.000Z",
                combinedAllowance: null,
                combinedSentCount: null,
                combinedSoftBufferLimit: null,
                highVolumeVerificationRequestedAt: null,
                monthlyAllowance: 1_000_000,
                organizationBreakdown: null,
                periodEnd: "2027-01-01T00:00:00.000Z",
                periodStart: "2026-12-01T00:00:00.000Z",
                sentCount: 1_038_400,
                softBufferLimit: 1_100_000,
              },
            }
          )
        )
      )
    );

    renderSettingsBilling();

    await expect(
      screen.findByText("Monthly send cap reached, new campaigns are paused")
    ).resolves.toBeDefined();

    const meterRegion = screen.getByRole("region", { name: "Monthly sends" });

    expect({
      ariaValuetext: within(meterRegion)
        .getByRole("progressbar", { name: "Monthly sends" })
        .getAttribute("aria-valuetext"),
      hasBufferRemaining:
        meterRegion.textContent?.includes("61,600 buffer remaining") ?? false,
      hasBufferUsed:
        meterRegion.textContent?.includes(
          "38,400 of 100,000 soft buffer used"
        ) ?? false,
      hasIncludedUsed:
        meterRegion.textContent?.includes(
          "1,000,000 included sends used (100%)"
        ) ?? false,
    }).toMatchObject({
      ariaValuetext: expect.stringContaining(
        "1,000,000 included sends used (100%)"
      ),
      hasBufferRemaining: true,
      hasBufferUsed: true,
      hasIncludedUsed: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "Add +1M burst" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Extra send volume (+1M burst packs)",
    });

    expect(within(dialog).getByLabelText("Extra 1M burst packs")).toBeDefined();
  });

  it("renders Agency 80% warning and paginated Usage by organization with focus handoff", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {
              extraOrganizations: 5,
              extraVolumeBlocks: 0,
              highVolumeVerificationRequestedAt: null,
              highVolumeVerifiedAt: null,
              monthlySendLimit: 10_000_000,
              organizationCount: 10,
              organizationLimit: 10,
              perOrganizationMonthlySendLimit: 1_000_000,
              plan: "agency",
              status: "active",
            },
            {
              usage: {
                alert80SentAt: "2026-12-19T00:00:00.000Z",
                alert100SentAt: null,
                combinedAllowance: 10_000_000,
                combinedSentCount: 8_420_000,
                combinedSoftBufferLimit: 11_000_000,
                highVolumeVerificationRequestedAt: null,
                monthlyAllowance: 1_000_000,
                organizationBreakdown: AGENCY_BREAKDOWN_10,
                periodEnd: "2027-01-01T00:00:00.000Z",
                periodStart: "2026-12-01T00:00:00.000Z",
                sentCount: 962_400,
                softBufferLimit: 1_100_000,
              },
            }
          )
        )
      )
    );

    renderSettingsBilling();

    await expect(
      screen.findByText("84% of your monthly send allowance used")
    ).resolves.toBeDefined();

    const breakdownRegion = screen.getByRole("region", {
      name: "Usage by organization",
    });

    const nextButton = within(breakdownRegion).getByRole("button", {
      name: "Next organizations page",
    });

    const prevButton = within(breakdownRegion).getByRole("button", {
      name: "Previous organizations page",
    });

    nextButton.focus();
    fireEvent.click(nextButton);
    expect(within(breakdownRegion).getByText("Cinder Roasters")).toBeDefined();
    expect(document.activeElement).toBe(prevButton);

    fireEvent.click(prevButton);
    expect(within(breakdownRegion).getByText("Fernhill Coffee")).toBeDefined();
    expect(document.activeElement).toBe(nextButton);
  });

  it("submits >10M high-volume verification request and swaps CTA to requested badge", async () => {
    let requestedAt: string | null = null;
    const requestedSignal = makeSignal<string>();

    const agencyPayload = () =>
      billingPayload(
        {
          extraOrganizations: 5,
          extraVolumeBlocks: 0,
          highVolumeVerificationRequestedAt: requestedAt,
          highVolumeVerifiedAt: null,
          monthlySendLimit: 10_000_000,
          organizationCount: 10,
          organizationLimit: 10,
          perOrganizationMonthlySendLimit: 1_000_000,
          plan: "agency",
          status: "active",
        },
        {
          usage: {
            alert80SentAt: "2026-12-19T00:00:00.000Z",
            alert100SentAt: null,
            combinedAllowance: 10_000_000,
            combinedSentCount: 8_420_000,
            combinedSoftBufferLimit: 11_000_000,
            highVolumeVerificationRequestedAt: requestedAt,
            monthlyAllowance: 1_000_000,
            organizationBreakdown: AGENCY_BREAKDOWN_10,
            periodEnd: "2027-01-01T00:00:00.000Z",
            periodStart: "2026-12-01T00:00:00.000Z",
            sentCount: 962_400,
            softBufferLimit: 1_100_000,
          },
        }
      );

    server.use(
      http.get(BILLING_URL, () => HttpResponse.json(agencyPayload())),
      http.post(`${BILLING_URL}/high-volume-verification-request`, () => {
        requestedAt = "2026-12-20T09:00:00.000Z";
        requestedSignal.resolve(requestedAt);

        return HttpResponse.json(agencyPayload());
      })
    );

    renderSettingsBilling();

    const addOnsRegion = await screen.findByRole("region", { name: "Add-ons" });

    const requestButton = within(addOnsRegion).getByRole("button", {
      name: "Request verification",
    });

    requestButton.focus();
    fireEvent.click(requestButton);

    await expect(requestedSignal.promise).resolves.toBe(
      "2026-12-20T09:00:00.000Z"
    );
    await expect(
      screen.findByText(
        /Pending review for capacity past 10M emails\/month\. Mailquilt emails the billing account owner when verification is reviewed\./u
      )
    ).resolves.toBeDefined();
    expect(addOnsRegion.textContent).toMatch(
      /Verification requested on .+, pending review\. Mailquilt emails the billing account owner when verification is reviewed\./u
    );
    expect({
      activeElementIsBody: document.activeElement === document.body,
      hasBadge:
        within(addOnsRegion).queryByText("Verification requested") !== null,
      hasRequestButton:
        within(addOnsRegion).queryByRole("button", {
          name: "Request verification",
        }) !== null,
    }).toStrictEqual({
      activeElementIsBody: false,
      hasBadge: true,
      hasRequestButton: false,
    });
  });

  it("does not steer Agency owners to buy +10M blocks when a single organization hits its 1M cap", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {
              extraOrganizations: 5,
              extraVolumeBlocks: 0,
              highVolumeVerifiedAt: "2026-12-05T00:00:00.000Z",
              monthlySendLimit: 10_000_000,
              organizationCount: 10,
              organizationLimit: 10,
              perOrganizationMonthlySendLimit: 1_000_000,
              plan: "agency",
              status: "active",
            },
            {
              usage: {
                alert80SentAt: "2026-12-10T00:00:00.000Z",
                alert100SentAt: "2026-12-18T00:00:00.000Z",
                combinedAllowance: 10_000_000,
                combinedSentCount: 4_500_000,
                combinedSoftBufferLimit: 11_000_000,
                highVolumeVerificationRequestedAt: null,
                monthlyAllowance: 1_000_000,
                organizationBreakdown: AGENCY_BREAKDOWN_10,
                periodEnd: "2027-01-01T00:00:00.000Z",
                periodStart: "2026-12-01T00:00:00.000Z",
                sentCount: 1_100_000,
                softBufferLimit: 1_100_000,
              },
            }
          )
        )
      )
    );

    renderSettingsBilling();

    await expect(
      screen.findByText(
        "Bolt Weekly monthly send cap reached, new campaigns are paused"
      )
    ).resolves.toBeDefined();
    expect(screen.queryByRole("button", { name: "Add 10M block" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Request >10M verification" })
    ).toBeNull();
    expect(
      screen.getByText(
        /Sending for this organization resumes in the next billing period\./u
      )
    ).toBeDefined();

    const section = screen.getByRole("region", { name: "Monthly sends" });

    expect(section.textContent).toContain("per-organization cap");
  });

  it("names Your billing account when an Agency combined pool hits 100% with active soft buffer", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {
              extraBurstBlocks: 5,
              extraOrganizations: 5,
              extraVolumeBlocks: 0,
              highVolumeVerifiedAt: "2026-12-05T00:00:00.000Z",
              monthlySendLimit: 10_000_000,
              organizationCount: 10,
              organizationLimit: 10,
              perOrganizationMonthlySendLimit: null,
              plan: "agency",
              status: "active",
            },
            {
              usage: {
                alert80SentAt: "2026-12-10T00:00:00.000Z",
                alert100SentAt: "2026-12-18T00:00:00.000Z",
                combinedAllowance: 10_000_000,
                combinedSentCount: 10_250_000,
                combinedSoftBufferLimit: 11_000_000,
                highVolumeVerificationRequestedAt: null,
                monthlyAllowance: 10_000_000,
                organizationBreakdown: AGENCY_BREAKDOWN_10,
                periodEnd: "2027-01-01T00:00:00.000Z",
                periodStart: "2026-12-01T00:00:00.000Z",
                sentCount: 962_400,
                softBufferLimit: 11_000_000,
              },
            }
          )
        )
      )
    );

    renderSettingsBilling();

    await expect(
      screen.findByText(
        /Your billing account reached 10,000,000 of 10,000,000 included sends\./u
      )
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Add 10M block" })).toBeDefined();
  });

  it("never promises a reset or next period when a trialing account reaches 100% cap", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {
              hasProviderCustomer: false,
              hasProviderSubscription: false,
              monthlySendLimit: 10_000,
              status: "trialing",
              trialEndsAt: "2026-12-29T00:00:00.000Z",
            },
            {
              usage: {
                alert80SentAt: "2026-12-18T00:00:00.000Z",
                alert100SentAt: "2026-12-19T00:00:00.000Z",
                combinedAllowance: null,
                combinedSentCount: null,
                combinedSoftBufferLimit: null,
                highVolumeVerificationRequestedAt: null,
                monthlyAllowance: 10_000,
                organizationBreakdown: null,
                periodEnd: "2026-12-29T00:00:00.000Z",
                periodStart: "2026-12-15T00:00:00.000Z",
                sentCount: 11_000,
                softBufferLimit: 11_000,
              },
            }
          )
        )
      )
    );

    renderSettingsBilling();

    await expect(
      screen.findByText("Trial send limit reached, new campaigns are paused")
    ).resolves.toBeDefined();

    const meterRegion = screen.getByRole("region", { name: "Monthly sends" });

    expect(meterRegion.textContent).toContain(
      "paused until you choose a paid plan"
    );
    expect(meterRegion.textContent).not.toContain("next period");
    expect(
      meterRegion.querySelector<HTMLElement>(".mq-usage-meter-buffer-fill")
        ?.dataset.exhausted
    ).toBe("true");
  });

  it("renders read-only Monthly sends for non-owner members without owner CTAs", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {},
            {
              usage: {
                alert80SentAt: "2026-12-19T00:00:00.000Z",
                alert100SentAt: null,
                combinedAllowance: null,
                combinedSentCount: null,
                combinedSoftBufferLimit: null,
                highVolumeVerificationRequestedAt: null,
                monthlyAllowance: 1_000_000,
                organizationBreakdown: null,
                periodEnd: "2027-01-01T00:00:00.000Z",
                periodStart: "2026-12-01T00:00:00.000Z",
                sentCount: 850_000,
                softBufferLimit: 1_100_000,
              },
            }
          )
        )
      )
    );

    renderSettingsBilling({ organization: MEMBER_ORG });

    const meterRegion = await screen.findByRole("region", {
      name: "Monthly sends",
    });

    expect({
      changePlan: screen.queryByRole("button", { name: "Change plan" }),
      meterContainsSent:
        meterRegion.textContent?.includes("850,000 of 1,000,000 sent (85%)") ??
        false,
      ownerOnlyNotice:
        screen.queryByText(
          "Only an organization owner can change the plan or open billing."
        ) !== null,
      paymentRegion: screen.queryByRole("region", {
        name: "Payment & invoices",
      }),
      requestVerification: screen.queryByRole("button", {
        name: "Request verification",
      }),
      upgradeScale: screen.queryByRole("button", { name: "Upgrade to Scale" }),
    }).toStrictEqual({
      changePlan: null,
      meterContainsSent: true,
      ownerOnlyNotice: true,
      paymentRegion: null,
      requestVerification: null,
      upgradeScale: null,
    });
  });

  it("previews removed add-ons and warns when usage exhausts the target plan’s soft buffer when switching to Pro", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {
              extraOrganizations: 2,
              extraVolumeBlocks: 1,
              highVolumeVerifiedAt: "2026-12-05T00:00:00.000Z",
              monthlySendLimit: 20_000_000,
              organizationCount: 1,
              organizationLimit: 7,
              perOrganizationMonthlySendLimit: 1_000_000,
              plan: "agency",
              status: "active",
            },
            {
              usage: {
                alert80SentAt: null,
                alert100SentAt: null,
                combinedAllowance: 20_000_000,
                combinedSentCount: 2_500_000,
                combinedSoftBufferLimit: 22_000_000,
                highVolumeVerificationRequestedAt: null,
                monthlyAllowance: 1_000_000,
                organizationBreakdown: null,
                periodEnd: "2027-01-01T00:00:00.000Z",
                periodStart: "2026-12-01T00:00:00.000Z",
                sentCount: 950_000,
                softBufferLimit: 1_100_000,
              },
            }
          )
        )
      )
    );

    renderSettingsBilling();

    fireEvent.click(await screen.findByRole("button", { name: "Change plan" }));

    const dialog = await screen.findByRole("dialog", { name: "Change plan" });

    fireEvent.click(within(dialog).getByText("Starter"));

    const liveRegion = dialog.querySelector('[aria-live="polite"]');

    expect(liveRegion?.textContent).toContain(
      "Switching to Starter removes 2 extra organizations and 1 extra +10M volume block"
    );
    expect(liveRegion?.textContent).toContain(
      "Current usage has reached the target plan’s soft buffer"
    );
    expect(liveRegion?.textContent).toMatch(
      /2,500,000.*110,000.*double opt-in confirmations.*blocked until the next billing period/u
    );
  });

  it("explains why billing actions are disabled when billing is not configured on active accounts", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({ status: "active" }, { billingConfigured: false })
        )
      )
    );

    renderSettingsBilling();

    await expect(
      screen.findByText(
        /Billing provider isn’t configured on this install yet\. Plan changes, add-on updates, and the billing portal are disabled/u
      )
    ).resolves.toBeDefined();
    expect(
      screen
        .getByRole("button", { name: "Change plan" })
        .hasAttribute("disabled")
    ).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Switch to annual (2 months free)" })
        .hasAttribute("disabled")
    ).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Open billing portal" })
        .hasAttribute("disabled")
    ).toBeTruthy();
    expect(
      screen.getByText(
        /The billing portal is disabled until an administrator configures the billing provider on this install\./u
      )
    ).toBeDefined();
  });

  it("explains why paid plans are unavailable when billing is not configured on beta accounts", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {
              betaMonthlyLimit: 2_500_000,
              hasProviderCustomer: false,
              hasProviderSubscription: false,
              monthlySendLimit: 2_500_000,
              status: "beta",
            },
            { billingConfigured: false }
          )
        )
      )
    );

    renderSettingsBilling();

    await expect(
      screen.findByText(
        "Billing provider isn’t configured on this install yet. Paid plans are unavailable until an administrator configures billing."
      )
    ).resolves.toBeDefined();
    expect(screen.queryByText(/billing portal/iu)).toBeNull();
  });

  it("mentions the billing portal when billing is not configured on beta accounts with a provider customer", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {
              betaMonthlyLimit: 2_500_000,
              hasProviderCustomer: true,
              hasProviderSubscription: false,
              monthlySendLimit: 2_500_000,
              status: "beta",
            },
            { billingConfigured: false }
          )
        )
      )
    );

    renderSettingsBilling();

    await expect(
      screen.findByText(
        "Billing provider isn’t configured on this install yet. Paid plans and the billing portal are unavailable until an administrator configures billing."
      )
    ).resolves.toBeDefined();
  });

  it("shows steppers, live soft-buffer warning, and keeps focus inside the dialog at stepper bounds", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {
              extraOrganizations: 0,
              extraVolumeBlocks: 1,
              highVolumeVerifiedAt: "2026-12-01T00:00:00.000Z",
              monthlySendLimit: 20_000_000,
              organizationCount: 1,
              organizationLimit: 1,
              perOrganizationMonthlySendLimit: null,
              plan: "scale",
              status: "active",
            },
            {
              usage: {
                alert80SentAt: null,
                alert100SentAt: null,
                combinedAllowance: null,
                combinedSentCount: null,
                combinedSoftBufferLimit: null,
                highVolumeVerificationRequestedAt: null,
                monthlyAllowance: 20_000_000,
                organizationBreakdown: null,
                periodEnd: "2027-01-01T00:00:00.000Z",
                periodStart: "2026-12-01T00:00:00.000Z",
                sentCount: 10_500_000,
                softBufferLimit: 22_000_000,
              },
            }
          )
        )
      )
    );

    renderSettingsBilling();

    fireEvent.click(
      await screen.findByRole("button", { name: "Adjust +10M volume blocks" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Extra send volume (+10M blocks)",
    });

    const decreaseButton = within(dialog).getByRole("button", {
      name: "Decrease extra 10M blocks",
    });

    const blocksInput = within(dialog).getByLabelText("Extra 10M blocks");

    decreaseButton.focus();
    fireEvent.click(decreaseButton);

    expect({
      decreaseDisabled: decreaseButton.hasAttribute("disabled"),
      focusedInput: document.activeElement === blocksInput,
    }).toStrictEqual({ decreaseDisabled: true, focusedInput: true });

    const softBufferWarning = within(dialog).getByText(
      /You’ve already sent 10,500,000 emails.*transactional emails and active automations continue through the 10% soft buffer up to 11,000,000 emails/u
    );

    expect(softBufferWarning.closest('[aria-live="polite"]')).not.toBeNull();

    fireEvent.change(blocksInput, { target: { value: "99" } });

    const increaseButton = within(dialog).getByRole("button", {
      name: "Increase extra 10M blocks",
    });

    increaseButton.focus();
    fireEvent.click(increaseButton);

    expect({
      focusedInput: document.activeElement === blocksInput,
      increaseDisabled: increaseButton.hasAttribute("disabled"),
    }).toStrictEqual({ focusedInput: true, increaseDisabled: true });
  });

  it("warns via aria-live=polite that all sends block when lowering extra volume blocks below the 110% soft buffer", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {
              extraOrganizations: 0,
              extraVolumeBlocks: 1,
              highVolumeVerifiedAt: "2026-12-01T00:00:00.000Z",
              monthlySendLimit: 20_000_000,
              organizationCount: 1,
              organizationLimit: 1,
              perOrganizationMonthlySendLimit: null,
              plan: "scale",
              status: "active",
            },
            {
              usage: {
                alert80SentAt: null,
                alert100SentAt: null,
                combinedAllowance: null,
                combinedSentCount: null,
                combinedSoftBufferLimit: null,
                highVolumeVerificationRequestedAt: null,
                monthlyAllowance: 20_000_000,
                organizationBreakdown: null,
                periodEnd: "2027-01-01T00:00:00.000Z",
                periodStart: "2026-12-01T00:00:00.000Z",
                sentCount: 11_500_000,
                softBufferLimit: 22_000_000,
              },
            }
          )
        )
      )
    );

    renderSettingsBilling();

    fireEvent.click(
      await screen.findByRole("button", { name: "Adjust +10M volume blocks" })
    );

    const hardStopDialog = await screen.findByRole("dialog", {
      name: "Extra send volume (+10M blocks)",
    });

    fireEvent.click(
      within(hardStopDialog).getByRole("button", {
        name: "Decrease extra 10M blocks",
      })
    );

    const hardStopWarning = within(hardStopDialog).getByText(
      /You’ve already sent 11,500,000 emails.*11,000,000 soft buffer.*New or scheduled campaigns, transactional emails, active automations, and double opt-in confirmations will be blocked/u
    );

    expect(hardStopWarning.closest('[aria-live="polite"]')).not.toBeNull();
  });

  it("announces the Extra organizations under-minimum warning via aria-live=polite", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            extraOrganizations: 2,
            extraVolumeBlocks: 0,
            monthlySendLimit: 1_000_000,
            organizationCount: 6,
            organizationLimit: 7,
            perOrganizationMonthlySendLimit: 200_000,
            plan: "agency",
            status: "active",
          })
        )
      )
    );

    renderSettingsBilling();

    fireEvent.click(
      await screen.findByRole("button", { name: "Adjust extra organizations" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Extra organizations",
    });

    fireEvent.change(within(dialog).getByLabelText("Extra organizations"), {
      target: { value: "0" },
    });

    const warning = within(dialog).getByText(
      /You currently have 6 organizations, which exceeds the 5-organization limit/u
    );

    expect(warning.closest('[aria-live="polite"]')).not.toBeNull();
  });
});

describe("checkout confirmation polling", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("polls every 2s, settles when billing updates, invalidates sibling org caches, and shows toast", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let requests = 0;

    const queryClient = createTestQueryClient();

    const siblingKey = [
      "organizations",
      "org_sibling_test",
      "billing",
    ] as const;

    queryClient.setQueryData(siblingKey, billingPayload({ plan: "pro" }));
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const confirmed = makeSignal<undefined>();
    let confirmedCount = 0;

    const onCheckoutConfirmed = () => {
      confirmedCount += 1;
      confirmed.resolve(undefined);
    };

    server.use(
      http.get(BILLING_URL, () => {
        requests += 1;

        if (requests === 1) {
          return HttpResponse.json(
            billingPayload({
              plan: "pro",
              status: "trialing",
              trialEndsAt: "2026-12-29T00:00:00.000Z",
            })
          );
        }

        return HttpResponse.json(
          billingPayload({
            plan: "scale",
            status: "active",
            updatedAt: "2026-12-22T05:35:00.000Z",
          })
        );
      })
    );

    renderSettingsBilling({
      checkoutConfirming: true,
      onCheckoutConfirmed,
      queryClient,
    });

    await expect(
      screen.findByRole("region", { name: "Plan" })
    ).resolves.toBeDefined();

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    await confirmed.promise;
    expect(confirmedCount).toBe(1);
    expect(requests).toBe(2);
    expect(invalidateSpy).toHaveBeenCalledOnce();
    await expect(screen.findByText("Plan updated")).resolves.toBeDefined();
  });

  it("stops polling after 60s and shows a manual Refresh billing action", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let requests = 0;
    const onCheckoutConfirmed = vi.fn<() => void>();

    server.use(
      http.get(BILLING_URL, () => {
        requests += 1;

        return HttpResponse.json(
          billingPayload({
            plan: "pro",
            status: "trialing",
            trialEndsAt: "2026-12-29T00:00:00.000Z",
          })
        );
      })
    );

    renderSettingsBilling({
      checkoutConfirming: true,
      onCheckoutConfirmed,
    });

    await expect(
      screen.findByText("Confirming your checkout with Creem…")
    ).resolves.toBeDefined();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    const requestsAtTimeout = requests;

    await expect(
      screen.findByText("Still confirming your checkout")
    ).resolves.toBeDefined();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(requests).toBe(requestsAtTimeout);

    fireEvent.click(screen.getByRole("button", { name: "Refresh billing" }));

    await vi.waitFor(() => {
      expect(requests).toBe(requestsAtTimeout + 1);
    });
    expect(onCheckoutConfirmed).not.toHaveBeenCalled();
  });

  it("settles immediately when the first billing response after redirect is already active", async () => {
    let requests = 0;
    const confirmed = makeSignal<undefined>();
    let confirmedCount = 0;

    const onCheckoutConfirmed = () => {
      confirmedCount += 1;
      confirmed.resolve(undefined);
    };

    server.use(
      http.get(BILLING_URL, () => {
        requests += 1;

        return HttpResponse.json(
          billingPayload({
            hasProviderSubscription: true,
            plan: "pro",
            status: "active",
          })
        );
      })
    );

    renderSettingsBilling({
      checkoutConfirming: true,
      onCheckoutConfirmed,
    });

    await confirmed.promise;
    expect(confirmedCount).toBe(1);
    expect(requests).toBe(1);
    await expect(screen.findByText("Plan updated")).resolves.toBeDefined();
  });
});

describe("trial extension CTA", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows Need more time strip on trialing billing page for eligible 0-send owner, updates to extended once, and keeps trial end date consistent with Monthly sends", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {
              firstSendAt: null,
              hasProviderCustomer: false,
              hasProviderSubscription: false,
              monthlySendLimit: 10_000,
              status: "trialing",
              trialEndsAt: "2026-12-24T12:00:00.000Z",
              trialExtendedAt: null,
            },
            {
              usage: {
                alert80SentAt: null,
                alert100SentAt: null,
                combinedAllowance: null,
                combinedSentCount: null,
                combinedSoftBufferLimit: null,
                highVolumeVerificationRequestedAt: null,
                monthlyAllowance: 10_000,
                organizationBreakdown: null,
                periodEnd: "2026-12-23T12:00:00.000Z",
                periodStart: "2026-12-10T12:00:00.000Z",
                sentCount: 0,
                softBufferLimit: 11_000,
              },
            }
          )
        )
      ),
      http.post(`${BILLING_URL}/extend-trial`, () =>
        HttpResponse.json(
          billingPayload(
            {
              firstSendAt: null,
              hasProviderCustomer: false,
              hasProviderSubscription: false,
              monthlySendLimit: 10_000,
              status: "trialing",
              trialEndsAt: "2026-12-31T12:00:00.000Z",
              trialExtendedAt: "2026-12-23T12:00:00.000Z",
            },
            {
              usage: {
                alert80SentAt: null,
                alert100SentAt: null,
                combinedAllowance: null,
                combinedSentCount: null,
                combinedSoftBufferLimit: null,
                highVolumeVerificationRequestedAt: null,
                monthlyAllowance: 10_000,
                organizationBreakdown: null,
                periodEnd: "2026-12-30T12:00:00.000Z",
                periodStart: "2026-12-10T12:00:00.000Z",
                sentCount: 0,
                softBufferLimit: 11_000,
              },
            }
          )
        )
      )
    );

    renderSettingsBilling();

    await expect(screen.findByText("Need more time?")).resolves.toBeDefined();
    expect(screen.getByText(/Dec 10 – Dec 24, 2026/u)).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Extend 7 days" }));

    await expect(
      screen.findByText("Trial extended by 7 days")
    ).resolves.toBeDefined();
    expect({
      extendedOnceShown: screen.queryByText(/extended once/u) !== null,
      monthlySendsRangeShown:
        screen.queryByText(/Dec 10 – Dec 31, 2026/u) !== null,
      stripHidden: screen.queryByText("Need more time?") === null,
    }).toStrictEqual({
      extendedOnceShown: true,
      monthlySendsRangeShown: true,
      stripHidden: true,
    });
  });

  it("shows inline error banner on TrialExtensionNotEligible", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            firstSendAt: null,
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            monthlySendLimit: 10_000,
            status: "trialing",
            trialEndsAt: "2026-12-24T12:00:00.000Z",
            trialExtendedAt: null,
          })
        )
      ),
      http.post(`${BILLING_URL}/extend-trial`, () =>
        HttpResponse.json(
          {
            _tag: "TrialExtensionNotEligible",
            detail:
              "This trial has already been extended once. Choose a plan in Billing to continue sending.",
          },
          { status: 409 }
        )
      )
    );

    renderSettingsBilling();

    fireEvent.click(
      await screen.findByRole("button", { name: "Extend 7 days" })
    );

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "This trial has already been extended once. Choose a plan in Billing to continue sending."
    );
  });

  it("shows Extend 7 days on trial-ended read_only billing page for eligible 0-send owner", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            deleteAfter: "2027-01-21T00:00:00.000Z",
            firstSendAt: null,
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            monthlySendLimit: 10_000,
            organizationReadOnly: true,
            readOnlySince: "2026-12-22T00:00:00.000Z",
            status: "read_only",
            trialEndsAt: "2026-12-22T00:00:00.000Z",
            trialExtendedAt: null,
          })
        )
      )
    );

    renderSettingsBilling();

    await expect(
      screen.findByText("14-day free trial (ended)")
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Extend 7 days" })).toBeDefined();
  });

  it("preselects Pro for 2-org trials while disabling Starter and focuses an enabled radio when jumping to Choose a plan", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {
              firstSendAt: null,
              hasProviderCustomer: false,
              hasProviderSubscription: false,
              monthlySendLimit: 10_000,
              organizationCount: 2,
              organizationLimit: 2,
              plan: "starter",
              status: "trialing",
              trialEndsAt: "2026-12-24T12:00:00.000Z",
            },
            {
              usage: {
                alert80SentAt: null,
                alert100SentAt: null,
                combinedAllowance: null,
                combinedSentCount: null,
                combinedSoftBufferLimit: null,
                highVolumeVerificationRequestedAt: null,
                monthlyAllowance: 10_000,
                organizationBreakdown: null,
                periodEnd: "2026-12-24T12:00:00.000Z",
                periodStart: "2026-12-10T12:00:00.000Z",
                sentCount: 8500,
                softBufferLimit: 11_000,
              },
            }
          )
        )
      )
    );

    renderSettingsBilling();

    const proRadio = await screen.findByRole("radio", {
      name: /Pro/u,
    });

    const starterRadio = screen.getByRole("radio", {
      name: /Starter/u,
    });

    expect(proRadio.getAttribute("aria-checked")).toBe("true");
    expect(starterRadio.getAttribute("aria-disabled")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Choose a plan" }));
    expect(document.activeElement).not.toBe(starterRadio);
    expect(document.activeElement?.hasAttribute("disabled")).toBeFalsy();
    expect(document.activeElement?.getAttribute("aria-disabled")).toBeNull();
  });

  it("hides owner billing CTAs for an organization owner who does not own the shared billing account", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            isBillingAccountOwner: false,
            ownerUserId: null,
            status: "trialing",
            trialEndsAt: "2026-12-24T12:00:00.000Z",
          })
        )
      )
    );

    renderSettingsBilling({ organization: OWNER_ORG });

    await expect(
      screen.findByText(
        "Only the billing account owner can change the plan or open billing."
      )
    ).resolves.toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Continue to checkout" })
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Extend 7 days" })).toBeNull();
  });

  it("surfaces verification errors beside the top billing banner when requested from the banner", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload(
            {
              highVolumeVerificationRequestedAt: null,
              highVolumeVerifiedAt: null,
              monthlySendLimit: 10_000_000,
              plan: "scale",
              status: "active",
            },
            {
              usage: {
                alert80SentAt: "2026-12-20T00:00:00.000Z",
                alert100SentAt: null,
                combinedAllowance: null,
                combinedSentCount: null,
                combinedSoftBufferLimit: null,
                highVolumeVerificationRequestedAt: null,
                monthlyAllowance: 10_000_000,
                organizationBreakdown: null,
                periodEnd: "2027-01-01T00:00:00.000Z",
                periodStart: "2026-12-01T00:00:00.000Z",
                sentCount: 8_500_000,
                softBufferLimit: 11_000_000,
              },
            }
          )
        )
      ),
      http.post(`${BILLING_URL}/high-volume-verification-request`, () =>
        HttpResponse.json({ _tag: "ServerError" }, { status: 500 })
      )
    );

    renderSettingsBilling();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Request >10M verification",
      })
    );

    const alerts = await screen.findAllByRole("alert");

    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.textContent).toContain(
      "Mailquilt couldn’t send your verification request."
    );
  });

  it("mounts AdjustExtraOrganizationsDialog and AdjustVolumeBlocksDialog closed without spinning reset loops", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            extraOrganizations: 1,
            extraVolumeBlocks: 1,
            highVolumeVerifiedAt: "2026-12-10T00:00:00.000Z",
            organizationCount: 2,
            organizationLimit: 6,
            plan: "agency",
            status: "active",
          })
        )
      )
    );

    renderSettingsBilling();

    await expect(
      screen.findByRole("region", { name: "Add-ons" })
    ).resolves.toBeDefined();

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("syncs unopened AdjustExtraOrganizationsDialog and AdjustVolumeBlocksDialog when account values update before first open", async () => {
    let extraOrganizations = 1;
    let extraVolumeBlocks = 1;
    const queryClient = createTestQueryClient();

    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            extraOrganizations,
            extraVolumeBlocks,
            highVolumeVerifiedAt: "2026-12-10T00:00:00.000Z",
            monthlySendLimit: 10_000_000 + extraVolumeBlocks * 10_000_000,
            organizationCount: 2,
            organizationLimit: 5 + extraOrganizations,
            perOrganizationMonthlySendLimit: 1_000_000,
            plan: "agency",
            status: "active",
          })
        )
      )
    );

    renderSettingsBilling({ queryClient });

    const addOnsRegion = await screen.findByRole("region", { name: "Add-ons" });

    extraOrganizations = 4;
    extraVolumeBlocks = 3;

    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: ["organizations", OWNER_ORG.id, "billing"],
      });
    });

    await vi.waitFor(() => {
      expect(addOnsRegion.textContent).toContain("4 active");
    });

    const adjustOrgsButton = within(addOnsRegion).getByRole("button", {
      name: "Adjust extra organizations",
    });

    const adjustVolumeButton = within(addOnsRegion).getByRole("button", {
      name: "Adjust +10M volume blocks",
    });

    fireEvent.click(adjustOrgsButton);

    const orgsDialog = await screen.findByRole("dialog", {
      name: "Extra organizations",
    });

    expect(
      within(orgsDialog).getByLabelText<HTMLInputElement>("Extra organizations")
        .value
    ).toBe("4");

    fireEvent.click(within(orgsDialog).getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    fireEvent.click(adjustVolumeButton);

    const volumeDialog = await screen.findByRole("dialog", {
      name: "Extra send volume (+10M blocks)",
    });

    expect(
      within(volumeDialog).getByLabelText<HTMLInputElement>("Extra 10M blocks")
        .value
    ).toBe("3");
  });

  it("renders only one portal error alert at the clicked control when past due", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            graceEndsAt: "2026-12-24T00:00:00.000Z",
            status: "past_due",
          })
        )
      ),
      http.post(`${BILLING_URL}/portal`, () =>
        HttpResponse.json(
          { _tag: "BillingProviderUnavailable", detail: "Creem unavailable" },
          { status: 502 }
        )
      )
    );

    renderSettingsBilling();

    fireEvent.click(
      await screen.findByRole("button", { name: "Update payment method" })
    );

    const bannerAlerts = await screen.findAllByRole("alert");

    expect(bannerAlerts).toHaveLength(1);

    const paymentSection = screen.getByRole("region", {
      name: "Payment & invoices",
    });

    expect(within(paymentSection).queryByRole("alert")).toBeNull();

    fireEvent.click(
      within(paymentSection).getByRole("button", {
        name: "Open billing portal",
      })
    );

    await expect(
      within(paymentSection).findByRole("alert")
    ).resolves.toBeDefined();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("hides account-wide Add-ons, Organizations row, and redundant per-org allowance suffix for non-owners on a redacted Agency plan", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            isBillingAccountOwner: false,
            monthlySendLimit: 1_000_000,
            organizationCount: 1,
            organizationLimit: 1,
            ownerUserId: null,
            perOrganizationMonthlySendLimit: 1_000_000,
            plan: "agency",
            status: "active",
          })
        )
      )
    );

    renderSettingsBilling({ organization: MEMBER_ORG });

    const planRegion = await screen.findByRole("region", { name: "Plan" });

    expect(planRegion.textContent).toContain("Up to 1,000,000 emails/month");
    expect(planRegion.textContent).not.toContain("per organization");
    expect(within(planRegion).queryByText("Organizations")).toBeNull();
    expect(screen.queryByRole("region", { name: "Add-ons" })).toBeNull();
    expect(
      screen.getByText(
        "Only the billing account owner can change the plan or open billing."
      )
    ).toBeDefined();
  });

  it("shows a read-only alert without owner CTAs for non-owners in an excess Agency organization", async () => {
    server.use(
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

    renderSettingsBilling({ organization: MEMBER_ORG });

    await expect(
      screen.findByText(
        "This organization is over the plan limit and read-only"
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "Sending and writes stay paused for this organization until the billing account owner updates the plan or removes excess organizations."
      )
    ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Add extra organizations" })
    ).toBeNull();
  });
});
