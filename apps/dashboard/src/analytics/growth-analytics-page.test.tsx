import { ListIdSchema, Organization } from "@repo/domain";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { Predicate, Schema } from "effect";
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
import {
  buildEngagementTrendsOption,
  buildSubscriberGrowthOption,
} from "./growth-charts.tsx";

const ORG = Schema.decodeUnknownSync(Organization)(ACME);

const LONG_LIST_NAME =
  "Quarterly Single-Origin Roaster & Wholesale Tasting Notes Dispatch List";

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
    publicTopicDescription: null,
    publicTopicEnabled: false,
    signupFormUrl: null,
    subscriptions: { pending: 0, subscribed: 420, unsubscribed: 4 },
  },
  {
    confirmationEmail: {
      body: "Confirm",
      buttonLabel: "Confirm",
      providerConnectionId: null,
      subject: "Confirm",
    },
    createdAt: "2026-11-02T00:00:00.000Z",
    doubleOptIn: false,
    id: "lst_01h455vb4pex5vsknk084sn02z",
    lastImportedAt: null,
    lastSentAt: null,
    name: LONG_LIST_NAME,
    publicTopicDescription: null,
    publicTopicEnabled: false,
    signupFormUrl: null,
    subscriptions: { pending: 0, subscribed: 85, unsubscribed: 1 },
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
  from: "2026-03-03",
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
  timeZone: "UTC",
  to: "2026-04-01",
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

  it("renders KPI summary, lazy Kumo/ECharts chart regions, DateRangePicker + list filter, passes tz, and updates URL search", async () => {
    const searches: GrowthAnalyticsSearch[] = [];
    const seenUrls: URL[] = [];

    server.use(
      organizationsHandler(),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json(SAMPLE_LISTS)
      ),
      http.get(
        "*/api/organizations/:organizationId/analytics/growth",
        ({ request }) => {
          seenUrls.push(new URL(request.url));

          return HttpResponse.json(SAMPLE_ANALYTICS);
        }
      )
    );

    renderWithOrganizations(
      <GrowthAnalyticsPage
        onSearch={(next) => searches.push(next)}
        organization={ORG}
        search={{}}
      />
    );

    await screen.findByText("Spring single-origin harvest");
    await screen.findByTestId("subscriber-growth-canvas-fallback");
    await screen.findByTestId("engagement-trends-canvas-fallback");

    expect(seenUrls[0]?.searchParams.get("tz")).toBeTruthy();

    expect({
      active: screen.queryByText("1,240") !== null,
      botLegend: screen.queryByText("Bot/NHI clicks (20)") !== null,
      churnLegend: screen.queryByText("Churn (8)") !== null,
      ctr: screen.queryByText("11.2%") !== null,
      engagementFigure:
        screen.queryByRole("figure", {
          name: "Daily email opens, verified human clicks, and filtered bot clicks over the last 30 days",
        }) !== null,
      growthFigure:
        screen.queryByRole("figure", {
          name: "Daily subscriber growth and churn over the last 30 days",
        }) !== null,
      humanLegend: screen.queryByText("Verified human clicks (95)") !== null,
      netDelta: screen.queryByText("+52") !== null,
      newLegend: screen.queryByText("New (60)") !== null,
      opensLegend: screen.queryByText("Opens (390)") !== null,
    }).toStrictEqual({
      active: true,
      botLegend: true,
      churnLegend: true,
      ctr: true,
      engagementFigure: true,
      growthFigure: true,
      humanLegend: true,
      netDelta: true,
      newLegend: true,
      opensLegend: true,
    });

    fireEvent.click(screen.getByRole("button", { name: /Date range/u }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Last 90 days" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    fireEvent.click(screen.getByRole("button", { name: /Date range/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Last 7 days" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    fireEvent.click(screen.getByRole("button", { name: /Filter by list/u }));
    fireEvent.click(
      await screen.findByRole("option", { name: /Weekly Dispatch/u })
    );
    expect(searches).toStrictEqual([
      { days: "90" },
      { days: "7" },
      {
        listId: ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q"),
      },
    ]);
  });

  it("renders custom from/to date ranges with span title detail and preserves custom range when changing list filter", async () => {
    const searches: GrowthAnalyticsSearch[] = [];
    const seenUrls: URL[] = [];

    server.use(
      organizationsHandler(),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json(SAMPLE_LISTS)
      ),
      http.get(
        "*/api/organizations/:organizationId/analytics/growth",
        ({ request }) => {
          seenUrls.push(new URL(request.url));

          return HttpResponse.json({
            ...SAMPLE_ANALYTICS,
            from: "2026-03-04",
            timeZone: "Asia/Kolkata",
            to: "2026-03-26",
            windowDays: 23,
          });
        }
      )
    );

    renderWithOrganizations(
      <GrowthAnalyticsPage
        onSearch={(next) => searches.push(next)}
        organization={ORG}
        search={{ from: "2026-03-04", to: "2026-03-26" }}
      />
    );

    await screen.findByText("Spring single-origin harvest");

    expect({
      fromParam: seenUrls[0]?.searchParams.get("from"),
      hasDaysParam: seenUrls[0]?.searchParams.has("days"),
      spanDetail: screen.queryByText("23d") !== null,
      toParam: seenUrls[0]?.searchParams.get("to"),
      triggerHasFormattedRange:
        screen.queryByRole("button", {
          name: /Mar 4 \u2013 Mar 26, 2026/u,
        }) !== null,
    }).toStrictEqual({
      fromParam: "2026-03-04",
      hasDaysParam: false,
      spanDetail: true,
      toParam: "2026-03-26",
      triggerHasFormattedRange: true,
    });

    fireEvent.click(screen.getByRole("button", { name: /Filter by list/u }));
    fireEvent.click(
      await screen.findByRole("option", { name: /Weekly Dispatch/u })
    );

    expect(searches).toStrictEqual([
      {
        from: "2026-03-04",
        listId: ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q"),
        to: "2026-03-26",
      },
    ]);
  });

  it("handles long list names and clearing back to All lists while preserving non-default window", async () => {
    const searches: GrowthAnalyticsSearch[] = [];
    const longListId = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02z");

    server.use(
      organizationsHandler(),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json(SAMPLE_LISTS)
      ),
      http.get("*/api/organizations/:organizationId/analytics/growth", () =>
        HttpResponse.json({
          ...SAMPLE_ANALYTICS,
          listId: longListId,
          windowDays: 7,
        })
      )
    );

    renderWithOrganizations(
      <GrowthAnalyticsPage
        onSearch={(next) => searches.push(next)}
        organization={ORG}
        search={{ days: "7", listId: longListId }}
      />
    );

    const listTrigger = await screen.findByRole("button", {
      name: new RegExp(LONG_LIST_NAME, "u"),
    });

    expect(listTrigger).toBeDefined();

    fireEvent.click(listTrigger);
    fireEvent.click(await screen.findByRole("option", { name: "All lists" }));
    expect(searches).toStrictEqual([{ days: "7" }]);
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

  it("renders legend-free calm empty frames and daily tabular breakdowns when no activity exists", async () => {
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
          from: "2026-03-03",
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
          timeZone: "UTC",
          to: "2026-04-01",
          topCampaigns: [],
          windowDays: 30,
        })
      )
    );

    renderWithOrganizations(
      <GrowthAnalyticsPage onSearch={() => {}} organization={ORG} search={{}} />
    );

    await screen.findByText("No subscriber activity in this window");

    expect({
      botZeroLegend: screen.queryByText("Bot/NHI clicks (0)") !== null,
      churnZeroLegend: screen.queryByText("Churn (0)") !== null,
      engagementBreakdown:
        screen.queryByText("Daily engagement breakdown (1 day)") !== null,
      engagementEmpty:
        screen.queryByText(
          "No opens, clicks, or bounces recorded over the last 30 days."
        ) !== null,
      growthBreakdown:
        screen.queryByText("Daily growth breakdown (1 day)") !== null,
      humanZeroLegend: screen.queryByText("Verified human clicks (0)") !== null,
      newZeroLegend: screen.queryByText("New (0)") !== null,
      opensZeroLegend: screen.queryByText("Opens (0)") !== null,
    }).toStrictEqual({
      botZeroLegend: false,
      churnZeroLegend: false,
      engagementBreakdown: true,
      engagementEmpty: true,
      growthBreakdown: true,
      humanZeroLegend: false,
      newZeroLegend: false,
      opensZeroLegend: false,
    });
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

