import { GITHUB_REPO_URL, LICENSE_URL, PRICING, SITE_URL } from "./facts.ts";

export interface MarketingSchemaInput {
  collectionItems?: readonly {
    readonly name: string;
    readonly url: string;
  }[];
  dateModified?: string;
  description: string;
  includeSoftwareApplication?: boolean;
  ogImageUrl: string;
  route: string;
  title: string;
}

export interface BlogPostingSchemaInput {
  authorImageUrl?: string | undefined;
  authorName: string;
  authorRole: string;
  dateModified?: string;
  datePublished: string;
  description: string;
  ogImageUrl: string;
  route: string;
  title: string;
}

type JsonLdValue = boolean | JsonLdNode | JsonLdValue[] | number | string;

export interface MarketingJsonLdGraph {
  readonly "@context": "https://schema.org";
  readonly "@graph": JsonLdNode[];
}

interface JsonLdNode {
  [key: string]: JsonLdValue;
}

const ISO_DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/u;

/** Normalize a bare `YYYY-MM-DD` date to a UTC ISO 8601 timestamp for schema.org and Open Graph. */
export const toIsoUtcTimestamp = (value: string) =>
  ISO_DATE_ONLY_RE.test(value) ? `${value}T00:00:00Z` : value;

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

const SOFTWARE_FEATURES = [
  "Writing-first campaign studio with autosave, living Brand Kit checks and optional BYO-key AI writing",
  "Campaign A/B testing with automatic winners picked by verified human clicks",
  "Visual event-driven automations with exit goals, A/B splits and native 1-click Stripe billing sync",
  "Transactional email API, TypeScript SDK and SMTP submission relay",
  "Six native sending providers (Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, SMTP)",
  "Live DKIM and DMARC send gate, sample-first sends and automatic bounce/complaint pause",
  "Verified human click filtering and per-inbox deliverability reports",
  "Remote OAuth 2.1 MCP server with human approval gates, Command Palette and CLI",
  "Isolated multi-client agency workspaces and free AGPL-3.0 self-hosting on Docker",
] as const;

const buildOrganizationNode = (cleanBase: string, organizationId: string) =>
  ({
    "@id": organizationId,
    "@type": "Organization",
    description:
      "Open-source, flat-price email marketing, automations, and transactional email platform.",
    logo: {
      "@type": "ImageObject",
      height: 131,
      url: `${cleanBase}/mailquilt-logo.svg`,
      width: 584,
    },
    name: "Mailquilt",
    sameAs: [GITHUB_REPO_URL],
    url: cleanBase,
  }) satisfies JsonLdNode;

const buildMonthlyOffer = (input: {
  description: string;
  name: string;
  price: number;
  url: string;
}) =>
  ({
    "@type": "Offer",
    availability: "https://schema.org/InStock",
    description: input.description,
    name: input.name,
    price: String(input.price),
    priceCurrency: "USD",
    priceSpecification: {
      "@type": "UnitPriceSpecification",
      billingDuration: 1,
      price: String(input.price),
      priceCurrency: "USD",
      unitCode: "MON",
    },
    url: input.url,
  }) satisfies JsonLdNode;

