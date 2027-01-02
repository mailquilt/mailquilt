/**
 * Single source of truth for Mailquilt marketing site facts, URLs, planned pricing,
 * calculators, roadmap scope, and dashboard visual assets.
 * Aligned with docs/product.md, ROADMAP.md, and GLOSSARY.md.
 */

export const SITE_URL = "https://mailquilt.com";
export const GITHUB_REPO_URL = "https://github.com/mailquilt/mailquilt";
export const LICENSE_URL = "https://www.gnu.org/licenses/agpl-3.0.en.html";
export const CONTACT_EMAIL = "hello@mailquilt.com";

export const FOUNDER_PROFILE = {
  avatar: "/images/authors/vishal-lohar.webp",
  bio: "Independent software engineer in Mumbai, India, building Mailquilt: backend, deliverability guardrails, visual editor, CLI, SDK, and managed EU Cloud.",
  location: "Mumbai, India",
  name: "Vishal Lohar",
  role: "Founder of Mailquilt",
  route: "/authors/vishal-lohar",
  sameAs: [
    "https://github.com/yourcodebuddy-in",
    "https://www.linkedin.com/in/vishal-lohar/",
    "https://x.com/yourcodebuddy",
  ],
} as const;

export const LATEST_RELEASE_VERSION = "0.14.0";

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

