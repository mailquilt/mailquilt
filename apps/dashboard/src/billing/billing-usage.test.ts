import { OrganizationIdSchema } from "@repo/domain";
import { DateTime } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  formatPastDueBannerCopy,
  formatReadOnlyBannerCopy,
} from "./billing-plans.ts";
import {
  dismissUsageWarning,
  formatResetCountdown,
  formatUsageAlertCopy,
  formatUsagePeriodRange,
  inclusivePeriodEndDate,
  isUsageWarningDismissed,
  resolveUsageAlert,
  usagePercentage,
} from "./billing-usage.ts";
import { buildBillingAccount, buildBillingUsage } from "./test-billing.ts";

describe(usagePercentage, () => {
  it.each([
    { allowance: 0, expected: 0, sent: 100 },
    { allowance: -10, expected: 0, sent: 100 },
    { allowance: 1_000_000, expected: 0, sent: 0 },
    { allowance: 1_000_000, expected: 79, sent: 799_999 },
    { allowance: 1_000_000, expected: 80, sent: 800_000 },
    { allowance: 1_000_000, expected: 99, sent: 999_999 },
    { allowance: 1_000_000, expected: 100, sent: 1_000_000 },
    { allowance: 1_000_000, expected: 104, sent: 1_038_400 },
  ])(
    "maps $sent / $allowance -> $expected% without premature threshold rounding",
    ({ allowance, expected, sent }) => {
      expect(usagePercentage(sent, allowance)).toBe(expected);
    }
  );
});

describe("billing period end dates and countdowns", () => {
  it("subtracts 1ms from UTC-midnight period ends across year boundaries for paid plans, but keeps exact trial ends", () => {
    const start = DateTime.makeUnsafe("2026-12-01T00:00:00.000Z");
    const end = DateTime.makeUnsafe("2027-01-01T00:00:00.000Z");

    expect(inclusivePeriodEndDate(start, end, false).toISOString()).toBe(
      "2026-12-31T23:59:59.999Z"
    );
    expect(formatUsagePeriodRange(start, end, false)).toBe(
      "Dec 1 – Dec 31, 2026"
    );

    expect(inclusivePeriodEndDate(start, end, true).toISOString()).toBe(
      "2027-01-01T00:00:00.000Z"
    );
    expect(formatUsagePeriodRange(start, end, true)).toBe(
      "Dec 1, 2026 – Jan 1, 2027"
    );
  });

  it("formats reset and trial countdowns for 0, 1, and multiple days", () => {
    const end = DateTime.makeUnsafe("2027-01-01T00:00:00.000Z");
    const atEnd = Date.parse("2027-01-01T00:00:00.000Z");
    const oneDayBefore = Date.parse("2026-12-31T12:00:00.000Z");
    const elevenDaysBefore = Date.parse("2026-12-21T12:00:00.000Z");

    expect({
      reset1: formatResetCountdown(end, false, oneDayBefore),
      reset11: formatResetCountdown(end, false, elevenDaysBefore),
      resetToday: formatResetCountdown(end, false, atEnd),
      trial1: formatResetCountdown(end, true, oneDayBefore),
      trial11: formatResetCountdown(end, true, elevenDaysBefore),
      trialToday: formatResetCountdown(end, true, atEnd),
    }).toStrictEqual({
      reset1: "Resets in 1 day",
      reset11: "Resets in 11 days",
      resetToday: "Resets today",
      trial1: "Trial ends in 1 day",
      trial11: "Trial ends in 11 days",
      trialToday: "Trial ends today",
    });
  });
});

describe("usage warning localStorage dismissal resilience", () => {
  const orgId = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
  const periodStartIso = "2026-12-01T00:00:00.000Z";

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("handles SecurityError from localStorage reads and writes gracefully", () => {
    const securityError = new DOMException("Storage blocked", "SecurityError");

    const originalDescriptor = Object.getOwnPropertyDescriptor(
      window,
      "localStorage"
    );

    // oxlint-disable-next-line landmines-testing/no-test-doubles -- happy-dom has no API to simulate sandboxed localStorage throwing SecurityError.
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get: () => {
        throw securityError;
      },
    });

    try {
      expect(isUsageWarningDismissed(orgId, periodStartIso)).toBeFalsy();
      expect(() => dismissUsageWarning(orgId, periodStartIso)).not.toThrow();
    } finally {
      if (originalDescriptor !== undefined) {
        // oxlint-disable-next-line landmines-testing/no-test-doubles -- restores window.localStorage descriptor after SecurityError simulation.
        Object.defineProperty(window, "localStorage", originalDescriptor);
      }
    }
  });
});

