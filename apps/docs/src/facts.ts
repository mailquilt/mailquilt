/**
 * Single source of truth for Mailquilt marketing site facts, URLs, planned pricing,
 * calculators, roadmap scope, and dashboard visual assets.
 * Aligned with docs/product.md, ROADMAP.md, and GLOSSARY.md.
 */

export const SITE_URL = "https://mailquilt.com";
export const GITHUB_REPO_URL = "https://github.com/mailquilt/mailquilt";
export const LICENSE_URL = "https://www.gnu.org/licenses/agpl-3.0.en.html";
export const SITE_LAST_MODIFIED = "2026-12-18";

export const SITE_TAGLINE = "Flat-price email marketing on your own Provider.";

/**
 * Parse a build-time external URL and allow only `https:` URLs.
 * Returns null for unset, malformed, relative, `http:`, or `javascript:` values.
 */
export const parseHttpsUrl = (
  raw: string | undefined,
  options?: { stripTrailingSlash?: boolean }
) => {
  const trimmed = (raw ?? "").trim();

  if (!trimmed) {
    return null;
  }

  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return null;
  }

  if (options?.stripTrailingSlash && (parsed.search || parsed.hash)) {
    return null;
  }

  const normalized = parsed.toString();

  if (options?.stripTrailingSlash) {
    return normalized.replace(/\/+$/u, "");
  }

  return normalized;
};

export const PRICING = {
  agencyAnnualExtraOrgYearly: 150,
  agencyAnnualMonthly: 83,
  agencyAnnualYearly: 990,
  agencyExtraOrgMonthly: 15,
  agencyIncludedOrgs: 5,
  agencyMonthly: 99,
  annualMonthsFree: 2,
  betaMonthlyPrice: 0,
  postCancelExportDays: 30,
  proAnnualMonthly: 33,
  proAnnualYearly: 390,
  proMaxMonthlyEmails: 1_000_000,
  proMaxMonthlyLabel: "1M emails/month",
  proMonthly: 39,
  rawEventRetentionMonths: 13,
  scaleAnnualMonthly: 124,
  scaleAnnualYearly: 1490,
  scaleExtraBlockAnnualYearly: 1500,
  scaleExtraBlockEmails: 10_000_000,
  scaleExtraBlockLabel: "10M emails/month",
  scaleExtraBlockMonthly: 150,
  scaleMaxMonthlyEmails: 10_000_000,
  scaleMaxMonthlyLabel: "10M emails/month",
  scaleMonthly: 149,
  trialDaysAtLaunch: 14,
} as const;

export const PROVIDER_RATES = {
  ses: {
    approx: false,
    description: "Paid directly at $0.10 per 1,000 emails",
    label: "Amazon SES ($0.10/1k)",
    name: "Amazon SES",
    ratePerThousand: 0.1,
  },
  smtp: {
    approx: true,
    description: "Typical relay at ~$0.50 per 1,000 emails",
    label: "SMTP relay (~$0.50/1k)",
    name: "SMTP relay",
    ratePerThousand: 0.5,
  },
} as const;

export type ProviderKey = keyof typeof PROVIDER_RATES;

export const CONTACTS_SLIDER = {
  defaultValue: 100,
  max: 500,
  min: 10,
  step: 10,
} as const;

export const CAMPAIGNS_SLIDER = {
  defaultValue: 4,
  max: 12,
  min: 1,
  step: 1,
} as const;

export const AGENCY_ORGS_SLIDER = {
  defaultValue: 10,
  max: 30,
  min: 1,
  step: 1,
} as const;

export const AGENCY_AVG_SLIDER = {
  defaultValue: 25,
  max: 100,
  min: 5,
  step: 5,
} as const;

interface PlatformTierAnchor {
  contactsK: number;
  monthlyUsd: number;
}

const TYPICAL_PLATFORM_ANCHORS: readonly PlatformTierAnchor[] = [
  { contactsK: 5, monthlyUsd: 75 },
  { contactsK: 10, monthlyUsd: 110 },
  { contactsK: 25, monthlyUsd: 210 },
  { contactsK: 50, monthlyUsd: 320 },
  { contactsK: 100, monthlyUsd: 550 },
  { contactsK: 250, monthlyUsd: 1150 },
  { contactsK: 500, monthlyUsd: 2100 },
];