describe("growth chart ECharts option builders", () => {
  it("builds diverging subscriber growth bars with capped width, hideOverlap, desktop tooltip, and dark-mode tokens", () => {
    const lightDesktop = buildSubscriberGrowthOption({
      isDarkMode: false,
      isPhone: false,
      reducedMotion: true,
      series: SAMPLE_ANALYTICS.growthSeries,
    });

    const darkPhone = buildSubscriberGrowthOption({
      isDarkMode: true,
      isPhone: true,
      reducedMotion: false,
      series: SAMPLE_ANALYTICS.growthSeries,
    });

    const lightSeries = Array.isArray(lightDesktop.series)
      ? lightDesktop.series
      : [];

    const darkSeries = Array.isArray(darkPhone.series) ? darkPhone.series : [];

    const lightXAxis = Array.isArray(lightDesktop.xAxis)
      ? lightDesktop.xAxis[0]
      : lightDesktop.xAxis;

    const lightTooltip = Array.isArray(lightDesktop.tooltip)
      ? lightDesktop.tooltip[0]
      : lightDesktop.tooltip;

    const phoneTooltip = Array.isArray(darkPhone.tooltip)
      ? darkPhone.tooltip[0]
      : darkPhone.tooltip;

    expect(lightSeries).toMatchObject([
      {
        barMaxWidth: 22,
        data: [25, 35],
        emphasis: {
          focus: "none",
          itemStyle: { color: "#111113", opacity: 1 },
        },
        itemStyle: { color: "#111113" },
        name: "New",
        stack: "growth",
        type: "bar",
      },
      {
        barMaxWidth: 22,
        data: [-4, -4],
        emphasis: {
          focus: "none",
          itemStyle: { color: "#d4380f", opacity: 1 },
        },
        itemStyle: { color: "#d4380f" },
        name: "Churn",
        stack: "growth",
        type: "bar",
      },
    ]);
    expect({
      darkNewColor: darkSeries[0],
      hideOverlap: lightXAxis,
    }).toMatchObject({
      darkNewColor: {
        emphasis: { itemStyle: { color: "#e4e4e7", opacity: 1 } },
        itemStyle: { color: "#e4e4e7" },
      },
      hideOverlap: { axisLabel: { hideOverlap: true } },
    });

    const formatted = Predicate.isFunction(lightTooltip?.dangerousHtmlFormatter)
      ? String(
          lightTooltip.dangerousHtmlFormatter(
            // SAFETY: ECharts passes an array of series callback items with `dataIndex` at runtime; our formatter only reads `dataIndex`.
            [{ dataIndex: 0 }] as Parameters<
              typeof lightTooltip.dangerousHtmlFormatter
            >[0],
            "",
            () => {}
          )
        )
      : "";

    expect({
      desktopTooltipVisible: lightTooltip?.showContent,
      hasChurn: formatted.includes("\u22124"),
      hasNet: formatted.includes("+21"),
      hasNew: formatted.includes("+25"),
      phoneTooltipVisible: phoneTooltip?.showContent,
    }).toStrictEqual({
      desktopTooltipVisible: true,
      hasChurn: true,
      hasNet: true,
      hasNew: true,
      phoneTooltipVisible: false,
    });
  });

  it("builds multi-series engagement lines with dashed bot clicks, hideOverlap, and dark-mode ink", () => {
    const darkOption = buildEngagementTrendsOption({
      isDarkMode: true,
      isPhone: false,
      reducedMotion: false,
      series: SAMPLE_ANALYTICS.engagementSeries,
    });

    const series = Array.isArray(darkOption.series) ? darkOption.series : [];

    const xAxis = Array.isArray(darkOption.xAxis)
      ? darkOption.xAxis[0]
      : darkOption.xAxis;

    const tooltip = Array.isArray(darkOption.tooltip)
      ? darkOption.tooltip[0]
      : darkOption.tooltip;

    expect(series).toMatchObject([
      {
        data: [180, 210],
        name: "Opens",
        type: "line",
      },
      {
        data: [8, 12],
        lineStyle: { color: "#d4380f", type: "dashed" },
        name: "Bot/NHI clicks",
        type: "line",
      },
      {
        data: [40, 55],
        lineStyle: { color: "#e4e4e7" },
        name: "Verified human clicks",
        type: "line",
      },
    ]);
    expect(xAxis).toMatchObject({
      axisLabel: { hideOverlap: true },
    });

    const formatted = Predicate.isFunction(tooltip?.dangerousHtmlFormatter)
      ? String(
          tooltip.dangerousHtmlFormatter(
            // SAFETY: ECharts passes an array of series callback items with `dataIndex` at runtime; our formatter only reads `dataIndex`.
            [{ dataIndex: 1 }] as Parameters<
              typeof tooltip.dangerousHtmlFormatter
            >[0],
            "",
            () => {}
          )
        )
      : "";

    expect({
      hasBot: formatted.includes("12"),
      hasHuman: formatted.includes("55"),
      hasLabel: formatted.includes("Verified human clicks"),
      hasOpens: formatted.includes("210"),
    }).toStrictEqual({
      hasBot: true,
      hasHuman: true,
      hasLabel: true,
      hasOpens: true,
    });
  });

  it("emits valid tooltip style attributes without broken double quotes and escapes raw date strings", () => {
    const rawDate = '<img src=x onerror="alert(1)">';

    const growthOption = buildSubscriberGrowthOption({
      isDarkMode: false,
      isPhone: false,
      reducedMotion: false,
      series: [
        {
          bounced: 1,
          complained: 0,
          date: rawDate,
          netGrowth: 21,
          newContacts: 25,
          optedOut: 1,
          unsubscribed: 2,
        },
      ],
    });

    const engagementOption = buildEngagementTrendsOption({
      isDarkMode: false,
      isPhone: false,
      reducedMotion: false,
      series: [
        {
          botClicked: 8,
          bounced: 1,
          date: rawDate,
          humanClicked: 40,
          opened: 180,
          sent: 400,
        },
      ],
    });

    const growthTooltip = Array.isArray(growthOption.tooltip)
      ? growthOption.tooltip[0]
      : growthOption.tooltip;

    const engagementTooltip = Array.isArray(engagementOption.tooltip)
      ? engagementOption.tooltip[0]
      : engagementOption.tooltip;

    const growthHtml = Predicate.isFunction(
      growthTooltip?.dangerousHtmlFormatter
    )
      ? String(
          growthTooltip.dangerousHtmlFormatter(
            // SAFETY: ECharts passes an array of series callback items with `dataIndex` at runtime; our formatter only reads `dataIndex`.
            [{ dataIndex: 0 }] as Parameters<
              typeof growthTooltip.dangerousHtmlFormatter
            >[0],
            "",
            () => {}
          )
        )
      : "";

    const engagementHtml = Predicate.isFunction(
      engagementTooltip?.dangerousHtmlFormatter
    )
      ? String(
          engagementTooltip.dangerousHtmlFormatter(
            // SAFETY: ECharts passes an array of series callback items with `dataIndex` at runtime; our formatter only reads `dataIndex`.
            [{ dataIndex: 0 }] as Parameters<
              typeof engagementTooltip.dangerousHtmlFormatter
            >[0],
            "",
            () => {}
          )
        )
      : "";

    const parseTooltip = (html: string) => {
      const container = document.createElement("div");
      container.innerHTML = html;
      const root = container.firstElementChild;
      const style = root?.getAttribute("style") ?? "";

      return {
        attributeCount: root?.attributes.length ?? 0,
        escapedInHtml: html.includes(
          "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"
        ),
        hasFontFamily: style.includes(
          "font-family:'Instrument Sans Variable', ui-sans-serif, system-ui, sans-serif;"
        ),
        hasFontSize: style.includes("font-size:12px;line-height:1.4;"),
        injectedImgCount: container.querySelectorAll("img").length,
        textIncludesRawDate: (container.textContent ?? "").includes(rawDate),
      };
    };

    const expected = {
      attributeCount: 1,
      escapedInHtml: true,
      hasFontFamily: true,
      hasFontSize: true,
      injectedImgCount: 0,
      textIncludesRawDate: true,
    };

    expect({
      engagement: parseTooltip(engagementHtml),
      growth: parseTooltip(growthHtml),
    }).toStrictEqual({
      engagement: expected,
      growth: expected,
    });
  });
});
