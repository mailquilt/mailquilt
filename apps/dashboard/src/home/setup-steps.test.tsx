import { OnboardingGoalSchema } from "@repo/domain";
import type { OnboardingGoal, Role } from "@repo/domain";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACME_DOMAIN, ACME_DOMAIN_HELD } from "../domains/test-domains.ts";
import { SignedInApp } from "../layout/signed-in-app.tsx";
import { useOrganizations } from "../organizations/organizations.tsx";
import {
  ACME,
  BOLT,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { Route as HomeRoute } from "../routes/_app/index.tsx";
import { server } from "../test-setup.ts";
import { SetupSteps, writeClipboardText } from "./setup-steps.tsx";

const CONNECTIONS = "*/api/organizations/:organizationId/provider-connections";

const DOMAINS = "*/api/organizations/:organizationId/sending-domains";

const CONTACTS = "*/api/organizations/:organizationId/contacts";

const CAMPAIGNS = "*/api/organizations/:organizationId/campaigns";

const CAMPAIGN_OVERVIEW =
  "*/api/organizations/:organizationId/campaigns/overview";

const NO_DOMAINS = http.get(DOMAINS, () => HttpResponse.json([]));

const NO_CONTACTS = http.get(CONTACTS, () =>
  HttpResponse.json({
    contacts: [],
    next: null,
    previous: null,
    start: 0,
    total: 0,
  })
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
  HttpResponse.json({
    delivered: { campaigns: 0, sent: 0, total: 0 },
    drafts: 0,
    hasActiveCampaign: false,
    nextScheduled: null,
    total: 0,
  })
);

const SESSION = {
  session: { expiresAt: "2026-12-01T00:00:00.000Z", id: "s", userId: "u" },
  user: { email: "ada@example.com", emailVerified: true, id: "u", name: "Ada" },
};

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
  bounceMailbox: null,
  createdAt: "2026-11-22T09:00:00.000Z",
  from: { email: "news@acme.example", name: null },
  id: "pcn_01h455vb4pex5vsknk084sn02q",
  name: "Postmark",
  provider: "smtp",
  signsIn: true,
  webhookConfigured: false,
  emailsPerMinute: null,
  defaultForCampaigns: false,
  defaultForTransactional: false,
  smtp: { host: "smtp.postmarkapp.com", port: 587, security: "starttls" },
};

