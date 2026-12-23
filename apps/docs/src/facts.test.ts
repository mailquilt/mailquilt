import { describe, expect, it } from "vitest";

import {
  CLOUD_VS_SELF_HOST_ROWS,
  DASHBOARD_ASSETS,
  PRICING,
  ROADMAP_PHASES,
  SUPPORTED_PROVIDERS,
  calculateAgencyMargin,
  calculateHeroCampaignCost,
  calculateSingleOrgBill,
  estimateTypicalPlatformMonthly,
  parseHttpsUrl,
} from "./facts.ts";
import { buildMarketingJsonLd } from "./schema.ts";

describe("external URL parsing", () => {
  it("accepts valid https URLs and strips trailing slashes for base origins", () => {
    expect(
      parseHttpsUrl("https://app.mailquilt.com///", {
        stripTrailingSlash: true,
      })
    ).toBe("https://app.mailquilt.com");

    expect(parseHttpsUrl("https://pages.mailquilt.com/subscribe/beta")).toBe(
      "https://pages.mailquilt.com/subscribe/beta"
    );
  });

  it("rejects empty, relative, non-https, credentialed, and query/hash base URLs", () => {
    const rejected = [
      "",
      undefined,
      "/waitlist",
      "app.mailquilt.com",
      `${"java"}script:alert(1)//`,
      "http://app.mailquilt.com",
      "https://user:pass@app.mailquilt.com",
    ].map((value) => parseHttpsUrl(value));

    expect(rejected.every((result) => result === null)).toBeTruthy();

    const rejectedOrigins = [
      "https://app.mailquilt.com?env=prod",
      "https://app.mailquilt.com#section",
    ].map((value) => parseHttpsUrl(value, { stripTrailingSlash: true }));

    expect(rejectedOrigins).toStrictEqual([null, null]);
  });
});

describe("marketing cost calculators", () => {
  it("computes single-Campaign Amazon SES wholesale cost at $0.10 per 1,000 emails", () => {
    expect(calculateHeroCampaignCost(12_480)).toStrictEqual({
      contacts: 12_480,
      contactsFormatted: "12,480",
      costFormatted: "$1.25",
    });

    expect(calculateHeroCampaignCost(100_000).costFormatted).toBe("$10.00");
  });

  it("computes single-Organization monthly Amazon SES totals and concrete annual savings", () => {
    const bill = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 4,
      contactsK: 100,
      provider: "ses",
    });

    expect(bill).toMatchObject({
      annualSavings: 5652,
      combinedMonthly: 79,
      emailsCompactLabel: "400k",
      emailsFullLabel: "400,000 emails / mo",
      emailsK: 400,
      extraCapacityBlocks: 0,
      planAnnualYearly: PRICING.proAnnualYearly,
      planMonthly: PRICING.proMonthly,
      planName: "Mailquilt Pro",
      planTier: "pro",
      providerApprox: false,
      providerCost: 40,
      typicalPlatformMonthly: 550,
    });
  });

  it("switches smoothly from Pro to Scale past 1M emails/month and adds +$150 per extra 10M block", () => {
    const smtpAnnualScale = calculateSingleOrgBill({
      annual: true,
      campaignsPerMonth: 8,
      contactsK: 250,
      provider: "smtp",
    });

    expect(smtpAnnualScale).toMatchObject({
      annualSavings: 312,
      combinedMonthly: 1124,
      emailsCompactLabel: "2M",
      emailsFullLabel: "2M emails / mo",
      extraCapacityBlocks: 0,
      planAnnualYearly: PRICING.scaleAnnualYearly,
      planMonthly: PRICING.scaleAnnualMonthly,
      planName: "Mailquilt Scale",
      planTier: "scale",
      providerApprox: true,
      providerCost: 1000,
      typicalPlatformMonthly: 1150,
    });

    const fractionalScale = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 4,
      contactsK: 260,
      provider: "ses",
    });

    expect(fractionalScale).toMatchObject({
      combinedMonthly: 253,
      emailsCompactLabel: "1.04M",
      emailsFullLabel: "1.04M emails / mo",
      extraCapacityBlocks: 0,
      planMonthly: PRICING.scaleMonthly,
      planTier: "scale",
      providerCost: 104,
    });

    const scale20M = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 10,
      contactsK: 2000,
      provider: "ses",
    });

    const scale50M = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 10,
      contactsK: 5000,
      provider: "ses",
    });

    const scale100M = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 10,
      contactsK: 10_000,
      provider: "ses",
    });

    expect({
      scale100M: {
        blocks: scale100M.extraCapacityBlocks,
        planMonthly: scale100M.planMonthly,
      },
      scale20M: {
        blocks: scale20M.extraCapacityBlocks,
        planMonthly: scale20M.planMonthly,
        planName: scale20M.planName,
        planTier: scale20M.planTier,
      },
      scale50M: {
        blocks: scale50M.extraCapacityBlocks,
        planMonthly: scale50M.planMonthly,
      },
    }).toStrictEqual({
      scale100M: {
        blocks: 9,
        planMonthly: 1499,
      },
      scale20M: {
        blocks: 1,
        planMonthly: 299,
        planName: "Mailquilt Scale",
        planTier: "scale",
      },
      scale50M: {
        blocks: 4,
        planMonthly: 749,
      },
    });

    const highSmtp = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 12,
      contactsK: 100,
      provider: "smtp",
    });

    expect(highSmtp).toMatchObject({
      annualSavings: 0,
      combinedMonthly: 749,
      planTier: "scale",
      typicalPlatformMonthly: 550,
    });
  });

  it("computes Agency base plus per-Org add-ons and extra 10M capacity blocks past 10M emails/month", () => {
    const withinIncluded = calculateAgencyMargin({
      avgContactsK: 25,
      organizations: 5,
    });

    expect(withinIncluded).toMatchObject({
      agencyPlanMonthly: PRICING.agencyMonthly,
      annualSavings: 10_812,
      combinedMonthly: 149,
      contactsLabel: "125k",
      emailsLabel: "500k",
      extraCapacityBlocks: 0,
      extraOrganizations: 0,
      separatePlatformsMonthly: 1050,
      sesCost: 50,
    });

    const tenOrgs = calculateAgencyMargin({
      avgContactsK: 25,
      organizations: 10,
    });

    expect(tenOrgs).toMatchObject({
      agencyPlanMonthly: 174,
      annualSavings: 21_912,
      combinedMonthly: 274,
      contactsLabel: "250k",
      emailsLabel: "1M",
      extraCapacityBlocks: 0,
      extraOrganizations: 5,
      separatePlatformsMonthly: 2100,
      sesCost: 100,
    });

    const aboveTenMillion = calculateAgencyMargin({
      avgContactsK: 100,
      organizations: 30,
    });

    expect(aboveTenMillion).toMatchObject({
      agencyPlanMonthly: 624,
      combinedMonthly: 1824,
      contactsLabel: "3M",
      emailsK: 12_000,
      emailsLabel: "12M",
      extraCapacityBlocks: 1,
      extraOrganizations: 25,
      separatePlatformsMonthly: 16_500,
    });
  });

  it("interpolates typical per-Contact platform prices smoothly across intermediate slider stops", () => {
    expect(estimateTypicalPlatformMonthly(10)).toBe(110);
    expect(estimateTypicalPlatformMonthly(175)).toBe(850);
    expect(estimateTypicalPlatformMonthly(500)).toBe(2100);
    expect(
      calculateAgencyMargin({ avgContactsK: 50, organizations: 30 })
        .contactsLabel
    ).toBe("1.5M");
  });
});

