import {
  GITHUB_REPO_URL,
  LICENSE_URL,
  PRICING,
  SITE_LAST_MODIFIED,
  SITE_URL,
} from "./facts.ts";

export interface MarketingSchemaInput {
  description: string;
  includeSoftwareApplication?: boolean;
  ogImageUrl: string;
  route: string;
  title: string;
}

export interface BlogPostingSchemaInput {
  authorName: string;
  authorRole: string;
  dateModified?: string;
  datePublished: string;
  description: string;
  ogImageUrl: string;
  route: string;
  title: string;
}

type JsonLdValue = JsonLdNode | JsonLdValue[] | number | string;

export interface MarketingJsonLdGraph {
  readonly "@context": "https://schema.org";
  readonly "@graph": JsonLdNode[];
}

interface JsonLdNode {
  [key: string]: JsonLdValue;
}

const resolveAbsoluteUrl = (siteBase: string, route: string) => {
  const cleanBase = siteBase.replace(/\/$/u, "");

  if (route === "/") {
    return `${cleanBase}/`;
  }

  return `${cleanBase}${route}`;
};

const ROUTE_BREADCRUMB_LABELS = new Map<string, string>([
  ["/agencies", "Agencies"],
  ["/ai-agents", "AI agents"],
  ["/automations", "Automations"],
  ["/blog", "Blog"],
  ["/campaigns", "Campaigns"],
  ["/compare", "Compare"],
  ["/deliverability", "Deliverability"],
  ["/integrations", "Integrations"],
  ["/pricing", "Pricing"],
  ["/providers", "Sending providers"],
  ["/roadmap", "Roadmap"],
  ["/self-host", "Self-hosting"],
  ["/transactional", "Transactional API"],
]);

const buildSoftwareOffers = (cleanBase: string) => {
  const pricingUrl = `${cleanBase}/pricing`;
  const selfHostUrl = `${cleanBase}/self-host`;

  return [
    {
      "@type": "Offer",
      availability: "https://schema.org/InStock",
      description: `Up to ${PRICING.starterMaxMonthlyLabel}, ${PRICING.starterIncludedOrgs} workspace, unlimited subscribers and teammates, ${PRICING.trialDaysAtLaunch}-day free trial.`,
      name: "Starter",
      price: String(PRICING.starterMonthly),
      priceCurrency: "USD",
      url: pricingUrl,
    },
    {
      "@type": "Offer",
      availability: "https://schema.org/InStock",
      description: `Up to ${PRICING.proMaxMonthlyLabel}, ${PRICING.proIncludedOrgs} workspaces (+$${PRICING.extraOrgMonthly}/mo each extra), optional +1M burst packs (+$${PRICING.extraBurstMonthly}/mo).`,
      name: "Pro",
      price: String(PRICING.proMonthly),
      priceCurrency: "USD",
      url: pricingUrl,
    },
    {
      "@type": "Offer",
      availability: "https://schema.org/InStock",
      description: `${PRICING.agencyIncludedOrgs} isolated client workspaces (+$${PRICING.agencyExtraOrgMonthly}/mo each extra), ${PRICING.agencyMaxMonthlyLabel} shared pool.`,
      name: "Agency",
      price: String(PRICING.agencyMonthly),
      priceCurrency: "USD",
      url: pricingUrl,
    },
    {
      "@type": "Offer",
      availability: "https://schema.org/InStock",
      description: `Up to ${PRICING.scaleMaxMonthlyLabel}, ${PRICING.scaleIncludedOrgs} workspaces, priority sending, +$${PRICING.scaleExtraBlockMonthly}/mo per extra 10M block.`,
      name: "Scale",
      price: String(PRICING.scaleMonthly),
      priceCurrency: "USD",
      url: pricingUrl,
    },
    {
      "@type": "Offer",
      availability: "https://schema.org/InStock",
      description:
        "Self-hosted AGPL-3.0 core on Docker and PostgreSQL with no license key and no send caps.",
      name: "Self-hosted Community (AGPL-3.0)",
      price: "0",
      priceCurrency: "USD",
      url: selfHostUrl,
    },
  ] satisfies JsonLdNode[];
};

/**
 * Build schema.org JSON-LD `@graph` for Mailquilt marketing pages.
 * Uses active schema types only (WebSite, Organization, SoftwareApplication,
 * WebPage, BreadcrumbList) and omits retired FAQPage / HowTo markup.
 */