const SwitchToBoltButton = () => {
  const { switchTo } = useOrganizations();

  return (
    <button onClick={() => switchTo(BOLT.id)} type="button">
      Switch to Bolt
    </button>
  );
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
      http.get("*/api/organizations/:organizationId/transactional", () =>
        HttpResponse.json({
          messages: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: false,
          imageUploadsEnabled: false,
          magicLinkEnabled: false,
          setUp: true,
          signUp: "invite-only",
          socialProviders: { github: false, google: false },
          telemetryEnvDisabled: false,
          trackingCnameTarget: null,
          turnstileSiteKey: null,
        })
      )
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts with naming an organization", async () => {
    server.use(http.get("*/api/organizations", () => HttpResponse.json([])));

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("list", {
        name: "Steps to your first campaign, 0 of 5 done",
      })
    ).resolves.toBeDefined();
    await expect(
      screen.findByLabelText("Organization name")
    ).resolves.toBeDefined();
  });

  it("marks naming an organization done once one exists", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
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
    expect(screen.queryByLabelText("Organization name")).toBeNull();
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

  it("leads to connecting a provider, and marks it done once one exists", async () => {
    let connections: readonly object[] = [];
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json(connections)),
      NO_DOMAINS,
      NO_CONTACTS,
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    const connect = await screen.findByRole("link", {
      name: "Connect provider",
    });

    expect(connect.getAttribute("href")).toBe("/providers/new");
    expect(
      screen.getByText(
        "your provider’s credentials (Amazon SES, Mailgun, Postmark, SendGrid, or SMTP)."
      )
    ).toBeDefined();
    cleanup();

    connections = [POSTMARK];
    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("list", {
        name: "Steps to your first campaign, 2 of 5 done",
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
      NO_CAMPAIGN_OVERVIEW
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
        name: "Steps to your first campaign, 3 of 5 done",
      })
    ).resolves.toBeDefined();
    expect(screen.getByText("Manage it in Domains")).toBeDefined();
  });

  it("leads to importing contacts and creating a campaign once the domain is ready", async () => {
    let contactTotal = 0;
    let hasActiveCampaign = false;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      http.get(CONTACTS, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: contactTotal,
        })
      ),
      http.get(CAMPAIGN_OVERVIEW, () =>
        HttpResponse.json({
          delivered: hasActiveCampaign
            ? { campaigns: 1, sent: 12, total: 12 }
            : { campaigns: 0, sent: 0, total: 0 },
          drafts: 0,
          hasActiveCampaign,
          nextScheduled: null,
          total: hasActiveCampaign ? 1 : 0,
        })
      )
    );

    renderWithOrganizations(<SetupSteps />);

    const importLink = await screen.findByRole("link", {
      name: "Import CSV",
    });

    expect(importLink.getAttribute("href")).toBe("/contacts/import");
    expect(
      screen.queryByText("arrives in a later Mailquilt update", {
        exact: false,
      })
    ).toBeNull();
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
      oldCopyGone: screen.queryByText(/and your email as HTML/u) === null,
    }).toStrictEqual({
      href: "/campaigns/new",
      mentionsDomain: true,
      oldCopyGone: true,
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
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 5,
        })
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
                    createdAt: "2026-11-22T09:00:00.000Z",
                    excludedListIds: [],
                    excludedSegmentIds: [],
                    from: { email: "news@acme.example", name: null },
                    id: "cmp_01h455vb4pex5vsknk084sn02q",
                    listIds: ["lst_01h455vb4pex5vsknk084sn02q"],
                    pauseDetail: null,
                    pauseReason: null,
                    providerConnectionId: POSTMARK.id,
                    recipients: { failed: 0, sent: 12, total: 12 },
                    replyTo: null,
                    sampleEvaluateAt: null,
                    sampleEvaluatedAt: null,
                    sampleFirst: false,
                    sampleSize: null,
                    schedule: null,
                    segmentIds: [],
                    sendingStartedAt: "2026-11-22T09:05:00.000Z",
                    sentAt: "2026-11-22T09:06:00.000Z",
                    status: "sent",
                    subject: "November issue",
                    trackClicks: false,
                    trackOpens: false,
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
      createdAt: "2026-12-08T09:00:00.000Z",
      excludedListIds: [],
      excludedSegmentIds: [],
      from: { email: "news@acme.example", name: null },
      id: `cmp_01h455vb4pex5vsknk084sn${String(index).padStart(3, "0")}`,
      listIds: ["lst_01h455vb4pex5vsknk084sn02q"],
      pauseDetail: null,
      pauseReason: null,
      providerConnectionId: POSTMARK.id,
      recipients: { failed: 0, sent: 0, total: 0 },
      replyTo: null,
      sampleEvaluateAt: null,
      sampleEvaluatedAt: null,
      sampleFirst: false,
      sampleSize: null,
      schedule: null,
      segmentIds: [],
      sendingStartedAt: null,
      sentAt: null,
      status: "draft",
      subject: `Draft ${index + 1}`,
      trackClicks: false,
      trackOpens: false,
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
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 12,
        })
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
      screen.findByRole("link", { name: "Connect provider" })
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
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 5,
        })
      ),
      NO_CAMPAIGN_OVERVIEW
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
      screen.queryByText("Import your contacts") !== null,
      screen.queryByText("Send your first campaign") !== null,
    ];

    fireEvent.click(screen.getByRole("radio", { name: /Start a newsletter/u }));

    const newsletterSteps = [
      screen.queryByText("Import your contacts") !== null,
      screen.queryByText("Send your first campaign") !== null,
    ];

    fireEvent.click(screen.getByRole("radio", { name: /Client brands/u }));

    const clientSteps = [
      screen.queryByText("Import your contacts") !== null,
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

  it("keeps a mature transactional_api organization on HomeOverview with alert banners when providers are empty or domain DNS fails", async () => {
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
      http.get(CONNECTIONS, () => HttpResponse.json([])),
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
          total: 1,
        })
      ),
      NO_CONTACTS,
      NO_CAMPAIGNS,
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SignedInHome />);

    await expect(
      screen.findByText("No sending provider connected")
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "P" &&
          element.textContent === "acme.example needs DNS fixes"
      )
    ).toBeDefined();
    expect(
      screen.queryByRole("list", {
        name: /^Steps to your first transactional email/u,
      })
    ).toBeNull();
  });

  it("keeps a mature organization on HomeOverview with alert banners when its last provider is deleted or a domain fails DNS", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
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
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD])),
      http.get(CONTACTS, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 12,
        })
      ),
      http.get(CAMPAIGNS, () =>
        HttpResponse.json({
          campaigns: [],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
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
      screen.findByText("No sending provider connected")
    ).resolves.toBeDefined();
    expect(
      screen.getByText("Postal address required before sending")
    ).toBeDefined();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "P" &&
          element.textContent === "acme.example needs DNS fixes"
      )
    ).toBeDefined();
    expect(
      screen.queryByRole("list", { name: /^Steps to your first campaign/u })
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

  it("shows setup failed when no provider is connected and audience queries fail", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      NO_DOMAINS,
      http.get(CONTACTS, () => new HttpResponse(null, { status: 500 })),
      http.get(CAMPAIGN_OVERVIEW, () => new HttpResponse(null, { status: 500 }))
    );

    renderWithOrganizations(<SetupSteps />);

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("Your setup didn’t load");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Connect provider" })).toBeNull();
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
        "your provider’s credentials (Amazon SES, Mailgun, Postmark, SendGrid, or SMTP)."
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
        "your provider’s credentials (Amazon SES, Mailgun, Postmark, SendGrid, or SMTP)."
      ),
    }).toStrictEqual({
      domainHint: null,
      providerHint: null,
    });
  });

  it("links to starter templates from Steps 2 and 3, including for members and transactional goals", async () => {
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

  it("adds a test contact idempotently by creating a single-opt-in Test recipients list and completing Step 4", async () => {
    const LIST_ID = "lst_01h455vb4pex5vsknk084sn02q";
    const CONTACT_ID = "cnt_01h455vb4pex5vsknk084sn02q";
    const listPayloads: unknown[] = [];
    const contactPayloads: unknown[] = [];
    let contactCount = 0;

    const confirmationEmail = {
      body: "Confirm your subscription",
      buttonLabel: "Confirm subscription",
      providerConnectionId: null,
      subject: "Confirm your subscription",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      NO_CAMPAIGN_OVERVIEW,
      http.get(CONTACTS, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: contactCount,
        })
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.post(
        "*/api/organizations/:organizationId/lists",
        async ({ request }) => {
          listPayloads.push(await request.json());

          return HttpResponse.json(
            {
              confirmationEmail,
              createdAt: "2026-12-05T10:00:00.000Z",
              doubleOptIn: false,
              id: LIST_ID,
              lastImportedAt: null,
              lastSentAt: null,
              name: "Test recipients",
              signupFormUrl: null,
              subscriptions: { pending: 0, subscribed: 0, unsubscribed: 0 },
            },
            { status: 201 }
          );
        }
      ),
      http.post(CONTACTS, async ({ request }) => {
        contactPayloads.push(await request.json());
        contactCount = 1;

        return HttpResponse.json(
          {
            addressFlags: [],
            addressVerificationStatus: null,
            addressVerifiedAt: null,
            createdAt: "2026-12-05T10:00:00.000Z",
            email: "ada@example.com",
            engagement: {
              bounced: 0,
              clicked: 0,
              complained: 0,
              lastClickedAt: null,
              lastOpenedAt: null,
              lastSentAt: null,
              opened: 0,
              sent: 0,
              unsubscribed: 0,
            },
            fields: {},
            id: CONTACT_ID,
            optedOutAt: null,
            subscriptions: [
              {
                consentSource: "member",
                consentedAt: "2026-12-05T10:00:00.000Z",
                createdAt: "2026-12-05T10:00:00.000Z",
                listId: LIST_ID,
                listName: "Test recipients",
                status: "subscribed",
                updatedAt: "2026-12-05T10:00:00.000Z",
              },
            ],
            suppression: null,
            tags: [],
          },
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

    await expect(
      screen.findByRole("list", {
        name: "Steps to your first campaign, 4 of 5 done",
      })
    ).resolves.toBeTruthy();
  });

  it("reuses an existing Test recipients list and subscribes an existing contact on ContactAlreadyExists", async () => {
    const LIST_ID = "lst_01h455vb4pex5vsknk084sn02r";
    const CONTACT_ID = "cnt_01h455vb4pex5vsknk084sn02r";
    let listCreated = false;
    let addedContacts: unknown;

    const confirmationEmail = {
      body: "Confirm your subscription",
      buttonLabel: "Confirm subscription",
      providerConnectionId: null,
      subject: "Confirm your subscription",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      NO_CAMPAIGN_OVERVIEW,
      http.get(CONTACTS, ({ request }) => {
        const url = new URL(request.url);

        if (url.searchParams.get("search") === "ada@example.com") {
          return HttpResponse.json({
            contacts: [
              {
                addressFlags: [],
                addressVerificationStatus: null,
                addressVerifiedAt: null,
                createdAt: "2026-12-05T10:00:00.000Z",
                email: "ada@example.com",
                engagement: {
                  bounced: 0,
                  clicked: 0,
                  complained: 0,
                  lastClickedAt: null,
                  lastOpenedAt: null,
                  lastSentAt: null,
                  opened: 0,
                  sent: 0,
                  unsubscribed: 0,
                },
                fields: {},
                id: CONTACT_ID,
                optedOutAt: null,
                subscriptions: [],
                suppression: null,
                tags: [],
              },
            ],
            next: null,
            previous: null,
            start: 0,
            total: 1,
          });
        }

        return HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        });
      }),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([
          {
            confirmationEmail,
            createdAt: "2026-12-05T10:00:00.000Z",
            doubleOptIn: false,
            id: LIST_ID,
            lastImportedAt: null,
            lastSentAt: null,
            name: "Test recipients",
            signupFormUrl: null,
            subscriptions: { pending: 0, subscribed: 0, unsubscribed: 0 },
          },
        ])
      ),
      http.post("*/api/organizations/:organizationId/lists", () => {
        listCreated = true;

        return new HttpResponse(null, { status: 500 });
      }),
      http.post(CONTACTS, () =>
        HttpResponse.json({ _tag: "ContactAlreadyExists" }, { status: 409 })
      ),
      http.post(
        `*/api/organizations/:organizationId/lists/${LIST_ID}/subscriptions`,
        async ({ request }) => {
          addedContacts = await request.json();

          return HttpResponse.json({
            added: 1,
            alreadySubscribed: 0,
            leftPending: 0,
            leftUnsubscribed: 0,
          });
        }
      )
    );

    renderWithOrganizations(<SetupSteps />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add a test contact" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add test contact" })
    );

    await vi.waitFor(() => {
      expect(addedContacts).toStrictEqual({ contactIds: [CONTACT_ID] });
    });
    expect(listCreated).toBeFalsy();
  });

  it("shows an error banner when adding a test contact fails", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      NO_CAMPAIGN_OVERVIEW,
      NO_CONTACTS,
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.post(
        "*/api/organizations/:organizationId/lists",
        () => new HttpResponse(null, { status: 500 })
      )
    );

    renderWithOrganizations(<SetupSteps />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add a test contact" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add test contact" })
    );

    await expect(screen.findByRole("alert")).resolves.toBeTruthy();
    expect(
      screen.getByRole("dialog", { name: "Add a test contact" })
    ).toBeTruthy();
  });

  it("creates a fresh single-opt-in Test recipients list instead of reusing a double-opt-in one", async () => {
    const DOUBLE_OPT_IN_LIST_ID = "lst_01h455vb4pex5vsknk084sn02s";
    const NEW_LIST_ID = "lst_01h455vb4pex5vsknk084sn02t";
    const CONTACT_ID = "cnt_01h455vb4pex5vsknk084sn02s";
    const listPayloads: unknown[] = [];
    const contactPayloads: unknown[] = [];

    const confirmationEmail = {
      body: "Confirm your subscription",
      buttonLabel: "Confirm subscription",
      providerConnectionId: null,
      subject: "Confirm your subscription",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      NO_CAMPAIGN_OVERVIEW,
      NO_CONTACTS,
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([
          {
            confirmationEmail,
            createdAt: "2026-12-05T10:00:00.000Z",
            doubleOptIn: true,
            id: DOUBLE_OPT_IN_LIST_ID,
            lastImportedAt: null,
            lastSentAt: null,
            name: "Test recipients",
            signupFormUrl: null,
            subscriptions: { pending: 0, subscribed: 0, unsubscribed: 0 },
          },
        ])
      ),
      http.post(
        "*/api/organizations/:organizationId/lists",
        async ({ request }) => {
          listPayloads.push(await request.json());

          return HttpResponse.json(
            {
              confirmationEmail,
              createdAt: "2026-12-05T10:00:00.000Z",
              doubleOptIn: false,
              id: NEW_LIST_ID,
              lastImportedAt: null,
              lastSentAt: null,
              name: "Test recipients",
              signupFormUrl: null,
              subscriptions: { pending: 0, subscribed: 0, unsubscribed: 0 },
            },
            { status: 201 }
          );
        }
      ),
      http.post(CONTACTS, async ({ request }) => {
        contactPayloads.push(await request.json());

        return HttpResponse.json(
          {
            addressFlags: [],
            addressVerificationStatus: null,
            addressVerifiedAt: null,
            createdAt: "2026-12-05T10:00:00.000Z",
            email: "ada@example.com",
            engagement: {
              bounced: 0,
              clicked: 0,
              complained: 0,
              lastClickedAt: null,
              lastOpenedAt: null,
              lastSentAt: null,
              opened: 0,
              sent: 0,
              unsubscribed: 0,
            },
            fields: {},
            id: CONTACT_ID,
            optedOutAt: null,
            subscriptions: [
              {
                consentSource: "member",
                consentedAt: "2026-12-05T10:00:00.000Z",
                createdAt: "2026-12-05T10:00:00.000Z",
                listId: NEW_LIST_ID,
                listName: "Test recipients",
                status: "subscribed",
                updatedAt: "2026-12-05T10:00:00.000Z",
              },
            ],
            suppression: null,
            tags: [],
          },
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(<SetupSteps />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add a test contact" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add test contact" })
    );

    await vi.waitFor(() => {
      expect(listPayloads).toStrictEqual([
        { doubleOptIn: false, name: "Test recipients" },
      ]);
      expect(contactPayloads).toStrictEqual([
        { email: "ada@example.com", listIds: [NEW_LIST_ID], testContact: true },
      ]);
    });
  });

  it("shows a specific error and keeps the dialog open for suppressed or opted-out existing contacts", async () => {
    const LIST_ID = "lst_01h455vb4pex5vsknk084sn02w";
    const CONTACT_ID = "cnt_01h455vb4pex5vsknk084sn02w";
    let addContactsCalled = false;

    const confirmationEmail = {
      body: "Confirm your subscription",
      buttonLabel: "Confirm subscription",
      providerConnectionId: null,
      subject: "Confirm your subscription",
    };

    const baseExistingContact = {
      addressFlags: [],
      addressVerificationStatus: null,
      addressVerifiedAt: null,
      createdAt: "2026-12-05T10:00:00.000Z",
      email: "ada@example.com",
      engagement: {
        bounced: 0,
        clicked: 0,
        complained: 0,
        lastClickedAt: null,
        lastOpenedAt: null,
        lastSentAt: null,
        opened: 0,
        sent: 0,
        unsubscribed: 0,
      },
      fields: {},
      id: CONTACT_ID,
      subscriptions: [],
      tags: [],
    };

    const setupHandlers = (override: {
      readonly optedOutAt: string | null;
      readonly suppression: {
        readonly createdAt: string;
        readonly id: string;
        readonly reason: string;
      } | null;
    }) => {
      addContactsCalled = false;
      server.use(
        http.get("*/api/organizations", () => HttpResponse.json([ACME])),
        http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
        http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
        NO_CAMPAIGN_OVERVIEW,
        http.get(CONTACTS, ({ request }) => {
          const url = new URL(request.url);

          if (url.searchParams.get("search") === "ada@example.com") {
            return HttpResponse.json({
              contacts: [{ ...baseExistingContact, ...override }],
              next: null,
              previous: null,
              start: 0,
              total: 1,
            });
          }

          return HttpResponse.json({
            contacts: [],
            next: null,
            previous: null,
            start: 0,
            total: 0,
          });
        }),
        http.get("*/api/organizations/:organizationId/lists", () =>
          HttpResponse.json([
            {
              confirmationEmail,
              createdAt: "2026-12-05T10:00:00.000Z",
              doubleOptIn: false,
              id: LIST_ID,
              lastImportedAt: null,
              lastSentAt: null,
              name: "Test recipients",
              signupFormUrl: null,
              subscriptions: { pending: 0, subscribed: 0, unsubscribed: 0 },
            },
          ])
        ),
        http.post(CONTACTS, () =>
          HttpResponse.json({ _tag: "ContactAlreadyExists" }, { status: 409 })
        ),
        http.post(
          `*/api/organizations/:organizationId/lists/${LIST_ID}/subscriptions`,
          () => {
            addContactsCalled = true;

            return HttpResponse.json({
              added: 1,
              alreadySubscribed: 0,
              leftPending: 0,
              leftUnsubscribed: 0,
            });
          }
        )
      );
    };

    setupHandlers({
      optedOutAt: null,
      suppression: {
        createdAt: "2026-12-01T10:00:00.000Z",
        id: "sup_01h455vb4pex5vsknk084sn02q",
        reason: "manual",
      },
    });
    renderWithOrganizations(<SetupSteps />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add a test contact" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add test contact" })
    );

    const suppressedAlert = await screen.findByRole("alert");

    expect({
      addContactsCalled,
      dialogOpen:
        screen.queryByRole("dialog", { name: "Add a test contact" }) !== null,
      text: suppressedAlert.textContent,
    }).toStrictEqual({
      addContactsCalled: false,
      dialogOpen: true,
      text: "This email address is suppressed in this organization and can’t receive test emails. Remove the suppression or use another address.",
    });

    cleanup();
    setupHandlers({
      optedOutAt: "2026-12-02T10:00:00.000Z",
      suppression: null,
    });
    renderWithOrganizations(<SetupSteps />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add a test contact" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add test contact" })
    );

    const optedOutAlert = await screen.findByRole("alert");

    expect({
      addContactsCalled,
      dialogOpen:
        screen.queryByRole("dialog", { name: "Add a test contact" }) !== null,
      text: optedOutAlert.textContent,
    }).toStrictEqual({
      addContactsCalled: false,
      dialogOpen: true,
      text: "This contact has opted out of emails from this organization and can’t be subscribed. Use another email address.",
    });
  });

  it("shows a specific error and keeps the dialog open when addContacts reports leftUnsubscribed or leftPending", async () => {
    const LIST_ID = "lst_01h455vb4pex5vsknk084sn02v";
    const CONTACT_ID = "cnt_01h455vb4pex5vsknk084sn02v";

    const confirmationEmail = {
      body: "Confirm your subscription",
      buttonLabel: "Confirm subscription",
      providerConnectionId: null,
      subject: "Confirm your subscription",
    };

    const setupHandlers = (addResult: {
      readonly leftPending: number;
      readonly leftUnsubscribed: number;
    }) => {
      server.use(
        http.get("*/api/organizations", () => HttpResponse.json([ACME])),
        http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
        http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
        NO_CAMPAIGN_OVERVIEW,
        http.get(CONTACTS, ({ request }) => {
          const url = new URL(request.url);

          if (url.searchParams.get("search") === "ada@example.com") {
            return HttpResponse.json({
              contacts: [
                {
                  addressFlags: [],
                  addressVerificationStatus: null,
                  addressVerifiedAt: null,
                  createdAt: "2026-12-05T10:00:00.000Z",
                  email: "ada@example.com",
                  engagement: {
                    bounced: 0,
                    clicked: 0,
                    complained: 0,
                    lastClickedAt: null,
                    lastOpenedAt: null,
                    lastSentAt: null,
                    opened: 0,
                    sent: 0,
                    unsubscribed: 0,
                  },
                  fields: {},
                  id: CONTACT_ID,
                  optedOutAt: null,
                  subscriptions: [],
                  suppression: null,
                  tags: [],
                },
              ],
              next: null,
              previous: null,
              start: 0,
              total: 1,
            });
          }

          return HttpResponse.json({
            contacts: [],
            next: null,
            previous: null,
            start: 0,
            total: 0,
          });
        }),
        http.get("*/api/organizations/:organizationId/lists", () =>
          HttpResponse.json([
            {
              confirmationEmail,
              createdAt: "2026-12-05T10:00:00.000Z",
              doubleOptIn: false,
              id: LIST_ID,
              lastImportedAt: null,
              lastSentAt: null,
              name: "Test recipients",
              signupFormUrl: null,
              subscriptions: { pending: 0, subscribed: 0, unsubscribed: 0 },
            },
          ])
        ),
        http.post(CONTACTS, () =>
          HttpResponse.json({ _tag: "ContactAlreadyExists" }, { status: 409 })
        ),
        http.post(
          `*/api/organizations/:organizationId/lists/${LIST_ID}/subscriptions`,
          () =>
            HttpResponse.json({
              added: 0,
              alreadySubscribed: 0,
              leftPending: addResult.leftPending,
              leftUnsubscribed: addResult.leftUnsubscribed,
            })
        )
      );
    };

    setupHandlers({ leftPending: 0, leftUnsubscribed: 1 });
    renderWithOrganizations(<SetupSteps />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add a test contact" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add test contact" })
    );

    const unsubscribedAlert = await screen.findByRole("alert");

    expect({
      dialogOpen:
        screen.queryByRole("dialog", { name: "Add a test contact" }) !== null,
      text: unsubscribedAlert.textContent,
    }).toStrictEqual({
      dialogOpen: true,
      text: "This contact previously unsubscribed from Test recipients. Use another email address or pick a different list.",
    });

    cleanup();
    setupHandlers({ leftPending: 1, leftUnsubscribed: 0 });
    renderWithOrganizations(<SetupSteps />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add a test contact" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add test contact" })
    );

    const pendingAlert = await screen.findByRole("alert");

    expect({
      dialogOpen:
        screen.queryByRole("dialog", { name: "Add a test contact" }) !== null,
      text: pendingAlert.textContent,
    }).toStrictEqual({
      dialogOpen: true,
      text: "This contact is still pending confirmation on Test recipients. Confirm their subscription or use another email address.",
    });
  });

  it("hides Add a test contact on the transactional onboarding track", async () => {
    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, onboardingGoal: "transactional_api" }])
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
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByRole("link", { name: "Create API key" })
    ).resolves.toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Add a test contact" })
    ).toBeNull();
  });

  it("unlocks Step 4 with a single primary CTA and no Waiting on DNS chip while Step 3 waits on DNS", async () => {
    let domains: readonly object[] = [ACME_DOMAIN_HELD];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json(domains)),
      NO_CONTACTS,
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    const dnsLink = await screen.findByRole("link", {
      name: "See its DNS records",
    });

    const importLink = screen.getByRole("link", { name: "Import CSV" });

    expect({
      dnsIsPrimary: dnsLink.className.includes("--kumo-button-emphasis-bg"),
      importIsPrimary: importLink.className.includes(
        "--kumo-button-emphasis-bg"
      ),
      suppressionsHref: screen
        .getByRole("link", { name: "Import suppressions" })
        .getAttribute("href"),
      waitingChipGone: screen.queryByText(/Waiting on DNS/u) === null,
    }).toStrictEqual({
      dnsIsPrimary: false,
      importIsPrimary: true,
      suppressionsHref: "/suppressions",
      waitingChipGone: true,
    });

    cleanup();
    domains = [];

    renderWithOrganizations(<SetupSteps />);

    const addDomainLink = await screen.findByRole("link", {
      name: "Add your domain",
    });

    const importSecondaryLink = screen.getByRole("link", {
      name: "Import CSV",
    });

    expect({
      addDomainIsPrimary: addDomainLink.className.includes(
        "--kumo-button-emphasis-bg"
      ),
      importIsPrimary: importSecondaryLink.className.includes(
        "--kumo-button-emphasis-bg"
      ),
    }).toStrictEqual({
      addDomainIsPrimary: true,
      importIsPrimary: false,
    });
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

  it("lets the user pick an existing list in TestContactDialog and counts published signup forms as Step 4 done", async () => {
    const EXISTING_LIST_ID = "lst_01h455vb4pex5vsknk084sn02z";
    const contactPayloads: unknown[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([
          {
            confirmationEmail: {
              body: "Confirm",
              buttonLabel: "Confirm",
              providerConnectionId: null,
              subject: "Confirm",
            },
            createdAt: "2026-11-01T09:00:00.000Z",
            doubleOptIn: false,
            id: EXISTING_LIST_ID,
            lastImportedAt: null,
            lastSentAt: null,
            name: "VIP Readers",
            signupFormUrl: null,
            subscriptions: { pending: 0, subscribed: 0, unsubscribed: 0 },
          },
        ])
      ),
      http.post(
        "*/api/organizations/:organizationId/contacts",
        async ({ request }) => {
          contactPayloads.push(await request.json());

          return HttpResponse.json(
            {
              addressFlags: [],
              consentSource: "member",
              createdAt: "2026-12-05T10:00:00.000Z",
              email: "ada@example.com",
              engagement: {
                clicked: 0,
                lastClickedAt: null,
                lastOpenedAt: null,
                lastSentAt: null,
                opened: 0,
                sent: 0,
                unsubscribed: 0,
              },
              fields: {},
              id: "ctc_01h455vb4pex5vsknk084sn02q",
              optedOutAt: null,
              subscriptions: [],
              suppression: null,
              tags: [],
            },
            { status: 201 }
          );
        }
      ),
      NO_CONTACTS,
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add a test contact" })
    );
    await screen.findByRole("dialog", { name: "Add a test contact" });

    const listSelect = screen.getByLabelText("List");

    fireEvent.click(listSelect);

    const vipOption = await screen.findByRole("option", {
      name: "VIP Readers",
    });

    fireEvent.pointerDown(vipOption, { pointerType: "mouse" });
    fireEvent.pointerUp(vipOption, { pointerType: "mouse" });
    fireEvent.click(vipOption);
    fireEvent.click(screen.getByRole("button", { name: "Add test contact" }));

    await expect
      .poll(() => contactPayloads)
      .toStrictEqual([
        {
          email: "ada@example.com",
          listIds: [EXISTING_LIST_ID],
          testContact: true,
        },
      ]);

    cleanup();

    server.use(
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([
          {
            confirmationEmail: {
              body: "Confirm",
              buttonLabel: "Confirm",
              providerConnectionId: null,
              subject: "Confirm",
            },
            createdAt: "2026-11-01T09:00:00.000Z",
            doubleOptIn: false,
            id: EXISTING_LIST_ID,
            lastImportedAt: null,
            lastSentAt: null,
            name: "VIP Readers",
            signupFormUrl: "https://forms.acme.example/vip",
            subscriptions: { pending: 0, subscribed: 0, unsubscribed: 0 },
          },
        ])
      )
    );

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByText(/Signup form published\./u)
    ).resolves.toBeDefined();
  });

  it("renders the phone-only desktop handoff copy-link helper on Step 3 and copies the URL", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD])),
      NO_CONTACTS,
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    const copyButton = await screen.findByRole("button", {
      name: "Copy link to finish DNS on desktop",
    });

    expect(copyButton.className).toContain("hidden");
    expect(copyButton.className).toContain("max-sm:inline-flex");

    fireEvent.click(copyButton);

    await expect(
      screen.findByRole("button", { name: "Copied" })
    ).resolves.toBeDefined();
    await expect(navigator.clipboard.readText()).resolves.toBe(
      window.location.href
    );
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

  it("surfaces API key load failures on early transactional setup steps", async () => {
    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, onboardingGoal: "transactional_api" }])
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      NO_DOMAINS,
      http.get("*/api/organizations/:organizationId/api-keys", () =>
        HttpResponse.error()
      ),
      NO_CAMPAIGN_OVERVIEW
    );

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByText("Your setup didn’t load")
    ).resolves.toBeDefined();
  });

  it("surfaces transactional load failures on default-goal zero-campaign organizations", async () => {
    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, onboardingGoal: null }])
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      NO_CONTACTS,
      NO_CAMPAIGN_OVERVIEW,
      http.get("*/api/organizations/:organizationId/transactional", () =>
        HttpResponse.error()
      )
    );

    renderWithOrganizations(<SetupSteps />);

    await expect(
      screen.findByText("Your setup didn’t load")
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
      screen.findByRole("link", { name: "Connect provider" })
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Switch to Bolt" }));

    await expect(
      screen.findByText("Loading your setup")
    ).resolves.toBeDefined();

    Deferred.doneUnsafe(boltLists, Effect.succeed(true));
    Deferred.doneUnsafe(boltTransactional, Effect.succeed(true));

    await expect(
      screen.findByRole("link", { name: "Connect provider" })
    ).resolves.toBeDefined();
  });

  it("graduates a migrate_list organization to HomeOverview when it has zero campaigns and transactional sends", async () => {
    const migrateOrg = { ...ACME, onboardingGoal: "migrate_list" as const };
    let txCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([migrateOrg])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      NO_CAMPAIGN_OVERVIEW,
      NO_CONTACTS,
      http.get(CAMPAIGNS, () =>
        HttpResponse.json({
          campaigns: [],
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
      http.get("*/api/organizations/:organizationId/api-keys", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/transactional", () => {
        txCalls += 1;

        return HttpResponse.json({
          messages: [],
          next: null,
          previous: null,
          start: 0,
          total: 2,
        });
      })
    );

    renderWithOrganizations(<Home />);

    await expect(
      screen.findByText("Recent transactional")
    ).resolves.toBeDefined();
    expect(txCalls).toBeGreaterThanOrEqual(1);
  });

  it("surfaces a failed lists query in campaign setup and retries lists on Try again", async () => {
    let listCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      NO_CAMPAIGN_OVERVIEW,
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
});
