import { OnboardingGoalSchema } from "@repo/domain";
import type { OnboardingGoal, Role } from "@repo/domain";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DRAFT } from "../campaigns/test-campaigns.ts";
import { ACME_DOMAIN, ACME_DOMAIN_HELD } from "../domains/test-domains.ts";
import { EMPTY_SIDEBAR_COUNTS } from "../layout/app.fixture.ts";
import { SignedInApp } from "../layout/signed-in-app.tsx";
import { useOrganizations } from "../organizations/organizations.tsx";
import {
  ACME,
  BOLT,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { Route as HomeRoute } from "../routes/_app/index.tsx";
import { server } from "../test-setup.ts";
import {
  emptyCampaignOverview,
  emptyContactsPage,
  HOME_CAMPAIGN_OVERVIEW as CAMPAIGN_OVERVIEW,
  HOME_CAMPAIGNS as CAMPAIGNS,
  HOME_CONNECTIONS as CONNECTIONS,
  HOME_CONTACTS as CONTACTS,
  HOME_DOMAINS as DOMAINS,
  HOME_POSTMARK,
  HOME_SESSION as SESSION,
  homeInstanceHandler,
  makeTestContact,
  makeTestList,
} from "./home.fixture.ts";
import { SetupSteps, writeClipboardText } from "./setup-steps.tsx";

const NO_DOMAINS = http.get(DOMAINS, () => HttpResponse.json([]));

const NO_CONTACTS = http.get(CONTACTS, () =>
  HttpResponse.json(emptyContactsPage())
);

const NO_CAMPAIGNS = http.get(CAMPAIGNS, () =>
  HttpResponse.json({
    campaigns: [],
    next: null,
    previous: null,
    start: 0,
    total: 0,
  })
);

const NO_CAMPAIGN_OVERVIEW = http.get(CAMPAIGN_OVERVIEW, () =>
  HttpResponse.json(emptyCampaignOverview())
);

const DRAFT_CAMPAIGN_OVERVIEW = http.get(CAMPAIGN_OVERVIEW, () =>
  HttpResponse.json({
    delivered: { campaigns: 0, sent: 0, total: 0 },
    drafts: 1,
    hasActiveCampaign: false,
    nextScheduled: null,
    total: 1,
  })
);

const Home = HomeRoute.options.component;

if (Home === undefined) {
  throw new Error("The Home route has no component to render");
}

const SignedInHome = () => (
  <SignedInApp>
    <Home />
  </SignedInApp>
);

const POSTMARK = {
  ...HOME_POSTMARK,
  defaultForCampaigns: false,
  defaultForTransactional: false,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: null },
};

const SwitchToBoltButton = () => {
  const { switchTo } = useOrganizations();

  return (
    <button onClick={() => switchTo(BOLT.id)} type="button">
      Switch to Bolt
    </button>
  );
};

const CAMPAIGN_SUMMARY_BASE = {
  ...DRAFT,
  from: { email: "news@acme.example", name: null },
  providerConnectionId: POSTMARK.id,
};

