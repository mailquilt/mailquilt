import { describe, expect, it } from "vitest";

import {
  PRICING,
  calculateAgencyMargin,
  calculateHeroCampaignCost,
  calculateSingleOrgBill,
  estimateTypicalPlatformMonthly,
  parseHttpsUrl,
} from "./facts.ts";
import {
  buildBlogPostingJsonLd,
  buildCompareJsonLd,
  buildMarketingJsonLd,
  buildProfilePageJsonLd,
  buildToolWebAppJsonLd,
  toIsoUtcTimestamp,
} from "./schema.ts";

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
    const starterBill = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 4,
      contactsK: 20,
      provider: "ses",
    });

    expect(starterBill).toMatchObject({
      combinedMonthly: 27,
      emailsCompactLabel: "80k",
      extraBurstBlocks: 0,
      planMonthly: PRICING.starterMonthly,
      planName: "Mailquilt Starter",
      planTier: "starter",
      providerCost: 8,
    });

    const bill = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 4,
      contactsK: 100,
      provider: "ses",
    });

    expect(bill).toMatchObject({
      annualSavings: 5532,
      combinedMonthly: 89,
      emailsCompactLabel: "400k",
      emailsFullLabel: "400,000 emails / mo",
      emailsK: 400,
      extraBurstBlocks: 0,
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

  it("adds +1M burst packs on Pro from 1M to 5M emails/month and switches to Scale past 5M", () => {
    const smtpAnnualBurst = calculateSingleOrgBill({
      annual: true,
      campaignsPerMonth: 8,
      contactsK: 250,
      provider: "smtp",
    });

    expect(smtpAnnualBurst).toMatchObject({
      annualSavings: 1056,
      combinedMonthly: 1062,
      emailsCompactLabel: "2M",
      emailsFullLabel: "2M emails / mo",
      extraBurstBlocks: 1,
      extraCapacityBlocks: 0,
      planAnnualYearly:
        PRICING.proAnnualYearly + PRICING.extraBurstAnnualYearly,
      planMonthly: 62,
      planName: "Mailquilt Pro (+1M burst)",
      planTier: "pro",
      providerApprox: true,
      providerCost: 1000,
      typicalPlatformMonthly: 1150,
    });

    const fractionalBurst = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 4,
      contactsK: 260,
      provider: "ses",
    });

    expect(fractionalBurst).toMatchObject({
      combinedMonthly: 178,
      emailsCompactLabel: "1.04M",
      emailsFullLabel: "1.04M emails / mo",
      extraBurstBlocks: 1,
      extraCapacityBlocks: 0,
      planMonthly: PRICING.proMonthly + PRICING.extraBurstMonthly,
      planTier: "pro",
      providerCost: 104,
    });

    const scale6M = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 12,
      contactsK: 500,
      provider: "ses",
    });

    expect(scale6M).toMatchObject({
      combinedMonthly: 849,
      extraBurstBlocks: 0,
      extraCapacityBlocks: 0,
      planMonthly: PRICING.scaleMonthly,
      planName: "Mailquilt Scale",
      planTier: "scale",
    });

    const scale20M = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 10,
      contactsK: 2000,
      provider: "ses",
    });

    expect(scale20M).toMatchObject({
      extraBurstBlocks: 0,
      extraCapacityBlocks: 1,
      planMonthly: 399,
      planName: "Mailquilt Scale",
      planTier: "scale",
    });

    const highSmtp = calculateSingleOrgBill({
      annual: false,
      campaignsPerMonth: 12,
      contactsK: 100,
      provider: "smtp",
    });

    expect(highSmtp).toMatchObject({
      annualSavings: 0,
      combinedMonthly: 674,
      extraBurstBlocks: 1,
      planTier: "pro",
      typicalPlatformMonthly: 550,
    });
  });

  it("computes Agency base plus per-Org add-ons and pooled capacity add-ons past 5M emails/month", () => {
    const withinIncluded = calculateAgencyMargin({
      avgContactsK: 25,
      organizations: 5,
    });

    expect(withinIncluded).toMatchObject({
      agencyPlanMonthly: PRICING.agencyMonthly,
      annualSavings: 10_212,
      combinedMonthly: 199,
      contactsLabel: "125k",
      emailsLabel: "500k",
      extraBurstBlocks: 0,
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
      agencyPlanMonthly: 224,
      annualSavings: 21_312,
      combinedMonthly: 324,
      contactsLabel: "250k",
      emailsLabel: "1M",
      extraBurstBlocks: 0,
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
      agencyPlanMonthly: 674,
      combinedMonthly: 1874,
      contactsLabel: "3M",
      emailsK: 12_000,
      emailsLabel: "12M",
      extraBurstBlocks: 0,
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
  it("aligns slashless entity @ids and urls with Blume docs and emits all four Cloud offers plus $0 self-hosted", () => {
    const schema = buildMarketingJsonLd(
      {
        description: "Flat-price email marketing on your own Provider.",
        includeSoftwareApplication: true,
        ogImageUrl: "https://mailquilt.com/og/index.png",
        route: "/",
        title: "Mailquilt: email marketing with no per-subscriber pricing",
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

    const webPage = schema["@graph"].find(
      (node) => node["@type"] === "WebPage"
    );

    expect(website).toMatchObject({ url: "https://mailquilt.com" });
    expect(organization).toMatchObject({
      contactPoint: {
        "@type": "ContactPoint",
        contactType: "customer support",
        email: "hello@mailquilt.com",
      },
      founder: {
        "@id": "https://mailquilt.com/authors/vishal-lohar#person",
        "@type": "Person",
        name: "Vishal Lohar",
        url: "https://mailquilt.com/authors/vishal-lohar",
      },
      url: "https://mailquilt.com",
    });
    expect(webPage?.dateModified).toBeUndefined();

    const software = schema["@graph"].find(
      (node) => node["@type"] === "SoftwareApplication"
    );

    expect(software).toMatchObject({
      applicationCategory: "BusinessApplication",
      screenshot: [
        "https://mailquilt.com/images/blog/campaign-studio.webp",
        "https://mailquilt.com/images/blog/automation-flow.webp",
        "https://mailquilt.com/images/blog/campaign-report.webp",
        "https://mailquilt.com/images/blog/transactional-inspector.webp",
      ],
      softwareVersion: "0.12.0",
      offers: [
        {
          "@type": "Offer",
          name: "Starter",
          price: "19",
          priceCurrency: "USD",
        },
        { "@type": "Offer", name: "Pro", price: "49", priceCurrency: "USD" },
        {
          "@type": "Offer",
          name: "Agency",
          price: "149",
          priceCurrency: "USD",
        },
        { "@type": "Offer", name: "Scale", price: "249", priceCurrency: "USD" },
        {
          "@type": "Offer",
          name: "Self-hosted Community (AGPL-3.0)",
          price: "0",
          priceCurrency: "USD",
        },
      ],
    });
  });

  it("emits BreadcrumbList with ordered items on subpages and CollectionPage on /blog", () => {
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

    const blogIndexSchema = buildMarketingJsonLd({
      dateModified: "2026-12-30",
      description: "Deliverability, engineering and email craft.",
      ogImageUrl: "https://mailquilt.com/og/blog.png",
      route: "/blog",
      title: "Mailquilt blog",
    });

    const blogCollection = blogIndexSchema["@graph"].find(
      (node) => node["@type"] === "CollectionPage"
    );

    expect(
      blogIndexSchema["@graph"].map((node) => node["@type"])
    ).toStrictEqual([
      "WebSite",
      "Organization",
      "CollectionPage",
      "BreadcrumbList",
    ]);
    expect(blogCollection?.dateModified).toBe("2026-12-30T00:00:00Z");

    const aboutSchema = buildMarketingJsonLd({
      dateModified: "2026-12-31",
      description: "About Mailquilt.",
      ogImageUrl: "https://mailquilt.com/og/about.png",
      route: "/about",
      title: "About Mailquilt",
    });

    expect(aboutSchema["@graph"].map((node) => node["@type"])).toStrictEqual([
      "WebSite",
      "Organization",
      "AboutPage",
      "BreadcrumbList",
    ]);
  });

  it("emits BlogPosting with Person author and 3-level BreadcrumbList for blog articles", () => {
    const schema = buildBlogPostingJsonLd({
      authorName: "Vishal Lohar",
      authorRole: "Founder of Mailquilt",
      datePublished: "2026-12-29",
      description: "How tracking links affect Gmail 102 KB clipping.",
      ogImageUrl: "https://mailquilt.com/og/blog.png",
      route: "/blog/gmail-clip-102kb",
      title: "Gmail clips at 102 KB",
    });

    expect(schema["@graph"].map((node) => node["@type"])).toStrictEqual([
      "WebSite",
      "Organization",
      "BlogPosting",
      "BreadcrumbList",
    ]);

    expect(toIsoUtcTimestamp("2026-12-29")).toBe("2026-12-29T00:00:00Z");
    expect(toIsoUtcTimestamp("2026-12-29T10:30:00Z")).toBe(
      "2026-12-29T10:30:00Z"
    );

    const posting = schema["@graph"].find(
      (node) => node["@type"] === "BlogPosting"
    );

    expect(posting).toMatchObject({
      author: {
        "@type": "Person",
        jobTitle: "Founder of Mailquilt",
        name: "Vishal Lohar",
      },
      dateModified: "2026-12-29T00:00:00Z",
      datePublished: "2026-12-29T00:00:00Z",
      headline: "Gmail clips at 102 KB",
    });
  });

  it("emits WebPage, resolved SoftwareApplication, Thing competitor and 3-level BreadcrumbList for compare pages", () => {
    const schema = buildCompareJsonLd({
      competitorName: "Plunk",
      competitorSourceUrl: "https://useplunk.com/pricing",
      dateModified: "2026-12-30",
      description: "Mailquilt vs Plunk comparison.",
      ogImageUrl: "https://mailquilt.com/og/compare/plunk.png",
      route: "/compare/plunk",
      title: "Mailquilt vs Plunk",
    });

    const webPage = schema["@graph"].find(
      (node) => node["@type"] === "WebPage"
    );

    const software = schema["@graph"].find(
      (node) => node["@type"] === "SoftwareApplication"
    );

    const org = schema["@graph"].find(
      (node) => node["@type"] === "Organization"
    );

    const crumbs = schema["@graph"].find(
      (node) => node["@type"] === "BreadcrumbList"
    );

    expect({
      about: webPage?.about,
      crumbs: crumbs?.itemListElement,
      dateModified: webPage?.dateModified,
      orgLogo: org?.logo,
      softwareHasOffers: Array.isArray(software?.offers),
      softwareId: software?.["@id"],
      types: schema["@graph"].map((node) => node["@type"]),
    }).toMatchObject({
      about: [
        { "@id": "https://mailquilt.com#software" },
        {
          "@type": "Thing",
          name: "Plunk",
          sameAs: "https://useplunk.com/pricing",
        },
      ],
      crumbs: [
        { name: "Mailquilt", position: 1 },
        { name: "Compare", position: 2 },
        { name: "Plunk", position: 3 },
      ],
      dateModified: "2026-12-30T00:00:00Z",
      orgLogo: { "@type": "ImageObject" },
      softwareHasOffers: true,
      softwareId: "https://mailquilt.com#software",
      types: [
        "WebSite",
        "Organization",
        "SoftwareApplication",
        "WebPage",
        "BreadcrumbList",
      ],
    });
  });

  it("emits ItemList mainEntity for CollectionPage hubs when collectionItems are passed", () => {
    const schema = buildMarketingJsonLd({
      collectionItems: [
        { name: "Mailquilt vs Mailchimp", url: "/compare/mailchimp" },
        { name: "Mailquilt vs Plunk", url: "/compare/plunk" },
      ],
      description: "Compare Mailquilt against 16 email tools.",
      ogImageUrl: "https://mailquilt.com/og/compare.png",
      route: "/compare",
      title: "Compare Mailquilt",
    });

    const page = schema["@graph"].find(
      (node) => node["@type"] === "CollectionPage"
    );

    expect(page?.mainEntity).toMatchObject({
      "@type": "ItemList",
      itemListElement: [
        {
          "@type": "ListItem",
          name: "Mailquilt vs Mailchimp",
          position: 1,
          url: "https://mailquilt.com/compare/mailchimp",
        },
        {
          "@type": "ListItem",
          name: "Mailquilt vs Plunk",
          position: 2,
          url: "https://mailquilt.com/compare/plunk",
        },
      ],
      numberOfItems: 2,
    });
  });

  it("emits ProfilePage with Person mainEntity and 3-level breadcrumbs for paginated blog pages", () => {
    const profileSchema = buildProfilePageJsonLd({
      countryCode: "IN",
      dateModified: "2026-12-30",
      description: "Founder of Mailquilt.",
      imageUrl: "https://mailquilt.com/images/authors/vishal-lohar.webp",
      jobTitle: "Founder of Mailquilt",
      locality: "Mumbai",
      name: "Vishal Lohar",
      ogImageUrl: "https://mailquilt.com/og/authors/vishal-lohar.png",
      route: "/authors/vishal-lohar",
      sameAs: ["https://github.com/yourcodebuddy-in"],
      title: "Vishal Lohar, founder - Mailquilt",
    });

    const profilePage = profileSchema["@graph"].find(
      (node) => node["@type"] === "ProfilePage"
    );

    const person = profileSchema["@graph"].find(
      (node) => node["@type"] === "Person"
    );

    expect(profilePage).toMatchObject({
      dateModified: "2026-12-30T00:00:00Z",
      mainEntity: {
        "@id": "https://mailquilt.com/authors/vishal-lohar#person",
      },
    });
    expect(person).toMatchObject({
      "@id": "https://mailquilt.com/authors/vishal-lohar#person",
      address: {
        "@type": "PostalAddress",
        addressCountry: "IN",
        addressLocality: "Mumbai",
      },
      sameAs: ["https://github.com/yourcodebuddy-in"],
      worksFor: { "@id": "https://mailquilt.com#organization" },
    });

    const profileCrumbs = profileSchema["@graph"].find(
      (node) => node["@type"] === "BreadcrumbList"
    );

    expect(profileCrumbs).toMatchObject({
      itemListElement: [
        { name: "Mailquilt", position: 1 },
        { name: "About", position: 2 },
        { name: "Vishal Lohar", position: 3 },
      ],
    });

    const page2Schema = buildMarketingJsonLd({
      description: "Page 2 of the Mailquilt blog.",
      ogImageUrl: "https://mailquilt.com/og/blog.png",
      route: "/blog/page/2",
      title: "Mailquilt blog, page 2 - Mailquilt",
    });

    const page2Crumbs = page2Schema["@graph"].find(
      (node) => node["@type"] === "BreadcrumbList"
    );

    expect(page2Schema["@graph"].map((node) => node["@type"])).toStrictEqual([
      "WebSite",
      "Organization",
      "CollectionPage",
      "BreadcrumbList",
    ]);
    expect(page2Crumbs).toMatchObject({
      itemListElement: [
        { name: "Mailquilt", position: 1 },
        { name: "Blog", position: 2 },
        { name: "Page 2", position: 3 },
      ],
    });
  });

  it("emits WebApplication JSON-LD for free tools", () => {
    const toolSchema = buildToolWebAppJsonLd({
      description: "Check Gmail 102 KB clipping locally in your browser.",
      featureList: ["Exact UTF-8 byte sizing", "Click-tracking overhead check"],
      ogImageUrl: "https://mailquilt.com/og/tools/gmail-clip-checker.png",
      route: "/tools/gmail-clip-checker",
      title: "Gmail 102 KB clip checker - Mailquilt",
    });

    expect(toolSchema["@graph"].map((node) => node["@type"])).toStrictEqual([
      "WebSite",
      "Organization",
      "WebPage",
      "WebApplication",
      "BreadcrumbList",
    ]);

    const toolCrumbs = toolSchema["@graph"].find(
      (node) => node["@type"] === "BreadcrumbList"
    );

    expect(toolCrumbs).toMatchObject({
      itemListElement: [
        { item: "https://mailquilt.com/", name: "Mailquilt", position: 1 },
        {
          item: "https://mailquilt.com/tools",
          name: "Free tools",
          position: 2,
        },
        {
          item: "https://mailquilt.com/tools/gmail-clip-checker",
          name: "Gmail clip checker",
          position: 3,
        },
      ],
    });
  });
});