describe("shared billing banner copy helpers", () => {
  it("formats read_only copy with single-org vs multi-org billing account scope", () => {
    const single = formatReadOnlyBannerCopy({
      deleteShortDate: "Jan 19, 2027",
      organizationCount: 1,
      organizationName: "Bolt Weekly",
    });

    expect(single.title).toBe(
      "Bolt Weekly is read-only, permanent deletion on Jan 19, 2027"
    );
    expect(single.description).not.toContain("sharing this billing account");

    const multi = formatReadOnlyBannerCopy({
      deleteShortDate: "Jan 19, 2027",
      organizationCount: 3,
      organizationName: "Bolt Weekly",
    });

    expect(multi.title).toBe(
      "This billing account is read-only (3 organizations), permanent deletion on Jan 19, 2027"
    );
    expect(multi.description).toContain(
      "All 3 organizations sharing this billing account (including Bolt Weekly) are affected."
    );
  });

  it("formats past_due copy across grace days and multi-org scope", () => {
    expect(
      formatPastDueBannerCopy({
        graceDaysLeft: 0,
        graceShortDate: "Dec 24, 2026",
        organizationCount: 1,
      })
    ).toStrictEqual({
      description:
        "Sending continues until Dec 24, 2026. Update your payment method to avoid read-only mode.",
      title: "Payment failed, grace period ends today",
    });

    const multi = formatPastDueBannerCopy({
      graceDaysLeft: 3,
      graceShortDate: null,
      organizationCount: 3,
    });

    expect(multi.title).toBe(
      "Payment failed, 3 days left in your grace period"
    );
    expect(multi.description).toContain(
      "avoid read-only mode across all 3 organizations on this billing account."
    );
  });

  it("includes multi-org scope on combined-pool usage alerts and omits it on per-organization caps", () => {
    const agencyAccount = buildBillingAccount({
      monthlySendLimit: 10_000_000,
      organizationCount: 3,
      organizationLimit: 5,
      perOrganizationMonthlySendLimit: 1_000_000,
      plan: "agency",
      status: "active",
    });

    const combined80Alert = resolveUsageAlert(
      agencyAccount,
      buildBillingUsage({
        combinedAllowance: 10_000_000,
        combinedSentCount: 8_420_000,
        combinedSoftBufferLimit: 11_000_000,
        sentCount: 500_000,
      })
    );

    if (combined80Alert === null) {
      throw new Error("Expected combined 80% usage alert");
    }

    const combinedCopy = formatUsageAlertCopy({
      account: agencyAccount,
      alert: combined80Alert,
      organizationName: "Bolt Weekly",
    });

    const perOrg100Alert = resolveUsageAlert(
      agencyAccount,
      buildBillingUsage({
        combinedAllowance: 10_000_000,
        combinedSentCount: 4_500_000,
        combinedSoftBufferLimit: 11_000_000,
        monthlyAllowance: 1_000_000,
        sentCount: 1_000_000,
        softBufferLimit: 1_100_000,
      })
    );

    if (perOrg100Alert === null) {
      throw new Error("Expected per-org 100% usage alert");
    }

    const perOrgCopy = formatUsageAlertCopy({
      account: agencyAccount,
      alert: perOrg100Alert,
      organizationName: "Bolt Weekly",
    });

    expect({
      combinedHasScope: combinedCopy.description.includes(
        "Applies to all 3 organizations on this billing account."
      ),
      combinedTitle: combinedCopy.title,
      perOrgHasScope: perOrgCopy.description.includes(
        "Applies to all 3 organizations on this billing account."
      ),
      perOrgTitle: perOrgCopy.title,
    }).toStrictEqual({
      combinedHasScope: true,
      combinedTitle: "84% of your monthly send allowance used",
      perOrgHasScope: false,
      perOrgTitle:
        "Bolt Weekly monthly send cap reached, new campaigns are paused",
    });
  });

  it("attributes detailed soft-buffer copy to the billing account on multi-org Pro accounts", () => {
    const proAccount = buildBillingAccount({
      monthlySendLimit: 1_000_000,
      organizationCount: 2,
      organizationLimit: 2,
      perOrganizationMonthlySendLimit: null,
      plan: "pro",
      status: "active",
    });

    const alert = resolveUsageAlert(
      proAccount,
      buildBillingUsage({
        monthlyAllowance: 1_000_000,
        sentCount: 1_035_000,
        softBufferLimit: 1_100_000,
      })
    );

    if (alert === null) {
      throw new Error("Expected 100% soft-buffer usage alert");
    }

    const copy = formatUsageAlertCopy({
      account: proAccount,
      alert,
      detailed: true,
      organizationName: "Bolt Weekly",
    });

    expect(copy.description).toContain(
      "Your billing account reached 1,000,000 of 1,000,000 included sends."
    );
    expect(copy.description).toContain(
      "Applies to all 2 organizations on this billing account."
    );
  });
});
