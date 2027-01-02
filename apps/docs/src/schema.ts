import {
  CONTACT_EMAIL,
  FOUNDER_PROFILE,
  GITHUB_REPO_URL,
  LATEST_RELEASE_VERSION,
  LICENSE_URL,
  PRICING,
  SITE_URL,
} from "./facts.ts";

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
  authorId?: string | undefined;
  authorImageUrl?: string | undefined;
  authorName: string;
  authorRole: string;
  authorSameAs?: readonly string[] | undefined;
  authorUrl?: string | undefined;
  dateModified?: string;
  datePublished: string;
  description: string;
  ogImageUrl: string;
  route: string;
  title: string;
}

export interface ProfilePageSchemaInput {
  countryCode: string;
  dateModified?: string;
  description: string;
  imageUrl: string;
  jobTitle: string;
  locality: string;
  name: string;
  ogImageUrl: string;
  pageNumber?: number;
  route: string;
  sameAs: readonly string[];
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

const BLOG_CATEGORY_LABELS = new Map<string, string>([
  ["/blog/deliverability", "Deliverability"],
  ["/blog/engineering", "Engineering"],
  ["/blog/guides", "Guides"],
  ["/blog/product-updates", "Product updates"],
]);

const ROUTE_BREADCRUMB_LABELS = new Map<string, string>([
  ["/about", "About"],
  ["/agencies", "Agencies"],
  ["/ai-agents", "AI agents"],
  ["/authors/vishal-lohar", FOUNDER_PROFILE.name],
  ["/automations", "Automations"],
  ["/blog", "Blog"],
  ["/campaigns", "Campaigns"],
  ["/changelog", "Changelog"],
  ["/compare", "Compare"],
  ["/deliverability", "Deliverability"],
  ["/integrations", "Integrations"],
  ["/pricing", "Pricing"],
  ["/providers", "Sending providers"],
  ["/roadmap", "Roadmap"],
  ["/security", "Security"],
  ["/self-host", "Self-hosting"],
  ["/tools", "Free tools"],
  ["/tools/dns-deliverability-check", "DNS deliverability checker"],
  ["/tools/email-cost-calculator", "Email cost calculator"],
  ["/tools/gmail-clip-checker", "Gmail clip checker"],
  ["/transactional", "Transactional API"],
]);

const SOFTWARE_FEATURES = [
  "Writing-first campaign studio with autosave, living Brand Kit checks, locked brand regions and optional bring-your-own-key AI writing",
  "Campaign A/B testing with automatic winners picked by verified human clicks and multilingual campaign variants",
  "Visual event-driven automations with exit goals, A/B splits and native 1-click Stripe billing sync",
  "Transactional email API, TypeScript SDK and SMTP submission relay",
  "Six native sending providers (Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, SMTP)",
  "Live DKIM and DMARC send gate, sample-first sends and automatic bounce/complaint pause",
  "Verified human click filtering and per-inbox deliverability reports",
  "Remote OAuth 2.1 MCP server with human approval gates, Command Palette and CLI",
  "Isolated multi-client agency workspaces with SES tenant isolation, zero-seat client proofing, live reports and free AGPL-3.0 self-hosting on Docker",
] as const;

const SOFTWARE_SCREENSHOT_PATHS = [
  "/images/blog/campaign-studio.webp",
  "/images/blog/automation-flow.webp",
  "/images/blog/campaign-report.webp",
  "/images/blog/transactional-inspector.webp",
] as const;

const buildOrganizationNode = (cleanBase: string, organizationId: string) =>
  ({
    "@id": organizationId,
    "@type": "Organization",
    contactPoint: {
      "@type": "ContactPoint",
      contactType: "customer support",
      email: CONTACT_EMAIL,
    },
    description:
      "Open-source, flat-price email platform for SaaS teams, newsletters, and agencies combining campaigns, visual automations, and transactional email.",
    founder: {
      "@id": `${cleanBase}${FOUNDER_PROFILE.route}#person`,
      "@type": "Person",
      name: FOUNDER_PROFILE.name,
      url: `${cleanBase}${FOUNDER_PROFILE.route}`,
    },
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
      "Mailquilt is an open-source, flat-price email platform for SaaS teams, newsletters, and agencies that puts campaigns, visual automations, and transactional email in one workspace on your own Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, or SMTP provider with zero per-subscriber fees.",
    featureList: [...SOFTWARE_FEATURES],
    isAccessibleForFree: true,
    license: LICENSE_URL,
    name: "Mailquilt",
    offers: buildSoftwareOffers(cleanBase),
    operatingSystem: "Web, Docker",
    publisher: { "@id": organizationId },
    sameAs: [GITHUB_REPO_URL],
    screenshot: SOFTWARE_SCREENSHOT_PATHS.map((path) => `${cleanBase}${path}`),
    softwareVersion: LATEST_RELEASE_VERSION,
    url: rootUrl,
  }) satisfies JsonLdNode;

/**
 * Build schema.org JSON-LD `@graph` for Mailquilt marketing pages.
 * Uses active schema types only (WebSite, Organization, SoftwareApplication,
 * WebPage, AboutPage, CollectionPage, ItemList, BreadcrumbList) and omits
 * retired FAQPage / HowTo markup.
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

  const isCollectionPage =
    input.route === "/blog" ||
    input.route.startsWith("/blog/page/") ||
    BLOG_CATEGORY_LABELS.has(input.route) ||
    input.route === "/changelog" ||
    input.route === "/compare" ||
    input.route === "/tools";

  let pageType: "AboutPage" | "CollectionPage" | "WebPage" = "WebPage";

  if (isCollectionPage) {
    pageType = "CollectionPage";
  } else if (input.route === "/about") {
    pageType = "AboutPage";
  }

  const webPageNode: JsonLdNode = {
    "@id": `${pageUrl}#webpage`,
    "@type": pageType,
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

  if (input.route.startsWith("/blog/page/")) {
    const pageNum = input.route.slice("/blog/page/".length);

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
          item: `${cleanBase}/blog`,
          name: "Blog",
          position: 2,
        },
        {
          "@type": "ListItem",
          item: pageUrl,
          name: `Page ${pageNum}`,
          position: 3,
        },
      ],
    });
  } else if (BLOG_CATEGORY_LABELS.has(input.route)) {
    const categoryLabel = BLOG_CATEGORY_LABELS.get(input.route) ?? input.title;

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
          item: `${cleanBase}/blog`,
          name: "Blog",
          position: 2,
        },
        {
          "@type": "ListItem",
          item: pageUrl,
          name: categoryLabel,
          position: 3,
        },
      ],
    });
  } else if (input.route !== "/") {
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
 * Build schema.org JSON-LD `@graph` with `WebApplication` structured data
 * for free, ungated interactive utilities under `/tools/*`.
 */
export const buildToolWebAppJsonLd = (
  input: {
    dateModified?: string;
    description: string;
    featureList: readonly string[];
    ogImageUrl: string;
    route: string;
    title: string;
  },
  siteUrl: string = SITE_URL
) => {
  const cleanBase = siteUrl.replace(/\/$/u, "");
  const rootUrl = `${cleanBase}/`;
  const pageUrl = resolveAbsoluteUrl(cleanBase, input.route);
  const organizationId = `${cleanBase}#organization`;
  const websiteId = `${cleanBase}#website`;
  const appId = `${pageUrl}#webapp`;
  const leafLabel = ROUTE_BREADCRUMB_LABELS.get(input.route) ?? input.title;

  const webPageNode: JsonLdNode = {
    "@id": `${pageUrl}#webpage`,
    "@type": "WebPage",
    description: input.description,
    image: input.ogImageUrl,
    inLanguage: "en",
    isPartOf: { "@id": websiteId },
    mainEntity: { "@id": appId },
    name: input.title,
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
    webPageNode,
    {
      "@id": appId,
      "@type": "WebApplication",
      applicationCategory: "UtilitiesApplication",
      browserRequirements: "Requires JavaScript in a modern web browser.",
      description: input.description,
      featureList: [...input.featureList],
      isAccessibleForFree: true,
      name: leafLabel,
      offers: {
        "@type": "Offer",
        availability: "https://schema.org/InStock",
        price: "0",
        priceCurrency: "USD",
      },
      operatingSystem: "Any",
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
          item: `${cleanBase}/tools`,
          name: "Free tools",
          position: 2,
        },
        {
          "@type": "ListItem",
          item: pageUrl,
          name: leafLabel,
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

  if (input.authorId) {
    authorNode["@id"] = input.authorId;
  }

  if (input.authorUrl) {
    authorNode.url = input.authorUrl;
  }

  if (input.authorSameAs && input.authorSameAs.length > 0) {
    authorNode.sameAs = [...input.authorSameAs];
  }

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

/**
 * Build schema.org JSON-LD `@graph` with `ProfilePage`, `Person`, and
 * `BreadcrumbList` for Mailquilt author profile pages.
 */
export const buildProfilePageJsonLd = (
  input: ProfilePageSchemaInput,
  siteUrl: string = SITE_URL
) => {
  const cleanBase = siteUrl.replace(/\/$/u, "");
  const rootUrl = `${cleanBase}/`;
  const pageUrl = resolveAbsoluteUrl(cleanBase, input.route);
  const organizationId = `${cleanBase}#organization`;
  const websiteId = `${cleanBase}#website`;
  const profileRootUrl = `${cleanBase}${FOUNDER_PROFILE.route}`;
  const personId = `${profileRootUrl}#person`;

  const profilePageNode: JsonLdNode = {
    "@id": `${pageUrl}#webpage`,
    "@type": "ProfilePage",
    description: input.description,
    image: input.ogImageUrl,
    inLanguage: "en",
    isPartOf: { "@id": websiteId },
    mainEntity: { "@id": personId },
    name: input.title,
    publisher: { "@id": organizationId },
    url: pageUrl,
  };

  if (input.dateModified) {
    profilePageNode.dateModified = toIsoUtcTimestamp(input.dateModified);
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
    profilePageNode,
    {
      "@id": personId,
      "@type": "Person",
      address: {
        "@type": "PostalAddress",
        addressCountry: input.countryCode,
        addressLocality: input.locality,
      },
      description: input.description,
      image: input.imageUrl,
      jobTitle: input.jobTitle,
      name: input.name,
      sameAs: [...input.sameAs],
      url: profileRootUrl,
      worksFor: { "@id": organizationId },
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
          item: `${cleanBase}/about`,
          name: "About",
          position: 2,
        },
        {
          "@type": "ListItem",
          item: profileRootUrl,
          name: input.name,
          position: 3,
        },
        ...(input.pageNumber
          ? [
              {
                "@type": "ListItem",
                item: pageUrl,
                name: `Page ${input.pageNumber}`,
                position: 4,
              },
            ]
          : []),
      ],
    },
  ];

  return {
    "@context": "https://schema.org",
    "@graph": graph,
  };
};
