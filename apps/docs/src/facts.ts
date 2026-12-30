/**
 * Single source of truth for Mailquilt marketing site facts, URLs, planned pricing,
 * calculators, roadmap scope, and dashboard visual assets.
 * Aligned with docs/product.md, ROADMAP.md, and GLOSSARY.md.
 */

export const SITE_URL = "https://mailquilt.com";
export const GITHUB_REPO_URL = "https://github.com/mailquilt/mailquilt";
export const LICENSE_URL = "https://www.gnu.org/licenses/agpl-3.0.en.html";
export const SITE_LAST_MODIFIED = "2026-12-29";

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
  agencyAnnualMonthly: 124,
  agencyAnnualYearly: 1490,
  agencyExtraOrgMonthly: 15,
  agencyIncludedOrgs: 5,
  agencyMaxMonthlyEmails: 5_000_000,
  agencyMaxMonthlyLabel: "5M emails/month",
  agencyMonthly: 149,
  annualMonthsFree: 2,
  betaMonthlyPrice: 0,
  eeAgencyYearly: 1499,
  eeBusinessYearly: 599,
  eeEnterpriseStartingYearly: 4999,
  extraBurstAnnualYearly: 250,
  extraBurstEmails: 1_000_000,
  extraBurstLabel: "1M emails/month",
  extraBurstMonthly: 25,
  extraOrgAnnualYearly: 150,
  extraOrgMonthly: 15,
  postCancelExportDays: 30,
  proAnnualMonthly: 41,
  proAnnualYearly: 490,
  proIncludedOrgs: 2,
  proMaxMonthlyEmails: 1_000_000,
  proMaxMonthlyLabel: "1M emails/month",
  proMonthly: 49,
  rawEventRetentionMonths: 13,
  scaleAnnualMonthly: 208,
  scaleAnnualYearly: 2490,
  scaleExtraBlockAnnualYearly: 1500,
  scaleExtraBlockEmails: 10_000_000,
  scaleExtraBlockLabel: "10M emails/month",
  scaleExtraBlockMonthly: 150,
  scaleIncludedOrgs: 3,
  scaleMaxMonthlyEmails: 10_000_000,
  scaleMaxMonthlyLabel: "10M emails/month",
  scaleMonthly: 249,
  starterAnnualMonthly: 16,
  starterAnnualYearly: 190,
  starterIncludedOrgs: 1,
  starterMaxMonthlyEmails: 100_000,
  starterMaxMonthlyLabel: "100k emails/month",
  starterMonthly: 19,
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

const PRO_BURST_SWITCH_TO_SCALE_K = 5000;

const countExtraCapacityBlocks = (emailsK: number, includedK: number) => {
  if (emailsK <= includedK) {
    return 0;
  }

  const blockK = PRICING.scaleExtraBlockEmails / 1000;

  return Math.ceil((emailsK - includedK) / blockK);
};

const countAgencySendAddOns = (emailsK: number) => {
  const includedK = PRICING.agencyMaxMonthlyEmails / 1000;

  if (emailsK <= includedK) {
    return { extraBurstBlocks: 0, extraCapacityBlocks: 0 };
  }

  const excessK = emailsK - includedK;
  const blockK = PRICING.scaleExtraBlockEmails / 1000;
  const burstK = PRICING.extraBurstEmails / 1000;
  let extraCapacityBlocks = Math.floor(excessK / blockK);
  const remainderK = excessK % blockK;

  if (remainderK === 0) {
    return { extraBurstBlocks: 0, extraCapacityBlocks };
  }

  const burstCount = Math.ceil(remainderK / burstK);

  if (
    burstCount * PRICING.extraBurstMonthly >=
    PRICING.scaleExtraBlockMonthly
  ) {
    extraCapacityBlocks += 1;

    return { extraBurstBlocks: 0, extraCapacityBlocks };
  }

  return { extraBurstBlocks: burstCount, extraCapacityBlocks };
};

