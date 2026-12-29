import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import { authClient } from "../auth/auth-client.ts";
import { ACME_DOMAIN } from "../domains/test-domains.ts";
import { EMPTY_SIDEBAR_COUNTS } from "../layout/app.fixture.ts";
import { SignedInApp } from "../layout/signed-in-app.tsx";
import { useOrganizations } from "../organizations/organizations.tsx";
import {
  ACME,
  BOLT,
  organizationsHandler,
  renderInAppRouter,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { Route as HomeRoute } from "../routes/_app/index.tsx";
import { server } from "../test-setup.ts";
import {
  emptyCampaignOverview,
  emptyContactsPage,
  HOME_CAMPAIGN_OVERVIEW as CAMPAIGN_OVERVIEW,
  HOME_CONNECTIONS as CONNECTIONS,
  HOME_CONTACTS as CONTACTS,
  HOME_DOMAINS as DOMAINS,
  HOME_POSTMARK,
  HOME_SESSION as SESSION,
  homeInstanceHandler,
} from "./home.fixture.ts";
import { SetupSteps } from "./setup-steps.tsx";

const Home = HomeRoute.options.component;

if (Home === undefined) {
  throw new Error("The Home route has no component to render");
}

const SwitchToBoltButton = () => {
  const { active, switchTo } = useOrganizations();

  return (
    <button
      aria-label={`Active: ${active?.name ?? "none"}. Switch to Bolt`}
      onClick={() => switchTo(BOLT.id)}
      type="button"
    >
      Switch to Bolt
    </button>
  );
};

const setupHandlers = (options?: {
  readonly contactsTotal?: number;
  readonly readyForStep5?: boolean;
  readonly sidebarCountsHandler?: () => Response;
}) => [
  organizationsHandler([ACME]),
  http.get("*/api/invitations/pending", () => HttpResponse.json([])),
  http.get("*/api/organizations/:organizationId/lists", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/automations", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/members", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/transactional", () =>
    HttpResponse.json({
      messages: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    })
  ),
  http.get("*/api/organizations/:organizationId/sidebar-counts", () =>
    options?.sidebarCountsHandler === undefined
      ? HttpResponse.json(EMPTY_SIDEBAR_COUNTS)
      : options.sidebarCountsHandler()
  ),
  homeInstanceHandler(),
  http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
  http.get(CONNECTIONS, () =>
    HttpResponse.json(options?.readyForStep5 ? [HOME_POSTMARK] : [])
  ),
  http.get(DOMAINS, () =>
    HttpResponse.json(options?.readyForStep5 ? [ACME_DOMAIN] : [])
  ),
  http.get(CONTACTS, () =>
    HttpResponse.json({
      ...emptyContactsPage(),
      total: options?.contactsTotal ?? 0,
    })
  ),
  http.get(CAMPAIGN_OVERVIEW, () =>
    HttpResponse.json(
      options?.readyForStep5
        ? {
            delivered: { campaigns: 0, sent: 0, total: 0 },
            drafts: 1,
            hasActiveCampaign: false,
            nextScheduled: null,
            total: 1,
          }
        : emptyCampaignOverview()
    )
  ),
];

describe("setup steps regressions", () => {
  beforeEach(() => {
    server.use(...setupHandlers());
  });

  it("shows LoadFailed and retries sidebar counts when campaignTotal is 0 and sidebar-counts fails", async () => {
    let attempts = 0;

    server.use(
      ...setupHandlers({
        sidebarCountsHandler: () => {
          attempts += 1;

          if (attempts === 1) {
            return HttpResponse.json(
              { message: "Temporary failure" },
              { status: 500 }
            );
          }

          return HttpResponse.json({ ...EMPTY_SIDEBAR_COUNTS, templates: 1 });
        },
      })
    );

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByText("Your setup didn’t load")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await expect(
      screen.findByRole("link", { name: "Connect provider" })
    ).resolves.toBeDefined();
    expect(attempts).toBe(2);
  });

  it("shows the Import suppressions link next to Import CSV in Step 5 only when an audience is still needed", async () => {
    server.use(...setupHandlers({ readyForStep5: true }));
    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("link", { name: "Import CSV" })
    ).resolves.toBeDefined();
    await expect(
      screen.findByRole("link", { name: "Import suppressions" })
    ).resolves.toBeDefined();
  });

  it("hides the Import suppressions link in Step 5 once the organization already has contacts", async () => {
    server.use(...setupHandlers({ contactsTotal: 3, readyForStep5: true }));
    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("link", { name: "Create a campaign" })
    ).resolves.toBeDefined();
    expect(
      screen.queryByRole("link", { name: "Import suppressions" })
    ).toBeNull();
  });

  it("closes and resets an open postal address dialog when switching organizations on Home", async () => {
    const orgA = { ...ACME, onboardingGoal: null, postalAddress: null };
    const orgB = { ...BOLT, onboardingGoal: null, postalAddress: null };
    const postalUpdates: string[] = [];

    server.use(
      ...setupHandlers({ readyForStep5: true }),
      http.patch(
        "*/api/organizations/:organizationId/postal-address",
        ({ params }) => {
          postalUpdates.push(String(params.organizationId));

          return HttpResponse.json(orgB);
        }
      )
    );
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([orgA, orgB]))
    );

    renderInAppRouter(
      <SignedInApp>
        <SwitchToBoltButton />
        <Home />
      </SignedInApp>
    );

    act(() => authClient.$store.notify("$sessionSignal"));

    fireEvent.click(
      await screen.findByRole("button", { name: "Add postal address" })
    );

    const addressInput = await screen.findByLabelText("Postal address");
    fireEvent.change(addressInput, { target: { value: "100 Org A Way" } });

    act(() => {
      fireEvent.click(
        screen.getByRole("button", {
          hidden: true,
          name: /Active: Acme Newsletter\. Switch to Bolt/u,
        })
      );
    });

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Add postal address" })
      ).toBeNull();
    });

    fireEvent.click(
      await screen.findByRole("button", { name: "Add postal address" })
    );

    const boltInput =
      await screen.findByLabelText<HTMLTextAreaElement>("Postal address");

    expect(boltInput.value).toBe("");
    expect(postalUpdates).toStrictEqual([]);
  });
});
