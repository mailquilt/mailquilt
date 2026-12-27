import { ListIdSchema, Organization } from "@repo/domain";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { GrowthAnalyticsPage } from "./growth-analytics-page.tsx";
import type { GrowthAnalyticsSearch } from "./growth-analytics-page.tsx";

const ORG = Schema.decodeUnknownSync(Organization)(ACME);

const SAMPLE_LISTS = [
  {
    confirmationEmail: {
      body: "Confirm",
      buttonLabel: "Confirm",
      providerConnectionId: null,
      subject: "Confirm",
    },
    createdAt: "2026-11-01T00:00:00.000Z",
    doubleOptIn: false,
    id: "lst_01h455vb4pex5vsknk084sn02q",
    lastImportedAt: null,
    lastSentAt: null,
    name: "Weekly Dispatch",
    signupFormUrl: null,
    subscriptions: { pending: 0, subscribed: 420, unsubscribed: 4 },
  },
];

const SAMPLE_ANALYTICS = {
  engagementSeries: [
    {
      botClicked: 8,
      bounced: 1,
      date: "2026-03-30",
      humanClicked: 40,
      opened: 180,
      sent: 400,
    },
    {
      botClicked: 12,
      bounced: 2,
      date: "2026-04-01",
      humanClicked: 55,
      opened: 210,
      sent: 450,
    },
  ],
  growthSeries: [
    {
      bounced: 1,
      complained: 0,
      date: "2026-03-30",
      netGrowth: 21,
      newContacts: 25,
      optedOut: 1,
      unsubscribed: 2,
    },
    {
      bounced: 0,
      complained: 0,
      date: "2026-04-01",
      netGrowth: 31,
      newContacts: 35,
      optedOut: 1,
      unsubscribed: 3,
    },
  ],
  listId: null,
  summary: {
    activeSubscribedContacts: 1240,
    bounced: 1,
    complained: 0,
    growthRate: 0.0438,
    netDelta: 52,
    newContacts: 60,
    optedOut: 2,
    totalBotClicked: 20,
    totalHumanClicked: 95,
    totalOpened: 390,
    totalSent: 850,
    unsubscribed: 5,
    verifiedHumanCtr: 0.1118,
  },
  topCampaigns: [
    {
      humanClickRate: 0.142,
      id: "cmp_01h455vb4pex5vsknk084sn02q",
      name: "Spring single-origin harvest",
      openRate: 0.54,
      sentAt: "2026-04-01T10:00:00.000Z",
      sentCount: 450,
    },
  ],
  windowDays: 30,
};

