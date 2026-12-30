import {
  Organization,
  TemplateIdSchema,
  TransactionalDailyBucket,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { beforeEach, describe, expect, it } from "vitest";

import { toZRenderColor } from "../analytics/chart-colors.ts";
import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import {
  buildDailySendVolumeOption,
  buildDeliveryIssuesOption,
} from "./transactional-charts.tsx";
import { TransactionalLookupPage } from "./transactional-lookup-page.tsx";
import { readTransactionalSearch } from "./transactional-search.ts";
import type { TransactionalSearch } from "./transactional-search.ts";

const ORG = Schema.decodeUnknownSync(Organization)(ACME);
const TEMPLATE_RESET = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");

const TEMPLATE_RECEIPT = TemplateIdSchema.make(
  "tpl_01h455vb4pex5vsknk084sn02r"
);

const POPULATED_ANALYTICS = {
  daily: [
    {
      date: "2026-03-29",
      delivered: 612,
      failed: 5,
      hardBounced: 2,
      rollingAverage7d: 604.2,
      sent: 619,
    },
    {
      date: "2026-03-30",
      delivered: 598,
      failed: 0,
      hardBounced: 0,
      rollingAverage7d: 608.5,
      sent: 598,
    },
    {
      date: "2026-03-31",
      delivered: 612,
      failed: 9,
      hardBounced: 4,
      rollingAverage7d: 614,
      sent: 625,
    },
  ],
  from: "2026-03-02",
  summary: {
    averagePerDay: 61.4,
    delivered: 1822,
    deliveryRate: 0.9891,
    failed: 14,
    hardBounced: 6,
    sent: 1842,
    zeroIssueDays: 22,
  },
  timeZone: "UTC",
  to: "2026-03-31",
  topTemplates: [
    {
      delivered: 1120,
      failed: 8,
      hardBounced: 4,
      sent: 1132,
      templateId: TEMPLATE_RESET,
      templateName: "Password Reset",
    },
    {
      delivered: 482,
      failed: 6,
      hardBounced: 0,
      sent: 488,
      templateId: TEMPLATE_RECEIPT,
      templateName: "Order Receipt",
    },
    {
      delivered: 220,
      failed: 0,
      hardBounced: 2,
      sent: 222,
      templateId: null,
      templateName: null,
    },
  ],
  windowDays: 30,
};

const BOUNCES_ONLY_ANALYTICS = {
  ...POPULATED_ANALYTICS,
  daily: POPULATED_ANALYTICS.daily.map((day) => ({
    ...day,
    delivered: day.sent - day.hardBounced,
    failed: 0,
  })),
  summary: {
    ...POPULATED_ANALYTICS.summary,
    delivered: 1836,
    deliveryRate: 0.9967,
    failed: 0,
    hardBounced: 6,
    zeroIssueDays: 28,
  },
  topTemplates: POPULATED_ANALYTICS.topTemplates.map((row) => ({
    ...row,
    delivered: row.sent - row.hardBounced,
    failed: 0,
  })),
};

const ZERO_ISSUES_ANALYTICS = {
  ...POPULATED_ANALYTICS,
  daily: POPULATED_ANALYTICS.daily.map((day) => ({
    ...day,
    delivered: day.sent,
    failed: 0,
    hardBounced: 0,
  })),
  summary: {
    averagePerDay: 61.4,
    delivered: 1842,
    deliveryRate: 1,
    failed: 0,
    hardBounced: 0,
    sent: 1842,
    zeroIssueDays: 30,
  },
  topTemplates: POPULATED_ANALYTICS.topTemplates.map((row) => ({
    ...row,
    delivered: row.sent,
    failed: 0,
    hardBounced: 0,
  })),
};

const EMPTY_ANALYTICS = {
  daily: [
    {
      date: "2026-03-30",
      delivered: 0,
      failed: 0,
      hardBounced: 0,
      rollingAverage7d: 0,
      sent: 0,
    },
    {
      date: "2026-03-31",
      delivered: 0,
      failed: 0,
      hardBounced: 0,
      rollingAverage7d: 0,
      sent: 0,
    },
  ],
  from: "2026-03-30",
  summary: {
    averagePerDay: 0,
    delivered: 0,
    deliveryRate: 0,
    failed: 0,
    hardBounced: 0,
    sent: 0,
    zeroIssueDays: 2,
  },
  timeZone: "UTC",
  to: "2026-03-31",
  topTemplates: [],
  windowDays: 2,
};

const mockBaseHandlers = (
  onListRequest?: (url: URL) => void,
  onAnalyticsRequest?: (url: URL) => void,
  analyticsResponse: () => Response = () =>
    HttpResponse.json(POPULATED_ANALYTICS)
) => {
  server.use(
    organizationsHandler(),
    http.get(`*/api/organizations/${ORG.id}/provider-connections`, () =>
      HttpResponse.json([])
    ),
    http.get(`*/api/organizations/${ORG.id}/sending-domains`, () =>
      HttpResponse.json([])
    ),
    http.get(`*/api/organizations/${ORG.id}/templates`, () =>
      HttpResponse.json({
        next: null,
        previous: null,
        start: 0,
        templates: [
          {
            createdAt: "2026-03-01T10:00:00.000Z",
            format: "html",
            hasUnpublishedChanges: false,
            id: TEMPLATE_RESET,
            name: "Password Reset",
            publishedVersionId: null,
            publishedVersionNumber: null,
            revision: 1,
            subject: "Reset your password",
            updatedAt: "2026-03-01T10:00:00.000Z",
            defaultLocale: "en",
            locales: ["en"],
          },
        ],
        total: 1,
      })
    ),
    http.get(`*/api/organizations/${ORG.id}/transactional`, ({ request }) => {
      onListRequest?.(new URL(request.url));

      return HttpResponse.json({
        messages: [],
        next: null,
        previous: null,
        start: 0,
        total: 0,
      });
    }),
    http.get(
      `*/api/organizations/${ORG.id}/analytics/transactional`,
      ({ request }) => {
        onAnalyticsRequest?.(new URL(request.url));

        return analyticsResponse();
      }
    )
  );
};

const findElementById = (id: string) =>
  document.querySelector<HTMLElement>(`[id="${id}"]`);

const EMPTY_SEARCH: TransactionalSearch = {};

const StatefulTransactionalPage = ({
  initialSearch = EMPTY_SEARCH,
  onSearchObserved,
}: {
  readonly initialSearch?: TransactionalSearch;
  readonly onSearchObserved?: (next: TransactionalSearch) => void;
}) => {
  const [search, setSearch] = useState<TransactionalSearch>(initialSearch);

  return (
    <TransactionalLookupPage
      onSearch={(next) => {
        onSearchObserved?.(next);
        setSearch(next);
      }}
      organization={ORG}
      search={search}
    />
  );
};

describe("Transactional search URL normalization", () => {
  it("normalizes default recent tab, analytics presets, custom ranges, and drops invalid values", () => {
    expect({
      analyticsCustom: readTransactionalSearch({
        from: "2026-03-01",
        status: "failed",
        tab: "analytics",
        to: "2026-03-15",
      }),
      analyticsDefaultDays: readTransactionalSearch({
        days: "30",
        tab: "analytics",
      }),
      analyticsSevenDays: readTransactionalSearch({
        days: "7",
        tab: "analytics",
      }),
      invalidRangeDropped: readTransactionalSearch({
        from: "2026-03-20",
        tab: "analytics",
        to: "2026-03-10",
      }),
      recentNormalized: readTransactionalSearch({
        days: "7",
        status: "failed",
        tab: "recent",
      }),
    }).toStrictEqual({
      analyticsCustom: {
        from: "2026-03-01",
        tab: "analytics",
        to: "2026-03-15",
      },
      analyticsDefaultDays: { tab: "analytics" },
      analyticsSevenDays: { days: "7", tab: "analytics" },
      invalidRangeDropped: { tab: "analytics" },
      recentNormalized: { status: "failed" },
    });
  });
});

describe("Transactional chart option builders", () => {
  const daily = Schema.decodeUnknownSync(
    Schema.Array(TransactionalDailyBucket)
  )(POPULATED_ANALYTICS.daily);

  it("normalizes CSS Color 4 oklch() and space-separated rgb() values into ZRender-safe colors", () => {
    expect({
      classicRgb: toZRenderColor("rgba(17, 17, 19, 0.14)", "#000000"),
      hex: toZRenderColor("#dc2626", "#000000"),
      modernPercent: toZRenderColor(
        "rgb(17 17 19 / 14%)",
        "rgba(0, 0, 0, 0.14)"
      ),
      modernSlash: toZRenderColor(
        "rgb(17 17 19 / 0.14)",
        "rgba(0, 0, 0, 0.14)"
      ),
      oklch: toZRenderColor("oklch(63.7% 0.237 25.331)", "#dc2626"),
    }).toStrictEqual({
      classicRgb: "rgba(17, 17, 19, 0.14)",
      hex: "#dc2626",
      modernPercent: "rgba(17, 17, 19, 0.14)",
      modernSlash: "rgba(17, 17, 19, 0.14)",
      oklch: "#dc2626",
    });
  });

  it("builds monochrome daily send volume bars without a 7-day avg line and sets explicit emphasis colors", () => {
    const lightOption = buildDailySendVolumeOption({
      daily,
      isDarkMode: false,
      isPhone: false,
      reducedMotion: false,
    });

    const darkOption = buildDailySendVolumeOption({
      daily,
      isDarkMode: true,
      isPhone: true,
      reducedMotion: true,
    });

    const lightSeries = Array.isArray(lightOption.series)
      ? lightOption.series
      : [];

    const darkSeries = Array.isArray(darkOption.series)
      ? darkOption.series
      : [];

    const tooltipHtml = lightOption.tooltip.dangerousHtmlFormatter(
      // SAFETY: ECharts passes an array of series callback items with `dataIndex` at runtime; our formatter only reads `dataIndex`.
      [{ dataIndex: 0 }] as Parameters<
        typeof lightOption.tooltip.dangerousHtmlFormatter
      >[0]
    );

    expect({
      darkAnimation: darkOption.animation,
      darkEmphasisColor: darkSeries[0]?.emphasis?.itemStyle?.color,
      darkTooltipShowContent: darkOption.tooltip.showContent,
      lightEmphasisColor: lightSeries[0]?.emphasis?.itemStyle?.color,
      lightSeriesNames: lightSeries.map((item) => item.name),
      lightTooltipShowContent: lightOption.tooltip.showContent,
      tooltipMentionsRollingAvg: String(tooltipHtml).includes("7-day avg"),
    }).toStrictEqual({
      darkAnimation: false,
      darkEmphasisColor: "#e4e4e7",
      darkTooltipShowContent: false,
      lightEmphasisColor: "#111113",
      lightSeriesNames: ["Sent"],
      lightTooltipShowContent: true,
      tooltipMentionsRollingAvg: false,
    });
  });

  it("stacks Failed and Hard bounced with non-oklch ZRender colors and explicit emphasis.itemStyle.color", () => {
    const rootStyle = document.documentElement.style;
    const prevDanger = rootStyle.getPropertyValue("--color-kumo-danger");
    const prevLine = rootStyle.getPropertyValue("--color-kumo-line");

    rootStyle.setProperty("--color-kumo-danger", "oklch(63.7% 0.237 25.331)");
    rootStyle.setProperty("--color-kumo-line", "rgb(17 17 19 / 0.14)");

    try {
      const option = buildDeliveryIssuesOption({
        daily,
        isDarkMode: false,
        isPhone: false,
        reducedMotion: false,
      });

      const series = Array.isArray(option.series) ? option.series : [];
      const [failedSeries, bouncedSeries] = series;

      expect({
        axisLineColor: option.xAxis.axisLine.lineStyle.color,
        bouncedEmphasisColor: bouncedSeries?.emphasis?.itemStyle?.color,
        bouncedItemColor: bouncedSeries?.itemStyle?.color,
        failedEmphasisColor: failedSeries?.emphasis?.itemStyle?.color,
        failedHasOklch: String(failedSeries?.itemStyle?.color).includes(
          "oklch"
        ),
        failedItemColor: failedSeries?.itemStyle?.color,
        seriesNames: series.map((item) => item.name),
        stacks: series.map((item) => item.stack),
        tooltipBorderColor: option.tooltip.borderColor,
        yAxisMinInterval: option.yAxis.minInterval,
      }).toStrictEqual({
        axisLineColor: "rgba(17, 17, 19, 0.14)",
        bouncedEmphasisColor: "#b45309",
        bouncedItemColor: "#b45309",
        failedEmphasisColor: "#dc2626",
        failedHasOklch: false,
        failedItemColor: "#dc2626",
        seriesNames: ["Failed", "Hard bounced"],
        stacks: ["issues", "issues"],
        tooltipBorderColor: "rgba(17, 17, 19, 0.14)",
        yAxisMinInterval: 1,
      });
    } finally {
      if (prevDanger === "") {
        rootStyle.removeProperty("--color-kumo-danger");
      } else {
        rootStyle.setProperty("--color-kumo-danger", prevDanger);
      }

      if (prevLine === "") {
        rootStyle.removeProperty("--color-kumo-line");
      } else {
        rootStyle.setProperty("--color-kumo-line", prevLine);
      }
    }
  });
});

describe("Transactional Analytics tab UI", () => {
  beforeEach(() => {
    window.happyDOM?.setViewport({ height: 900, width: 1280 });
  });

  it("keeps Recent sends default without fetching analytics, switches to Analytics, renders KPIs/breakdowns/templates, and jumps back filtered on click", async () => {
    const analyticsRequests: URL[] = [];
    const listRequests: URL[] = [];
    const searches: TransactionalSearch[] = [];

    mockBaseHandlers(
      (url) => listRequests.push(url),
      (url) => analyticsRequests.push(url)
    );

    renderWithOrganizations(
      <StatefulTransactionalPage
        onSearchObserved={(next) => searches.push(next)}
      />
    );

    const recentTab = await screen.findByRole("tab", { name: "Recent sends" });
    const analyticsTab = screen.getByRole("tab", { name: "Analytics" });

    expect({
      analyticsFetchedOnDefault: analyticsRequests.length,
      datePickerHiddenOnRecent:
        screen.queryByRole("button", { name: /Date range/u }) === null,
      recentSelected: recentTab.getAttribute("aria-selected"),
    }).toStrictEqual({
      analyticsFetchedOnDefault: 0,
      datePickerHiddenOnRecent: true,
      recentSelected: "true",
    });

    fireEvent.click(analyticsTab);

    const kpiRegion = await screen.findByRole("region", {
      name: "Transactional delivery summary",
    });

    const tabPanel = screen.getByRole("tabpanel");

    const dateRangeButton = screen.getByRole("button", {
      name: /Date range/u,
    });

    const inspectFailedButton = screen.getByRole("button", {
      name: "Inspect failed sends",
    });

    const issuesHeading = screen.getByRole("heading", {
      level: 2,
      name: "Delivery issues",
    });

    const issuesHeaderRow = issuesHeading.parentElement?.parentElement;
    const failedLegendItem = screen.getByText("Failed (14)");
    const hardBouncedLegendItem = screen.getByText("Hard bounced (6)");

    const issuesBreakdownButton = screen.getByRole("button", {
      name: "Daily issues breakdown (3 days)",
    });

    const issuesFooterRow = issuesBreakdownButton.parentElement;

    expect({
      avg: within(kpiRegion).getByText("61 / day avg").textContent,
      datePickerOutsidePanel: !tabPanel.contains(dateRangeButton),
      deliveryRate: within(kpiRegion).getByText("98.9%").textContent,
      deliveryRateLabel:
        within(kpiRegion).getByText("Delivery rate").textContent,
      failedCount: within(kpiRegion).getByText("14").textContent,
      hardBouncedCount: within(kpiRegion).getByText("6").textContent,
      hasInlineHtmlRow: screen.queryByText("Inline HTML") !== null,
      hasRollingAvgCopy: screen.queryByText(/7-day avg/u) !== null,
      hasVolumeBreakdown:
        screen.queryByText("Daily volume breakdown (3 days)") !== null,
      inspectButtonInFooterRow:
        issuesFooterRow?.contains(inspectFailedButton) ?? false,
      inspectButtonOutsideHeadingRow: !(
        issuesHeaderRow?.contains(inspectFailedButton) ?? false
      ),
      legendInHeadingRow:
        (issuesHeaderRow?.contains(failedLegendItem) ?? false) &&
        (issuesHeaderRow?.contains(hardBouncedLegendItem) ?? false),
      sent: within(kpiRegion).getByText("1,842").textContent,
      tzHintInVolumeSubtitle:
        screen.getByText(/Live transactional sends per day, .* \(UTC\)\./u) !==
        null,
      tzParamPresent:
        (analyticsRequests[0]?.searchParams.get("tz")?.length ?? 0) > 0,
      zeroIssueCopy: screen.getByText("22 of 30 days with zero issues")
        .textContent,
    }).toStrictEqual({
      avg: "61 / day avg",
      datePickerOutsidePanel: true,
      deliveryRate: "98.9%",
      deliveryRateLabel: "Delivery rate",
      failedCount: "14",
      hardBouncedCount: "6",
      hasInlineHtmlRow: true,
      hasRollingAvgCopy: false,
      hasVolumeBreakdown: true,
      inspectButtonInFooterRow: true,
      inspectButtonOutsideHeadingRow: true,
      legendInHeadingRow: true,
      sent: "1,842",
      tzHintInVolumeSubtitle: true,
      tzParamPresent: true,
      zeroIssueCopy: "22 of 30 days with zero issues",
    });

    fireEvent.click(inspectFailedButton);

    await waitFor(() => {
      expect(searches.at(-1)).toStrictEqual({ status: "failed" });
    });

    fireEvent.click(screen.getByRole("tab", { name: "Analytics" }));

    const templateButton = await screen.findByRole("button", {
      name: "Password Reset",
    });

    fireEvent.click(templateButton);

    await waitFor(() => {
      expect(searches.at(-1)).toStrictEqual({ templateId: TEMPLATE_RESET });
    });
  });

  it("toggles the full-width Daily issues breakdown table while keeping Inspect failed sends clickable", async () => {
    const searches: TransactionalSearch[] = [];

    mockBaseHandlers();

    renderWithOrganizations(
      <StatefulTransactionalPage
        initialSearch={{ tab: "analytics" }}
        onSearchObserved={(next) => searches.push(next)}
      />
    );

    const breakdownButton = await screen.findByRole("button", {
      name: "Daily issues breakdown (3 days)",
    });

    const inspectFailedButton = screen.getByRole("button", {
      name: "Inspect failed sends",
    });

    const footerRow = breakdownButton.parentElement;
    const controlsId = breakdownButton.getAttribute("aria-controls") ?? "";

    expect({
      collapsedByDefault: breakdownButton.getAttribute("aria-expanded"),
      hasControlsId: controlsId.length > 0,
      hiddenInitially: findElementById(controlsId) === null,
    }).toStrictEqual({
      collapsedByDefault: "false",
      hasControlsId: true,
      hiddenInitially: true,
    });

    fireEvent.click(breakdownButton);

    const breakdownRegion = findElementById(controlsId);

    expect({
      expanded: breakdownButton.getAttribute("aria-expanded"),
      outsideFooterActionRow:
        breakdownRegion !== null &&
        !(footerRow?.contains(breakdownRegion) ?? false),
      showsTotalsHeader:
        breakdownRegion !== null &&
        within(breakdownRegion).queryByText("Total issues") !== null,
    }).toStrictEqual({
      expanded: "true",
      outsideFooterActionRow: true,
      showsTotalsHeader: true,
    });

    fireEvent.click(breakdownButton);

    expect({
      collapsedAgain: breakdownButton.getAttribute("aria-expanded"),
      removedOnCollapse: findElementById(controlsId) === null,
    }).toStrictEqual({
      collapsedAgain: "false",
      removedOnCollapse: true,
    });

    fireEvent.click(breakdownButton);
    fireEvent.click(inspectFailedButton);

    await waitFor(() => {
      expect(searches.at(-1)).toStrictEqual({ status: "failed" });
    });
  });

  it("keeps the header legend and breakdown disclosure without Inspect failed sends when only hard bounces occurred", async () => {
    mockBaseHandlers(undefined, undefined, () =>
      HttpResponse.json(BOUNCES_ONLY_ANALYTICS)
    );

    renderWithOrganizations(
      <StatefulTransactionalPage initialSearch={{ tab: "analytics" }} />
    );

    const issuesHeading = await screen.findByRole("heading", {
      level: 2,
      name: "Delivery issues",
    });

    const issuesHeaderRow = issuesHeading.parentElement?.parentElement;
    const failedLegendItem = screen.getByText("Failed (0)");
    const hardBouncedLegendItem = screen.getByText("Hard bounced (6)");

    const breakdownButton = screen.getByRole("button", {
      name: "Daily issues breakdown (3 days)",
    });

    const controlsId = breakdownButton.getAttribute("aria-controls") ?? "";

    expect({
      hasInspectFailedButton:
        screen.queryByRole("button", { name: "Inspect failed sends" }) !== null,
      hasZeroIssuesNote:
        screen.queryByText("Zero delivery issues in this range") !== null,
      legendInHeaderRow:
        (issuesHeaderRow?.contains(failedLegendItem) ?? false) &&
        (issuesHeaderRow?.contains(hardBouncedLegendItem) ?? false),
    }).toStrictEqual({
      hasInspectFailedButton: false,
      hasZeroIssuesNote: false,
      legendInHeaderRow: true,
    });

    fireEvent.click(breakdownButton);

    expect({
      expanded: breakdownButton.getAttribute("aria-expanded"),
      tableVisible: findElementById(controlsId) !== null,
    }).toStrictEqual({
      expanded: "true",
      tableVisible: true,
    });
  });

  it("shows a calm zero-issues notice instead of an empty issues chart when failed and hardBounced are both 0", async () => {
    mockBaseHandlers(undefined, undefined, () =>
      HttpResponse.json(ZERO_ISSUES_ANALYTICS)
    );

    renderWithOrganizations(
      <StatefulTransactionalPage initialSearch={{ tab: "analytics" }} />
    );

    await screen.findByText("Zero delivery issues in this range");

    expect({
      hasInspectFailedButton:
        screen.queryByRole("button", { name: "Inspect failed sends" }) !== null,
      hasIssuesBreakdown:
        screen.queryByText(/Daily issues breakdown/u) !== null,
      zeroIssueSubtitle: screen.getByText("30 of 30 days with zero issues")
        .textContent,
    }).toStrictEqual({
      hasInspectFailedButton: false,
      hasIssuesBreakdown: false,
      zeroIssueSubtitle: "30 of 30 days with zero issues",
    });
  });

  it("renders empty state when sent is 0 and LoadFailed retry state on error while keeping DateRangePicker mounted", async () => {
    let failNext = true;

    mockBaseHandlers(undefined, undefined, () =>
      failNext
        ? HttpResponse.json(
            { _tag: "InternalError", message: "boom" },
            { status: 500 }
          )
        : HttpResponse.json(EMPTY_ANALYTICS)
    );

    renderWithOrganizations(
      <StatefulTransactionalPage initialSearch={{ tab: "analytics" }} />
    );

    await screen.findByText("Transactional analytics didn’t load");

    expect(screen.getByRole("button", { name: /Date range/u })).toBeDefined();

    failNext = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await screen.findByText("No live transactional sends in this range");
    expect(screen.getByRole("button", { name: /Date range/u })).toBeDefined();
  });

  it("keeps PageHeader, UnderlineTabs, and keyboard focus mounted while switching from Analytics to a loading Recent sends tab", async () => {
    const { promise: messagesGate, resolve: releaseMessages } =
      Promise.withResolvers<undefined>();

    mockBaseHandlers();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, async () => {
        await messagesGate;

        return HttpResponse.json({
          messages: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        });
      })
    );

    renderWithOrganizations(
      <StatefulTransactionalPage initialSearch={{ tab: "analytics" }} />
    );

    await screen.findByRole("region", {
      name: "Transactional delivery summary",
    });

    const headingBefore = screen.getByRole("heading", {
      level: 1,
      name: "Transactional",
    });

    const recentTab = screen.getByRole("tab", { name: "Recent sends" });
    recentTab.focus();
    fireEvent.click(recentTab);

    const loadingOutput = await screen.findByText(
      "Loading transactional messages"
    );

    const tabPanel = screen.getByRole("tabpanel");

    expect({
      activeElementIsRecentTab: document.activeElement === recentTab,
      headingStillMounted:
        screen.getByRole("heading", { level: 1, name: "Transactional" }) ===
        headingBefore,
      loadingInsideTabPanel: tabPanel.contains(loadingOutput),
      recentSelected: recentTab.getAttribute("aria-selected"),
      tabsStillMounted: screen.getByRole("tablist").contains(recentTab),
    }).toStrictEqual({
      activeElementIsRecentTab: true,
      headingStillMounted: true,
      loadingInsideTabPanel: true,
      recentSelected: "true",
      tabsStillMounted: true,
    });

    releaseMessages(undefined);

    await waitFor(() => {
      expect(screen.queryByText("Loading transactional messages")).toBeNull();
    });
  });

  it("closes the open Message details sheet cleanly when switching to Analytics", async () => {
    const messageId = TransactionalMessageIdSchema.make(
      "trx_01h455vb4pex5vsknk084sn02q"
    );

    const sampleMessage = {
      attachments: [],
      bcc: [],
      bodyRedactedAt: null,
      bodyRetentionDays: 30,
      cancelledAt: null,
      cc: [],
      complainedAt: null,
      createdAt: "2026-03-29T10:00:00.000Z",
      failedAt: null,
      failureDetail: null,
      failureReason: null,
      from: { email: "receipts@fernhill.co", name: "Fernhill" },
      hardBouncedAt: null,
      headers: {},
      id: messageId,
      providerConnectionId: null,
      providerMessageId: null,
      replayedFromMessageId: null,
      replyTo: null,
      sandbox: false,
      scheduledFor: null,
      sentAt: "2026-03-29T10:00:01.000Z",
      softBouncedAt: null,
      status: "sent",
      subject: "Reset your password",
      templateId: TEMPLATE_RESET,
      to: "ada@example.com",
      updatedAt: "2026-03-29T10:00:01.000Z",
    };

    mockBaseHandlers();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [sampleMessage],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${messageId}`, () =>
        HttpResponse.json(sampleMessage)
      )
    );

    renderWithOrganizations(
      <StatefulTransactionalPage initialSearch={{ messageId }} />
    );

    await screen.findByRole("dialog", { name: "Message details" });

    fireEvent.click(
      screen.getByRole("tab", { hidden: true, name: "Analytics" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Message details" })
      ).toBeNull();
    });
  });
});