const resolveSingleOrgPlan = (emailsK: number, annual: boolean) => {
  if (emailsK <= PRICING.starterMaxMonthlyEmails / 1000) {
    return {
      extraBurstBlocks: 0,
      extraCapacityBlocks: 0,
      planAnnualYearly: PRICING.starterAnnualYearly,
      planMonthly: annual
        ? PRICING.starterAnnualMonthly
        : PRICING.starterMonthly,
      planName: "Mailquilt Starter",
      planTier: "starter" as const,
    };
  }

  if (emailsK <= PRICING.proMaxMonthlyEmails / 1000) {
    return {
      extraBurstBlocks: 0,
      extraCapacityBlocks: 0,
      planAnnualYearly: PRICING.proAnnualYearly,
      planMonthly: annual ? PRICING.proAnnualMonthly : PRICING.proMonthly,
      planName: "Mailquilt Pro",
      planTier: "pro" as const,
    };
  }

  if (emailsK <= PRO_BURST_SWITCH_TO_SCALE_K) {
    const burstK = PRICING.extraBurstEmails / 1000;

    const extraBurstBlocks = Math.ceil(
      (emailsK - PRICING.proMaxMonthlyEmails / 1000) / burstK
    );

    const monthlyTotal =
      PRICING.proMonthly + extraBurstBlocks * PRICING.extraBurstMonthly;

    const annualYearlyTotal =
      PRICING.proAnnualYearly +
      extraBurstBlocks * PRICING.extraBurstAnnualYearly;

    return {
      extraBurstBlocks,
      extraCapacityBlocks: 0,
      planAnnualYearly: annualYearlyTotal,
      planMonthly: annual ? Math.round(annualYearlyTotal / 12) : monthlyTotal,
      planName: `Mailquilt Pro (+${extraBurstBlocks}M burst)`,
      planTier: "pro" as const,
    };
  }

  const extraCapacityBlocks = countExtraCapacityBlocks(
    emailsK,
    PRICING.scaleMaxMonthlyEmails / 1000
  );

  const monthlyTotal =
    PRICING.scaleMonthly + extraCapacityBlocks * PRICING.scaleExtraBlockMonthly;

  const annualYearlyTotal =
    PRICING.scaleAnnualYearly +
    extraCapacityBlocks * PRICING.scaleExtraBlockAnnualYearly;

  return {
    extraBurstBlocks: 0,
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
    extraBurstBlocks: plan.extraBurstBlocks,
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
  annual?: boolean;
  avgContactsK: number;
  organizations: number;
}) => {
  const annual = input.annual ?? false;

  const extraOrganizations = Math.max(
    0,
    input.organizations - PRICING.agencyIncludedOrgs
  );

  const totalContactsK = input.organizations * input.avgContactsK;
  const emailsK = totalContactsK * 4;

  const { extraBurstBlocks, extraCapacityBlocks } =
    countAgencySendAddOns(emailsK);

  const agencyPlanAnnualYearly =
    PRICING.agencyAnnualYearly +
    extraOrganizations * PRICING.agencyAnnualExtraOrgYearly +
    extraBurstBlocks * PRICING.extraBurstAnnualYearly +
    extraCapacityBlocks * PRICING.scaleExtraBlockAnnualYearly;

  const agencyPlanMonthly = annual
    ? Math.round(agencyPlanAnnualYearly / 12)
    : PRICING.agencyMonthly +
      extraOrganizations * PRICING.agencyExtraOrgMonthly +
      extraBurstBlocks * PRICING.extraBurstMonthly +
      extraCapacityBlocks * PRICING.scaleExtraBlockMonthly;

  const perOrgMonthly = Math.round(agencyPlanMonthly / input.organizations);

  const proExtraOrgs = Math.max(
    0,
    input.organizations - PRICING.proIncludedOrgs
  );

  const proAlternativeMonthly = annual
    ? Math.round(
        (PRICING.proAnnualYearly +
          proExtraOrgs * PRICING.extraOrgAnnualYearly) /
          12
      )
    : PRICING.proMonthly + proExtraOrgs * PRICING.extraOrgMonthly;

  const proIsCheaper =
    input.organizations <= PRICING.proIncludedOrgs &&
    emailsK <= PRICING.proMaxMonthlyEmails / 1000 &&
    agencyPlanMonthly > proAlternativeMonthly;

  const sesCost = Math.round(emailsK * PROVIDER_RATES.ses.ratePerThousand);
  const combinedMonthly = agencyPlanMonthly + sesCost;

  const perOrgPlatform = estimateTypicalPlatformMonthly(input.avgContactsK);

  const separatePlatformsMonthly = input.organizations * perOrgPlatform;

  const annualSavings = Math.max(
    0,
    (separatePlatformsMonthly - combinedMonthly) * 12
  );

  return {
    agencyPlanAnnualYearly,
    agencyPlanMonthly,
    annualSavings,
    combinedMonthly,
    contactsLabel: formatCompactContacts(totalContactsK),
    emailsK,
    emailsLabel: formatCompactEmails(emailsK),
    extraBurstBlocks,
    extraCapacityBlocks,
    extraOrganizations,
    perOrgMonthly,
    proIsCheaper,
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
      "Every new Mailquilt Cloud account starts with a 14-day free trial when you create your first Organization — no credit card required, up to 10,000 emails and 2 Organizations, plus a one-time 7-day extension available before your first send. Existing invite-only beta accounts stay at $0/month while enabled.",
    question: "How does the 14-day free trial work on Mailquilt Cloud?",
  },
  {
    answer:
      "Never. You connect your own Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, or SMTP Provider Connection and pay your Provider directly at its published wholesale rate.",
    question: "Does email sending cost ever appear on my Mailquilt invoice?",
  },
  {
    answer:
      "Never. Every plan includes unlimited Contacts and zero per-email markup. Starter ($19/mo) covers up to 100k emails/month, Pro ($49/mo) covers up to 1M emails/month (+$25/mo per +1M burst pack), Agency ($149/mo) covers 5M emails/month pooled across 5 Organizations, and Scale ($249/mo) covers up to 10M emails/month (+$150/mo per extra 10M block) — with advance alerts and a 10% soft buffer instead of surprise overage fees.",
    question: "Is there a Contact limit or surprise overage fee?",
  },
  {
    answer:
      "No. Every Cloud plan from Starter ($19/mo) up includes every core feature: visual, MJML, and raw HTML Templates, Sending Domain DNS checks, Suppressions, Tags, Segments, Automations, Transactional Messages, REST API, and unlimited Members. Higher plans add more Organizations, monthly send capacity (+1M burst packs and +10M blocks), and priority sending throughput on Scale.",
    question: "Are deliverability or core features gated to higher plans?",
  },
  {
    answer:
      "Yes. The AGPL-3.0 core runs on Docker and PostgreSQL with no license key, no billing, and no send limits imposed by Mailquilt. Mailquilt Cloud is optional if you want managed hosting, automatic upgrades, backups, and on-demand Tracking Domain TLS.",
    question: "Can I self-host Mailquilt for free instead of using Cloud?",
  },
  {
    answer:
      "No. Hosted PostgreSQL storage, queue workers, and ongoing deliverability work have recurring costs. Flat, transparent pricing — backed by clean data portability — keeps Mailquilt sustainable long term.",
    question: "Do you offer lifetime deals?",
  },
] as const;