/** Estimate typical per-Contact email platform monthly cost via piecewise-linear interpolation. */
export const estimateTypicalPlatformMonthly = (contactsK: number) => {
  const [first] = TYPICAL_PLATFORM_ANCHORS;
  const last = TYPICAL_PLATFORM_ANCHORS.at(-1);

  if (!first || !last) {
    return 550;
  }

  if (contactsK <= first.contactsK) {
    return first.monthlyUsd;
  }

  if (contactsK >= last.contactsK) {
    return last.monthlyUsd;
  }

  for (let index = 1; index < TYPICAL_PLATFORM_ANCHORS.length; index += 1) {
    const low = TYPICAL_PLATFORM_ANCHORS[index - 1];
    const high = TYPICAL_PLATFORM_ANCHORS[index];

    if (low && high && contactsK <= high.contactsK) {
      const fraction =
        (contactsK - low.contactsK) / (high.contactsK - low.contactsK);

      return Math.round(
        low.monthlyUsd + fraction * (high.monthlyUsd - low.monthlyUsd)
      );
    }
  }

  return last.monthlyUsd;
};

export const HERO_CAMPAIGN_SIZES = [12_480, 50_000, 100_000] as const;

const formatMillionsFromK = (countK: number) =>
  (countK / 1000).toFixed(2).replace(/\.?0+$/u, "");

const formatCompactEmails = (emailsK: number) => {
  if (emailsK >= 1000) {
    return `${formatMillionsFromK(emailsK)}M`;
  }

  return `${emailsK.toLocaleString("en-US")}k`;
};

const formatFullEmailsPerMonth = (emailsK: number) => {
  if (emailsK >= 1000) {
    return `${formatMillionsFromK(emailsK)}M emails / mo`;
  }

  return `${(emailsK * 1000).toLocaleString("en-US")} emails / mo`;
};

const formatCompactContacts = (contactsK: number) => {
  if (contactsK >= 1000) {
    return `${formatMillionsFromK(contactsK)}M`;
  }

  return `${contactsK}k`;
};

/** Compute single-Campaign Amazon SES wholesale sending cost ($0.10 per 1,000). */
export const calculateHeroCampaignCost = (contacts: number) => {
  const dollars = (contacts / 1000) * PROVIDER_RATES.ses.ratePerThousand;

  return {
    contacts,
    contactsFormatted: contacts.toLocaleString("en-US"),
    costFormatted: `$${dollars.toFixed(2)}`,
  };
};

const countExtraCapacityBlocks = (emailsK: number) => {
  const includedScaleK = PRICING.scaleMaxMonthlyEmails / 1000;

  if (emailsK <= includedScaleK) {
    return 0;
  }

  const blockK = PRICING.scaleExtraBlockEmails / 1000;

  return Math.ceil((emailsK - includedScaleK) / blockK);
};

const resolveSingleOrgPlan = (emailsK: number, annual: boolean) => {
  if (emailsK <= PRICING.proMaxMonthlyEmails / 1000) {
    return {
      extraCapacityBlocks: 0,
      planAnnualYearly: PRICING.proAnnualYearly,
      planMonthly: annual ? PRICING.proAnnualMonthly : PRICING.proMonthly,
      planName: "Mailquilt Pro",
      planTier: "pro" as const,
    };
  }

  const extraCapacityBlocks = countExtraCapacityBlocks(emailsK);

  const monthlyTotal =
    PRICING.scaleMonthly + extraCapacityBlocks * PRICING.scaleExtraBlockMonthly;

  const annualYearlyTotal =
    PRICING.scaleAnnualYearly +
    extraCapacityBlocks * PRICING.scaleExtraBlockAnnualYearly;

  return {
    extraCapacityBlocks,
    planAnnualYearly: annualYearlyTotal,
    planMonthly: annual ? Math.round(annualYearlyTotal / 12) : monthlyTotal,
    planName: "Mailquilt Scale",
    planTier: "scale" as const,
  };
};

