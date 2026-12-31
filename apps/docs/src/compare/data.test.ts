import { describe, expect, it } from "vitest";

import { parseHttpsUrl } from "../facts.ts";
import {
  calculateCompareSliderState,
  calculateMailquiltVolumeReceipt,
  getCompareSliderSpec,
} from "./calculator.ts";
import { COMPARE_CATEGORIES, COMPARE_TOOLS, getCompareTool } from "./data.ts";

const BANNED_COPY_RE =
  /·|—|\bBYO\b|\bPhase \d\b|\bDAG\b|\bMonotonic\b|\bdecember\b/u;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const MAX_COMPARE_HERO_LEAD_WORDS = 42;
const WHITESPACE_RE = /\s+/gu;

describe("compare data integrity", () => {
  it("defines all 16 unique comparisons across the 3 categories", () => {
    const slugs = COMPARE_TOOLS.map((tool) => tool.slug);
    const uniqueSlugs = new Set(slugs);
    const categoryIds = new Set(COMPARE_CATEGORIES.map((cat) => cat.id));
    const issues: string[] = [];

    for (const tool of COMPARE_TOOLS) {
      if (!categoryIds.has(tool.category)) {
        issues.push(`${tool.slug}: invalid category`);
      }

      if (getCompareTool(tool.slug) !== tool) {
        issues.push(`${tool.slug}: lookup mismatch`);
      }

      if (!parseHttpsUrl(tool.sourceUrl)) {
        issues.push(`${tool.slug}: invalid sourceUrl`);
      }

      if (!ISO_DATE_RE.test(tool.checkedDate)) {
        issues.push(`${tool.slug}: invalid checkedDate (${tool.checkedDate})`);
      }

      if (tool.title.length > 60) {
        issues.push(
          `${tool.slug}: title exceeds 60 chars (${tool.title.length})`
        );
      }

      if (tool.title.includes("|")) {
        issues.push(`${tool.slug}: title uses pipe separator`);
      }

      if (tool.ogTitle.length > 50) {
        issues.push(
          `${tool.slug}: ogTitle exceeds 50 chars (${tool.ogTitle.length})`
        );
      }

      const heroLeadWords = tool.heroLead
        .replaceAll(WHITESPACE_RE, " ")
        .trim()
        .split(" ").length;

      if (heroLeadWords > MAX_COMPARE_HERO_LEAD_WORDS) {
        issues.push(
          `${tool.slug}: heroLead is ${heroLeadWords} words (max ${MAX_COMPARE_HERO_LEAD_WORDS}; docs/agents/editorial.md)`
        );
      }

      if (
        tool.chooseMailquilt.length < 3 ||
        tool.chooseOther.length < 2 ||
        tool.features.length < 6 ||
        tool.receipt.points.length < 2 ||
        tool.receipt.defaultIndex < 0 ||
        tool.receipt.defaultIndex >= tool.receipt.points.length
      ) {
        issues.push(`${tool.slug}: incomplete compare structure`);
      }
    }

    expect({
      issues,
      totalCount: slugs.length,
      uniqueCount: uniqueSlugs.size,
    }).toStrictEqual({
      issues: [],
      totalCount: 16,
      uniqueCount: 16,
    });
  });

  it("keeps public comparison copy free of middots, em dashes and internal jargon", () => {
    const violations: string[] = [];

    for (const tool of COMPARE_TOOLS) {
      const fields = [
        tool.title,
        tool.description,
        tool.heroTitle,
        tool.heroMuted,
        tool.heroLead,
        tool.indexKind,
        tool.indexNote,
        tool.indexRate,
        tool.checkedLabel,
        tool.stamp.value,
        tool.stamp.sub,
        ...tool.stamp.specs,
        tool.migration.title,
        tool.migration.body,
        tool.receipt.intro,
        tool.receipt.currencyNote,
        tool.receipt.otherFooter,
        ...tool.chooseMailquilt.flatMap((b) => [b.lead, b.text]),
        ...tool.chooseOther.flatMap((b) => [b.lead, b.text]),
        ...tool.features.flatMap((f) => [f.area, f.mailquilt, f.other]),
        ...tool.receipt.points.flatMap((p) => [
          p.note,
          p.otherDetail,
          p.otherSub,
        ]),
      ];

      for (const value of fields) {
        if (BANNED_COPY_RE.test(value)) {
          violations.push(`${tool.slug}: ${value}`);
        }
      }

      for (const row of tool.features) {
        if (row.otherBold && row.other.includes(row.otherBold)) {
          violations.push(
            `${tool.slug}: duplicate otherBold "${row.otherBold}" in "${row.other}"`
          );
        }

        if (row.mailquiltBold && row.mailquilt.includes(row.mailquiltBold)) {
          violations.push(
            `${tool.slug}: duplicate mailquiltBold "${row.mailquiltBold}" in "${row.mailquilt}"`
          );
        }
      }
    }

    expect(violations).toStrictEqual([]);
  });

  it("computes accurate Mailquilt Cloud + Amazon SES receipt math", () => {
    expect(calculateMailquiltVolumeReceipt(5000)).toMatchObject({
      planCostFormatted: "$19.00",
      planName: "Mailquilt Starter",
      sesCostFormatted: "$0.50",
      totalFormatted: "$19.50",
    });

    expect(calculateMailquiltVolumeReceipt(100_000)).toMatchObject({
      planCostFormatted: "$19.00",
      planName: "Mailquilt Starter",
      sesCostFormatted: "$10.00",
      totalFormatted: "$29",
    });

    expect(calculateMailquiltVolumeReceipt(400_000)).toMatchObject({
      planCostFormatted: "$49.00",
      planName: "Mailquilt Pro",
      sesCostFormatted: "$40.00",
      totalFormatted: "$89",
    });

    expect(calculateMailquiltVolumeReceipt(1_000_000)).toMatchObject({
      planCostFormatted: "$49.00",
      planName: "Mailquilt Pro",
      sesCostFormatted: "$100.00",
      totalFormatted: "$149",
    });

    expect(calculateMailquiltVolumeReceipt(6_000_000)).toMatchObject({
      planCostFormatted: "$249.00",
      planName: "Mailquilt Scale",
      sesCostFormatted: "$600.00",
      totalFormatted: "$849",
    });
  });

  it("computes self-hosted and provider-excluded receipt modes", () => {
    expect(
      calculateMailquiltVolumeReceipt(400_000, { mode: "selfhost" })
    ).toMatchObject({
      planCostFormatted: "$0.00",
      planName: "Self-hosted core",
      sesCostFormatted: "$40.00",
      subheading: "Self-hosted estimate",
      totalFormatted: "$40",
    });

    expect(
      calculateMailquiltVolumeReceipt(400_000, {
        includeSes: false,
        mode: "selfhost",
      })
    ).toMatchObject({
      planCostFormatted: "$0.00",
      sesCostFormatted: "Your provider",
      totalFormatted: "$0",
    });
  });

  it("computes smooth continuous slider states for volume and subscriber comparisons", () => {
    expect(getCompareSliderSpec("listmonk")).toBeNull();
    expect(calculateCompareSliderState("plunk", 5000)).toMatchObject({
      activeLabel: "5,000",
      altWins: true,
      mqTotal: "$19.50",
      otherPriceDisplay: "≈ €5",
    });
    expect(calculateCompareSliderState("plunk", 250_000)).toMatchObject({
      activeLabel: "250,000",
      altWins: false,
      mqTotal: "$74",
      otherPriceDisplay: "≈ €250",
    });
    expect(calculateCompareSliderState("kit", 25_000)).toMatchObject({
      activeLabel: "25,000 subs",
      altWins: false,
      mqTotal: "$29",
      otherPriceDisplay: "$199",
    });
  });

  it("computes slider states for Mailcoach and Keila", () => {
    expect(calculateCompareSliderState("mailcoach", 5000)).toMatchObject({
      activeLabel: "5,000",
      altWins: true,
      mqTotal: "$19.50",
      otherPriceDisplay: "$15.99",
    });
    expect(calculateCompareSliderState("mailcoach", 10_000)).toMatchObject({
      activeLabel: "10,000",
      altWins: false,
      mqTotal: "$20",
      otherPriceDisplay: "≈ $26",
      otherSub: "≈ $19 with your own provider + SES",
    });
    expect(calculateCompareSliderState("mailcoach", 100_000)).toMatchObject({
      activeLabel: "100,000",
      altWins: false,
      mqTotal: "$29",
      otherPriceDisplay: "≈ $206",
    });
    expect(calculateCompareSliderState("keila", 5000)).toMatchObject({
      activeLabel: "5,000",
      altWins: true,
      mqTotal: "$19.50",
      otherPriceDisplay: "€16",
    });
    expect(calculateCompareSliderState("keila", 10_000)).toMatchObject({
      activeLabel: "10,000",
      altWins: false,
      mqTotal: "$20",
      otherPriceDisplay: "€32",
    });
  });

  it("computes high-volume slider state for Keila XL", () => {
    expect(calculateCompareSliderState("keila", 100_000)).toMatchObject({
      activeLabel: "100,000",
      altWins: false,
      mqTotal: "$29",
      otherPriceDisplay: "€128",
    });
  });

  it("handles NaN slider input, free-tier labels, and custom units", () => {
    expect(calculateCompareSliderState("plunk", Number.NaN)).toMatchObject({
      activeLabel: "400,000",
      mqTotal: "$89",
      value: 400_000,
    });

    const kitFree = calculateCompareSliderState("kit", 5000);
    expect(kitFree?.note).toContain("Kit’s Free Newsletter plan");
    expect(kitFree?.note).not.toContain("Kit Creator");

    const klaviyo50k = calculateCompareSliderState("klaviyo", 50_000);
    expect(klaviyo50k?.note).toContain("50,000 profiles");
  });

  it("exposes Resend and Loops Free tiers and keeps Kit 10k automation caveat", () => {
    const kit10k = calculateCompareSliderState("kit", 10_000);
    const resendFree = calculateCompareSliderState("resend", 1000);
    const loopsFree = calculateCompareSliderState("loops", 1000);

    expect(kit10k?.note).toContain("visual automations");
    expect(kit10k?.otherSub).toContain("Free to 10k without");
    expect(resendFree).toMatchObject({
      altWins: true,
      otherPriceDisplay: "$0",
    });
    expect(loopsFree).toMatchObject({
      altWins: true,
      otherPriceDisplay: "$0",
    });
  });

  it("throws when requesting an unknown slug", () => {
    expect(() => getCompareTool("nonexistent")).toThrow(
      "Unknown comparison slug: nonexistent"
    );
  });
});