describe("marketing JSON-LD schema graph", () => {
  it("aligns slashless entity @ids and urls with Blume docs and emits only active LimitedAvailability beta offer", () => {
    const schema = buildMarketingJsonLd(
      {
        description: "Flat-price email marketing on your own Provider.",
        includeSoftwareApplication: true,
        ogImageUrl: "https://mailquilt.com/og/index.png",
        route: "/",
        title: "Mailquilt — Email marketing at your Provider’s price",
      },
      "https://mailquilt.com/"
    );

    const idsAndTypes = schema["@graph"].map((node) => ({
      id: node["@id"],
      type: node["@type"],
    }));

    expect(idsAndTypes).toStrictEqual([
      { id: "https://mailquilt.com#website", type: "WebSite" },
      { id: "https://mailquilt.com#organization", type: "Organization" },
      { id: "https://mailquilt.com/#webpage", type: "WebPage" },
      { id: "https://mailquilt.com#software", type: "SoftwareApplication" },
    ]);

    const website = schema["@graph"].find(
      (node) => node["@type"] === "WebSite"
    );

    const organization = schema["@graph"].find(
      (node) => node["@type"] === "Organization"
    );

    expect(website).toMatchObject({ url: "https://mailquilt.com" });
    expect(organization).toMatchObject({ url: "https://mailquilt.com" });

    const software = schema["@graph"].find(
      (node) => node["@type"] === "SoftwareApplication"
    );

    expect(software).toMatchObject({
      applicationCategory: "BusinessApplication",
      offers: {
        "@type": "Offer",
        availability: "https://schema.org/LimitedAvailability",
        price: "0",
        priceCurrency: "USD",
      },
    });
  });

  it("emits BreadcrumbList with ordered items on subpages and omits SoftwareApplication", () => {
    const schema = buildMarketingJsonLd({
      description: "Public four-phase Mailquilt roadmap.",
      ogImageUrl: "https://mailquilt.com/og/roadmap.png",
      route: "/roadmap",
      title: "Roadmap — Mailquilt",
    });

    const breadcrumb = schema["@graph"].find(
      (node) => node["@type"] === "BreadcrumbList"
    );

    expect(schema["@graph"].map((node) => node["@type"])).toStrictEqual([
      "WebSite",
      "Organization",
      "WebPage",
      "BreadcrumbList",
    ]);

    expect(breadcrumb).toMatchObject({
      itemListElement: [
        {
          "@type": "ListItem",
          item: "https://mailquilt.com/",
          name: "Mailquilt",
          position: 1,
        },
        {
          "@type": "ListItem",
          item: "https://mailquilt.com/roadmap",
          name: "Roadmap",
          position: 2,
        },
      ],
    });
  });
});

describe("v0.7.0 marketing and roadmap facts", () => {
  it("lists all five supported Providers and omits the retired Cloudflare Email Beta screenshot asset", () => {
    expect(SUPPORTED_PROVIDERS.map((provider) => provider.name)).toStrictEqual([
      "Amazon SES",
      "Mailgun",
      "Postmark",
      "SendGrid",
      "SMTP",
    ]);

    expect("cropProviders" in DASHBOARD_ASSETS).toBeFalsy();
    expect(CLOUD_VS_SELF_HOST_ROWS.length).toBeGreaterThanOrEqual(7);
  });

  it("marks Phases 1 and 2 shipped and Phase 2b as building next", () => {
    expect(
      ROADMAP_PHASES.map((phase) => ({ id: phase.id, state: phase.state }))
    ).toStrictEqual([
      { id: "p1", state: "done" },
      { id: "p2", state: "done" },
      { id: "p2b", state: "next" },
      { id: "p3", state: "planned" },
      { id: "p4", state: "planned" },
    ]);
  });
});