describe(GrowthAnalyticsPage, () => {
  afterEach(cleanup);

  it("renders KPI summary, SVG charts, top campaigns table, and timeframe switching", async () => {
    const searches: GrowthAnalyticsSearch[] = [];

    server.use(
      organizationsHandler(),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json(SAMPLE_LISTS)
      ),
      http.get("*/api/organizations/:organizationId/analytics/growth", () =>
        HttpResponse.json(SAMPLE_ANALYTICS)
      )
    );

    renderWithOrganizations(
      <GrowthAnalyticsPage
        onSearch={(next) => searches.push(next)}
        organization={ORG}
        search={{}}
      />
    );

    await expect(
      screen.findByText("Spring single-origin harvest")
    ).resolves.toBeDefined();

    expect({
      active: screen.queryByText("1,240") !== null,
      ctr: screen.queryByText("11.2%") !== null,
      engagementChart:
        screen.queryByRole("figure", {
          name: "Daily email opens, verified human clicks, and filtered bot clicks over the last 30 days",
        }) !== null,
      growthChart:
        screen.queryByRole("figure", {
          name: "Daily subscriber growth and churn over the last 30 days",
        }) !== null,
      netDelta: screen.queryByText("+52") !== null,
    }).toStrictEqual({
      active: true,
      ctr: true,
      engagementChart: true,
      growthChart: true,
      netDelta: true,
    });

    fireEvent.click(screen.getByRole("tab", { name: "90 days" }));
    expect(searches).toStrictEqual([{ days: "90" }]);
  });

  it("renders load error with retry action when analytics fails", async () => {
    server.use(
      organizationsHandler(),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json(SAMPLE_LISTS)
      ),
      http.get("*/api/organizations/:organizationId/analytics/growth", () =>
        HttpResponse.json({ _tag: "ServiceUnavailable" }, { status: 503 })
      )
    );

    renderWithOrganizations(
      <GrowthAnalyticsPage onSearch={() => {}} organization={ORG} search={{}} />
    );

    await expect(
      screen.findByText("Growth analytics didn’t load")
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  });

  it("renders calm zero-data states and daily tabular breakdowns when no activity exists", async () => {
    server.use(
      organizationsHandler(),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json(SAMPLE_LISTS)
      ),
      http.get("*/api/organizations/:organizationId/analytics/growth", () =>
        HttpResponse.json({
          engagementSeries: [
            {
              botClicked: 0,
              bounced: 0,
              date: "2026-04-01",
              humanClicked: 0,
              opened: 0,
              sent: 0,
            },
          ],
          growthSeries: [
            {
              bounced: 0,
              complained: 0,
              date: "2026-04-01",
              netGrowth: 0,
              newContacts: 0,
              optedOut: 0,
              unsubscribed: 0,
            },
          ],
          listId: null,
          summary: {
            activeSubscribedContacts: 0,
            bounced: 0,
            complained: 0,
            growthRate: 0,
            netDelta: 0,
            newContacts: 0,
            optedOut: 0,
            totalBotClicked: 0,
            totalHumanClicked: 0,
            totalOpened: 0,
            totalSent: 0,
            unsubscribed: 0,
            verifiedHumanCtr: 0,
          },
          topCampaigns: [],
          windowDays: 30,
        })
      )
    );

    renderWithOrganizations(
      <GrowthAnalyticsPage onSearch={() => {}} organization={ORG} search={{}} />
    );

    await expect(
      screen.findByText(
        "No subscriber additions or churn recorded in the last 30 days."
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "No opens, clicks, or bounces recorded in the last 30 days."
      )
    ).toBeDefined();
    expect(screen.getByText("Daily growth breakdown (1 days)")).toBeDefined();
    expect(
      screen.getByText("Daily engagement breakdown (1 days)")
    ).toBeDefined();
  });

  it("shows honest list filter states instead of All lists when listId is set and lists fail or omit it", async () => {
    const selectedListId = "lst_01h455vb4pex5vsknk084sn02r";
    let failLists = true;

    server.use(
      organizationsHandler(),
      http.get("*/api/organizations/:organizationId/lists", () =>
        failLists
          ? HttpResponse.json({ _tag: "ServiceUnavailable" }, { status: 503 })
          : HttpResponse.json(SAMPLE_LISTS)
      ),
      http.get("*/api/organizations/:organizationId/analytics/growth", () =>
        HttpResponse.json({
          ...SAMPLE_ANALYTICS,
          listId: selectedListId,
        })
      )
    );

    renderWithOrganizations(
      <GrowthAnalyticsPage
        onSearch={() => {}}
        organization={ORG}
        search={{ listId: ListIdSchema.make(selectedListId) }}
      />
    );

    await expect(
      screen.findByText(
        "List names didn’t load. Analytics are still filtered to the selected list."
      )
    ).resolves.toBeDefined();
    expect(screen.queryByRole("button", { name: /All lists/u })).toBeNull();
    expect(
      screen.getByRole("button", { name: /Selected list/u })
    ).toBeDefined();

    failLists = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await expect(
      screen.findByRole("button", { name: /Unavailable list/u })
    ).resolves.toBeDefined();
    expect(screen.queryByRole("button", { name: /All lists/u })).toBeNull();
  });
});