export interface SupportedProviderSummary {
  readonly feedback: string;
  readonly href: string;
  readonly name: string;
  readonly setup: string;
}

export const SUPPORTED_PROVIDERS: readonly SupportedProviderSummary[] = [
  {
    feedback: "Automatic SNS bounce & complaint webhooks",
    href: "/docs/providers/amazon-ses",
    name: "Amazon SES",
    setup: "1-click CloudFormation or IAM key · auto MaxSendRate",
  },
  {
    feedback: "HMAC-SHA256 bounce & complaint webhooks",
    href: "/docs/providers/lettermint",
    name: "Lettermint (EU)",
    setup: "100% EU · Broadcast & Transactional route & domain discovery",
  },
  {
    feedback: "HMAC-SHA256 bounce & complaint webhooks",
    href: "/docs/providers/mailgun",
    name: "Mailgun",
    setup: "US & EU API · domain & DKIM discovery",
  },
  {
    feedback: "Secret-header bounce, complaint & unsubscribe webhooks",
    href: "/docs/providers/postmark",
    name: "Postmark",
    setup: "Broadcast & Transactional stream discovery",
  },
  {
    feedback: "ECDSA-signed Event Webhook",
    href: "/docs/providers/sendgrid",
    name: "SendGrid",
    setup: "Email API v3 · scope & domain discovery",
  },
  {
    feedback: "Sync 5xx bounces + optional IMAP polling or signed webhook",
    href: "/docs/providers/smtp",
    name: "SMTP",
    setup:
      "Presets for M365, custom relays & transactional-only presets (Cloudflare Email, Resend, Brevo)",
  },
] as const;