export const buildMarketingJsonLd = (
  input: MarketingSchemaInput,
  siteUrl: string = SITE_URL
) => {
  const cleanBase = siteUrl.replace(/\/$/u, "");
  const rootUrl = `${cleanBase}/`;
  const pageUrl = resolveAbsoluteUrl(cleanBase, input.route);
  const organizationId = `${cleanBase}#organization`;
  const websiteId = `${cleanBase}#website`;
  const softwareId = `${cleanBase}#software`;

  const graph: JsonLdNode[] = [
    {
      "@id": websiteId,
      "@type": "WebSite",
      inLanguage: "en",
      name: "Mailquilt",
      publisher: { "@id": organizationId },
      url: cleanBase,
    },
    {
      "@id": organizationId,
      "@type": "Organization",
      logo: `${cleanBase}/mailquilt-logo.svg`,
      name: "Mailquilt",
      sameAs: [GITHUB_REPO_URL],
      url: cleanBase,
    },
    {
      "@id": `${pageUrl}#webpage`,
      "@type":
        input.route === "/blog" || input.route === "/compare"
          ? "CollectionPage"
          : "WebPage",
      dateModified: SITE_LAST_MODIFIED,
      description: input.description,
      image: input.ogImageUrl,
      inLanguage: "en",
      isPartOf: { "@id": websiteId },
      name: input.title,
      publisher: { "@id": organizationId },
      url: pageUrl,
    },
  ];

  if (input.includeSoftwareApplication) {
    graph.push({
      "@id": softwareId,
      "@type": "SoftwareApplication",
      applicationCategory: "BusinessApplication",
      description:
        "Flat-price email marketing, automations, and transactional email platform that sends through your own Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, or SMTP provider with unlimited subscribers.",
      license: LICENSE_URL,
      name: "Mailquilt",
      offers: buildSoftwareOffers(cleanBase),
      operatingSystem: "Web, Docker",
      publisher: { "@id": organizationId },
      sameAs: [GITHUB_REPO_URL],
      url: rootUrl,
    });
  }

  if (input.route !== "/") {
    const leafLabel = ROUTE_BREADCRUMB_LABELS.get(input.route) ?? input.title;

    graph.push({
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          item: rootUrl,
          name: "Mailquilt",
          position: 1,
        },
        {
          "@type": "ListItem",
          item: pageUrl,
          name: leafLabel,
          position: 2,
        },
      ],
    });
  }

  return {
    "@context": "https://schema.org",
    "@graph": graph,
  };
};

export interface CompareSchemaInput {
  competitorName: string;
  description: string;
  ogImageUrl: string;
  route: string;
  title: string;
}

/**
 * Build schema.org JSON-LD `@graph` with 3-level breadcrumbs (`Mailquilt -> Compare -> <Tool>`)
 * for public comparison pages.
 */
export const buildCompareJsonLd = (
  input: CompareSchemaInput,
  siteUrl: string = SITE_URL
) => {
  const cleanBase = siteUrl.replace(/\/$/u, "");
  const rootUrl = `${cleanBase}/`;
  const compareIndexUrl = `${cleanBase}/compare`;
  const pageUrl = resolveAbsoluteUrl(cleanBase, input.route);
  const organizationId = `${cleanBase}#organization`;
  const websiteId = `${cleanBase}#website`;

  const graph: JsonLdNode[] = [
    {
      "@id": websiteId,
      "@type": "WebSite",
      inLanguage: "en",
      name: "Mailquilt",
      publisher: { "@id": organizationId },
      url: cleanBase,
    },
    {
      "@id": organizationId,
      "@type": "Organization",
      logo: `${cleanBase}/mailquilt-logo.svg`,
      name: "Mailquilt",
      sameAs: [GITHUB_REPO_URL],
      url: cleanBase,
    },
    {
      "@id": `${pageUrl}#webpage`,
      "@type": "WebPage",
      dateModified: SITE_LAST_MODIFIED,
      description: input.description,
      image: input.ogImageUrl,
      inLanguage: "en",
      isPartOf: { "@id": websiteId },
      name: input.title,
      primaryImageOfPage: {
        "@type": "ImageObject",
        url: input.ogImageUrl,
      },
      publisher: { "@id": organizationId },
      url: pageUrl,
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          item: rootUrl,
          name: "Mailquilt",
          position: 1,
        },
        {
          "@type": "ListItem",
          item: compareIndexUrl,
          name: "Compare",
          position: 2,
        },
        {
          "@type": "ListItem",
          item: pageUrl,
          name: input.competitorName,
          position: 3,
        },
      ],
    },
  ];

  return {
    "@context": "https://schema.org",
    "@graph": graph,
  };
};

/**
 * Build schema.org JSON-LD `@graph` with `BlogPosting` and `Person` author
 * attribution for Mailquilt blog articles.
 */
export const buildBlogPostingJsonLd = (
  input: BlogPostingSchemaInput,
  siteUrl: string = SITE_URL
) => {
  const cleanBase = siteUrl.replace(/\/$/u, "");
  const rootUrl = `${cleanBase}/`;
  const blogIndexUrl = `${cleanBase}/blog`;
  const pageUrl = resolveAbsoluteUrl(cleanBase, input.route);
  const organizationId = `${cleanBase}#organization`;
  const websiteId = `${cleanBase}#website`;

  const graph: JsonLdNode[] = [
    {
      "@id": websiteId,
      "@type": "WebSite",
      inLanguage: "en",
      name: "Mailquilt",
      publisher: { "@id": organizationId },
      url: cleanBase,
    },
    {
      "@id": organizationId,
      "@type": "Organization",
      logo: `${cleanBase}/mailquilt-logo.svg`,
      name: "Mailquilt",
      sameAs: [GITHUB_REPO_URL],
      url: cleanBase,
    },
    {
      "@id": `${pageUrl}#article`,
      "@type": "BlogPosting",
      author: {
        "@type": "Person",
        jobTitle: input.authorRole,
        name: input.authorName,
      },
      dateModified: input.dateModified ?? input.datePublished,
      datePublished: input.datePublished,
      description: input.description,
      headline: input.title,
      image: input.ogImageUrl,
      inLanguage: "en",
      isPartOf: { "@id": websiteId },
      mainEntityOfPage: pageUrl,
      publisher: { "@id": organizationId },
      url: pageUrl,
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          item: rootUrl,
          name: "Mailquilt",
          position: 1,
        },
        {
          "@type": "ListItem",
          item: blogIndexUrl,
          name: "Blog",
          position: 2,
        },
        {
          "@type": "ListItem",
          item: pageUrl,
          name: input.title,
          position: 3,
        },
      ],
    },
  ];

  return {
    "@context": "https://schema.org",
    "@graph": graph,
  };
};