/** Compute monthly Mailquilt plan + Provider total vs typical per-Contact platform. */
export const calculateSingleOrgBill = (input: {
  annual: boolean;
  campaignsPerMonth: number;
  contactsK: number;
  provider: ProviderKey;
}) => {
  const providerInfo = PROVIDER_RATES[input.provider];
  const emailsK = input.contactsK * input.campaignsPerMonth;
  const plan = resolveSingleOrgPlan(emailsK, input.annual);

  const providerCost = Math.round(emailsK * providerInfo.ratePerThousand);
  const combinedMonthly = plan.planMonthly + providerCost;

  const typicalPlatformMonthly = estimateTypicalPlatformMonthly(
    input.contactsK
  );

  const annualSavings = Math.max(
    0,
    (typicalPlatformMonthly - combinedMonthly) * 12
  );

  return {
    annualSavings,
    combinedMonthly,
    emailsCompactLabel: formatCompactEmails(emailsK),
    emailsFullLabel: formatFullEmailsPerMonth(emailsK),
    emailsK,
    extraCapacityBlocks: plan.extraCapacityBlocks,
    planAnnualYearly: plan.planAnnualYearly,
    planMonthly: plan.planMonthly,
    planName: plan.planName,
    planTier: plan.planTier,
    providerApprox: providerInfo.approx,
    providerCost,
    providerDescription: providerInfo.description,
    providerName: providerInfo.name,
    typicalPlatformMonthly,
  };
};

/** Compute monthly Mailquilt Agency + Amazon SES total across isolated Organizations. */
export const calculateAgencyMargin = (input: {
  avgContactsK: number;
  organizations: number;
}) => {
  const extraOrganizations = Math.max(
    0,
    input.organizations - PRICING.agencyIncludedOrgs
  );

  const totalContactsK = input.organizations * input.avgContactsK;
  const emailsK = totalContactsK * 4;
  const extraCapacityBlocks = countExtraCapacityBlocks(emailsK);

  const agencyPlanMonthly =
    PRICING.agencyMonthly +
    extraOrganizations * PRICING.agencyExtraOrgMonthly +
    extraCapacityBlocks * PRICING.scaleExtraBlockMonthly;

  const sesCost = Math.round(emailsK * PROVIDER_RATES.ses.ratePerThousand);
  const combinedMonthly = agencyPlanMonthly + sesCost;

  const perOrgPlatform = estimateTypicalPlatformMonthly(input.avgContactsK);

  const separatePlatformsMonthly = input.organizations * perOrgPlatform;

  const annualSavings = Math.max(
    0,
    (separatePlatformsMonthly - combinedMonthly) * 12
  );

  return {
    agencyPlanMonthly,
    annualSavings,
    combinedMonthly,
    contactsLabel: formatCompactContacts(totalContactsK),
    emailsK,
    emailsLabel: formatCompactEmails(emailsK),
    extraCapacityBlocks,
    extraOrganizations,
    separatePlatformsMonthly,
    sesCost,
    totalContactsK,
  };
};

interface DashboardAsset {
  dark: string;
  height: number;
  light: string;
  width: number;
}

export const DASHBOARD_ASSETS = {
  campaign: {
    dark: "/images/dashboard/campaign-dark.png",
    height: 860,
    light: "/images/dashboard/campaign-light.png",
    width: 1360,
  },
  cropDns: {
    dark: "/images/dashboard/crop-dns-steps-dark.png",
    height: 676,
    light: "/images/dashboard/crop-dns-steps-light.png",
    width: 926,
  },
  cropProviders: {
    dark: "/images/dashboard/crop-providers-table-dark.png",
    height: 244,
    light: "/images/dashboard/crop-providers-table-light.png",
    width: 888,
  },
  cropReport: {
    dark: "/images/dashboard/crop-campaign-report-dark.png",
    height: 472,
    light: "/images/dashboard/crop-campaign-report-dark.png",
    width: 632,
  },
  cropStudio: {
    dark: "/images/dashboard/crop-studio-canvas-light.png",
    height: 748,
    light: "/images/dashboard/crop-studio-canvas-light.png",
    width: 786,
  },
  cropSwitcher: {
    dark: "/images/dashboard/crop-org-switcher-dark.png",
    height: 314,
    light: "/images/dashboard/crop-org-switcher-light.png",
    width: 252,
  },
  domain: {
    dark: "/images/dashboard/domain-dark.png",
    height: 860,
    light: "/images/dashboard/domain-light.png",
    width: 1360,
  },
  home: {
    dark: "/images/dashboard/home-dark.png",
    height: 850,
    light: "/images/dashboard/home-light.png",
    width: 1360,
  },
  studio: {
    dark: "/images/dashboard/studio-dark.png",
    height: 850,
    light: "/images/dashboard/studio-light.png",
    width: 1360,
  },
} as const satisfies Record<string, DashboardAsset>;

export type DashboardAssetKey = keyof typeof DASHBOARD_ASSETS;