export interface CloudVsSelfHostRow {
  readonly cloud: string;
  readonly label: string;
  readonly selfHosted: string;
}

export const CLOUD_VS_SELF_HOST_ROWS: readonly CloudVsSelfHostRow[] = [
  {
    cloud: "Managed EU hosting (Hetzner Cloud + Cloudflare R2)",
    label: "Hosting",
    selfHosted: "Your own Linux server, VPS, or VPC (Docker + PostgreSQL)",
  },
  {
    cloud:
      "Starter $19/mo (100k), Pro $49/mo (1M, 2 Orgs), Agency $149/mo (5M pool, 5 Orgs), Scale $249/mo (10M, 3 Orgs); 14-day trial",
    label: "Pricing & send limits",
    selfHosted: "$0 — no Mailquilt send caps or contact limits",
  },
  {
    cloud: "Applied automatically by Mailquilt",
    label: "Updates & migrations",
    selfHosted: "You pull the Docker image; migrations run on boot",
  },
  {
    cloud: "Managed PostgreSQL backups",
    label: "Backups",
    selfHosted: "Managed by your infrastructure (pg_dump / volume snapshots)",
  },
  {
    cloud: "Required; automated via Caddy on_demand_tls",
    label: "Tracking domain TLS",
    selfHosted:
      "Optional; configure your own reverse proxy or Caddy allow-list",
  },
  {
    cloud: "Creem subscriptions, metering & multi-org Agency billing",
    label: "Billing & agency multi-org",
    selfHosted: "Bypassed (MAILQUILT_HOSTED=false); unlimited Organizations",
  },
  {
    cloud: "Managed service (no license management needed)",
    label: "License",
    selfHosted: "AGPL-3.0 (optional commercial Business license in Phase 4)",
  },
] as const;

interface RoadmapColumn {
  heading: string;
  items: readonly string[];
}

