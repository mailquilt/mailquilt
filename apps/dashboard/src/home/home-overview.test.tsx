import {
  ListIdSchema,
  Organization,
  ProviderConnectionIdSchema,
} from "@repo/domain";
import { fireEvent, screen } from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { beforeEach, describe, expect, it } from "vitest";

import {
  useCreateCampaign,
  useRefreshCampaignPages,
} from "../campaigns/campaigns-api.ts";
import { ACME_DOMAIN, ACME_DOMAIN_HELD } from "../domains/test-domains.ts";
import {
  ACME,
  BOLT,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { HomeOverview } from "./home-overview.tsx";

const organization = Schema.decodeSync(Organization)(ACME);
const boltOrganization = Schema.decodeSync(Organization)(BOLT);

const WEEKLY_LIST_ID = "lst_01h455vb4pex5vsknk084sn02q";

const HELD_SECOND_DOMAIN = {
  ...ACME_DOMAIN_HELD,
  domain: "mail.acme.example",
  id: "sdm_01h455vb4pex5vsknk084sn02r",
};

const POSTMARK = {
  bounceMailbox: null,
  createdAt: "2026-11-22T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: 120,
  from: { email: "news@acme.example", name: "Acme" },
  id: "pcn_01h455vb4pex5vsknk084sn02q",
  name: "Postmark",
  provider: "smtp",
  signsIn: true,
  webhookConfigured: false,
  smtp: { host: "smtp.postmarkapp.com", port: 587, security: "starttls" },
};

const LISTS = [
  {
    confirmationEmail: {
      body: "Confirm",
      buttonLabel: "Confirm",
      providerConnectionId: null,
      subject: "Confirm",
    },
    createdAt: "2026-11-01T09:00:00.000Z",
    doubleOptIn: false,
    id: WEEKLY_LIST_ID,
    lastImportedAt: null,
    lastSentAt: null,
    name: "Weekly Dispatch",
    signupFormUrl: null,
    subscriptions: { pending: 2, subscribed: 420, unsubscribed: 5 },
  },
  {
    confirmationEmail: {
      body: "Confirm",
      buttonLabel: "Confirm",
      providerConnectionId: null,
      subject: "Confirm",
    },
    createdAt: "2026-11-02T09:00:00.000Z",
    doubleOptIn: true,
    id: "lst_01h455vb4pex5vsknk084sn02r",
    lastImportedAt: null,
    lastSentAt: null,
    name: "Product Updates",
    signupFormUrl: null,
    subscriptions: { pending: 0, subscribed: 180, unsubscribed: 1 },
  },
];

const CAMPAIGNS = [
  {
    createdAt: "2026-12-07T09:00:00.000Z",
    excludedListIds: [],
    excludedSegmentIds: [],
    from: { email: "news@acme.example", name: "Acme" },
    id: "cmp_01h455vb4pex5vsknk084sn02r",
    listIds: [WEEKLY_LIST_ID],
    pauseDetail: null,
    pauseReason: null,
    providerConnectionId: POSTMARK.id,
    recipients: { failed: 0, sent: 0, total: 0 },
    replyTo: null,
    sampleEvaluateAt: null,
    sampleEvaluatedAt: null,
    sampleFirst: false,
    sampleSize: null,
    schedule: {
      at: "2026-12-15T15:00:00.000Z",
      missed: null,
      timeZone: "America/Los_Angeles",
    },
    segmentIds: [],
    sendingStartedAt: null,
    sentAt: null,
    status: "scheduled",
    subject: "Holiday shipping cutoffs",
    trackClicks: false,
    trackOpens: false,
  },
  {
    createdAt: "2026-12-06T09:00:00.000Z",
    excludedListIds: [],
    excludedSegmentIds: [],
    from: { email: "news@acme.example", name: "Acme" },
    id: "cmp_01h455vb4pex5vsknk084sn02s",
    listIds: [WEEKLY_LIST_ID],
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
    subject: "Winter blend notes",
    trackClicks: false,
    trackOpens: false,
  },
  {
    createdAt: "2026-12-01T09:00:00.000Z",
    excludedListIds: [],
    excludedSegmentIds: [],
    from: { email: "news@acme.example", name: "Acme" },
    id: "cmp_01h455vb4pex5vsknk084sn02q",
    listIds: [WEEKLY_LIST_ID],
    pauseDetail: null,
    pauseReason: null,
    providerConnectionId: POSTMARK.id,
    recipients: { failed: 2, sent: 418, total: 420 },
    replyTo: null,
    sampleEvaluateAt: null,
    sampleEvaluatedAt: null,
    sampleFirst: false,
    sampleSize: null,
    schedule: null,
    segmentIds: [],
    sendingStartedAt: "2026-12-01T09:05:00.000Z",
    sentAt: "2026-12-01T09:06:00.000Z",
    status: "sent",
    subject: "December issue",
    trackClicks: false,
    trackOpens: false,
  },
];

const CAMPAIGN_OVERVIEW = {
  delivered: { campaigns: 1, sent: 418, total: 420 },
  drafts: 1,
  hasActiveCampaign: true,
  nextScheduled: {
    id: "cmp_01h455vb4pex5vsknk084sn02r",
    schedule: {
      at: "2026-12-15T15:00:00.000Z",
      missed: null,
      timeZone: "America/Los_Angeles",
    },
    subject: "Holiday shipping cutoffs",
  },
  total: CAMPAIGNS.length,
};

const mockOverviewApis = (domains: readonly object[] = [ACME_DOMAIN]) => {
  server.use(
    http.get("*/api/organizations", () => HttpResponse.json([ACME])),
    http.get("*/api/organizations/:organizationId/contacts", () =>
      HttpResponse.json({
        contacts: [],
        next: null,
        previous: null,
        start: 0,
        total: 512,
      })
    ),
    http.get("*/api/organizations/:organizationId/campaigns", () =>
      HttpResponse.json({
        campaigns: CAMPAIGNS,
        next: null,
        previous: null,
        start: 0,
        total: CAMPAIGNS.length,
      })
    ),
    http.get("*/api/organizations/:organizationId/campaigns/overview", () =>
      HttpResponse.json(CAMPAIGN_OVERVIEW)
    ),
    http.get("*/api/organizations/:organizationId/lists", () =>
      HttpResponse.json(LISTS)
    ),
    http.get("*/api/organizations/:organizationId/suppressions", () =>
      HttpResponse.json({
        next: null,
        previous: null,
        start: 0,
        suppressions: [],
        total: 3,
      })
    ),
    http.get("*/api/organizations/:organizationId/provider-connections", () =>
      HttpResponse.json([POSTMARK])
    ),
    http.get("*/api/organizations/:organizationId/sending-domains", () =>
      HttpResponse.json(domains)
    )
  );
};

const SwitchableOverview = () => {
  const [active, setActive] = useState(organization);

  return (
    <>
      <button onClick={() => setActive(boltOrganization)} type="button">
        Switch to Bolt
      </button>
      <HomeOverview organization={active} />
    </>
  );
};

const RefreshAndCreateOverview = () => {
  const createCampaign = useCreateCampaign(organization.id);
  const refreshPages = useRefreshCampaignPages(organization.id);

  return (
    <>
      <button
        onClick={() => {
          createCampaign.mutate({
            excludedListIds: [],
            from: { email: "news@acme.example", name: "Acme" },
            html: "<p>Hello</p>",
            listIds: [ListIdSchema.make(WEEKLY_LIST_ID)],
            providerConnectionId: ProviderConnectionIdSchema.make(POSTMARK.id),
            subject: "New draft",
          });
        }}
        type="button"
      >
        Create draft
      </button>
      <button
        onClick={() => {
          void refreshPages();
        }}
        type="button"
      >
        Refresh campaigns
      </button>
      <HomeOverview organization={organization} />
    </>
  );
};

describe(HomeOverview, () => {
  beforeEach(() => {
    server.use(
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

  it("shows audience, delivery totals, and recent campaigns", async () => {
    mockOverviewApis([ACME_DOMAIN]);

    renderWithOrganizations(<HomeOverview organization={organization} />);

    await expect(screen.findByText("512")).resolves.toBeDefined();
    expect(screen.getByText("418")).toBeDefined();
    expect(screen.getByText("Holiday shipping cutoffs")).toBeDefined();
    expect(screen.getByText("Winter blend notes")).toBeDefined();
    expect(screen.getByText("December issue")).toBeDefined();
  });

  it("shows lists breakdown and healthy sending setup without a DNS alert banner", async () => {
    mockOverviewApis([ACME_DOMAIN]);

    renderWithOrganizations(<HomeOverview organization={organization} />);

    await expect(screen.findByText("Weekly Dispatch")).resolves.toBeDefined();
    expect(screen.getByText("Product Updates")).toBeDefined();
    expect(screen.getByText("Postmark")).toBeDefined();
    expect(screen.getByText("All domains passing")).toBeDefined();
    expect(screen.queryByRole("link", { name: "Fix DNS records" })).toBeNull();
  });

  it("renders a calm header description, Manage link, and 3-segment makeup bars for lists", async () => {
    mockOverviewApis([ACME_DOMAIN]);

    renderWithOrganizations(<HomeOverview organization={organization} />);

    await expect(
      screen.findByText("Audience, recent sends, and sending setup.")
    ).resolves.toBeDefined();
    expect(screen.queryByText(/Welcome back/u)).toBeNull();
    expect(
      screen.getByRole("link", { name: "Manage" }).getAttribute("href")
    ).toBe("/lists");
    expect({
      bars: document.querySelectorAll(".mq-makeup").length,
      pending: document.querySelectorAll(
        '.mq-makeup > i[data-status="pending"]'
      ).length,
      subscribed: document.querySelectorAll(
        '.mq-makeup > i[data-status="subscribed"]'
      ).length,
      unsubscribed: document.querySelectorAll(
        '.mq-makeup > i[data-status="unsubscribed"]'
      ).length,
    }).toStrictEqual({
      bars: 2,
      pending: 1,
      subscribed: 2,
      unsubscribed: 2,
    });
  });

  it("shows a DNS alert banner with a direct fix link when a sending domain is blocked", async () => {
    mockOverviewApis([ACME_DOMAIN, HELD_SECOND_DOMAIN]);

    renderWithOrganizations(<HomeOverview organization={organization} />);

    const fixLink = await screen.findByRole("link", {
      name: "Fix DNS records",
    });

    expect(fixLink.getAttribute("href")).toBe(
      `/domains/${HELD_SECOND_DOMAIN.id}`
    );
    expect(screen.getByText("1 domain needs DNS fixes")).toBeDefined();
  });

  it("matches RecentCampaignRow delivery rate for a cancelled 10/1,000 campaign", async () => {
    const cancelled = {
      createdAt: "2026-12-01T09:00:00.000Z",
      excludedListIds: [],
      excludedSegmentIds: [],
      from: { email: "news@acme.example", name: "Acme" },
      id: "cmp_01h455vb4pex5vsknk084sn02q",
      listIds: [WEEKLY_LIST_ID],
      pauseDetail: null,
      pauseReason: null,
      providerConnectionId: POSTMARK.id,
      recipients: { failed: 0, sent: 10, total: 1000 },
      replyTo: null,
      sampleEvaluateAt: null,
      sampleEvaluatedAt: null,
      sampleFirst: false,
      sampleSize: null,
      schedule: null,
      segmentIds: [],
      sendingStartedAt: "2026-12-01T09:05:00.000Z",
      sentAt: null,
      status: "cancelled",
      subject: "Partial send",
      trackClicks: false,
      trackOpens: false,
    };

    mockOverviewApis([ACME_DOMAIN]);
    server.use(
      http.get("*/api/organizations/:organizationId/campaigns", () =>
        HttpResponse.json({
          campaigns: [cancelled],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get("*/api/organizations/:organizationId/campaigns/overview", () =>
        HttpResponse.json({
          delivered: { campaigns: 1, sent: 10, total: 1000 },
          drafts: 0,
          hasActiveCampaign: false,
          nextScheduled: null,
          total: 1,
        })
      )
    );

    renderWithOrganizations(<HomeOverview organization={organization} />);

    await expect(screen.findByText("Partial send")).resolves.toBeDefined();
    expect(screen.getByText("10")).toBeDefined();
    expect(screen.getByText("1.0% across 1 campaign")).toBeDefined();
    expect(screen.getByText("10 / 1,000")).toBeDefined();
    expect(screen.getByText("1.0% sent")).toBeDefined();
  });

  it("renders 0% instead of NaN when delivered recipients total is 0", async () => {
    const zeroTotal = {
      createdAt: "2026-12-01T09:00:00.000Z",
      excludedListIds: [],
      excludedSegmentIds: [],
      from: { email: "news@acme.example", name: "Acme" },
      id: "cmp_01h455vb4pex5vsknk084sn02z",
      listIds: [WEEKLY_LIST_ID],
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
      sendingStartedAt: "2026-12-01T09:05:00.000Z",
      sentAt: null,
      status: "cancelled",
      subject: "Zero recipient send",
      trackClicks: false,
      trackOpens: false,
    };

    mockOverviewApis([ACME_DOMAIN]);
    server.use(
      http.get("*/api/organizations/:organizationId/campaigns", () =>
        HttpResponse.json({
          campaigns: [zeroTotal],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get("*/api/organizations/:organizationId/campaigns/overview", () =>
        HttpResponse.json({
          delivered: { campaigns: 1, sent: 0, total: 0 },
          drafts: 0,
          hasActiveCampaign: false,
          nextScheduled: null,
          total: 1,
        })
      )
    );

    renderWithOrganizations(<HomeOverview organization={organization} />);

    await expect(
      screen.findByText("Zero recipient send")
    ).resolves.toBeDefined();
    expect(screen.getByText("0% across 1 campaign")).toBeDefined();
    expect(screen.queryByText(/NaN/u)).toBeNull();
  });

  it("does not flash the previous Organization's overview metrics while switching Organizations", async () => {
    const boltCampaignsGate = Deferred.makeUnsafe<boolean>();

    mockOverviewApis([ACME_DOMAIN]);
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME, BOLT])),
      http.get(
        "*/api/organizations/:organizationId/campaigns",
        async ({ params }) => {
          if (params.organizationId === BOLT.id) {
            await Effect.runPromise(Deferred.await(boltCampaignsGate));

            return HttpResponse.json({
              campaigns: [],
              next: null,
              previous: null,
              start: 0,
              total: 0,
            });
          }

          return HttpResponse.json({
            campaigns: CAMPAIGNS,
            next: null,
            previous: null,
            start: 0,
            total: CAMPAIGNS.length,
          });
        }
      ),
      http.get(
        "*/api/organizations/:organizationId/campaigns/overview",
        ({ params }) =>
          HttpResponse.json(
            params.organizationId === BOLT.id
              ? {
                  delivered: { campaigns: 0, sent: 0, total: 0 },
                  drafts: 0,
                  hasActiveCampaign: false,
                  nextScheduled: null,
                  total: 0,
                }
              : CAMPAIGN_OVERVIEW
          )
      )
    );

    renderWithOrganizations(<SwitchableOverview />);

    await screen.findByText("December issue");
    expect(screen.getByText("418")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Switch to Bolt" }));

    await expect(
      screen.findByText("Loading your overview")
    ).resolves.toBeDefined();
    expect(screen.queryByText("December issue")).toBeNull();
    expect(screen.queryByText("418")).toBeNull();

    Deferred.doneUnsafe(boltCampaignsGate, Effect.succeed(true));

    await expect(screen.findByText("No campaigns yet.")).resolves.toBeDefined();
  });

  it("renders Organization-wide overview KPIs even when page 1 contains only newer drafts", async () => {
    const newerDraft = {
      createdAt: "2026-12-08T09:00:00.000Z",
      excludedListIds: [],
      excludedSegmentIds: [],
      from: { email: "news@acme.example", name: "Acme" },
      id: "cmp_01h455vb4pex5vsknk084sn099",
      listIds: [WEEKLY_LIST_ID],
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
      subject: "Newest draft on page 1",
      trackClicks: false,
      trackOpens: false,
    };

    mockOverviewApis([ACME_DOMAIN]);
    server.use(
      http.get("*/api/organizations/:organizationId/campaigns", () =>
        HttpResponse.json({
          campaigns: [newerDraft],
          next: newerDraft.id,
          previous: null,
          start: 0,
          total: 55,
        })
      ),
      http.get("*/api/organizations/:organizationId/campaigns/overview", () =>
        HttpResponse.json({
          delivered: { campaigns: 3, sent: 1200, total: 1250 },
          drafts: 51,
          hasActiveCampaign: true,
          nextScheduled: {
            id: "cmp_01h455vb4pex5vsknk084sn001",
            schedule: {
              at: "2026-12-20T15:00:00.000Z",
              missed: null,
              timeZone: "UTC",
            },
            subject: "Older scheduled past page 1",
          },
          total: 55,
        })
      )
    );

    renderWithOrganizations(<HomeOverview organization={organization} />);

    await expect(
      screen.findByText("Newest draft on page 1")
    ).resolves.toBeDefined();
    expect(screen.getByText("1,200")).toBeDefined();
    expect(screen.getByText("96.0% across 3 campaigns")).toBeDefined();
    expect(screen.getByText(/Older scheduled past page 1/u)).toBeDefined();
    expect(screen.getByText("View all 55")).toBeDefined();
  });

  it("invalidates the campaign overview query on campaign mutations and page refreshes", async () => {
    let overviewCalls = 0;

    mockOverviewApis([ACME_DOMAIN]);
    server.use(
      http.get("*/api/organizations/:organizationId/campaigns/overview", () => {
        overviewCalls += 1;

        return HttpResponse.json({
          ...CAMPAIGN_OVERVIEW,
          delivered: {
            campaigns: 1,
            sent: 418 + overviewCalls,
            total: 420 + overviewCalls,
          },
          nextScheduled: null,
        });
      }),
      http.post("*/api/organizations/:organizationId/campaigns", () =>
        HttpResponse.json(
          {
            ...CAMPAIGNS[1],
            html: "<p>Hello</p>",
            id: "cmp_01h455vb4pex5vsknk084sn09a",
            subject: "New draft",
          },
          { status: 201 }
        )
      )
    );

    renderWithOrganizations(<RefreshAndCreateOverview />);

    await expect(screen.findByText("419")).resolves.toBeDefined();
    const afterInitialLoad = overviewCalls;

    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));

    await expect.poll(() => overviewCalls).toBeGreaterThan(afterInitialLoad);

    const afterCreate = overviewCalls;

    fireEvent.click(screen.getByRole("button", { name: "Refresh campaigns" }));

    await expect.poll(() => overviewCalls).toBeGreaterThan(afterCreate);
  });

  it("keeps LoadFailed mounted and focused when retrying a failed organization overview load", async () => {
    let boltContactCalls = 0;
    const releaseRetry = Effect.runSync(Deferred.make<undefined>());

    mockOverviewApis([ACME_DOMAIN]);
    server.use(
      http.get(`*/api/organizations/${BOLT.id}/contacts`, async () => {
        boltContactCalls += 1;

        if (boltContactCalls === 1) {
          return new HttpResponse(null, { status: 503 });
        }

        await Effect.runPromise(Deferred.await(releaseRetry));

        return HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 12,
        });
      })
    );

    renderWithOrganizations(<SwitchableOverview />);

    await expect(screen.findByText("512")).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Switch to Bolt" }));

    const retry = await screen.findByRole("button", { name: "Try again" });

    retry.focus();
    fireEvent.click(retry);

    await expect
      .poll(() => ({
        active: document.activeElement === retry,
        busy: retry.getAttribute("aria-busy"),
        label: retry.textContent,
        loader: screen.queryByText("Loading your overview"),
      }))
      .toStrictEqual({
        active: true,
        busy: "true",
        label: "Trying again…",
        loader: null,
      });

    Effect.runSync(Deferred.succeed(releaseRetry, undefined));

    await expect(screen.findByText("12")).resolves.toBeDefined();
  });

  it("aligns default provider chips with /providers labels and uses the open hairline ledger strip", async () => {
    mockOverviewApis([ACME_DOMAIN]);

    renderWithOrganizations(<HomeOverview organization={organization} />);

    const campaignsChip = await screen.findByText("Campaigns default");
    const transactionalChip = screen.getByText("Transactional default");

    expect({
      audienceDetail: screen.getByText("2 lists, 3 suppressed").textContent,
      campaignsChip: campaignsChip.className.includes("mq-chip"),
      defaultLabel: screen.queryByText("Default"),
      ledgerCells: document.querySelectorAll(".mq-ledger-cell").length,
      ledgerOpen: document.querySelector(".mq-ledger-open") !== null,
      transactionalChip: transactionalChip.className.includes("mq-chip"),
    }).toStrictEqual({
      audienceDetail: "2 lists, 3 suppressed",
      campaignsChip: true,
      defaultLabel: null,
      ledgerCells: 4,
      ledgerOpen: true,
      transactionalChip: true,
    });
  });

  it("shows alert banners when a mature organization lacks a provider, sending domain, or postal address", async () => {
    mockOverviewApis([]);
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<HomeOverview organization={boltOrganization} />);

    await expect(
      screen.findByRole("link", { name: "Connect provider" })
    ).resolves.toHaveProperty("pathname", "/providers/new");
    expect(
      screen.getByRole("button", { name: "Add postal address" })
    ).toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "Add sending domain" })
        .getAttribute("href")
    ).toBe("/domains/new");
    expect(
      screen.getByText("No sending provider or domains configured yet.")
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Add postal address" }));
    await expect(
      screen.findByRole("dialog", { name: "Add postal address" })
    ).resolves.toBeDefined();
  });
});