describe("setup steps", () => {
  beforeEach(() => {
    server.use(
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
      http.get("*/api/organizations/:organizationId/sidebar-counts", () =>
        HttpResponse.json(EMPTY_SIDEBAR_COUNTS)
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
      homeInstanceHandler()
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits on Home until it knows whether a provider is connected", async () => {
    let answered = false;
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, async () => {
        await vi.waitUntil(() => answered, { timeout: 5000 });

        return HttpResponse.json([]);
      }),
      NO_DOMAINS,
      NO_CONTACTS,
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SignedInHome />);

    await expect(
      screen.findByText("Loading your setup")
    ).resolves.toBeDefined();
    expect(screen.queryByRole("list")).toBeNull();

    answered = true;

    await expect(
      screen.findByRole("list", {
        name: "Steps to your first campaign, 1 of 5 done",
      })
    ).resolves.toBeDefined();
  });

  it("moves focus to the news that the organization is ready, so it is read out, without Home reloading", async () => {
    let organizations: readonly (typeof ACME)[] = [];
    let answered = false;
    let served = false;
    let relisted = false;
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", async () => {
        if (organizations.length > 0) {
          await vi.waitUntil(() => relisted, { timeout: 5000 });
        }

        return HttpResponse.json(organizations);
      }),
      http.get(CONNECTIONS, async () => {
        await vi.waitUntil(() => answered, { timeout: 5000 });
        served = true;

        return HttpResponse.json([]);
      }),
      http.post("*/api/organizations", () => {
        organizations = [ACME];

        return HttpResponse.json(ACME, { status: 201 });
      }),
      NO_DOMAINS,
      NO_CONTACTS,
      NO_CAMPAIGNS,
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SignedInHome />);
    fireEvent.change(await screen.findByLabelText("Organization name"), {
      target: { value: "Acme Newsletter" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Create organization" })
    );

    await expect(
      screen.findByText("is ready, and you’re its owner.", { exact: false })
    ).resolves.toBeDefined();
    expect(screen.queryByText("Loading your setup")).toBeNull();

    relisted = true;

    await expect
      .poll(() => document.activeElement?.textContent)
      .toBe("Acme Newsletter is ready, and you’re its owner.");

    answered = true;
    expect(served).toBeFalsy();
  });

  it("leads to writing a first starter email, then connecting a provider once a draft exists", async () => {
    let connections: readonly object[] = [];
    let hasDraft = false;
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json(connections)),
      NO_DOMAINS,
      NO_CONTACTS,
      http.get(CAMPAIGN_OVERVIEW, () =>
        HttpResponse.json({
          delivered: { campaigns: 0, sent: 0, total: 0 },
          drafts: hasDraft ? 1 : 0,
          hasActiveCampaign: false,
          nextScheduled: null,
          total: hasDraft ? 1 : 0,
        })
      )
    );

    renderWithOrganizations(<SetupSteps />);

    const studio = await screen.findByRole("link", {
      name: "Open in Campaign Studio",
    });

    expect({
      connectFirstHref: screen
        .getByRole("link", { name: "Connect provider first" })
        .getAttribute("href"),
      providerHint:
        screen.queryByText(
          "your provider’s credentials (Lettermint EU and Postmark work without sandbox approval, alongside Amazon SES, Mailgun, SendGrid, or SMTP)."
        ) !== null,
      studioHref: studio.getAttribute("href"),
    }).toStrictEqual({
      connectFirstHref: "/providers",
      providerHint: true,
      studioHref: "/campaigns/new?starter=1",
    });
    cleanup();

    hasDraft = true;
    renderWithOrganizations(<SetupSteps />);

    const connect = await screen.findByRole("link", {
      name: "Connect provider",
    });

    expect(connect.getAttribute("href")).toBe("/providers/new");
    cleanup();

    connections = [POSTMARK];
    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("list", {
        name: "Steps to your first campaign, 3 of 5 done",
      })
    ).resolves.toBeDefined();
    expect(screen.queryByRole("link", { name: "Connect provider" })).toBeNull();
  });

  it("leads to adding a domain, or to its records while it can't send, and marks it done once one is ready", async () => {
    let domains: readonly object[] = [];
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json(domains)),
      NO_CONTACTS,
      NO_CAMPAIGNS,
      DRAFT_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    const add = await screen.findByRole("link", { name: "Add your domain" });

    expect(add.getAttribute("href")).toBe("/domains/new");
    cleanup();

    domains = [ACME_DOMAIN_HELD];
    renderWithOrganizations(<SetupSteps />);

    const records = await screen.findByRole("link", {
      name: "See its DNS records",
    });

    expect(records.getAttribute("href")).toBe(
      `/domains/${ACME_DOMAIN_HELD.id}`
    );
    cleanup();

    domains = [ACME_DOMAIN];
    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("list", {
        name: "Steps to your first campaign, 4 of 5 done",
      })
    ).resolves.toBeDefined();
    expect(screen.getByText("Manage it in Domains")).toBeDefined();
  });

  it("leads to creating a campaign once draft, provider, and domain are ready, with audience shortcuts when 0 contacts", async () => {
    let contactTotal = 0;
    let hasActiveCampaign = false;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      http.get(CONTACTS, () =>
        HttpResponse.json({ ...emptyContactsPage(), total: contactTotal })
      ),
      http.get(CAMPAIGN_OVERVIEW, () =>
        HttpResponse.json({
          delivered: hasActiveCampaign
            ? { campaigns: 1, sent: 12, total: 12 }
            : { campaigns: 0, sent: 0, total: 0 },
          drafts: hasActiveCampaign ? 0 : 1,
          hasActiveCampaign,
          nextScheduled: null,
          total: 1,
        })
      )
    );

    renderWithOrganizations(<SetupSteps />);

    const importLink = await screen.findByRole("link", {
      name: "Import CSV",
    });

    expect(importLink.getAttribute("href")).toBe("/contacts/import");
    expect(
      screen
        .getByRole("link", { name: "Create a campaign" })
        .getAttribute("href")
    ).toBe("/campaigns/new");
    cleanup();

    contactTotal = 12;
    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("list", {
        name: "Steps to your first campaign, 4 of 5 done",
      })
    ).resolves.toBeDefined();

    const campaignLink = screen.getByRole("link", {
      name: "Create a campaign",
    });

    expect({
      href: campaignLink.getAttribute("href"),
      mentionsDomain: screen.queryByText(/a verified sending domain/u) !== null,
      noImportPrompt:
        screen.queryByRole("link", { name: "Import CSV" }) === null,
    }).toStrictEqual({
      href: "/campaigns/new",
      mentionsDomain: true,
      noImportPrompt: true,
    });
    cleanup();

    hasActiveCampaign = true;
    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("list", {
        name: "Steps to your first campaign, 5 of 5 done",
      })
    ).resolves.toBeDefined();
  });

  it("says the setup didn't load, rather than guessing the next step", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => new HttpResponse(null, { status: 500 })),
      NO_DOMAINS,
      NO_CONTACTS,
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("Your setup didn’t load");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Connect provider" })).toBeNull();
  });

  it("does not mark step 5 done for cancelled-only campaigns and does not poll while sending", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let campaignRequests = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      http.get(CONTACTS, () =>
        HttpResponse.json({ ...emptyContactsPage(), total: 5 })
      ),
      http.get(CAMPAIGN_OVERVIEW, () => {
        campaignRequests += 1;

        return HttpResponse.json({
          delivered: { campaigns: 1, sent: 1, total: 5 },
          drafts: 0,
          hasActiveCampaign: false,
          nextScheduled: null,
          total: 1,
        });
      })
    );

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("list", {
        name: "Steps to your first campaign, 4 of 5 done",
      })
    ).resolves.toBeDefined();
    cleanup();

    campaignRequests = 0;
    server.use(
      http.get(CAMPAIGN_OVERVIEW, () => {
        campaignRequests += 1;

        return HttpResponse.json({
          delivered: { campaigns: 1, sent: 1, total: 5 },
          drafts: 0,
          hasActiveCampaign: true,
          nextScheduled: null,
          total: 1,
        });
      })
    );

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("list", {
        name: "Steps to your first campaign, 5 of 5 done",
      })
    ).resolves.toBeDefined();
    const afterLoad = campaignRequests;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });

    expect(campaignRequests).toBe(afterLoad);
  });

  it("does not flash the previous Organization's contact or campaign progress while switching Organizations", async () => {
    const boltContactsGate = Deferred.makeUnsafe<boolean>();

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () => HttpResponse.json([ACME, BOLT])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/suppressions", () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          suppressions: [],
          total: 0,
        })
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      http.get(CONTACTS, async ({ params }) => {
        if (params.organizationId === BOLT.id) {
          await Effect.runPromise(Deferred.await(boltContactsGate));

          return HttpResponse.json({
            contacts: [],
            next: null,
            previous: null,
            start: 0,
            total: 0,
          });
        }

        return HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 12,
        });
      }),
      http.get(CAMPAIGN_OVERVIEW, ({ params }) =>
        HttpResponse.json(
          params.organizationId === ACME.id
            ? {
                delivered: { campaigns: 1, sent: 12, total: 12 },
                drafts: 0,
                hasActiveCampaign: true,
                nextScheduled: null,
                total: 1,
              }
            : {
                delivered: { campaigns: 0, sent: 0, total: 0 },
                drafts: 0,
                hasActiveCampaign: false,
                nextScheduled: null,
                total: 0,
              }
        )
      ),
      http.get(CAMPAIGNS, ({ params }) =>
        HttpResponse.json({
          campaigns:
            params.organizationId === ACME.id
              ? [
                  {
                    ...CAMPAIGN_SUMMARY_BASE,
                    createdAt: "2026-11-22T09:00:00.000Z",
                    id: "cmp_01h455vb4pex5vsknk084sn02q",
                    recipients: { failed: 0, sent: 12, total: 12 },
                    sendingStartedAt: "2026-11-22T09:05:00.000Z",
                    sentAt: "2026-11-22T09:06:00.000Z",
                    status: "sent",
                    subject: "November issue",
                  },
                ]
              : [],
          next: null,
          previous: null,
          start: 0,
          total: params.organizationId === ACME.id ? 1 : 0,
        })
      )
    );

    renderWithOrganizations(
      <>
        <SwitchToBoltButton />
        <Home />
      </>
    );

    await expect(
      screen.findByRole("heading", { name: /Acme Newsletter/u })
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Switch to Bolt" }));

    await expect(
      screen.findByText("Loading your setup")
    ).resolves.toBeDefined();
    expect(screen.queryByText("Recent campaigns")).toBeNull();

    Deferred.doneUnsafe(boltContactsGate, Effect.succeed(true));

    await expect(
      screen.findByRole("list", {
        name: "Steps to your first campaign, 3 of 5 done",
      })
    ).resolves.toBeDefined();
  });

  it("keeps step 5 done and renders HomeOverview when the only sent Campaign is older than 50 newer drafts", async () => {
    const fiftyDrafts = Array.from({ length: 50 }, (_, index) => ({
      ...CAMPAIGN_SUMMARY_BASE,
      createdAt: "2026-12-08T09:00:00.000Z",
      id: `cmp_01h455vb4pex5vsknk084sn${String(index).padStart(3, "0")}`,
      status: "draft",
      subject: `Draft ${index + 1}`,
    }));

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/suppressions", () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          suppressions: [],
          total: 0,
        })
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      http.get(CONTACTS, () =>
        HttpResponse.json({ ...emptyContactsPage(), total: 12 })
      ),
      http.get(CAMPAIGNS, () =>
        HttpResponse.json({
          campaigns: fiftyDrafts,
          next: fiftyDrafts.at(-1)?.id ?? null,
          previous: null,
          start: 0,
          total: 51,
        })
      ),
      http.get("*/api/organizations/:organizationId/campaigns/overview", () =>
        HttpResponse.json({
          delivered: { campaigns: 1, sent: 12, total: 12 },
          drafts: 50,
          hasActiveCampaign: true,
          nextScheduled: null,
          total: 51,
        })
      )
    );

    renderWithOrganizations(<SignedInHome />);

    await expect(
      screen.findByRole("heading", { name: /Acme Newsletter/u })
    ).resolves.toBeDefined();
    expect(screen.getByText("Recent campaigns")).toBeDefined();
    expect(
      screen.queryByRole("list", { name: /^Steps to your first campaign/u })
    ).toBeNull();
  });

  it("shows the missing postal-address prompt in step 5 instead of step 1 and opens the dialog in place", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      NO_DOMAINS,
      NO_CONTACTS,
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("link", { name: "Open in Campaign Studio" })
    ).resolves.toBeDefined();
    expect(
      screen.queryByRole("link", { name: "add your postal address" })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Add postal address" })
    ).toBeNull();

    cleanup();
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      http.get(CONTACTS, () =>
        HttpResponse.json({ ...emptyContactsPage(), total: 5 })
      ),
      DRAFT_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    const addButton = await screen.findByRole("button", {
      name: "Add postal address",
    });

    fireEvent.click(addButton);

    await expect(
      screen.findByRole("dialog", { name: "Add postal address" })
    ).resolves.toBeDefined();
  });

  it("starts the Step 1 goal picker unselected, live-previews Steps 4–5, and submits the chosen goal", async () => {
    let sentPayload: unknown;
    let organizations: readonly object[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json(organizations)),
      http.post("*/api/organizations", async ({ request }) => {
        sentPayload = await request.json();
        organizations = [{ ...BOLT, onboardingGoal: "transactional_api" }];

        return HttpResponse.json(organizations[0], { status: 201 });
      }),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      NO_DOMAINS,
      http.get("*/api/organizations/:organizationId/api-keys", () =>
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
      )
    );

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("radio", { name: /Migrate a list/u })
    ).resolves.toBeDefined();

    expect(
      screen
        .getAllByRole("radio")
        .map((radio) => radio.getAttribute("aria-checked"))
    ).toStrictEqual(["false", "false", "false", "false"]);

    const defaultSteps = [
      screen.queryByText("Write and preview your first email") !== null,
      screen.queryByText("Send your first campaign") !== null,
    ];

    fireEvent.click(screen.getByRole("radio", { name: /Start a newsletter/u }));

    const newsletterSteps = [
      screen.queryByText("Write and preview your first email") !== null,
      screen.queryByText("Send your first campaign") !== null,
    ];

    fireEvent.click(screen.getByRole("radio", { name: /Client brands/u }));

    const clientSteps = [
      screen.queryByText("Write and preview your first email") !== null,
      screen.queryByText("Send your first campaign") !== null,
    ];

    fireEvent.click(screen.getByRole("radio", { name: /Transactional API/u }));

    const transactionalSteps = [
      screen.queryByText("Create an API key") !== null,
      screen.queryByText("Send your first API email") !== null,
    ];

    expect({
      clientSteps,
      defaultSteps,
      newsletterSteps,
      transactionalSteps,
    }).toStrictEqual({
      clientSteps: [true, true],
      defaultSteps: [true, true],
      newsletterSteps: [true, true],
      transactionalSteps: [true, true],
    });

    fireEvent.change(screen.getByLabelText("Organization name"), {
      target: { value: "Bolt API" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Create organization" })
    );

    await expect
      .poll(() => sentPayload)
      .toStrictEqual({
        name: "Bolt API",
        onboardingGoal: "transactional_api",
      });
  });

  it("graduates transactional_api track via API key and transactional email without requiring a postal address", async () => {
    const transactionalOrg = {
      ...BOLT,
      onboardingGoal: "transactional_api" as const,
      postalAddress: null,
    };

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () =>
        HttpResponse.json([transactionalOrg])
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      http.get("*/api/organizations/:organizationId/api-keys", () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-01T10:00:00.000Z",
            id: "key_01h455vb4pex5vsknk084sn02q",
            lastUsedAt: null,
            name: "App key",
            prefix: "mq_live_abc",
            revokedAt: null,
            scopes: ["transactional:send"],
          },
        ])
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
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    const openLink = await screen.findByRole("link", {
      name: "Open Transactional",
    });

    expect(openLink.getAttribute("href")).toBe("/transactional");
    expect(
      screen.queryByRole("button", { name: "Add postal address" })
    ).toBeNull();
    expect(screen.getByText(/1 API key/u)).toBeDefined();

    cleanup();
    server.use(
      http.get("*/api/organizations/:organizationId/transactional", () =>
        HttpResponse.json({
          messages: [],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/suppressions", () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          suppressions: [],
          total: 0,
        })
      ),
      NO_CAMPAIGNS,
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SignedInHome />);

    await expect(
      screen.findByRole("heading", { name: /Bolt Weekly/u })
    ).resolves.toBeDefined();
    expect(
      screen.queryByText("Postal address required before sending")
    ).toBeNull();
  });

  it("keeps isMature true when campaignOverview reports an active campaign even if contacts fails", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/suppressions", () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          suppressions: [],
          total: 0,
        })
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      http.get(CONTACTS, () => new HttpResponse(null, { status: 500 })),
      NO_CAMPAIGNS,
      http.get(CAMPAIGN_OVERVIEW, () =>
        HttpResponse.json({
          delivered: { campaigns: 1, sent: 12, total: 12 },
          drafts: 0,
          hasActiveCampaign: true,
          nextScheduled: null,
          total: 1,
        })
      )
    );

    renderWithOrganizations(<SignedInHome />);

    await expect(
      screen.findByText("Your overview didn’t load")
    ).resolves.toBeDefined();
    expect(screen.queryByText("Your setup didn’t load")).toBeNull();
    expect(
      screen.queryByRole("list", { name: /^Steps to your first campaign/u })
    ).toBeNull();
  });

  it("shows Steps 2 and 3 prerequisites before an organization exists and hides them for non-admin members", async () => {
    server.use(http.get("*/api/organizations", () => HttpResponse.json([])));

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("list", {
        name: "Steps to your first campaign, 0 of 5 done",
      })
    ).resolves.toBeDefined();
    expect({
      domainHint: screen.queryByText(
        "the DKIM selectors your provider gave you, and access to your domain’s DNS."
      ),
      providerHint: screen.queryByText(
        "your provider’s credentials (Lettermint EU and Postmark work without sandbox approval, alongside Amazon SES, Mailgun, SendGrid, or SMTP)."
      ),
    }).toStrictEqual({
      domainHint: expect.anything(),
      providerHint: expect.anything(),
    });
    cleanup();

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "member" }])
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      NO_DOMAINS,
      NO_CONTACTS,
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("list", {
        name: "Steps to your first campaign, 1 of 5 done",
      })
    ).resolves.toBeDefined();
    expect({
      domainHint: screen.queryByText(
        "the DKIM selectors your provider gave you, and access to your domain’s DNS."
      ),
      providerHint: screen.queryByText(
        "your provider’s credentials (Lettermint EU and Postmark work without sandbox approval, alongside Amazon SES, Mailgun, SendGrid, or SMTP)."
      ),
    }).toStrictEqual({
      domainHint: null,
      providerHint: null,
    });
  });

  it("links to starter templates from provider and domain steps, including for members and transactional goals", async () => {
    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "member" }])
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      NO_DOMAINS,
      NO_CONTACTS,
      DRAFT_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    const campaignLink = await screen.findByRole("link", {
      name: "Explore starter templates while you wait",
    });

    expect(campaignLink.getAttribute("href")).toBe("/templates?starters=1");
    cleanup();

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([
          { ...ACME, onboardingGoal: "transactional_api", role: "member" },
        ])
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      NO_DOMAINS,
      http.get("*/api/organizations/:organizationId/transactional", () =>
        HttpResponse.json({
          messages: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      )
    );

    renderWithOrganizations(<SetupSteps />);

    const transactionalLink = await screen.findByRole("link", {
      name: "Explore starter templates while you wait",
    });

    expect(transactionalLink.getAttribute("href")).toBe(
      "/templates?starters=transactional"
    );
  });

  it("adds a test contact idempotently by creating a single-opt-in Test recipients list from Step 5", async () => {
    const LIST_ID = "lst_01h455vb4pex5vsknk084sn02q";
    const CONTACT_ID = "cnt_01h455vb4pex5vsknk084sn02q";
    const listPayloads: unknown[] = [];
    const contactPayloads: unknown[] = [];
    let contactCount = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      DRAFT_CAMPAIGN_OVERVIEW,
      http.get(CONTACTS, () =>
        HttpResponse.json({ ...emptyContactsPage(), total: contactCount })
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.post(
        "*/api/organizations/:organizationId/lists",
        async ({ request }) => {
          listPayloads.push(await request.json());

          return HttpResponse.json(makeTestList({ id: LIST_ID }), {
            status: 201,
          });
        }
      ),
      http.post(CONTACTS, async ({ request }) => {
        contactPayloads.push(await request.json());
        contactCount = 1;

        return HttpResponse.json(
          makeTestContact({
            id: CONTACT_ID,
            subscriptions: [
              {
                consentExpiresAt: null,
                consentSource: "member",
                legalBasis: "express",
                consentedAt: "2026-12-05T10:00:00.000Z",
                createdAt: "2026-12-05T10:00:00.000Z",
                listId: LIST_ID,
                listName: "Test recipients",
                status: "subscribed",
                updatedAt: "2026-12-05T10:00:00.000Z",
              },
            ],
          }),
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(<SetupSteps />);

    const trigger = await screen.findByRole("button", {
      name: "Add a test contact",
    });

    fireEvent.click(trigger);

    await screen.findByRole("dialog", { name: "Add a test contact" });

    const input = screen.getByLabelText<HTMLInputElement>("Email address");

    expect(input.value).toBe("ada@example.com");

    fireEvent.change(input, { target: { value: "not-an-email" } });
    fireEvent.click(screen.getByRole("button", { name: "Add test contact" }));

    await expect(
      screen.findByText("Enter an email address like name@example.com.")
    ).resolves.toBeTruthy();
    expect(listPayloads).toHaveLength(0);

    fireEvent.change(input, { target: { value: "ada@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Add test contact" }));

    await vi.waitFor(() => {
      expect(listPayloads).toStrictEqual([
        { doubleOptIn: false, name: "Test recipients" },
      ]);
      expect(contactPayloads).toStrictEqual([
        { email: "ada@example.com", listIds: [LIST_ID], testContact: true },
      ]);
    });

    await expect
      .poll(() => screen.queryByRole("button", { name: "Add a test contact" }))
      .toBeNull();
  });

  it("switches between Campaigns and API setup via the quiet track-switch footer and hides it for members", async () => {
    let org: Omit<typeof ACME, "onboardingGoal" | "role"> & {
      readonly onboardingGoal: OnboardingGoal | null;
      readonly role: Role;
    } = { ...ACME };

    const sentGoals: unknown[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([org])),
      http.put(
        "*/api/organizations/:organizationId/onboarding-goal",
        async ({ request }) => {
          const body = Schema.decodeUnknownSync(
            Schema.Struct({
              onboardingGoal: Schema.NullOr(OnboardingGoalSchema),
            })
          )(await request.json());

          sentGoals.push(body);
          org = { ...org, onboardingGoal: body.onboardingGoal };

          return HttpResponse.json(org);
        }
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD])),
      http.get("*/api/organizations/:organizationId/api-keys", () =>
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
      NO_CONTACTS,
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Switch to API setup" })
    );

    await expect(
      screen.findByRole("button", { name: "Switch to campaign setup" })
    ).resolves.toBeDefined();
    expect(sentGoals).toStrictEqual([{ onboardingGoal: "transactional_api" }]);

    cleanup();
    org = { ...ACME, onboardingGoal: "transactional_api", role: "member" };

    let apiKeysCalled = false;
    server.use(
      http.get("*/api/organizations/:organizationId/api-keys", () => {
        apiKeysCalled = true;

        return HttpResponse.json({ _tag: "InsufficientRole" }, { status: 403 });
      })
    );

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByText(
        "Ask an organization admin or owner to create an API key in Settings."
      )
    ).resolves.toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Switch to campaign setup" })
    ).toBeNull();
    expect(apiKeysCalled).toBeFalsy();
  });

  it("treats published signup forms as satisfying audience readiness in Step 5", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([
          makeTestList({
            id: "lst_01h455vb4pex5vsknk084sn02z",
            name: "VIP Readers",
            signupFormUrl: "https://forms.acme.example/vip",
          }),
        ])
      ),
      NO_CONTACTS,
      DRAFT_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("link", { name: "Create a campaign" })
    ).resolves.toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Add a test contact" })
    ).toBeNull();
  });

  it("reports failure instead of Copied when navigator.clipboard is unavailable over plain HTTP", async () => {
    await expect(
      writeClipboardText(undefined, "http://localhost:3001/")
    ).resolves.toBeFalsy();
  });

  it("advances a default-goal zero-campaign organization past SetupSteps when transactional sends exist", async () => {
    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, onboardingGoal: null }])
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      NO_CONTACTS,
      NO_CAMPAIGN_OVERVIEW,
      NO_CAMPAIGNS,
      http.get("*/api/organizations/:organizationId/suppressions", () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          suppressions: [],
          total: 0,
        })
      ),
      http.get("*/api/organizations/:organizationId/api-keys", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/transactional", () =>
        HttpResponse.json({
          messages: [],
          next: null,
          previous: null,
          start: 0,
          total: 3,
        })
      )
    );

    renderWithOrganizations(<Home />);

    await expect(
      screen.findByText("Recent transactional")
    ).resolves.toBeDefined();
  });

  it("resets the justCreated bypass when switching to another organization on Home", async () => {
    const boltLists = Deferred.makeUnsafe<boolean>();
    const boltTransactional = Deferred.makeUnsafe<boolean>();
    let organizations: readonly object[] = [];

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () => HttpResponse.json(organizations)),
      http.post("*/api/organizations", () => {
        organizations = [
          { ...ACME, onboardingGoal: null },
          { ...BOLT, onboardingGoal: null },
        ];

        return HttpResponse.json(organizations[0], { status: 201 });
      }),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      NO_DOMAINS,
      NO_CONTACTS,
      NO_CAMPAIGN_OVERVIEW,
      http.get(
        "*/api/organizations/:organizationId/lists",
        async ({ params }) => {
          if (params["organizationId"] === BOLT.id) {
            await Effect.runPromise(Deferred.await(boltLists));
          }

          return HttpResponse.json([]);
        }
      ),
      http.get(
        "*/api/organizations/:organizationId/transactional",
        async ({ params }) => {
          if (params["organizationId"] === BOLT.id) {
            await Effect.runPromise(Deferred.await(boltTransactional));
          }

          return HttpResponse.json({
            messages: [],
            next: null,
            previous: null,
            start: 0,
            total: 0,
          });
        }
      )
    );

    renderWithOrganizations(
      <>
        <SwitchToBoltButton />
        <Home />
      </>
    );

    const nameInput = await screen.findByLabelText("Organization name");
    fireEvent.change(nameInput, { target: { value: ACME.name } });
    fireEvent.click(
      screen.getByRole("button", { name: "Create organization" })
    );

    await expect(
      screen.findByRole("link", { name: "Open in Campaign Studio" })
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Switch to Bolt" }));

    await expect(
      screen.findByText("Loading your setup")
    ).resolves.toBeDefined();

    Deferred.doneUnsafe(boltLists, Effect.succeed(true));
    Deferred.doneUnsafe(boltTransactional, Effect.succeed(true));

    await expect(
      screen.findByRole("link", { name: "Open in Campaign Studio" })
    ).resolves.toBeDefined();
  });

  it("surfaces a failed lists query in campaign setup and retries lists on Try again", async () => {
    let listCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      DRAFT_CAMPAIGN_OVERVIEW,
      NO_CONTACTS,
      http.get("*/api/organizations/:organizationId/lists", () => {
        listCalls += 1;

        if (listCalls === 1) {
          return new HttpResponse(null, { status: 500 });
        }

        return HttpResponse.json([]);
      })
    );

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByText("Your setup didn’t load")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await expect.poll(() => listCalls).toBeGreaterThanOrEqual(2);
    await expect(
      screen.findByRole("button", { name: "Add a test contact" })
    ).resolves.toBeDefined();
  });

  it("unlocks Open Transactional for member-role users on the transactional_api track once the domain is verified", async () => {
    const memberTxOrg = {
      ...ACME,
      onboardingGoal: "transactional_api" as const,
      role: "member" as const,
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([memberTxOrg])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      http.get("*/api/organizations/:organizationId/transactional", () =>
        HttpResponse.json({
          messages: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("link", { name: "Open Transactional" })
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "Ask an organization admin or owner to create an API key in Settings."
      )
    ).toBeDefined();
  });

  it("graduates a transactional_api organization to HomeOverview when transactional total is 0 and an active campaign exists, without graduating for an unsent draft", async () => {
    const transactionalOrg = {
      ...BOLT,
      onboardingGoal: "transactional_api" as const,
      postalAddress: null,
    };

    const baseHandlers = [
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () =>
        HttpResponse.json([transactionalOrg])
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/suppressions", () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          suppressions: [],
          total: 0,
        })
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      http.get("*/api/organizations/:organizationId/api-keys", () =>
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
      NO_CONTACTS,
      NO_CAMPAIGNS,
    ];

    server.use(
      ...baseHandlers,
      http.get(CAMPAIGN_OVERVIEW, () =>
        HttpResponse.json({
          delivered: { campaigns: 1, sent: 12, total: 12 },
          drafts: 0,
          hasActiveCampaign: true,
          nextScheduled: null,
          total: 1,
        })
      )
    );

    renderWithOrganizations(<SignedInHome />);

    await expect(
      screen.findByRole("heading", { name: /Bolt Weekly/u })
    ).resolves.toBeDefined();
    expect(
      screen.queryByRole("list", {
        name: /^Steps to your first transactional email/u,
      })
    ).toBeNull();

    cleanup();

    server.use(
      ...baseHandlers,
      http.get(CAMPAIGN_OVERVIEW, () =>
        HttpResponse.json({
          delivered: { campaigns: 0, sent: 0, total: 0 },
          drafts: 1,
          hasActiveCampaign: false,
          nextScheduled: null,
          total: 1,
        })
      )
    );

    renderWithOrganizations(<SignedInHome />);

    await expect(
      screen.findByRole("list", {
        name: /^Steps to your first transactional email/u,
      })
    ).resolves.toBeDefined();
  });

  it("marks Step 2 done when a template exists and preserves out-of-order provider completion", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      NO_DOMAINS,
      NO_CONTACTS,
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("list", {
        name: "Steps to your first campaign, 2 of 5 done",
      })
    ).resolves.toBeDefined();
    expect({
      connectFirstHidden:
        screen.queryByRole("link", { name: "Connect provider first" }) === null,
      manageProviderShown:
        screen.queryByText("Manage it in Providers") !== null,
      studioLinkShown:
        screen.queryByRole("link", { name: "Open in Campaign Studio" }) !==
        null,
    }).toStrictEqual({
      connectFirstHidden: true,
      manageProviderShown: true,
      studioLinkShown: true,
    });
    cleanup();

    server.use(
      http.get("*/api/organizations/:organizationId/sidebar-counts", () =>
        HttpResponse.json({ ...EMPTY_SIDEBAR_COUNTS, templates: 1 })
      )
    );

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByText(/First template created\./u)
    ).resolves.toBeDefined();
    expect(screen.getByRole("link", { name: "Add your domain" })).toBeDefined();
  });
});