export const AGENCY_ORGS_SLIDER = {
  defaultValue: 10,
  max: 30,
  min: 1,
  step: 1,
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
    title: "MVP: real campaigns on your own provider",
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
      {
        heading: "Studio, Agency, Privacy & Retention",
        items: [
          "Writing-first Campaign Studio, living Brand Kit, Command Palette & BYO-key AI",
          "Native Stripe sync, Verified-Human-Click A/B tests & SES Tenant Isolation",
          "Multi-Org Health, zero-seat Client Proofing, cloning, 50-locale variants & transfers",
          "Quebec/CNIL tracking opt-in, CASL expiry, India DPDPA, keyed-hash suppressions, Org 2FA & hCaptcha",
          "Preference Snooze & Public Topics, UTM-safe link triggers, automated sunset, custom public domains & 6-locale dashboard i18n",
        ],
      },
    ],
    exitBar: "Exit bar: Shipped in v0.2.0 – v0.14.0",
    id: "p2",
    number: "2",
    state: "done",
    statusLabel:
      "Phase 2, Waves 1–3, Studio, Agency & Retention · Shipped (v0.2.0 – v0.14.0)",
    summary:
      "Everything a switcher, agency, or privacy-conscious team relies on is live in v0.14.0: Preference Center Snooze, Public Topics and frequency controls, unified UTM-safe Automation Link Triggers, Automated Sunset Policies backed by verified-human engagement, custom Public Pages Domains with strict tenant isolation and Caddy on-demand TLS, 6-locale dashboard UI internationalization (en/de/fr/es/it/pt), Quebec Law 25/CNIL default-off tracking, CASL implied-consent expiry and re-confirmation, India DPDPA Rules 2025 readiness (365-day default logs and Consent Manager webhook), GDPR keyed-hash suppressions with downstream SES/Mailgun/Postmark/SendGrid suppression sync, Org-required 2FA, hCaptcha alongside self-hosted ALTCHA and Turnstile, AWS SES Tenant Isolation, unified Multi-Org Health Dashboard and quotas, zero-seat client proofing and signed live report links, cross-org cloning with locked brand regions, multilingual Template and Campaign variants, self-serve Org ownership transfer, writing-first Campaign Studio with autosave, Command Palette, living Brand Kit checks, BYO-key AI writing, Campaign A/B testing with Verified-Human-Click auto-winner, native 1-click Stripe billing sync, migration importers, six supported Providers (including EU-sovereign Lettermint), progressive warm-up ramps, Domain Connect 1-click DNS, 2.0%/0.08% guardrails, Verified Human CTR, 50 recipient locales (with RTL), Signup Form v2 with immutable consent_artifacts, Template versioning and safe Liquid loops, Segments v2, Automations v2, Transactional parity with 0-day body redaction and SMTP relay, remote OAuth MCP, mailquilt CLI, @mailquilt/sdk, signed Outbound Webhooks, Growth Analytics, Public Web Archive with RSS, 1-click PaaS templates, Cloud Billing, DPA, and Subprocessors.",
    tabLabel: "Phase 2 · v0.14",
    title: "Replace Sendy, listmonk, Mailchimp & Kit",
  },
  {
    columns: [
      {
        heading: "Cloud GA · v1.0",
        items: [
          "v1.0 Cloud GA: EU object storage cutover & trial anti-abuse",
          "v1.0 Cloud GA: template gallery & final Cloud GA launch prep",
          "1–2 week v1.0.0-rc.1 EU infrastructure soak before broad Cloud GA",
        ],
      },
    ],
    exitBar: "Exit bar: Mailquilt Cloud general availability (v1.0.0)",
    id: "p2b",
    number: "2b",
    state: "next",
    statusLabel: "Phase 2b · Building next (v1.0)",
    summary:
      "Waves 1–3, Studio UX, the Agency Multi-Org Suite, Global Privacy, and Retention & i18n shipped through v0.14.0; the final pre-GA milestone is v1.0.0 (Cloud GA).",
    tabLabel: "Phase 2b · v1.0",
    title: "EU Cloud GA launch gate",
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
      "Commercial governance and multi-client enterprise capabilities, hosted or self-hosted on Docker with offline signed license keys that never halt core sending.",
    tabLabel: "Phase 4 · Business",
    title: "Business & scale",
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
      {
        badge: "V0.6",
        color: "ochre",
        issued: true,
        name: "Multi-provider sending",
      },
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
    issued: true,
    stamps: [
      { badge: "ISSUED", color: "red", issued: true, name: "Writing studio" },
      { badge: "ISSUED", color: "ink", issued: true, name: "Command palette" },
      { badge: "ISSUED", color: "ochre", issued: true, name: "AI writing" },
      {
        badge: "ISSUED",
        color: "blue",
        issued: true,
        name: "Campaign A/B tests",
      },
      {
        badge: "ISSUED",
        color: "paper",
        issued: true,
        name: "Native Stripe sync",
      },
    ],
    statusLabel: "ISSUED",
    subtitle: "Writing studio",
    summary:
      "Writing-first campaign studio with autosave, command palette, bring-your-own-key AI writing, campaign A/B testing and native Stripe sync.",
    title: "v0.11",
  },
  {
    issued: true,
    stamps: [
      {
        badge: "ISSUED",
        color: "red",
        issued: true,
        name: "SES tenant per client",
      },
      {
        badge: "ISSUED",
        color: "ink",
        issued: true,
        name: "All-client health screen",
      },
      {
        badge: "ISSUED",
        color: "ochre",
        issued: true,
        name: "Client sign-off links",
      },
      {
        badge: "ISSUED",
        color: "blue",
        issued: true,
        name: "Reuse across clients",
      },
      {
        badge: "ISSUED",
        color: "paper",
        issued: true,
        name: "Language variants",
      },
    ],
    statusLabel: "ISSUED",
    subtitle: "Agencies",
    summary:
      "AWS SES tenant isolation, unified multi-client health screen, zero-seat client sign-off links, cross-client templates, language variants and self-serve workspace transfer.",
    title: "v0.12",
  },
  {
    issued: true,
    stamps: [
      {
        badge: "ISSUED",
        color: "red",
        issued: true,
        name: "Quebec & CNIL tracking opt-in",
      },
      {
        badge: "ISSUED",
        color: "ink",
        issued: true,
        name: "CASL expiry & re-confirm",
      },
      {
        badge: "ISSUED",
        color: "ochre",
        issued: true,
        name: "India DPDPA readiness",
      },
      {
        badge: "ISSUED",
        color: "blue",
        issued: true,
        name: "Keyed-hash suppressions",
      },
      {
        badge: "ISSUED",
        color: "paper",
        issued: true,
        name: "Org 2FA & hCaptcha",
      },
    ],
    statusLabel: "ISSUED",
    subtitle: "Global privacy",
    summary:
      "Per-contact default-off tracking, CASL implied-consent expiry, India DPDPA readiness, GDPR keyed-hash suppressions, downstream provider sync, required Org 2FA, and hCaptcha.",
    title: "v0.13",
  },
  {
    issued: true,
    stamps: [
      {
        badge: "ISSUED",
        color: "red",
        issued: true,
        name: "Snooze & public topics",
      },
      {
        badge: "ISSUED",
        color: "ink",
        issued: true,
        name: "UTM-safe link triggers",
      },
      {
        badge: "ISSUED",
        color: "ochre",
        issued: true,
        name: "Automated sunset",
      },
      {
        badge: "ISSUED",
        color: "blue",
        issued: true,
        name: "Custom public domains",
      },
      {
        badge: "ISSUED",
        color: "paper",
        issued: true,
        name: "6-locale dashboard i18n",
      },
    ],
    statusLabel: "ISSUED",
    subtitle: "Retention & i18n",
    summary:
      "Preference Center Snooze, Public Topics and frequency controls, UTM-safe Automation Link Triggers, verified-human Automated Sunset Policies, custom Public Pages Domains, and 6-locale dashboard i18n.",
    title: "v0.14",
  },
  {
    issued: false,
    stamps: [
      { badge: "V1.0", issued: false, name: "Public template gallery" },
      { badge: "V1.0", issued: false, name: "Trial anti-abuse guards" },
      { badge: "V1.0", issued: false, name: "1–2 week GA soak" },
      { badge: "V1.0", issued: false, name: "Fully EU-hosted stack" },
    ],
    statusLabel: "PLANNED",
    subtitle: "Mailquilt Cloud general availability",
    summary:
      "Public template gallery, hosted Cloud trial anti-abuse guardrails, EU object storage cutover, and a 1–2 week release-candidate soak for Cloud GA.",
    title: "v1.0",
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
  { href: "/blog", id: "blog", label: "Blog" },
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
