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
import { fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { AccountContext } from "../layout/session-gates.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { OrganizationBillingTab } from "./organization-billing-tab.tsx";
import {
  BILLING_URL,
  billingPayload,
  makeBillingSignal,
  OWNER_ORG,
  TEST_BILLING_USER,
} from "./test-billing.ts";

const renderBilling = () => {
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

  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <LinkProvider component={RouterLink}>
        <Toasty>
          <AccountContext value={TEST_BILLING_USER}>
            <RouterProvider router={router} />
          </AccountContext>
        </Toasty>
      </LinkProvider>
    </QueryClientProvider>
  );
};

describe("Pre-cancel billing feedback", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens from Cancel subscription, supports Skip to billing, and submits feedback before opening the portal", async () => {
    const firstPortal = makeBillingSignal<string>();
    const secondPortal = makeBillingSignal<string>();
    const feedbackSent = makeBillingSignal<unknown>();
    let portalCount = 0;
    const openSpy = vi.spyOn(window, "open");

    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            hasProviderCustomer: true,
            status: "active",
          })
        )
      ),
      http.post(`${BILLING_URL}/portal`, () => {
        portalCount += 1;

        if (portalCount === 1) {
          firstPortal.resolve("first");
        } else {
          secondPortal.resolve("second");
        }

        return HttpResponse.json({
          portalUrl: "https://creem.io/portal/cust_cancel",
        });
      }),
      http.get(
        "https://creem.io/portal/cust_cancel",
        () => new HttpResponse(null, { status: 200 })
      ),
      http.post(`${BILLING_URL}/feedback`, async ({ request }) => {
        feedbackSent.resolve(await request.json());

        return new HttpResponse(null, { status: 204 });
      })
    );

    renderBilling();

    fireEvent.click(
      await screen.findByRole("button", { name: "Cancel subscription" })
    );

    await expect(
      screen.findByRole("heading", { name: "Before you cancel" })
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Skip to billing" }));

    await expect(firstPortal.promise).resolves.toBe("first");

    fireEvent.click(
      screen.getByRole("button", { name: "Cancel subscription" })
    );

    await expect(
      screen.findByRole("heading", { name: "Before you cancel" })
    ).resolves.toBeDefined();

    fireEvent.click(
      screen.getByRole("radio", {
        name: "Send volume dropped or project paused",
      })
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Submit and open billing" })
    );

    const [feedbackPayload, secondResult] = await Promise.all([
      feedbackSent.promise,
      secondPortal.promise,
    ]);

    await screen.findByText("Thanks for the feedback");
    await screen.findByRole("button", { name: "Open billing portal" });

    expect({
      feedbackPayload,
      openCalls: openSpy.mock.calls.length,
      secondResult,
    }).toStrictEqual({
      feedbackPayload: {
        context: "pre_cancel",
        reasonCode: "volume_paused",
      },
      openCalls: 2,
      secondResult: "second",
    });
  });

  it("keeps the selected reason on error when submitting pre-cancel feedback", async () => {
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json(
          billingPayload({
            hasProviderCustomer: true,
            status: "active",
          })
        )
      ),
      http.post(`${BILLING_URL}/feedback`, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 60 },
          { status: 429 }
        )
      )
    );

    renderBilling();

    fireEvent.click(
      await screen.findByRole("button", { name: "Cancel subscription" })
    );

    fireEvent.click(
      await screen.findByRole("radio", {
        name: "Pricing didn’t match our usage",
      })
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Submit and open billing" })
    );

    await expect(
      screen.findByText(/Your selection is still here/u)
    ).resolves.toBeDefined();
    expect(
      screen
        .getByRole("radio", { name: "Pricing didn’t match our usage" })
        .getAttribute("aria-checked")
    ).toBe("true");
  });
});
