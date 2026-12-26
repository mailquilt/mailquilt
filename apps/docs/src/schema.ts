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

type JsonLdValue = JsonLdNode | JsonLdValue[] | number | string;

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
  ["/pricing", "Pricing"],
  ["/roadmap", "Roadmap"],
]);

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
      "@type": "WebPage",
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
        "Flat-price email marketing platform that sends through your own Amazon SES, Mailgun, Postmark, SendGrid, or SMTP Provider with unlimited Contacts, live DKIM and DMARC verification, visual/MJML/HTML Templates, Tags, Segments, Core Automations, Transactional Messages, and isolated Organizations.",
      license: LICENSE_URL,
      name: "Mailquilt",
      offers: {
        "@type": "Offer",
        availability: "https://schema.org/LimitedAvailability",
        description:
          "Mailquilt Cloud starts with a 14-day free trial (no credit card required, up to 10,000 emails and 2 Organizations). Starter ($19/mo up to 100k emails, 1 Organization), Pro ($49/mo up to 1M emails, 2 Organizations, +$25/mo per +1M burst), Agency ($149/mo for 5 Organizations and 5M pooled emails + $15/extra Org), and Scale ($249/mo up to 10M emails, 3 Organizations, +$150/mo per extra 10M block). The AGPL-3.0 core is free to self-host on Docker and PostgreSQL.",
        name: "Mailquilt Cloud",
        price: String(PRICING.betaMonthlyPrice),
        priceCurrency: "USD",
        url: `${cleanBase}/pricing`,
      },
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