const buildSoftwareOffers = (cleanBase: string) => {
  const pricingUrl = `${cleanBase}/pricing`;
  const selfHostUrl = `${cleanBase}/self-host`;

  return [
    buildMonthlyOffer({
      description: `Up to ${PRICING.starterMaxMonthlyLabel}, ${PRICING.starterIncludedOrgs} workspace, unlimited subscribers and teammates, ${PRICING.trialDaysAtLaunch}-day free trial.`,
      name: "Starter",
      price: PRICING.starterMonthly,
      url: pricingUrl,
    }),
    buildMonthlyOffer({
      description: `Up to ${PRICING.proMaxMonthlyLabel}, ${PRICING.proIncludedOrgs} workspaces (+$${PRICING.extraOrgMonthly}/mo each extra), optional +1M burst packs (+$${PRICING.extraBurstMonthly}/mo).`,
      name: "Pro",
      price: PRICING.proMonthly,
      url: pricingUrl,
    }),
    buildMonthlyOffer({
      description: `${PRICING.agencyIncludedOrgs} isolated client workspaces (+$${PRICING.agencyExtraOrgMonthly}/mo each extra), ${PRICING.agencyMaxMonthlyLabel} shared pool.`,
      name: "Agency",
      price: PRICING.agencyMonthly,
      url: pricingUrl,
    }),
    buildMonthlyOffer({
      description: `Up to ${PRICING.scaleMaxMonthlyLabel}, ${PRICING.scaleIncludedOrgs} workspaces, priority sending, +$${PRICING.scaleExtraBlockMonthly}/mo per extra 10M block.`,
      name: "Scale",
      price: PRICING.scaleMonthly,
      url: pricingUrl,
    }),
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

const buildSoftwareApplicationNode = (
  cleanBase: string,
  rootUrl: string,
  organizationId: string,
  softwareId: string
) =>
  ({
    "@id": softwareId,
    "@type": "SoftwareApplication",
    applicationCategory: "BusinessApplication",
    codeRepository: GITHUB_REPO_URL,
    description:
      "Flat-price email marketing, automations, and transactional email platform that sends through your own Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, or SMTP provider with unlimited subscribers.",
    featureList: [...SOFTWARE_FEATURES],
    isAccessibleForFree: true,
    license: LICENSE_URL,
    name: "Mailquilt",
    offers: buildSoftwareOffers(cleanBase),
    operatingSystem: "Web, Docker",
    publisher: { "@id": organizationId },
    sameAs: [GITHUB_REPO_URL],
    softwareVersion: "0.11.0",
    url: rootUrl,
  }) satisfies JsonLdNode;

/**
 * Build schema.org JSON-LD `@graph` for Mailquilt marketing pages.
 * Uses active schema types only (WebSite, Organization, SoftwareApplication,
 * WebPage, CollectionPage, ItemList, BreadcrumbList) and omits retired
 * FAQPage / HowTo markup.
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

  const webPageNode: JsonLdNode = {
    "@id": `${pageUrl}#webpage`,
    "@type":
      input.route === "/blog" || input.route === "/compare"
        ? "CollectionPage"
        : "WebPage",
    description: input.description,
    image: input.ogImageUrl,
    inLanguage: "en",
    isPartOf: { "@id": websiteId },
    name: input.title,
    publisher: { "@id": organizationId },
    url: pageUrl,
  };

  if (input.dateModified) {
    webPageNode.dateModified = toIsoUtcTimestamp(input.dateModified);
  }

  if (input.includeSoftwareApplication) {
    webPageNode.mainEntity = { "@id": softwareId };
  } else if (input.collectionItems && input.collectionItems.length > 0) {
    webPageNode.mainEntity = {
      "@type": "ItemList",
      itemListElement: input.collectionItems.map((item, idx) => ({
        "@type": "ListItem",
        name: item.name,
        position: idx + 1,
        url: resolveAbsoluteUrl(cleanBase, item.url),
      })),
      numberOfItems: input.collectionItems.length,
    };
  }

  const graph: JsonLdNode[] = [
    {
      "@id": websiteId,
      "@type": "WebSite",
      inLanguage: "en",
      name: "Mailquilt",
      publisher: { "@id": organizationId },
      url: cleanBase,
    },
    buildOrganizationNode(cleanBase, organizationId),
    webPageNode,
  ];

  if (input.includeSoftwareApplication) {
    graph.push(
      buildSoftwareApplicationNode(
        cleanBase,
        rootUrl,
        organizationId,
        softwareId
      )
    );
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
  competitorSourceUrl?: string;
  dateModified?: string;
  description: string;
  ogImageUrl: string;
  route: string;
  title: string;
}

/**
 * Build schema.org JSON-LD `@graph` with 3-level breadcrumbs (`Mailquilt -> Compare -> <Tool>`)
 * and compared entities for public comparison pages.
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
  const softwareId = `${cleanBase}#software`;

  const competitorEntity: JsonLdNode = {
    "@type": "Thing",
    name: input.competitorName,
  };

  if (input.competitorSourceUrl) {
    competitorEntity.sameAs = input.competitorSourceUrl;
  }

  const webPageNode: JsonLdNode = {
    "@id": `${pageUrl}#webpage`,
    "@type": "WebPage",
    about: [{ "@id": softwareId }, competitorEntity],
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
  };

  if (input.dateModified) {
    webPageNode.dateModified = toIsoUtcTimestamp(input.dateModified);
  }

  const graph: JsonLdNode[] = [
    {
      "@id": websiteId,
      "@type": "WebSite",
      inLanguage: "en",
      name: "Mailquilt",
      publisher: { "@id": organizationId },
      url: cleanBase,
    },
    buildOrganizationNode(cleanBase, organizationId),
    buildSoftwareApplicationNode(
      cleanBase,
      rootUrl,
      organizationId,
      softwareId
    ),
    webPageNode,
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

  const authorNode: JsonLdNode = {
    "@type": "Person",
    jobTitle: input.authorRole,
    name: input.authorName,
  };

  if (input.authorImageUrl) {
    authorNode.image = input.authorImageUrl;
  }

  const graph: JsonLdNode[] = [
    {
      "@id": websiteId,
      "@type": "WebSite",
      inLanguage: "en",
      name: "Mailquilt",
      publisher: { "@id": organizationId },
      url: cleanBase,
    },
    buildOrganizationNode(cleanBase, organizationId),
    {
      "@id": `${pageUrl}#article`,
      "@type": "BlogPosting",
      author: authorNode,
      dateModified: toIsoUtcTimestamp(
        input.dateModified ?? input.datePublished
      ),
      datePublished: toIsoUtcTimestamp(input.datePublished),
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