export const PRICING_FAQS = [
  {
    answer:
      "Mailquilt is preparing an invite-only hosted beta at $0 while we finish Phase 2 — including importers from Mailchimp and Kit, Tags, Segments, and core Automations. Paid billing launches only after core Automations ship, with advance notice and a 14-day trial.",
    question: "Why is Mailquilt $0 today, and when does paid billing start?",
  },
  {
    answer:
      "Never. You connect your own Amazon SES, Cloudflare Email (beta), or SMTP Provider Connection and pay your Provider directly at its published wholesale rate.",
    question: "Does email sending cost ever appear on my Mailquilt invoice?",
  },
  {
    answer:
      "Never. Every plan includes unlimited Contacts and zero per-email markup. Pro ($39/mo) covers up to 1M emails/month, and Scale ($149/mo) covers up to 10M emails/month on Mailquilt Cloud — adding predictable $150/mo capacity blocks per extra 10M emails/month above that, with advance outreach instead of surprise overage fees.",
    question: "Is there a Contact limit or surprise overage fee?",
  },
  {
    answer:
      "No. Pro ($39/mo) includes every core feature: visual, MJML, and raw HTML Templates, Sending Domain DNS checks, Suppressions, REST API, and unlimited Members. Scale adds higher sending capacity (up to 10M/mo, plus $150/mo per extra 10M block) and priority throughput, and Agency bundles multiple isolated Organizations ($99/mo for 5 Orgs + $15/mo per extra Org).",
    question: "Are deliverability or core features gated to higher plans?",
  },
  {
    answer:
      "No. Hosted PostgreSQL storage, queue workers, and ongoing deliverability work have recurring costs. Flat, transparent pricing — backed by clean data portability — keeps Mailquilt sustainable long term.",
    question: "Do you offer lifetime deals?",
  },
] as const;

interface RoadmapColumn {
  heading: string;
  items: readonly string[];
}

interface RoadmapPhase {
  columns: readonly RoadmapColumn[];
  exitBar: string;
  id: "p1" | "p2" | "p3" | "p4";
  number: string;
  state: "done" | "next" | "planned";
  statusLabel: string;
  summary: string;
  tabLabel: string;
  title: string;
}