interface RoadmapPhase {
  columns: readonly RoadmapColumn[];
  exitBar: string;
  id: "p1" | "p2" | "p2b" | "p3" | "p4";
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
          "Opt-out & automatic bounce/complaint Suppressions",
          "Hosted signup pages & embeddable forms",
        ],
      },
      {
        heading: "Templates & Sending",
        items: [
          "Visual block editor, MJML & raw HTML Templates",
          "Merge tags, automatic plain text & test sends",
          "Amazon SES (IAM roles on hosted, access keys on self-hosted) & SMTP",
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
    exitBar: "Exit bar: Shipped in v0.1.0",
    id: "p1",
    number: "1",
    state: "done",
    statusLabel: "Phase 1 · Shipped (v0.1.0)",
    summary:
      "An Organization can import Contacts, build a Template, verify its Sending Domain, send a throttled Campaign through Amazon SES or SMTP, and read delivery, click, unsubscribe, bounce, and complaint reports.",
    tabLabel: "Phase 1 · v0.1",
    title: "MVP — Real Campaigns on your own Provider",
  },
  {
    columns: [
      {
        heading: "Migration & Deliverability",
        items: [
          "Importers from Mailchimp, Klaviyo, Beehiiv, Brevo, Kit, Substack, Sendy & listmonk",
          "Built-in + BYO ZeroBounce, MillionVerifier & Bouncer checks",
          "2.0% / 0.08% auto-pause, per-ISP reports, List-Id & SPF bulk checks",
          "Fast-ack webhooks, SES health polling & bounce-loop preflight",
        ],
      },
      {
        heading: "Content, i18n & Consent",
        items: [
          "Lifted content caps, 102 KiB Gmail clip meter, preheader & Apple lint",
          "50 recipient locales (4 RTL) & customizable § 5 DDG legal footer",
          "Signup Form v2, self-hosted ALTCHA & immutable consent_artifacts",
          "Per-event NHI bot-click classifier & Verified Human CTR",
        ],
      },
      {
        heading: "Targeting & Automations v2",
        items: [
          "Tags & Segments v2 (Events, Campaign activity & Contact dates)",
          "Events API, signed Incoming Webhooks & Transactional Messages",
          "Automations v2: event.* merge tags, wait_for_event & Exit Goals",
          "List subscribe/unsubscribe & A/B split steps with live consent checks",
        ],
      },
      {
        heading: "Providers, API & Cloud Billing",
        items: [
          "Native Amazon SES, EU Lettermint, Mailgun, Postmark, SendGrid & SMTP",
          "Progressive warm-up ramps & Domain Connect 1-click DNS setup",
          "Remote OAuth MCP (/mcp), mailquilt CLI, @mailquilt/sdk & SMTP relay",
          "Template versioning, Liquid loops, Markdown, Brand Kit, Outbound Webhooks & RSS archive",
        ],
      },
    ],
    exitBar: "Exit bar: Shipped in v0.2.0 – v0.10.0",
    id: "p2",
    number: "2",
    state: "done",
    statusLabel: "Phase 2 & Waves 1–2 · Shipped (v0.2.0 – v0.10.0)",
    summary:
      "Everything a switcher relies on is live in v0.10.0: migration importers, six supported Providers (including EU-sovereign Lettermint), progressive warm-up ramps, Domain Connect 1-click DNS, 2.0%/0.08% guardrails, Verified Human CTR, 50 recipient locales (with RTL), Signup Form v2 with self-hosted ALTCHA and consent_artifacts, Template versioning and safe Liquid loops, Markdown/Brand Kit/Saved Blocks, Segments v2, Automations v2, Transactional parity with 0-day body redaction and SMTP relay, remote OAuth MCP, mailquilt CLI, @mailquilt/sdk, signed Outbound Webhooks, Growth Analytics, Public Web Archive with RSS, 1-click PaaS templates, Cloud Billing, DPA, and Subprocessors.",
    tabLabel: "Phase 2 · v0.10",
    title: "Replace Sendy, listmonk, Mailchimp & Kit",
  },
  {
    columns: [
      {
        heading: "Studio & SaaS UX · v0.11",
        items: [
          "Writing-first visual Campaign studio, simple sheet & draft autosave",
          "Living Brand Kit guardrails, synced visual blocks & BYO-key AI",
          "60-second create-first onboarding, Command Palette & quick drawers",
          "Native 1-click Stripe/SaaS billing sync & lifecycle blueprints",
          "Campaign A/B testing with Verified-Human-Click auto-winner",
        ],
      },
      {
        heading: "Agency & Privacy · v0.12 – v0.13",
        items: [
          "v0.12 Agency: AWS SES Tenant Isolation & Multi-Org Health Dashboard",
          "v0.12 Agency: zero-seat client proofing, live report links & cross-org cloning",
          "v0.12 Agency: multilingual Template/Campaign variants & 1-click Org transfer",
          "v0.13 Privacy: Quebec/CNIL default-off tracking, CASL expiry & DPDPA Rule 6",
          "v0.13 Privacy: keyed-hash opt-outs, provider suppression sync & Org 2FA",
        ],
      },
      {
        heading: "Retention & Cloud GA · v0.14 – v1.0",
        items: [
          "v0.14 Retention: Preference Center Snooze, Link Triggers & Lead Magnets",
          "v0.14 Retention: automated sunset cleanup, custom public domains & dashboard i18n",
          "v1.0 Cloud GA: EU cutover (Hetzner Object Storage) & trial anti-abuse",
          "v1.0 Cloud GA: marketing/SEO relaunch, product pages & free interactive tools",
          "1–2 week v1.0.0-rc.1 Hetzner soak before broad Cloud GA",
        ],
      },
    ],
    exitBar: "Exit bar: Mailquilt Cloud general availability (v1.0.0)",
    id: "p2b",
    number: "2b",
    state: "next",
    statusLabel: "Phase 2b · Building next (v0.11 – v1.0)",
    summary:
      "Waves 1 and 2 shipped through v0.10.0; remaining milestones lead into Cloud GA — v0.11 (Studio & SaaS UX), v0.12 (Agency), v0.13 (Global Privacy), v0.14 (Retention & i18n), and v1.0.0 (Cloud GA).",
    tabLabel: "Phase 2b · Next",
    title: "Studio UX, integrations, transactional parity & Agency readiness",
  },
  {
    columns: [
      {
        heading: "Forms & Connectors · v1.1",
        items: [
          "Visual Form, Popup, Slide-In & Landing Page designer",
          "In-email polls & feedback buttons saved to Contact fields",
          "Webflow, Framer, WordPress, Ghost, Clerk & Supabase sync",
          "Creem, Paddle, Polar, HubSpot, Attio & PostHog connectors",
        ],
      },
      {
        heading: "Commerce · v1.2",
        items: [
          "HPOS-native WooCommerce plugin first, followed by Shopify",
          "Browse, cart, checkout & post-purchase Automations",
          "Unique dynamic coupons, product blocks & holdout attribution",
          "BYO-SMS Automation webhooks (Twilio, Vonage, Sinch)",
        ],
      },
      {
        heading: "Deliverability & B2B · v1.3",
        items: [
          "Google Postmaster Tools v2 API & Microsoft JMRP attribution",
          "BIMI (VMC/CMC) validator & free Apple Branded Mail guide",
          "Opt-in Provider failover, timezone sends & frequency caps",
          "BYO Inbound exit_on_reply & B2B Accounts / Company Objects",
        ],
      },
    ],
    exitBar:
      "Exit bar: Visual forms, store revenue attribution & Deliverability v2",
    id: "p3",
    number: "3",
    state: "planned",
    statusLabel: "Phase 3 · Planned (v1.1 – v1.3)",
    summary:
      "Visual forms, popups, and native connectors (v1.1), WooCommerce-first and Shopify Commerce with unique coupons and honest holdout attribution (v1.2), plus Deliverability v2, BYO inbound replies, and B2B Account objects (v1.3).",
    tabLabel: "Phase 3 · v1.1–v1.3",
    title: "Forms, commerce, deliverability & inbound",
  },
  {
    columns: [
      {
        heading: "Agency & Governance (ee/)",
        items: [
          "End-to-end white-label branding & custom agency domains",
          "Formal multi-step approval workflows & granular RBAC",
          "Agency-wide governance & client rebilling exports",
        ],
      },
      {
        heading: "Enterprise & Licensing",
        items: [
          "SSO (SAML 2.0 / OIDC), SCIM & SIEM-exportable audit log",
          "Offline signed ee/ license keys with graceful degradation",
          "Enterprise VPC, OEM AGPL Buyout, pen test & ISO/SOC 2",
        ],
      },
    ],
    exitBar: "Exit bar: Commercial ee/ Business, Agency & VPC licenses on sale",
    id: "p4",
    number: "4",
    state: "planned",
    statusLabel: "Phase 4 · Planned (v1.4)",
    summary:
      "Commercial governance and multi-client enterprise capabilities — hosted or self-hosted on Docker with offline signed license keys that never halt core sending.",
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
      "Mailquilt focuses on clean email marketing and deliverability, without taking a cut of your revenue.",
    title: "Paid subscriptions, referral networks, or ad marketplaces",
  },
  {
    description:
      "One PostgreSQL + Docker runtime keeps hosted and self-hosted behavior identical.",
    title: "Databases other than PostgreSQL, or Workers-only runtimes",
  },
] as const;

