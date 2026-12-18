import { describe, expect, it } from "vitest";

import {
  PRICING,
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
      annualSavings: 5772,
      combinedMonthly: 69,
      emailsCompactLabel: "400k",
      emailsFullLabel: "400,000 emails / mo",
      emailsK: 400,
      planMonthly: PRICING.proMonthly,
      providerApprox: false,
      providerCost: 40,
      typicalPlatformMonthly: 550,
    });
  });

  it("computes single-Organization annual SMTP totals and fractional/exact million labels", () => {
    const smtpAnnual = calculateSingleOrgBill({
      annual: true,
      campaignsPerMonth: 8,
      contactsK: 250,
      provider: "smtp",
    });

    expect(smtpAnnual).toMatchObject({
      annualSavings: 1512,
      combinedMonthly: 1024,
      emailsCompactLabel: "2M",
      emailsFullLabel: "2M emails / mo",
      planMonthly: PRICING.proAnnualMonthly,
      providerApprox: true,
      providerCost: 1000,
      typicalPlatformMonthly: 1150,
    });

    const fractional = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 4,
      contactsK: 260,
      provider: "ses",
    });

    expect(fractional).toMatchObject({
      emailsCompactLabel: "1.04M",
      emailsFullLabel: "1.04M emails / mo",
      hitsFairUseThreshold: false,
      providerCost: 104,
    });

    const overFairUse = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 12,
      contactsK: 500,
      provider: "ses",
    });

    expect(overFairUse).toMatchObject({
      emailsCompactLabel: "6M",
      emailsFullLabel: "6M emails / mo",
      hitsFairUseThreshold: true,
      providerCost: 600,
    });

    const highSmtp = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 12,
      contactsK: 100,
      provider: "smtp",
    });

    expect(highSmtp).toMatchObject({
      annualSavings: 0,
      combinedMonthly: 629,
      typicalPlatformMonthly: 550,
    });
  });

  it("computes Agency totals and flags the 5M emails/month fair-use threshold", () => {
    const belowThreshold = calculateAgencyMargin({
      avgContactsK: 25,
      organizations: 10,
    });

    expect(belowThreshold).toMatchObject({
      annualSavings: 22_812,
      combinedMonthly: 199,
      contactsLabel: "250k",
      emailsLabel: "1M",
      hitsFairUseThreshold: false,
      separatePlatformsMonthly: 2100,
      sesCost: 100,
    });

    const atThreshold = calculateAgencyMargin({
      avgContactsK: 50,
      organizations: 25,
    });

    expect(atThreshold).toMatchObject({
      annualSavings: 88_812,
      combinedMonthly: 599,
      contactsLabel: "1.25M",
      emailsK: 5000,
      emailsLabel: "5M",
      hitsFairUseThreshold: true,
      separatePlatformsMonthly: 8000,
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
