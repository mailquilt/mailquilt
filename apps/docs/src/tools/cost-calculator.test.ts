import { describe, expect, it } from "vitest";

import {
  COST_PROVIDERS,
  FREQUENCY_OPTIONS,
  SUBSCRIBERS_SLIDER,
  WORKSPACE_OPTIONS,
  calculateEmailCostBreakdown,
  pickCheapestMailquiltPlan,
} from "./cost-calculator.ts";

describe("email cost calculator", () => {
  it("picks Starter for a single workspace sending 100k or fewer emails", () => {
    const plan = pickCheapestMailquiltPlan(100_000, 1);

    expect({
      extraOrgs: plan.extraOrgs,
      name: plan.name,
      tier: plan.tier,
      totalMonthly: plan.totalMonthly,
    }).toStrictEqual({
      extraOrgs: 0,
      name: "Mailquilt Starter",
      tier: "starter",
      totalMonthly: 19,
    });
  });

  it("upgrades off Starter when workspaces exceed 1 even at low send volume", () => {
    const plan = pickCheapestMailquiltPlan(50_000, 3);

    expect({
      extraOrgs: plan.extraOrgs,
      extraOrgsMonthly: plan.extraOrgsMonthly,
      tier: plan.tier,
      totalMonthly: plan.totalMonthly,
    }).toStrictEqual({
      extraOrgs: 1,
      extraOrgsMonthly: 15,
      tier: "pro",
      totalMonthly: 64,
    });
  });

  it("picks Agency when 5 workspaces send 5M emails and Scale at 10M for 3 workspaces", () => {
    const agencyPick = pickCheapestMailquiltPlan(5_000_000, 5);
    const scalePick = pickCheapestMailquiltPlan(10_000_000, 3);

    expect({
      agencyTier: agencyPick.tier,
      agencyTotal: agencyPick.totalMonthly,
      scaleTier: scalePick.tier,
      scaleTotal: scalePick.totalMonthly,
    }).toStrictEqual({
      agencyTier: "agency",
      agencyTotal: 149,
      scaleTier: "scale",
      scaleTotal: 249,
    });
  });

  it("calculates exact default 50k weekly SES breakdown and live competitor rows", () => {
    const result = calculateEmailCostBreakdown({
      emailsPerSubPerMonth: 4,
      provider: "ses",
      subscribers: 50_000,
      workspaces: 1,
    });

    const rowMap = new Map(
      result.comparisons.map((row) => [row.name, row.priceDisplay])
    );

    expect({
      cloudTotalFormatted: result.cloudTotalFormatted,
      monthlyEmails: result.monthlyEmails,
      planName: result.plan.name,
      providerCostFormatted: result.providerCostFormatted,
      selfHostedTotalFormatted: result.selfHostedTotalFormatted,
      smallListNote: result.smallListNote,
      typicalBenchmarkMonthly: result.typicalBenchmarkMonthly,
      rows: {
        brevo: rowMap.get("Brevo"),
        kit: rowMap.get("Kit"),
        klaviyo: rowMap.get("Klaviyo"),
        loops: rowMap.get("Loops"),
        mailchimp: rowMap.get("Mailchimp"),
        mailquiltCloud: rowMap.get("Mailquilt Cloud"),
        mailquiltSelfHosted: rowMap.get("Mailquilt Self-Hosted"),
      },
    }).toStrictEqual({
      cloudTotalFormatted: "$69.00",
      monthlyEmails: 200_000,
      planName: "Mailquilt Pro",
      providerCostFormatted: "$20.00",
      selfHostedTotalFormatted: "$20.00",
      smallListNote: null,
      typicalBenchmarkMonthly: 320,
      rows: {
        brevo: "$499+",
        kit: "$379",
        klaviyo: "≈ $720",
        loops: "$249",
        mailchimp: "≈ $450",
        mailquiltCloud: "$69.00",
        mailquiltSelfHosted: "$20.00",
      },
    });
  });

  it("shows honest concession note and below-tier competitor labels below 5,000 subscribers", () => {
    const result = calculateEmailCostBreakdown({
      emailsPerSubPerMonth: 1,
      provider: "ses",
      subscribers: 3000,
      workspaces: 1,
    });

    const loops = result.comparisons.find((row) => row.name === "Loops");
    const kit = result.comparisons.find((row) => row.name === "Kit");
    const brevo = result.comparisons.find((row) => row.name === "Brevo");
    const klaviyo = result.comparisons.find((row) => row.name === "Klaviyo");

    expect({
      brevoPrice: brevo?.priceDisplay,
      cloudTotalFormatted: result.cloudTotalFormatted,
      kitPrice: kit?.priceDisplay,
      klaviyoPrice: klaviyo?.priceDisplay,
      loopsOutOfRange: loops?.outOfRange,
      loopsPrice: loops?.priceDisplay,
      smallListNote: result.smallListNote,
    }).toStrictEqual({
      brevoPrice: "Free / starter",
      cloudTotalFormatted: "$19.30",
      kitPrice: "$0",
      klaviyoPrice: "Free / starter",
      loopsOutOfRange: true,
      loopsPrice: "Free / starter",
      smallListNote: "Below 5k subs, free hosted plans or $0 self-hosting win.",
    });
  });

  it("formats non-SES providers with relay wording and zero fabricated relay cost", () => {
    const result = calculateEmailCostBreakdown({
      emailsPerSubPerMonth: 4,
      provider: "lettermint",
      subscribers: 25_000,
      workspaces: 1,
    });

    expect({
      cloudTotal: result.cloudTotal,
      cloudTotalFormatted: result.cloudTotalFormatted,
      providerCost: result.providerCost,
      providerCostFormatted: result.providerCostFormatted,
      selfHostedTotalFormatted: result.selfHostedTotalFormatted,
    }).toStrictEqual({
      cloudTotal: null,
      cloudTotalFormatted: "$19.00 + relay",
      providerCost: null,
      providerCostFormatted: "At cost",
      selfHostedTotalFormatted: "$0.00 + relay",
    });
  });

  it("marks competitors above their published ceiling honestly at 250k subscribers", () => {
    const result = calculateEmailCostBreakdown({
      emailsPerSubPerMonth: 4,
      provider: "ses",
      subscribers: 250_000,
      workspaces: 1,
    });

    const klaviyoRow = result.comparisons.find((row) => row.name === "Klaviyo");
    const loopsRow = result.comparisons.find((row) => row.name === "Loops");

    expect({
      klaviyoOutOfRange: klaviyoRow?.outOfRange,
      klaviyoPrice: klaviyoRow?.priceDisplay,
      loopsOutOfRange: loopsRow?.outOfRange,
      loopsPrice: loopsRow?.priceDisplay,
    }).toStrictEqual({
      klaviyoOutOfRange: true,
      klaviyoPrice: "≈ $1,380+",
      loopsOutOfRange: true,
      loopsPrice: "$399+",
    });
  });

  it("exposes aligned slider, provider, cadence, and workspace options", () => {
    expect({
      defaultSubs: SUBSCRIBERS_SLIDER.defaultValue,
      frequencies: FREQUENCY_OPTIONS,
      providerCount: COST_PROVIDERS.length,
      workspaces: WORKSPACE_OPTIONS,
    }).toStrictEqual({
      defaultSubs: 50_000,
      frequencies: [1, 2, 4, 8, 12],
      providerCount: 6,
      workspaces: [1, 3, 5, 10, 20],
    });
  });
});