export const ROADMAP_PHASES: readonly RoadmapPhase[] = [
  {
    columns: [
      {
        heading: "Organizations & Auth",
        items: [
          "Email/password, magic link, Google & GitHub sign-in",
          "Optional 2FA (authenticator + backup codes)",
          "Organizations, Members, roles & invitations",
          "90-day security event log",
        ],
      },
      {
        heading: "Contacts & Lists",
        items: [
          "Typed custom fields, CSV import & safe CSV export",
          "Lists, double opt-in & editable confirmation emails",
          "Opt-out & automatic Amazon SES bounce/complaint Suppressions",
          "Hosted signup pages & embeddable forms",
        ],
      },
      {
        heading: "Templates & Sending",
        items: [
          "Visual block editor, MJML & raw HTML Templates",
          "Merge tags, automatic plain text & test sends",
          "Amazon SES (IAM roles on hosted, access keys on self-hosted), SMTP & Cloudflare Email (beta)",
          "DKIM & DMARC gate, scheduling, pause/resume/cancel",
        ],
      },
      {
        heading: "Reporting & API",
        items: [
          "Campaign reports with Apple MPP open flag",
          "RFC 8058 one-click List-Unsubscribe headers",
          "Public REST API & scoped mq_ keys",
          "Docker + PostgreSQL self-host image",
        ],
      },
    ],
    exitBar: "Exit bar: Free hosted beta & open-source release",
    id: "p1",
    number: "1",
    state: "done",
    statusLabel: "Phase 1 · Built for hosted beta",
    summary:
      "An Organization can import Contacts, build a Template, verify its Sending Domain, send a throttled Campaign through Amazon SES, Cloudflare Email (beta), or SMTP, and read delivery, click, unsubscribe, and Amazon SES bounce/complaint reports.",
    tabLabel: "Phase 1 · Beta",
    title: "MVP — Real Campaigns on your own Provider",
  },
  {
    columns: [
      {
        heading: "Migration & Hygiene",
        items: [
          "Importers from Mailchimp, Kit, Substack, Sendy & listmonk",
          "Built-in syntax, MX, typo & throwaway checks",
          "Sample-first sends & auto-pause on bounce spikes",
          "Optional BYO ZeroBounce, MillionVerifier & Bouncer verification",
        ],
      },
      {
        heading: "Targeting & Events",
        items: [
          "Contact detail timelines & List detail pages",
          "Tags & dynamic rule-based Segments",
          "Events API & incoming webhooks (Typeform, Tally, Cal.com)",
          "Transactional Messages API with idempotency keys",
        ],
      },
      {
        heading: "Core Automations",
        items: [
          "Visual builder: send, wait, branch, Tag & update steps",
          "Triggers: List join, Tag, Event, field, link click",
          "Honest Apple Mail open warnings on triggers",
          "Live Suppression & Opt-out check before every send",
        ],
      },
      {
        heading: "Providers & Launch",
        items: [
          "SMTP bounce-mailbox polling + native adapters for Resend, Postmark, Mailgun, SendGrid & Brevo",
          "Outbound webhooks + Zapier, Make, n8n & Activepieces",
          "EmDash, WordPress & Stripe Integrations + TypeScript SDK",
          "Paid hosted billing (global VAT/tax), DPA & 14-day trials",
        ],
      },
    ],
    exitBar: "Exit bar: Paid hosted launch (after core Automations)",
    id: "p2",
    number: "2",
    state: "next",
    statusLabel: "Phase 2 · Building next",
    summary:
      "Everything a switcher relies on — migration importers, Tags, Segments, Events, Transactional Messages, and a visual Automation builder — before paid hosted billing turns on.",
    tabLabel: "Phase 2 · Next",
    title: "Replace Sendy, listmonk, Mailchimp & Kit",
  },
  {
    columns: [
      {
        heading: "E-commerce",
        items: [
          "Shopify & WooCommerce customer and order sync",
          "Abandoned-cart, first-order & repeat triggers",
          "Store catalogue product blocks & revenue tracking",
        ],
      },
      {
        heading: "Advanced Deliverability",
        items: [
          "A/B subject & content tests with auto-winner",
          "Warm-up schedules & opt-in Provider failover",
          "Contact time-zone sending, frequency caps & Gmail Postmaster Tools",
        ],
      },
      {
        heading: "Growth & Integrations",
        items: [
          "Conditional content, polls & draft comments",
          "BYO-key AI writing & translation help",
          "MCP server + Ghost, Webflow, Clerk, Supabase & PostHog",
        ],
      },
    ],
    exitBar: "Exit bar: Store revenue attribution & active reputation tools",
    id: "p3",
    number: "3",
    state: "planned",
    statusLabel: "Phase 3 · Planned",
    summary:
      "Connect a Shopify or WooCommerce store for abandoned-cart and post-purchase Automations with revenue attribution — at one flat price instead of Klaviyo’s per-Contact tiers.",
    tabLabel: "Phase 3 · Commerce",
    title: "Commerce, deliverability & growth",
  },
  {
    columns: [
      {
        heading: "Agency & Governance",
        items: [
          "White-label branding",
          "Pre-send Campaign approval workflow & advanced roles",
          "Combined billing across an agency’s Organizations",
        ],
      },
      {
        heading: "Security & Self-Host Business",
        items: [
          "SSO / SAML sign-in & SIEM-exportable full audit log",
          "Commercial self-host Business license with offline grace period",
          "External penetration test",
        ],
      },
    ],
    exitBar: "Exit bar: Agency governance & self-host Business license",
    id: "p4",
    number: "4",
    state: "planned",
    statusLabel: "Phase 4 · Planned",
    summary:
      "Commercial Business and agency capabilities for larger Organizations needing white-label, compliance logging, and pre-send approvals — hosted or self-hosted on Docker.",
    tabLabel: "Phase 4 · Business",
    title: "Business & scale",
  },
] as const;

export const NON_GOALS = [
  {
    description:
      "You always bring your own Provider Connection and pay wholesale directly.",
    title: "Mailquilt-operated sending infrastructure",
  },
  {
    description:
      "Mailquilt focuses on clean email marketing and deliverability — not taking a cut of your revenue.",
    title: "Paid subscriptions, referral networks, or ad marketplaces",
  },
  {
    description:
      "One PostgreSQL + Docker runtime keeps hosted and self-hosted behavior identical.",
    title: "Databases other than PostgreSQL, or Workers-only runtimes",
  },
] as const;

export const PRIMARY_NAV_ITEMS = [
  { href: "/", id: "product", label: "Product" },
  { href: "/pricing", id: "pricing", label: "Pricing" },
  { href: "/agencies", id: "agencies", label: "Agencies" },
  { href: "/roadmap", id: "roadmap", label: "Roadmap" },
  { href: "/docs", id: "docs", label: "Docs" },
] as const;

export type MarketingPageId = "agencies" | "pricing" | "product" | "roadmap";
