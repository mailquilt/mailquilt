import { Organization } from "@repo/domain";
import { screen } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { ACME_DOMAIN, ACME_DOMAIN_HELD } from "../domains/test-domains.ts";
import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { HomeOverview } from "./home-overview.tsx";

const organization = Schema.decodeSync(Organization)(ACME);

const WEEKLY_LIST_ID = "lst_01h455vb4pex5vsknk084sn02q";

const HELD_SECOND_DOMAIN = {
  ...ACME_DOMAIN_HELD,
  domain: "mail.acme.example",
  id: "sdm_01h455vb4pex5vsknk084sn02r",
};

const POSTMARK = {
  createdAt: "2026-11-22T09:00:00.000Z",
  defaultForCampaigns: true,
  emailsPerMinute: 120,
  from: { email: "news@acme.example", name: "Acme" },
  id: "pcn_01h455vb4pex5vsknk084sn02q",
  name: "Postmark",
  provider: "smtp",
  signsIn: true,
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
    name: "Weekly Dispatch",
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
    name: "Product Updates",
    subscriptions: { pending: 0, subscribed: 180, unsubscribed: 1 },
  },
];

const CAMPAIGNS = [
  {
    createdAt: "2026-12-07T09:00:00.000Z",
    excludedListIds: [],
    from: { email: "news@acme.example", name: "Acme" },
    id: "cmp_01h455vb4pex5vsknk084sn02r",
    listIds: [WEEKLY_LIST_ID],
    providerConnectionId: POSTMARK.id,
    recipients: { failed: 0, sent: 0, total: 0 },
    replyTo: null,
    schedule: {
      at: "2026-12-15T15:00:00.000Z",
      missed: null,
      timeZone: "America/Los_Angeles",
    },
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
    from: { email: "news@acme.example", name: "Acme" },
    id: "cmp_01h455vb4pex5vsknk084sn02s",
    listIds: [WEEKLY_LIST_ID],
    providerConnectionId: POSTMARK.id,
    recipients: { failed: 0, sent: 0, total: 0 },
    replyTo: null,
    schedule: null,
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
    from: { email: "news@acme.example", name: "Acme" },
    id: "cmp_01h455vb4pex5vsknk084sn02q",
    listIds: [WEEKLY_LIST_ID],
    providerConnectionId: POSTMARK.id,
    recipients: { failed: 2, sent: 418, total: 420 },
    replyTo: null,
    schedule: null,
    sendingStartedAt: "2026-12-01T09:05:00.000Z",
    sentAt: "2026-12-01T09:06:00.000Z",
    status: "sent",
    subject: "December issue",
    trackClicks: false,
    trackOpens: false,
  },
];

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

describe(HomeOverview, () => {
  it("shows audience, delivery totals, and recent campaigns", async () => {
    mockOverviewApis([ACME_DOMAIN]);

    renderWithOrganizations(
      <HomeOverview firstName="Ada" organization={organization} />
    );

    await expect(screen.findByText("512")).resolves.toBeDefined();
    expect(screen.getByText("418")).toBeDefined();
    expect(screen.getByText("Holiday shipping cutoffs")).toBeDefined();
    expect(screen.getByText("Winter blend notes")).toBeDefined();
    expect(screen.getByText("December issue")).toBeDefined();
  });

  it("shows lists breakdown and healthy sending setup without a DNS alert banner", async () => {
    mockOverviewApis([ACME_DOMAIN]);

    renderWithOrganizations(
      <HomeOverview firstName="Ada" organization={organization} />
    );

    await expect(screen.findByText("Weekly Dispatch")).resolves.toBeDefined();
    expect(screen.getByText("Product Updates")).toBeDefined();
    expect(screen.getByText("Postmark")).toBeDefined();
    expect(screen.getByText("All domains passing")).toBeDefined();
    expect(screen.queryByRole("link", { name: "Fix DNS records" })).toBeNull();
  });

  it("shows a DNS alert banner with a direct fix link when a sending domain is blocked", async () => {
    mockOverviewApis([ACME_DOMAIN, HELD_SECOND_DOMAIN]);

    renderWithOrganizations(
      <HomeOverview firstName="Ada" organization={organization} />
    );

    const fixLink = await screen.findByRole("link", {
      name: "Fix DNS records",
    });

    expect(fixLink.getAttribute("href")).toBe(
      `/domains/${HELD_SECOND_DOMAIN.id}`
    );
    expect(screen.getByText("1 domain needs DNS fixes")).toBeDefined();
  });
});