export const AGENCY_RETAINER_SLIDER = {
  defaultValue: 250,
  max: 500,
  min: 50,
  step: 10,
} as const;

export interface RoadmapAlbumStamp {
  readonly badge: string;
  readonly color?: "blue" | "ink" | "ochre" | "paper" | "red";
  readonly issued: boolean;
  readonly name: string;
}

export interface RoadmapAlbumPage {
  readonly issued: boolean;
  readonly stamps: readonly RoadmapAlbumStamp[];
  readonly statusLabel: string;
  readonly subtitle: string;
  readonly summary: string;
  readonly title: string;
}

export const ROADMAP_ALBUM_PAGES: readonly RoadmapAlbumPage[] = [
  {
    issued: true,
    stamps: [
      { badge: "V0.1", color: "red", issued: true, name: "Campaigns" },
      {
        badge: "V0.2",
        color: "blue",
        issued: true,
        name: "Segments and importers",
      },
      { badge: "V0.3", color: "ink", issued: true, name: "Automations" },
      { badge: "V0.6", color: "ochre", issued: true, name: "Six providers" },
      { badge: "V0.9", color: "paper", issued: true, name: "Auto-pause" },
      {
        badge: "V0.10",
        color: "red",
        issued: true,
        name: "MCP, CLI and SDK",
      },
    ],
    statusLabel: "ISSUED",
    subtitle: "Already in your album",
    summary:
      "Campaigns, six sending providers, visual automations, transactional API, deliverability guardrails, MCP server, CLI and EU Cloud billing.",
    title: "v0.1 to v0.10",
  },
  {
    issued: false,
    stamps: [
      { badge: "NEXT", issued: false, name: "Writing studio" },
      { badge: "NEXT", issued: false, name: "Command palette" },
      { badge: "NEXT", issued: false, name: "AI writing" },
      { badge: "NEXT", issued: false, name: "Campaign A/B tests" },
      { badge: "NEXT", issued: false, name: "Billing webhooks & Stripe sync" },
    ],
    statusLabel: "NEXT",
    subtitle: "Writing studio",
    summary:
      "Writing-first campaign studio with autosave, command palette, bring-your-own-key AI writing, campaign A/B testing and native Stripe sync.",
    title: "v0.11",
  },
  {
    issued: false,
    stamps: [
      { badge: "PLANNED", issued: false, name: "SES tenant per client" },
      { badge: "PLANNED", issued: false, name: "All-client health screen" },
      { badge: "PLANNED", issued: false, name: "Client sign-off links" },
      { badge: "PLANNED", issued: false, name: "Reuse across clients" },
      { badge: "PLANNED", issued: false, name: "Language variants" },
    ],
    statusLabel: "PLANNED",
    subtitle: "Agencies",
    summary:
      "AWS SES tenant isolation, unified multi-client health screen, zero-seat client sign-off links, cross-client templates and language variants.",
    title: "v0.12",
  },
  {
    issued: false,
    stamps: [
      {
        badge: "V0.13",
        issued: false,
        name: "Quebec, France and Canada consent rules",
      },
      { badge: "V0.13", issued: false, name: "Required two-factor" },
      { badge: "V0.14", issued: false, name: "Snooze and topics" },
      {
        badge: "V0.14",
        issued: false,
        name: "Custom domains for public pages",
      },
      { badge: "V1.0", issued: false, name: "Free DNS and clip tools" },
      { badge: "V1.0", issued: false, name: "Fully EU-hosted stack" },
    ],
    statusLabel: "PLANNED",
    subtitle: "Privacy laws, retention and the Cloud launch",
    summary:
      "Regional consent defaults, required two-factor, preference snooze, custom public domains, free DNS and clip tools, and the full EU Cloud launch.",
    title: "v0.13 to v1.0",
  },
  {
    issued: false,
    stamps: [
      {
        badge: "V1.1",
        issued: false,
        name: "Forms, popups and landing pages",
      },
      { badge: "V1.1", issued: false, name: "Native integrations" },
      { badge: "V1.2", issued: false, name: "Shopify and WooCommerce" },
      { badge: "V1.3", issued: false, name: "Postmaster Tools and BIMI" },
      { badge: "V1.3", issued: false, name: "Reply tracking" },
      { badge: "V1.4", issued: false, name: "SSO and white-label" },
    ],
    statusLabel: "LATER",
    subtitle: "Forms, commerce, deliverability and teams",
    summary:
      "Visual forms and popups, WooCommerce and Shopify revenue attribution, Postmaster Tools and BIMI, reply tracking, SSO and white-label.",
    title: "v1.1 to v1.4",
  },
] as const;

export const PRIMARY_NAV_ITEMS = [
  { href: "/deliverability", id: "deliverability", label: "Deliverability" },
  { href: "/agencies", id: "agencies", label: "Agencies" },
  { href: "/pricing", id: "pricing", label: "Pricing" },
  { href: "/compare", id: "compare", label: "Compare" },
  { href: "/docs", id: "docs", label: "Docs" },
] as const;

export type MarketingPageId =
  | "agencies"
  | "blog"
  | "compare"
  | "deliverability"
  | "pricing"
  | "product"
  | "roadmap";
