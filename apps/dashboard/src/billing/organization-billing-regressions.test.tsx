import { LinkProvider, Toasty } from "@cloudflare/kumo";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { BOLT } from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { OrganizationBillingTab } from "./organization-billing-tab.tsx";
import { BILLING_URL, billingPayload, OWNER_ORG } from "./test-billing.ts";

const renderBillingTab = () => {
  const root = createRootRoute({ component: Outlet });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/billing"] }),
    routeTree: root.addChildren([
      createRoute({
        component: () => <OrganizationBillingTab organization={OWNER_ORG} />,
        getParentRoute: () => root,
        path: "/billing",
      }),
    ]),
  });

  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      <LinkProvider component={RouterLink}>
        <Toasty>
          <RouterProvider router={router} />
        </Toasty>
      </LinkProvider>
    </QueryClientProvider>
  );
};

describe("OrganizationBillingTab regressions", () => {
  afterEach(cleanup);

  it("lets an unverified Scale owner reduce legacy extra +10M volume blocks to 0 and caps increases at 0", async () => {
    const savedPayloads: {
      readonly extraVolumeBlocks: number;
      readonly plan: string;
    }[] = [];

    let currentBlocks = 2;

    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            extraVolumeBlocks: currentBlocks,
            highVolumeVerificationRequestedAt: null,
            highVolumeVerifiedAt: null,
            monthlySendLimit: 10_000_000 + currentBlocks * 10_000_000,
            plan: "scale",
            status: "active",
          })
        )
      ),
      http.put(`${BILLING_URL}/plan`, async ({ request }) => {
        const body = Schema.decodeUnknownSync(
          Schema.Struct({
            extraVolumeBlocks: Schema.Number,
            plan: Schema.String,
          })
        )(await request.json());

        savedPayloads.push(body);
        currentBlocks = 0;

        return HttpResponse.json(
          billingPayload({
            extraVolumeBlocks: 0,
            highVolumeVerificationRequestedAt: null,
            highVolumeVerifiedAt: null,
            monthlySendLimit: 10_000_000,
            plan: "scale",
            status: "active",
          })
        );
      })
    );

    renderBillingTab();

    const adjustButton = await screen.findByRole("button", {
      name: "Adjust +10M volume blocks",
    });

    fireEvent.click(adjustButton);

    const dialog = await screen.findByRole("dialog", {
      name: "Extra send volume (+10M blocks)",
    });

    expect(
      within(dialog)
        .getByRole("button", { name: "Increase extra 10M blocks" })
        .hasAttribute("disabled")
    ).toBeTruthy();

    const input = within(dialog).getByLabelText("Extra 10M blocks");

    fireEvent.change(input, { target: { value: "3" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save send volume" })
    );

    await expect(
      within(dialog).findByText(
        "High-volume verification is required for +10M blocks. Enter 0 to remove existing blocks."
      )
    ).resolves.toBeDefined();
    expect(savedPayloads).toHaveLength(0);

    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save send volume" })
    );

    await waitFor(() => {
      expect(savedPayloads[0]).toMatchObject({
        extraVolumeBlocks: 0,
        plan: "scale",
      });
    });
  });

  it("restores focus to the Add-ons Adjust button after previously opening extra organizations from the over-limit alert", async () => {
    server.use(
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

    renderBillingTab();

    const alertButton = await screen.findByRole("button", {
      name: "Add extra organizations",
    });

    fireEvent.click(alertButton);

    let dialog = await screen.findByRole("dialog", {
      name: "Extra organizations",
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Extra organizations" })
      ).toBeNull();
    });

    const addOnAdjustButton = screen.getByRole("button", {
      name: "Adjust extra organizations",
    });

    addOnAdjustButton.focus();
    fireEvent.click(addOnAdjustButton);

    dialog = await screen.findByRole("dialog", {
      name: "Extra organizations",
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Extra organizations" })
      ).toBeNull();
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(addOnAdjustButton);
    });
  });

  it("renders a 2FA-required notice instead of a retry loop when a sibling organization requires 2FA", async () => {
    const serverDetail =
      "This billing account includes an organization that requires two-factor authentication. Set up 2FA on your account to continue.";

    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          {
            _tag: "OrganizationTwoFactorRequired",
            detail: serverDetail,
            organizationId: BOLT.id,
            organizationName: BOLT.name,
          },
          { status: 403 }
        )
      )
    );

    renderBillingTab();

    await screen.findByRole("heading", {
      name: "Two-factor authentication required",
    });

    expect(
      screen.getByText(`Required by ${BOLT.name}. ${serverDetail}`)
    ).toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "Set up two-factor authentication" })
        .getAttribute("href")
    ).toBe("/account?tab=two-factor&next=%2Fbilling");
    expect(screen.queryByText("Billing details didn’t load")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("shows a conflict banner and refetches billing state when PUT /billing/plan rejects a stale expectedUpdatedAt", async () => {
    let getCount = 0;

    server.use(
      http.get(BILLING_URL, () => {
        getCount += 1;

        return HttpResponse.json(
          billingPayload({
            extraOrganizations: getCount === 1 ? 1 : 3,
            monthlySendLimit: 5_000_000,
            organizationCount: 6,
            organizationLimit: getCount === 1 ? 6 : 8,
            perOrganizationMonthlySendLimit: null,
            plan: "agency",
            status: "active",
            updatedAt:
              getCount === 1
                ? "2026-12-15T00:00:00.000Z"
                : "2026-12-16T00:00:00.000Z",
          })
        );
      }),
      http.put(`${BILLING_URL}/plan`, () =>
        HttpResponse.json(
          {
            _tag: "BillingPlanChangeNotAllowed",
            detail:
              "This billing account was updated by another request. Refresh and try again.",
          },
          { status: 409 }
        )
      )
    );

    renderBillingTab();

    const addOnsRegion = await screen.findByRole("region", { name: "Add-ons" });

    fireEvent.click(
      within(addOnsRegion).getByRole("button", {
        name: "Adjust extra organizations",
      })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Extra organizations",
    });

    fireEvent.change(within(dialog).getByLabelText("Extra organizations"), {
      target: { value: "4" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save organizations" })
    );

    await expect(
      within(dialog).findByText(
        "This billing account was updated by another request. Refresh and try again."
      )
    ).resolves.toBeDefined();
    expect(getCount).toBeGreaterThanOrEqual(2);
  });
});
