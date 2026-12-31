/**
 * Single source of truth for all 16 public Mailquilt comparison pages (`/compare`
 * and `/compare/<slug>`). Competitor pricing and capabilities verified December 2026.
 */

type CompareCategoryId = "marketing" | "open-source" | "saas-dev";

interface CompareCategory {
  readonly id: CompareCategoryId;
  readonly label: string;
  readonly shortLabel: string;
}

interface CompareBullet {
  readonly lead: string;
  readonly text: string;
}

interface CompareFeatureRow {
  readonly area: string;
  readonly mailquilt: string;
  readonly mailquiltBold?: string;
  readonly other: string;
  readonly otherBold?: string;
}

interface CompareTierPoint {
  readonly altWins?: boolean;
  readonly includeSes?: boolean;
  readonly label: string;
  readonly mailquiltEmails: number;
  readonly mailquiltMode?: "cloud" | "selfhost";
  readonly note: string;
  readonly otherDetail: string;
  readonly otherLineLabel: string;
  readonly otherPriceDisplay: string;
  readonly otherSub: string;
}

interface CompareReceiptConfig {
  readonly currencyNote: string;
  readonly defaultIndex: number;
  readonly intro: string;
  readonly kind: "selfhost" | "tiers" | "volume";
  readonly otherBaseFee: string;
  readonly otherFooter: string;
  readonly otherFreeTier: string;
  readonly otherFreeTierSub?: string;
  readonly otherHeading: string;
  readonly otherProvider: string;
  readonly otherSubheading: string;
  readonly points: readonly CompareTierPoint[];
  readonly unitLabel: string;
}

interface CompareMigrationCta {
  readonly body: string;
  readonly primaryHref: string;
  readonly primaryLabel: string;
  readonly title: string;
}

interface CompareStampSpec {
  readonly specs: readonly [string, string];
  readonly sub: string;
  readonly value: string;
}

export interface CompareTool {
  readonly category: CompareCategoryId;
  readonly checkedDate: string;
  readonly checkedLabel: string;
  readonly chooseMailquilt: readonly CompareBullet[];
  readonly chooseOther: readonly CompareBullet[];
  readonly description: string;
  readonly features: readonly CompareFeatureRow[];
  readonly heroLead: string;
  readonly heroMuted: string;
  readonly heroTitle: string;
  readonly indexKind: string;
  readonly indexNote: string;
  readonly indexRate: string;
  readonly letterboxLines: readonly [string, string];
  readonly migration: CompareMigrationCta;
  readonly name: string;
  readonly number: string;
  readonly ogTitle: string;
  readonly receipt: CompareReceiptConfig;
  readonly slug: string;
  readonly sourceUrl: string;
  readonly stamp: CompareStampSpec;
  readonly title: string;
}

const CHECKED_DATE = "Checked December 2026";
const CHECKED_INLINE = "checked December 2026";

export const COMPARE_CATEGORIES: readonly CompareCategory[] = [
  {
    id: "open-source",
    label: "Open source and your own provider",
    shortLabel: "Open source",
  },
  {
    id: "marketing",
    label: "Marketing and creator platforms",
    shortLabel: "Marketing & creators",
  },
  {
    id: "saas-dev",
    label: "SaaS and developer email tools",
    shortLabel: "SaaS & developers",
  },
];

export const COMPARE_TOOLS: readonly CompareTool[] = [
  {
    category: "open-source",
    checkedDate: "2026-12-30",
    checkedLabel: `Plunk prices ${CHECKED_INLINE}`,
    chooseMailquilt: [
      {
        lead: "You send past 25,000 emails a month.",
        text: "Flat tiers plus Amazon SES cost $29 at 100,000 emails and $149 at 1,000,000.",
      },
      {
        lead: "You want a choice of providers.",
        text: "Connect Amazon SES, EU-based Lettermint, Mailgun, Postmark, SendGrid or any SMTP relay.",
      },
      {
        lead: "You need send checks or client workspaces.",
        text: "Campaigns stay locked until DKIM and DMARC pass, pause at 2% bounces, and keep each agency client separate.",
      },
      {
        lead: "You want campaigns, journeys and product email together.",
        text: "Visual editor, live segments, automation A/B splits and a transactional API in one workspace.",
      },
    ],
    chooseOther: [
      {
        lead: "You send under 20,000 emails a month on Cloud.",
        text: "1,000 free emails and €0.001 per email beat Mailquilt’s $19 Starter plan.",
      },
      {
        lead: "You want zero provider setup.",
        text: "Plunk Cloud runs Amazon SES for you with no AWS account to request.",
      },
      {
        lead: "You need inbound replies or workflow webhooks today.",
        text: "Shipped in Plunk now, and on Mailquilt’s public roadmap.",
      },
    ],
    description:
      "Mailquilt vs Plunk: six sending providers vs Amazon SES only, flat Cloud tiers vs €0.001/email, deliverability brakes and agency workspaces.",
    features: [
      {
        area: "License and hosting",
        mailquilt: "AGPL\u20113.0, EU cloud or Docker and PostgreSQL",
        other: "AGPL\u20113.0, EU cloud or Docker",
      },
      {
        area: "Sending providers",
        mailquilt:
          "Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, plus SMTP",
        mailquiltBold: "6 sending providers:",
        other: "Amazon SES only (managed on Cloud, own SES self-hosted)",
      },
      {
        area: "Cloud pricing",
        mailquilt: "Flat monthly tiers ($19 to $249) plus your provider rate",
        other: "1,000 free a month, then €0.001 per email (€0 base)",
      },
      {
        area: "Bill at 1,000,000 emails",
        mailquilt: "(Pro $49 plus $100 SES)",
        mailquiltBold: "$149 a month",
        other: "at €0.001 per email",
        otherBold: "About €1,000 a month",
      },
      {
        area: "Bill at 5,000 emails",
        mailquilt: "$19.50 a month (Starter plus SES), or $0 self-hosted",
        other: "pay as you go",
        otherBold: "About €5 a month",
      },
      {
        area: "Automations",
        mailquilt:
          "Visual journeys with event waits, A/B splits, exit goals and dry-run simulator",
        other: "Event workflows with delays, conditions and webhook actions",
      },
      {
        area: "Audiences and consent",
        mailquilt:
          "Separate consent lists, live SQL segments, permanent bounce suppressions and self-hosted ALTCHA",
        other:
          "Contact properties, event history, unsubscribes and SES bounce handling",
      },
      {
        area: "Deliverability checks",
        mailquilt:
          "DKIM and DMARC gate, 5% sample-first, auto-pause at 2% bounces, inbox reports, bot-click filter",
        other: "Managed sending on Cloud, standard SES setup self-hosted",
      },
      {
        area: "Client workspaces",
        mailquilt:
          "Isolated workspaces ($149 for 5 clients, $15 each extra), AWS SES tenants, zero-seat client proofing, and signed live reports",
        other: "Project-based separation",
      },
      {
        area: "Inbound replies",
        mailquilt: "On the public roadmap",
        other: "Shipped today",
      },
    ],
    heroLead:
      "Both are AGPL\u20113.0 email platforms with an EU cloud. Plunk is cheaper under 20,000 emails a month (€5 at 5k); past 25,000, Mailquilt runs $29 vs ≈ €100 at 100k ($149 vs ≈ €1,000 at 1M) across six providers.",
    heroMuted: "Flat tiers on six providers, or pay-as-you-go SES.",
    heroTitle: "Mailquilt or Plunk?",
    indexKind: "AGPL\u20113.0, EU Cloud",
    indexNote:
      "Plunk runs on Amazon SES and bills per email. It wins below 20,000 emails a month; Mailquilt works with six providers and cuts 100k+ costs ($29 vs ≈ €100).",
    indexRate: "$149 vs ≈ €1,000 at 1M",
    letterboxLines: ["Any relay,", "flat price"],
    migration: {
      body: "Keep your verified domain and sending reputation. Connect the same AWS account in Mailquilt, then import your subscribers and suppressions by CSV or the REST API.",
      primaryHref: "/docs/migrating/plunk",
      primaryLabel: "Plunk migration guide",
      title: "Already sending with Amazon SES on Plunk?",
    },
    name: "Plunk",
    number: "01",
    ogTitle: "Mailquilt vs Plunk: flat tiers, six providers",
    receipt: {
      currencyNote:
        "Mailquilt bills in USD and Amazon SES à-la-carte ($0.10/1k, billed by AWS; SES Essentials is $0.16/1k) is shown in USD. Plunk bills in EUR.",
      defaultIndex: 3,
      intro:
        "Plunk charges €0.001 per email with no monthly base fee. Mailquilt charges a flat monthly tier while you pay Amazon SES directly at $0.10 per 1,000.",
      kind: "volume",
      otherBaseFee: "€0.00",
      otherFooter: CHECKED_DATE,
      otherFreeTier: "Up to 1,000",
      otherFreeTierSub: "Includes Plunk footer badge",
      otherHeading: "Plunk Cloud",
      otherProvider: "Managed SES",
      otherSubheading: "Pay-as-you-go estimate",
      points: [
        {
          altWins: true,
          label: "5,000",
          mailquiltEmails: 5000,
          note: "At 5,000 emails a month on managed Cloud, Plunk is cheaper (about €5 a month) and needs no Amazon SES setup. Mailquilt’s free option at this volume is self-hosting the AGPL\u20113.0 core.",
          otherDetail: "5,000 × €0.001, €0 base",
          otherLineLabel: "Email volume",
          otherPriceDisplay: "≈ €5",
          otherSub: "5,000 × €0.001, €0 base",
        },
        {
          label: "100,000",
          mailquiltEmails: 100_000,
          note: "At 100,000 emails a month, Mailquilt Starter plus Amazon SES is $29 a month compared with about €100 on Plunk Cloud.",
          otherDetail: "100,000 × €0.001, €0 base",
          otherLineLabel: "Email volume",
          otherPriceDisplay: "≈ €100",
          otherSub: "100,000 × €0.001, €0 base",
        },
        {
          label: "400,000",
          mailquiltEmails: 400_000,
          note: "At 400,000 emails a month, Mailquilt Pro plus Amazon SES is $89 a month compared with about €400 on Plunk Cloud.",
          otherDetail: "400,000 × €0.001, €0 base",
          otherLineLabel: "Email volume",
          otherPriceDisplay: "≈ €400",
          otherSub: "400,000 × €0.001, €0 base",
        },
        {
          label: "1,000,000",
          mailquiltEmails: 1_000_000,
          note: "Past 25,000 emails a month, flat tiers pull ahead. At 1,000,000 emails a month, Mailquilt Pro plus Amazon SES is $149 a month compared with about €1,000 on Plunk Cloud.",
          otherDetail: "1,000,000 × €0.001, €0 base",
          otherLineLabel: "Email volume",
          otherPriceDisplay: "≈ €1,000",
          otherSub: "1,000,000 × €0.001, €0 base",
        },
      ],
      unitLabel: "Emails a month",
    },
    slug: "plunk",
    sourceUrl: "https://www.useplunk.com/pricing",
    stamp: {
      specs: ["Amazon SES only", "AGPL\u20113.0, EU Cloud"],
      sub: "Per email, €0 base",
      value: "€0.001",
    },
    title: "Mailquilt vs Plunk: flat tiers vs €0.001/email",
  },
  {
    category: "open-source",
    checkedDate: "2026-12-30",
    checkedLabel: `listmonk details ${CHECKED_INLINE}`,
    chooseMailquilt: [
      {
        lead: "You need visual automations and a block editor.",
        text: "Build welcome drips, event-driven journeys, A/B splits and responsive MJML templates without writing raw HTML or external cron glue.",
      },
      {
        lead: "You want automated deliverability brakes.",
        text: "Live DKIM and DMARC send gates, 5% sample-first sending, auto-pause at 2% bounces and bot-click filtering work out of the box.",
      },
      {
        lead: "You manage multiple brands or agency clients.",
        text: "Separate workspaces keep contacts, domains, suppressions and provider credentials isolated under one login.",
      },
      {
        lead: "You want an optional EU cloud.",
        text: "Start on Mailquilt Cloud without maintaining servers, upgrades or TLS certificates, and self-host later if you want.",
      },
    ],
    chooseOther: [
      {
        lead: "You want the smallest possible server footprint.",
        text: "listmonk ships as a single compiled Go binary that runs smoothly on minimal RAM and CPU.",
      },
      {
        lead: "You prefer writing raw PostgreSQL queries.",
        text: "Query nested JSONB subscriber attributes directly in SQL with full flexibility.",
      },
      {
        lead: "You only need newsletters and basic transactional sends.",
        text: "If you don’t need visual journeys or multi-tenant isolation, listmonk stays lean and fast.",
      },
    ],
    description:
      "Mailquilt vs listmonk: visual automations, block editor, deliverability brakes, client workspaces, resource footprint and optional EU Cloud.",
    features: [
      {
        area: "License",
        mailquilt: "AGPL\u20113.0 open-source core",
        other: "AGPL\u20113.0 open-source",
      },
      {
        area: "Runtime and database",
        mailquilt: "Docker (Bun) and PostgreSQL",
        other: "Single Go binary and PostgreSQL",
      },
      {
        area: "Managed cloud",
        mailquilt: "EU cloud ($19 to $249 a month) or self-hosted",
        other: "Self-hosted only (no official cloud)",
      },
      {
        area: "Sending providers",
        mailquilt:
          "Native APIs for Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, plus SMTP",
        other: "Multi-SMTP pools with bounce webhook, POP3 or IMAP handling",
      },
      {
        area: "Email editor",
        mailquilt:
          "Visual block editor, Markdown, MJML, HTML, Brand Kit and 102 KB Gmail clip meter",
        other: "Rich-text WYSIWYG, Markdown and HTML with Go templates",
      },
      {
        area: "Automations",
        mailquilt:
          "Visual journeys with event waits, A/B splits, exit goals and simulator",
        other:
          "No built-in visual automation builder (use REST API or external tools)",
      },
      {
        area: "Segmentation",
        mailquilt:
          "Visual live SQL segments (up to 25 rules across 11 filter types)",
        other: "Raw PostgreSQL expression queries over JSON attributes",
      },
      {
        area: "Deliverability checks",
        mailquilt:
          "DKIM and DMARC send gate, 5% sample-first, auto-pause at 2% bounces, bot-click filter",
        other: "Bounce count thresholds and blocklisting",
      },
      {
        area: "Multi-client workspaces",
        mailquilt: "Isolated workspaces under one login",
        other: "Single tenant per deployment",
      },
    ],
    heroLead:
      "listmonk is a fast single-binary Go newsletter runner on PostgreSQL under AGPL\u20113.0 ($0 self-hosted). Mailquilt shares that $0 PostgreSQL core and adds a visual studio, multi-step automations, deliverability brakes, and an optional EU cloud from $19 a month.",
    heroMuted:
      "Single Go binary for newsletters, or a full visual email stack.",
    heroTitle: "Mailquilt or listmonk?",
    indexKind: "AGPL\u20113.0, Self-hosted",
    indexNote:
      "A fast single Go binary if you only need newsletters and raw SQL. Choose Mailquilt for a visual editor, multi-step journeys and an EU cloud option.",
    indexRate: "Self-hosted only vs Cloud",
    letterboxLines: ["Keep AGPL,", "add journeys"],
    migration: {
      body: "Pull subscribers directly with Mailquilt’s live listmonk API importer or upload a CSV export to preserve enabled, disabled, and blocklisted statuses while unpacking JSON attributes into custom fields.",
      primaryHref: "/docs/migrating/listmonk",
      primaryLabel: "listmonk migration guide",
      title: "Moving a list from listmonk?",
    },
    name: "listmonk",
    number: "02",
    ogTitle: "Mailquilt vs listmonk: Go binary or full stack",
    receipt: {
      currencyNote:
        "Both are $0 software when self-hosted under AGPL\u20113.0; you pay only your server and sending provider.",
      defaultIndex: 0,
      intro:
        "Self-hosted software costs $0 on both platforms. The real difference is whether you want to operate your own server or pay a flat fee for managed EU hosting.",
      kind: "selfhost",
      otherBaseFee: "$0.00",
      otherFooter: "Self-hosted only (no official cloud)",
      otherFreeTier: "Unlimited",
      otherFreeTierSub: "Software is free under AGPL\u20113.0",
      otherHeading: "listmonk",
      otherProvider: "Your SMTP",
      otherSubheading: "Self-hosted estimate",
      points: [
        {
          altWins: true,
          label: "Self-hosted (400k)",
          mailquiltEmails: 400_000,
          mailquiltMode: "selfhost",
          note: "When self-hosting both on your own server with Amazon SES, both cost $0 for software and $40 for 400,000 SES emails. listmonk uses less RAM on tiny VPS boxes.",
          otherDetail: "400,000 × $0.10/1k, paid to AWS",
          otherLineLabel: "Amazon SES",
          otherPriceDisplay: "$40",
          otherSub: "Plus your own VPS server",
        },
        {
          label: "Managed Cloud (400k)",
          mailquiltEmails: 400_000,
          mailquiltMode: "cloud",
          note: "listmonk has no official hosted cloud. On Mailquilt Cloud, Pro ($49) plus Amazon SES ($40) handles 400,000 emails with EU hosting, backups and upgrades managed for you.",
          otherDetail: "No official hosted cloud",
          otherLineLabel: "Managed cloud",
          otherPriceDisplay: "DIY VPS",
          otherSub: "Self-managed server + $40 SES",
        },
      ],
      unitLabel: "Deployment",
    },
    slug: "listmonk",
    sourceUrl: "https://listmonk.app/",
    stamp: {
      specs: ["Your own SMTP", "Single Go binary"],
      sub: "Self-hosted only",
      value: "$0",
    },
    title: "Mailquilt vs listmonk: automations, editors and self-hosting",
  },
  {
    category: "open-source",
    checkedDate: "2026-12-30",
    checkedLabel: `Sendy pricing ${CHECKED_INLINE}`,
    chooseMailquilt: [
      {
        lead: "You want more than Amazon SES.",
        text: "Connect Amazon SES, Lettermint, Mailgun, Postmark, SendGrid or any SMTP relay, so AWS sandbox rules never stall your launch.",
      },
      {
        lead: "You want visual journeys and a transactional API.",
        text: "Run event-driven onboarding, A/B splits, password resets and receipts alongside campaigns in one system.",
      },
      {
        lead: "You prefer Docker and PostgreSQL over PHP upkeep.",
        text: "Single container upgrades and automatic migrations instead of PHP, MySQL and manual cron maintenance.",
      },
      {
        lead: "You want pre-send DNS gates and auto-pause.",
        text: "Mailquilt blocks unauthenticated sends, tests 5% first when asked and pauses at 2% bounces.",
      },
    ],
    chooseOther: [
      {
        lead: "You want a one-time $69 purchase.",
        text: "Pay once per domain with no monthly software fee if you already run PHP and Amazon SES.",
      },
      {
        lead: "You only send straightforward newsletters and drip autoresponders.",
        text: "Sendy has been a dependable, lightweight SES newsletter sender for over a decade.",
      },
    ],
    description:
      "Mailquilt vs Sendy: $69 PHP classic vs AGPL-3.0 Docker and EU Cloud, six sending providers vs Amazon SES only, and visual automations.",
    features: [
      {
        area: "Pricing and license",
        mailquilt: "AGPL\u20113.0 ($0 self-hosted) or EU Cloud ($19 to $249)",
        other: "proprietary license per domain (self-hosted)",
        otherBold: "$69 one-time",
      },
      {
        area: "Stack",
        mailquilt: "Docker (Bun) and PostgreSQL",
        other: "PHP and MySQL on your own web server",
      },
      {
        area: "Sending providers",
        mailquilt:
          "Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, plus SMTP",
        other: "Amazon SES only",
      },
      {
        area: "Automations",
        mailquilt:
          "Visual journeys with event waits, branching, A/B splits and exit goals",
        other: "Time-based drip autoresponders",
      },
      {
        area: "Transactional email",
        mailquilt: "Built-in Transactional API, SDK and SMTP relay",
        other: "Marketing campaigns and autoresponders only",
      },
      {
        area: "Deliverability checks",
        mailquilt:
          "Live DKIM/DMARC gate, 5% sample-first, auto-pause at 2% bounces, bot-click filter",
        other: "Amazon SES SNS bounce and complaint handling",
      },
      {
        area: "Multi-client brands",
        mailquilt:
          "Isolated workspaces with per-client AWS SES tenants, unified health dashboard, zero-seat client proofing, signed live reports, and self-serve transfer",
        other: "Multi-brand accounts with client login and custom fees",
      },
    ],
    heroLead:
      "Sendy popularized bring-your-own Amazon SES email with a $69 one-time PHP license. Mailquilt brings those wholesale rates to a $0 AGPL\u20113.0 Docker and PostgreSQL stack ($89 total on Cloud Pro at 400k) with six providers and visual automations.",
    heroMuted: "Modern Docker and six providers, or a $69 PHP classic.",
    heroTitle: "Mailquilt or Sendy?",
    indexKind: "PHP, One-time license",
    indexNote:
      "One-time PHP software built strictly for Amazon SES. Mailquilt replaces the PHP upkeep with Docker, six sending providers, and live send checks.",
    indexRate: "One-time PHP vs AGPL\u20113.0",
    letterboxLines: ["Keep SES,", "drop PHP"],
    migration: {
      body: "Export your Sendy lists and suppressions as CSV and import them directly with Mailquilt’s dedicated Sendy importer while keeping your verified Amazon SES domain.",
      primaryHref: "/docs/migrating/sendy",
      primaryLabel: "Sendy migration guide",
      title: "Moving from Sendy to Mailquilt?",
    },
    name: "Sendy",
    number: "03",
    ogTitle: "Mailquilt vs Sendy: Docker stack or $69 PHP",
    receipt: {
      currencyNote:
        "Both let you pay Amazon SES à-la-carte directly ($0.10 per 1,000 emails; SES Essentials is $0.16/1k). Server hosting for self-hosted installs is separate.",
      defaultIndex: 0,
      intro:
        "Sendy charges $69 once per domain on your own PHP server. Mailquilt is $0 self-hosted under AGPL\u20113.0, or a flat monthly fee if you want managed EU hosting.",
      kind: "selfhost",
      otherBaseFee: "$69 once",
      otherFooter: "Single-domain license, checked December 2026",
      otherFreeTier: "None",
      otherFreeTierSub: "Plus your own PHP/MySQL server",
      otherHeading: "Sendy",
      otherProvider: "Amazon SES only",
      otherSubheading: "Self-hosted estimate",
      points: [
        {
          label: "Self-hosted (400k)",
          mailquiltEmails: 400_000,
          mailquiltMode: "selfhost",
          note: "Self-hosting Mailquilt costs $0 for software under AGPL\u20113.0 and $40 for 400,000 SES emails. Sendy costs $69 once per domain plus $40 SES and your PHP/MySQL server.",
          otherDetail: "400,000 × $0.10/1k, paid to AWS",
          otherLineLabel: "Amazon SES",
          otherPriceDisplay: "$40/mo",
          otherSub: "After $69 one-time license",
        },
        {
          label: "Managed Cloud (400k)",
          mailquiltEmails: 400_000,
          mailquiltMode: "cloud",
          note: "Sendy has no managed cloud. Mailquilt Cloud Pro ($49) plus Amazon SES ($40) removes server, PHP and MySQL upkeep entirely.",
          otherDetail: "Self-hosted PHP + MySQL only",
          otherLineLabel: "Managed cloud",
          otherPriceDisplay: "DIY VPS",
          otherSub: "$69 license + VPS + $40 SES",
        },
      ],
      unitLabel: "Deployment",
    },
    slug: "sendy",
    sourceUrl: "https://sendy.co/",
    stamp: {
      specs: ["Amazon SES only", "PHP + MySQL"],
      sub: "One-time per domain",
      value: "$69",
    },
    title: "Mailquilt vs Sendy: Docker and 6 providers vs $69 PHP",
  },
  {
    category: "open-source",
    checkedDate: "2026-12-30",
    checkedLabel: `Notifuse pricing ${CHECKED_INLINE}`,
    chooseMailquilt: [
      {
        lead: "You want a permanent OSI open-source license with no workspace cap.",
        text: "Mailquilt’s core stays AGPL\u20113.0 with unlimited self-hosted workspaces and no license key.",
      },
      {
        lead: "You mail a large active list every week on Cloud.",
        text: "A weekly newsletter to 50,000 subscribers makes all 50,000 active within 30 days. Mailquilt Pro plus Amazon SES à-la-carte stays $69 a month at 200,000 emails regardless of how many subscribers are active.",
      },
      {
        lead: "You want built-in deliverability circuit breakers.",
        text: "Live DKIM/DMARC gates, 5% sample-first sending, auto-pause at 2% bounces and Verified Human click filtering ship on every plan.",
      },
    ],
    chooseOther: [
      {
        lead: "You send high volume to a small active user base on Cloud.",
        text: "Notifuse Cloud starts at $16 a month and meters 30-day active contacts rather than total email sends.",
      },
      {
        lead: "You need a paid self-hosted SSO and audit-log license today.",
        text: "Notifuse sells a commercial self-hosted key (from $290 a year) today; Mailquilt’s commercial governance suite is on our roadmap.",
      },
    ],
    description:
      "Mailquilt vs Notifuse: AGPL-3.0 vs BSL-1.1, flat send volume vs 30-day active contacts, unlimited self-hosted workspaces and deliverability checks.",
    features: [
      {
        area: "License",
        mailquilt: "Permanent OSI open-source core",
        mailquiltBold: "AGPL\u20113.0",
        other: "from v40 (converts to AGPL\u20113.0 after 4 years)",
        otherBold: "BSL\u20111.1",
      },
      {
        area: "Self-hosted workspaces",
        mailquilt: "Unlimited workspaces, no license key",
        other: "Free up to 3 workspaces; paid key unlocks more",
      },
      {
        area: "Cloud pricing model",
        mailquilt: "Flat monthly send volume ($19 to $249), unlimited contacts",
        other: "30-day active contact tiers (from $16 a month)",
      },
      {
        area: "Sending providers",
        mailquilt:
          "Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, plus SMTP",
        other: "Amazon SES, Mailgun, Postmark, SendGrid, Mailjet and SMTP",
      },
      {
        area: "Deliverability checks",
        mailquilt:
          "DKIM/DMARC gate, 5% sample-first, auto-pause at 2% bounces, bot-click filter",
        other: "Provider bounce webhooks and suppression handling",
      },
      {
        area: "Campaign testing & agency proofing",
        mailquilt:
          "Verified-Human-Click A/B testing, AWS SES tenant isolation, zero-seat client proofing, and signed live reports",
        other:
          "Broadcast & automation A/B tests (no bot-filtered auto-winner or client proofing links)",
      },
      {
        area: "Enterprise self-host key",
        mailquilt: "SSO, SIEM audit log, and white-label on the public roadmap",
        other: "Paid self-hosted key available today (from $290 a year)",
      },
    ],
    heroLead:
      "Both run campaigns, automations, and transactional email on your own provider. Notifuse uses BSL\u20111.1 (free to 3 workspaces, $290+/yr past that) and 30-day active contacts from $16/mo; Mailquilt stays $0 AGPL\u20113.0 with unlimited workspaces and flat volume from $19/mo.",
    heroMuted:
      "Permanent AGPL\u20113.0 and send volume, or BSL\u20111.1 and active contacts.",
    heroTitle: "Mailquilt or Notifuse?",
    indexKind: "BSL\u20111.1, Own provider",
    indexNote:
      "Similar bring-your-own-provider design, different meter. Notifuse bills 30-day active contacts under BSL\u20111.1; Mailquilt stays AGPL\u20113.0 and bills by volume.",
    indexRate: "Volume vs active contacts",
    letterboxLines: ["Unlimited", "workspaces"],
    migration: {
      body: "Keep your existing Amazon SES, Mailgun, Postmark or SendGrid credentials and move contacts and suppressions over with CSV or the REST API.",
      primaryHref: "/docs/migrating/notifuse",
      primaryLabel: "Notifuse migration guide",
      title: "Switching from Notifuse?",
    },
    name: "Notifuse",
    number: "04",
    ogTitle: "Mailquilt vs Notifuse: AGPL-3.0 and flat volume",
    receipt: {
      currencyNote:
        "Both let you connect your own provider at wholesale rates. Notifuse Cloud bills by 30-day active contacts.",
      defaultIndex: 1,
      intro:
        "Notifuse Cloud starts at $16 a month for small active audiences, while Mailquilt Cloud bills strictly by monthly email volume.",
      kind: "selfhost",
      otherBaseFee: "Active contacts",
      otherFooter: CHECKED_DATE,
      otherFreeTier: "Self-host (3 workspaces)",
      otherFreeTierSub: "BSL\u20111.1, paid key for 4+ workspaces",
      otherHeading: "Notifuse",
      otherProvider: "Your own provider",
      otherSubheading: "Cloud & self-host overview",
      points: [
        {
          altWins: true,
          includeSes: false,
          label: "Small active list (Cloud)",
          mailquiltEmails: 100_000,
          mailquiltMode: "cloud",
          note: "If you email a small cohort of 2,500 active users frequently on Cloud, Notifuse’s $16 starting software tier beats Mailquilt Starter ($19); both add your own sending provider bill separately.",
          otherDetail: "Starts at $16/mo for small active cohorts",
          otherLineLabel: "Notifuse Cloud",
          otherPriceDisplay: "From $16",
          otherSub: "30-day active contacts, plus provider",
        },
        {
          includeSes: false,
          label: "Self-hosted (5+ workspaces)",
          mailquiltEmails: 400_000,
          mailquiltMode: "selfhost",
          note: "On self-hosted installs with 4 or more client workspaces, Mailquilt software stays $0 under AGPL\u20113.0 while Notifuse requires a paid license key (from $290 a year). Both add your server and provider.",
          otherDetail: "BSL\u20111.1 caps free self-host at 3 workspaces",
          otherLineLabel: "License key (4+ workspaces)",
          otherPriceDisplay: "$290+/yr",
          otherSub: "Plus your server and provider",
        },
      ],
      unitLabel: "Scenario",
    },
    slug: "notifuse",
    sourceUrl: "https://www.notifuse.com/pricing/",
    stamp: {
      specs: ["Your own provider", "BSL\u20111.1, 3 workspaces free"],
      sub: "30-day active contacts",
      value: "$16+",
    },
    title: "Mailquilt vs Notifuse: license, contacts and workspaces",
  },
  {
    category: "open-source",
    checkedDate: "2026-12-30",
    checkedLabel: `useSend pricing ${CHECKED_INLINE}`,
    chooseMailquilt: [
      {
        lead: "You need marketing, automations and transactional email in one stack.",
        text: "Visual journeys with event waits and A/B splits, live SQL segments (up to 25 rules across 11 filter types), migration importers and full campaign tools.",
      },
      {
        lead: "You want providers beyond Amazon SES.",
        text: "Connect Amazon SES, Lettermint, Mailgun, Postmark, SendGrid or any SMTP relay.",
      },
      {
        lead: "You run bulk campaigns and want deliverability brakes.",
        text: "Live DKIM/DMARC gate, 5% sample-first sending, auto-pause at 2% bounces and bot-click filtering.",
      },
    ],
    chooseOther: [
      {
        lead: "You want an open-source Resend replacement on Amazon SES.",
        text: "useSend stays focused on developer transactional sending and simple broadcasts.",
      },
      {
        lead: "You need first-party Python, Go or PHP SDKs.",
        text: "useSend maintains official TypeScript, Python, Go and PHP SDKs (Mailquilt ships a TypeScript SDK, CLI, SMTP relay and OpenAPI 3.1 spec).",
      },
      {
        lead: "You send light transactional volume on Cloud.",
        text: "useSend Cloud starts at $10 a month for 25,000 transactional emails with managed SES.",
      },
    ],
    description:
      "Mailquilt vs useSend: six sending providers vs Amazon SES only, visual automations, live segments, SDKs and flat Cloud pricing.",
    features: [
      {
        area: "License",
        mailquilt: "AGPL\u20113.0 core and EU Cloud",
        other: "AGPL\u20113.0 and Cloud",
      },
      {
        area: "Sending providers",
        mailquilt:
          "Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, plus SMTP",
        other: "Amazon SES only (managed on Cloud, own SES self-hosted)",
      },
      {
        area: "Primary focus",
        mailquilt: "Campaigns, visual automations and transactional API",
        other: "Transactional API (Resend alternative) plus broadcasts",
      },
      {
        area: "Automations",
        mailquilt:
          "Visual journeys with event waits, A/B splits, exit goals and simulator",
        other: "Broadcasts and API sends (no multi-step visual canvas)",
      },
      {
        area: "SDKs and SMTP relay",
        mailquilt:
          "TypeScript SDK, CLI, MCP server, SMTP relay and OpenAPI 3.1",
        other: "TypeScript, Python, Go and PHP SDKs plus SMTP relay",
      },
      {
        area: "Cloud pricing",
        mailquilt: "Flat tiers from $19 (100k) and $49 (1M) plus your provider",
        other: "Starts at $10 (25k transactional), then usage-based per 1,000",
      },
      {
        area: "Deliverability checks",
        mailquilt:
          "DKIM/DMARC gate, 5% sample-first, auto-pause at 2% bounces, bot-click filter",
        other: "SES verification, bounce tracking and suppressions",
      },
    ],
    heroLead:
      "useSend is an AGPL\u20113.0 Resend alternative on Amazon SES ($10/mo for 25k transactional sends, ≈ $160–$400 at 400k). Mailquilt stays AGPL\u20113.0, runs $89 total on Cloud Pro at 400k, and adds visual automations across six providers.",
    heroMuted:
      "Full marketing and product stack, or a lean SES transactional API.",
    heroTitle: "Mailquilt or useSend?",
    indexKind: "AGPL\u20113.0, SES Cloud",
    indexNote:
      "An open-source transactional API on Amazon SES. Mailquilt adds visual journeys, live segments, six providers and full campaign tools.",
    indexRate: "Transactional vs full stack",
    letterboxLines: ["API plus", "journeys"],
    migration: {
      body: "Use Mailquilt’s Transactional Messages API, TypeScript SDK or drop-in SMTP relay on the same Amazon SES account you already verify.",
      primaryHref: "/docs/migrating/usesend",
      primaryLabel: "useSend migration guide",
      title: "Moving transactional email over?",
    },
    name: "useSend",
    number: "05",
    ogTitle: "Mailquilt vs useSend: full stack or SES API",
    receipt: {
      currencyNote:
        "Both are $0 software self-hosted under AGPL\u20113.0. Cloud figures below compare managed hosting in USD, with Mailquilt paired with Amazon SES à-la-carte ($0.10/1k, billed by AWS; SES Essentials is $0.16/1k).",
      defaultIndex: 2,
      intro:
        "useSend Cloud starts lower at $10 a month for 25,000 transactional emails, then bills per 1,000 (~$0.40 transactional, ~$1.00 marketing). Mailquilt stays flat by tier.",
      kind: "volume",
      otherBaseFee: "Usage tiers",
      otherFooter: CHECKED_DATE,
      otherFreeTier: "Self-host free",
      otherFreeTierSub: "Cloud starts at $10/mo (25k tx)",
      otherHeading: "useSend Cloud",
      otherProvider: "Managed SES",
      otherSubheading: "Transactional vs marketing est.",
      points: [
        {
          altWins: true,
          label: "25,000",
          mailquiltEmails: 25_000,
          note: "At 25,000 transactional emails a month on Cloud, useSend’s $10 entry plan beats Mailquilt Starter ($19 plus $2.50 SES) and requires no AWS setup.",
          otherDetail: "Base plan includes 25,000 transactional",
          otherLineLabel: "useSend Cloud",
          otherPriceDisplay: "$10",
          otherSub: "25,000 transactional emails",
        },
        {
          label: "100,000",
          mailquiltEmails: 100_000,
          note: "At 100,000 emails a month, Mailquilt Starter plus SES is $29 for both marketing and transactional email; useSend Cloud is around $40 for transactional or $100 for marketing.",
          otherDetail: "Approx. $0.40/1k tx or $1.00/1k mktg",
          otherLineLabel: "useSend Cloud",
          otherPriceDisplay: "$40–$100",
          otherSub: "Depends on tx vs marketing mix",
        },
        {
          label: "400,000",
          mailquiltEmails: 400_000,
          note: "At 400,000 emails a month, Mailquilt Pro plus Amazon SES is $89 total regardless of whether the mail is marketing or transactional.",
          otherDetail: "Approx. $0.40/1k tx or $1.00/1k mktg",
          otherLineLabel: "useSend Cloud",
          otherPriceDisplay: "$160–$400",
          otherSub: "Depends on tx vs marketing mix",
        },
        {
          label: "1,000,000",
          mailquiltEmails: 1_000_000,
          note: "At 1,000,000 emails a month, Mailquilt Pro plus Amazon SES is $149 total compared with roughly $400 to $1,000 on useSend Cloud.",
          otherDetail: "Approx. $0.40/1k tx or $1.00/1k mktg",
          otherLineLabel: "useSend Cloud",
          otherPriceDisplay: "$400–$1,000",
          otherSub: "Depends on tx vs marketing mix",
        },
      ],
      unitLabel: "Emails a month",
    },
    slug: "usesend",
    sourceUrl: "https://usesend.com/#pricing",
    stamp: {
      specs: ["Amazon SES only", "AGPL\u20113.0, 4 SDKs"],
      sub: "25k tx on Cloud, or $0",
      value: "$10+",
    },
    title: "Mailquilt vs useSend: providers, automations and pricing",
  },
  {
    category: "open-source",
    checkedDate: "2026-12-30",
    checkedLabel: `Mautic details ${CHECKED_INLINE}`,
    chooseMailquilt: [
      {
        lead: "You want minimal operational upkeep.",
        text: "One Docker container and PostgreSQL replace PHP-FPM, Composer updates, MySQL tuning and recurring segment cron jobs.",
      },
      {
        lead: "You want live segments and a built-in transactional API.",
        text: "Segments evaluate live in PostgreSQL, and receipts or sign-in codes go out over a dedicated priority queue.",
      },
      {
        lead: "You want multi-client workspaces or a first-party EU cloud.",
        text: "Run isolated client workspaces in one install, or let Mailquilt host it in the EU.",
      },
    ],
    chooseOther: [
      {
        lead: "You need a full open-source marketing suite with landing pages and CRM sync.",
        text: "Mautic ships landing pages, anonymous web-visitor tracking, lead scoring and Salesforce/HubSpot/Zoho connectors today.",
      },
      {
        lead: "You want SMS, web push and a broad PHP plugin library.",
        text: "Mautic has years of community plugins and agency consultants built around Symfony.",
      },
    ],
    description:
      "Mailquilt vs Mautic: Docker and PostgreSQL vs PHP/Symfony and MySQL, live segments without cron jobs, transactional email and CRM scope.",
    features: [
      {
        area: "License",
        mailquilt: "AGPL\u20113.0 core plus first-party EU Cloud",
        other: "GPL\u20113.0 (self-hosted or third-party hosts)",
      },
      {
        area: "Runtime and database",
        mailquilt: "Docker (Bun) and PostgreSQL",
        other: "PHP 8.2+ (Symfony), MySQL/MariaDB and cron workers",
      },
      {
        area: "Primary scope",
        mailquilt: "Campaigns, visual automations and transactional email",
        other:
          "Broad marketing suite: email, landing pages, lead scoring, web tracking, CRM sync",
      },
      {
        area: "Segments",
        mailquilt: "Evaluated live in PostgreSQL",
        other: "Rebuilt on a schedule via cron workers",
      },
      {
        area: "Transactional email",
        mailquilt: "Dedicated priority queue, API, SDK and SMTP relay",
        other: "Primarily marketing-focused",
      },
      {
        area: "Deliverability checks",
        mailquilt:
          "DKIM/DMARC gate, 5% sample-first, auto-pause at 2% bounces, bot-click filter",
        other: "External DNS setup and transport plugins",
      },
      {
        area: "Multi-client workspaces",
        mailquilt: "Isolated workspaces under one deployment",
        other: "Single tenant per Mautic installation",
      },
    ],
    heroLead:
      "Mautic is a mature GPL\u20113.0 PHP and MySQL marketing suite with landing pages and CRM connectors. Mailquilt runs on Docker and PostgreSQL ($0 self-hosted or $19+/mo EU Cloud) and trades CRM weight for transactional parity and lower upkeep.",
    heroMuted: "Focused Docker email engine, or a full PHP marketing suite.",
    heroTitle: "Mailquilt or Mautic?",
    indexKind: "GPL\u20113.0, PHP and MySQL",
    indexNote:
      "A broad PHP marketing suite with lead scoring and CRM plugins. Mailquilt trades that weight for PostgreSQL, live segments and a built-in transactional API.",
    indexRate: "PHP suite vs Postgres",
    letterboxLines: ["No cron", "upkeep"],
    migration: {
      body: "Deploy Mailquilt in one Docker Compose command or start on Mailquilt Cloud, then import your Mautic contacts and suppressions via CSV.",
      primaryHref: "/docs/migrating/mautic",
      primaryLabel: "Mautic migration guide",
      title: "Ready for a lighter self-hosted stack?",
    },
    name: "Mautic",
    number: "06",
    ogTitle: "Mailquilt vs Mautic: Docker engine or PHP suite",
    receipt: {
      currencyNote:
        "Both open-source cores are $0 software self-hosted. The practical cost difference is server upkeep and whether you want a first-party cloud.",
      defaultIndex: 0,
      intro:
        "Neither tool charges per contact when self-hosted. Compare running your own stack against Mailquilt’s managed EU cloud.",
      kind: "selfhost",
      otherBaseFee: "$0.00",
      otherFooter: "No first-party cloud (third-party hosts exist)",
      otherFreeTier: "Unlimited",
      otherFreeTierSub: "GPL\u20113.0 on PHP + MySQL + cron",
      otherHeading: "Mautic",
      otherProvider: "Transport plugins",
      otherSubheading: "Self-hosted estimate",
      points: [
        {
          label: "Self-hosted (400k)",
          mailquiltEmails: 400_000,
          mailquiltMode: "selfhost",
          note: "Both cost $0 for software plus $40 for 400,000 Amazon SES emails. Mailquilt runs as a single Docker + PostgreSQL stack without PHP-FPM or segment cron tuning.",
          otherDetail: "400,000 × $0.10/1k, paid to AWS",
          otherLineLabel: "Amazon SES",
          otherPriceDisplay: "$40",
          otherSub: "Plus VPS for PHP/MySQL/cron",
        },
        {
          label: "Managed Cloud (400k)",
          mailquiltEmails: 400_000,
          mailquiltMode: "cloud",
          note: "Mautic has no official first-party cloud. Mailquilt Cloud Pro ($49) plus Amazon SES ($40) handles 400,000 emails with EU hosting and automatic upgrades.",
          otherDetail: "Third-party hosting required",
          otherLineLabel: "Managed cloud",
          otherPriceDisplay: "3rd-party",
          otherSub: "Agency or managed PHP host",
        },
      ],
      unitLabel: "Deployment",
    },
    slug: "mautic",
    sourceUrl: "https://mautic.org/",
    stamp: {
      specs: ["Transport plugins", "GPL\u20113.0, PHP + MySQL"],
      sub: "Self-hosted suite",
      value: "$0",
    },
    title: "Mailquilt vs Mautic: Docker email vs PHP marketing suite",
  },
  {
    category: "open-source",
    checkedDate: "2026-12-31",
    checkedLabel: `Mailcoach pricing ${CHECKED_INLINE}`,
    chooseMailquilt: [
      {
        lead: "You send more than 7,000 emails a month on managed Cloud (11,000 with your own provider).",
        text: "Mailcoach Cloud bills per extra email above 2,000 ($0.002 each, or $0.001 with your own provider). At 100,000 emails a month, Mailquilt Starter plus Amazon SES is $29 compared with about $206 on Mailcoach sending or $118 with your own provider plus SES.",
      },
      {
        lead: "You want a $0 AGPL\u20113.0 self-hosted core.",
        text: "Self-hosting Mailquilt costs $0 for software with unlimited workspaces on Docker and PostgreSQL, compared with Mailcoach’s commercial Laravel license ($249 single domain or $999 unlimited domains).",
      },
      {
        lead: "You don’t run a PHP or Laravel stack.",
        text: "Mailquilt runs as a standalone Docker container backed by PostgreSQL with a TypeScript SDK, REST API, and CLI, with no PHP runtime required.",
      },
      {
        lead: "You want automated deliverability brakes and agency proofing.",
        text: "Live DKIM/DMARC send gates, 5% sample-first sending, auto-pause at 2% bounces, Verified Human click filtering, 102 KB Gmail clip checks, and zero-seat client proofing ship built in.",
      },
    ],
    chooseOther: [
      {
        lead: "You send under 7,000 emails a month with managed sending.",
        text: "Mailcoach Cloud starts at $9.99 a month (2,000 emails included) and beats Mailquilt Starter plus SES ($19+) up to about 6,800 emails on managed sending, or about 11,000 emails with your own provider.",
      },
      {
        lead: "Your product is built on Laravel.",
        text: "Mailcoach Self-Hosted drops directly into a Laravel app as a Composer package with native mailable drivers and Horizon queue integration.",
      },
      {
        lead: "You want zero external provider setup on Cloud.",
        text: "Mailcoach Cloud lets you start sending immediately without opening an Amazon SES, Lettermint, or Postmark account first.",
      },
    ],
    description:
      "Mailquilt vs Mailcoach: flat monthly tiers vs per-email overages, $0 AGPL-3.0 Docker vs $249 Laravel self-hosted license, and deliverability brakes.",
    features: [
      {
        area: "Cloud pricing model",
        mailquilt: "Flat tiers ($19 to $249 a month) plus wholesale provider",
        other: "base (2,000 emails), then $0.002/email ($0.001 own provider)",
        otherBold: "$9.99/mo",
      },
      {
        area: "Self-hosted license",
        mailquilt: "AGPL\u20113.0 open-source ($0, unlimited workspaces)",
        other: "single domain or $999 unlimited (1 year of updates)",
        otherBold: "$249",
      },
      {
        area: "Runtime and stack",
        mailquilt: "Standalone Docker (Bun) and PostgreSQL",
        other: "PHP and Laravel package (Composer)",
      },
      {
        area: "Sending providers",
        mailquilt:
          "Native APIs for Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, plus SMTP",
        other:
          "Mailcoach managed sending, Amazon SES, Postmark, Mailgun, SendGrid, Resend, or SMTP",
      },
      {
        area: "Email editor",
        mailquilt:
          "Visual block editor, Markdown, MJML, HTML, Brand Kit and 102 KB Gmail clip meter",
        other: "Markdown, WYSIWYG, MJML and HTML editors",
      },
      {
        area: "Automations and transactional",
        mailquilt:
          "Visual multi-step journeys, A/B splits, exit goals, Transactional API, SDK and SMTP relay",
        other:
          "Visual multi-step automations, transactional API and native Laravel mailables",
      },
      {
        area: "Deliverability checks",
        mailquilt:
          "Live DKIM/DMARC gate, 5% sample-first, auto-pause at 2% bounces, bot-click filter",
        other: "Pre-send checklists, bounce handling and optional tracking",
      },
      {
        area: "Agency and multi-client workflows",
        mailquilt:
          "Isolated client workspaces, zero-seat client proofing, signed live reports and cross-workspace cloning",
        other: "Teams and lists (no built-in zero-seat client proofing links)",
      },
    ],
    heroLead:
      "Mailcoach by Spatie starts at $9.99/mo on EU Cloud and offers a commercial Laravel package. Past 11k sends/mo, Mailquilt’s flat tiers ($29 vs ≈ $206 at 100k) and $0 AGPL\u20113.0 Docker stack cost far less.",
    heroMuted:
      "Flat volume tiers and AGPL\u20113.0 Docker, or pay-per-email Cloud and Laravel.",
    heroTitle: "Mailquilt or Mailcoach?",
    indexKind: "EU Cloud, Laravel package",
    indexNote:
      "Strong at low volume or inside a Laravel app. Past 10,000 emails a month, Mailquilt’s flat tiers and $0 AGPL\u20113.0 core cost far less.",
    indexRate: "$29 vs ≈ $206 at 100k",
    letterboxLines: ["Flat tiers,", "no overages"],
    migration: {
      body: "Export your Mailcoach subscribers, tags and suppressions as CSV, connect the same Amazon SES or Postmark account in Mailquilt, and keep your verified sending domain.",
      primaryHref: "/docs/migrating/mailcoach",
      primaryLabel: "Mailcoach migration guide",
      title: "Moving from Mailcoach to Mailquilt?",
    },
    name: "Mailcoach",
    number: "07",
    ogTitle: "Mailquilt vs Mailcoach: flat tiers and AGPL-3.0",
    receipt: {
      currencyNote:
        "Mailquilt bills in USD plus Amazon SES à-la-carte ($0.10/1k, billed by AWS; SES Essentials is $0.16/1k). Mailcoach Cloud shows its USD rate ($9.99 base + $0.002/extra email, or $0.001 with your own provider).",
      defaultIndex: 1,
      intro:
        "Mailcoach Cloud starts at $9.99 a month (2,000 emails) and meters every extra email. Mailquilt charges a flat monthly tier while you pay Amazon SES wholesale.",
      kind: "volume",
      otherBaseFee: "$9.99",
      otherFooter: `Mailcoach Cloud USD pricing, ${CHECKED_INLINE}`,
      otherFreeTier: "14-day trial",
      otherFreeTierSub: "2,000 emails included in $9.99 base",
      otherHeading: "Mailcoach Cloud",
      otherProvider: "Managed or own provider",
      otherSubheading: "Pay-per-email estimate",
      points: [
        {
          altWins: true,
          label: "5,000",
          mailquiltEmails: 5000,
          note: "At 5,000 emails a month on Cloud, Mailcoach ($15.99 with managed sending, or about $13.49 with your own SES) beats Mailquilt Starter plus SES ($19.50).",
          otherDetail: "$9.99 + 3,000 × $0.002",
          otherLineLabel: "Email volume",
          otherPriceDisplay: "$15.99",
          otherSub: "≈ $13.49 with your own provider + SES",
        },
        {
          label: "100,000",
          mailquiltEmails: 100_000,
          note: "At 100,000 emails a month, Mailquilt Starter plus Amazon SES is $29 compared with about $206 on Mailcoach Cloud sending (or about $118 with your own provider plus SES).",
          otherDetail: "$9.99 + 98,000 × $0.002",
          otherLineLabel: "Email volume",
          otherPriceDisplay: "≈ $206",
          otherSub: "≈ $118 with your own provider + SES",
        },
        {
          label: "400,000",
          mailquiltEmails: 400_000,
          note: "At 400,000 emails a month, Mailquilt Pro plus Amazon SES is $89 compared with about $806 on Mailcoach Cloud sending (or about $448 with your own provider plus SES).",
          otherDetail: "$9.99 + 398,000 × $0.002",
          otherLineLabel: "Email volume",
          otherPriceDisplay: "≈ $806",
          otherSub: "≈ $448 with your own provider + SES",
        },
        {
          label: "1,000,000",
          mailquiltEmails: 1_000_000,
          note: "At 1,000,000 emails a month, Mailquilt Pro plus Amazon SES is $149 compared with about $2,006 on Mailcoach Cloud sending (or about $1,108 with your own provider plus SES).",
          otherDetail: "$9.99 + 998,000 × $0.002",
          otherLineLabel: "Email volume",
          otherPriceDisplay: "≈ $2,006",
          otherSub: "≈ $1,108 with your own provider + SES",
        },
      ],
      unitLabel: "Emails a month",
    },
    slug: "mailcoach",
    sourceUrl: "https://mailcoach.app/pricing",
    stamp: {
      specs: ["Own provider or managed", "Laravel self-hosted $249"],
      sub: "Base + per email",
      value: "$9.99+",
    },
    title: "Mailquilt vs Mailcoach: flat tiers, Docker and AGPL-3.0",
  },
  {
    category: "open-source",
    checkedDate: "2026-12-31",
    checkedLabel: `Keila pricing ${CHECKED_INLINE}`,
    chooseMailquilt: [
      {
        lead: "You need visual multi-step automations today.",
        text: "Mailquilt ships a visual automation builder with event waits, branching, A/B splits, exit goals and a dry-run simulator. Keila supports signup welcome emails and tracks multi-step automations on its roadmap.",
      },
      {
        lead: "You send more than 5,000 emails a month on Cloud.",
        text: "At 15,000 emails a month, Mailquilt Starter plus Amazon SES is $20.50 compared with €32 on Keila M. At 100,000 emails, Mailquilt is $29 compared with €128 on Keila XL, and at 250,000 emails Mailquilt Pro plus SES is $74 compared with €256 on Keila XXL.",
      },
      {
        lead: "You want automated deliverability brakes.",
        text: "Live DKIM/DMARC send gates, 5% sample-first sending, auto-pause at 2% bounces, Verified Human click filtering and a 102 KB Gmail clip meter run on every workspace.",
      },
      {
        lead: "You run multi-person teams or agency client accounts.",
        text: "Role-based access control, 2FA, isolated client workspaces, zero-seat client proofing and signed live reports ship out of the box.",
      },
    ],
    chooseOther: [
      {
        lead: "You send under 5,000 emails a month on managed EU Cloud.",
        text: "Keila XS (€8/month for 2,000 emails) and Keila S (€16/month for 5,000 emails) include sending with Keila and require no external AWS SES account.",
      },
      {
        lead: "You want a lightweight, privacy-first newsletter tool on Elixir.",
        text: "Keila runs cleanly on Elixir/Phoenix and PostgreSQL with one-click tracking disable and straightforward newsletter campaigns.",
      },
    ],
    description:
      "Mailquilt vs Keila: both AGPL-3.0 with EU Cloud and your own provider, compared on pricing at 50k to 250k emails, visual automations and team workflows.",
    features: [
      {
        area: "License",
        mailquilt: "AGPL\u20113.0 open-source core",
        other: "AGPL\u20113.0 open-source",
      },
      {
        area: "Runtime and database",
        mailquilt: "Docker (Bun) and PostgreSQL",
        other: "Docker (Elixir/Phoenix) and PostgreSQL",
      },
      {
        area: "EU Cloud pricing",
        mailquilt: "Flat tiers: $19 (100k), $49 (1M), $249 (10M) plus provider",
        other: "XS (2k) to €128 XL (100k) and €256 XXL (250k)",
        otherBold: "€8/mo",
      },
      {
        area: "Sending providers",
        mailquilt:
          "Native APIs for Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, plus SMTP",
        other:
          "Send with Keila, Amazon SES, AhaSend, Mailgun, Postmark, SendGrid, or SMTP",
      },
      {
        area: "Email editor",
        mailquilt:
          "Visual block editor, Markdown, MJML, HTML, Brand Kit and 102 KB Gmail clip meter",
        other: "Visual block editor, Markdown, raw MJML and plain text",
      },
      {
        area: "Automations",
        mailquilt:
          "Visual multi-step journeys with event waits, A/B splits, exit goals and simulator",
        other:
          "Signup welcome emails shipped; multi-step automations on public roadmap",
      },
      {
        area: "Transactional email",
        mailquilt:
          "Transactional API, batch endpoint, sandbox dry-run, SDK and SMTP relay",
        other: "Transactional API with Liquid templates",
      },
      {
        area: "Deliverability checks",
        mailquilt:
          "Live DKIM/DMARC gate, 5% sample-first, auto-pause at 2% bounces, bot-click filter",
        other:
          "Domain setup docs, bounce handling and one-click tracking disable",
      },
      {
        area: "Teams and client workflows",
        mailquilt:
          "Isolated client workspaces, RBAC, 2FA, zero-seat client proofing and signed live reports",
        other: "Unlimited projects; shared projects and 2FA on public roadmap",
      },
    ],
    heroLead:
      "Keila is an AGPL\u20113.0 newsletter tool on EU Cloud (€128 at 100k emails) with own-sender support. Mailquilt keeps that open-source EU core ($29 at 100k with SES) and adds visual automations, deliverability gates, and agency controls.",
    heroMuted:
      "Two AGPL\u20113.0 EU tools, split on automations and volume pricing.",
    heroTitle: "Mailquilt or Keila?",
    indexKind: "AGPL\u20113.0, EU Cloud",
    indexNote:
      "Great for small privacy-first newsletters under 5,000 emails on EU Cloud. Choose Mailquilt for visual automations, team controls and flat 100k+ pricing.",
    indexRate: "$29 vs €128 at 100k",
    letterboxLines: ["Keep AGPL,", "add agencies"],
    migration: {
      body: "Export your Keila contacts and JSON custom data as CSV, connect your existing Amazon SES or Postmark sender in Mailquilt, and preserve your verified sending domain.",
      primaryHref: "/docs/migrating/keila",
      primaryLabel: "Keila migration guide",
      title: "Moving a newsletter from Keila?",
    },
    name: "Keila",
    number: "08",
    ogTitle: "Mailquilt vs Keila: automations and flat tiers",
    receipt: {
      currencyNote:
        "Mailquilt bills in USD plus Amazon SES à-la-carte ($0.10/1k, billed by AWS; SES Essentials is $0.16/1k). Keila Cloud bills in EUR (tax included) with unlimited contacts and projects. Both are $0 self-hosted under AGPL\u20113.0.",
      defaultIndex: 2,
      intro:
        "Keila Cloud doubles roughly every tier from €8 (2k) to €256 (250k). Mailquilt stays on a flat monthly tier while you pay wholesale Amazon SES rates.",
      kind: "volume",
      otherBaseFee: "€8.00",
      otherFooter: `Keila Cloud monthly (incl. tax), ${CHECKED_INLINE}`,
      otherFreeTier: "None on Cloud",
      otherFreeTierSub: "Self-hosting is free under AGPL\u20113.0",
      otherHeading: "Keila Cloud",
      otherProvider: "Keila or own server",
      otherSubheading: "Monthly volume tier",
      points: [
        {
          altWins: true,
          label: "5,000",
          mailquiltEmails: 5000,
          note: "At 5,000 emails a month on EU Cloud, Keila S (€16, sending included) beats Mailquilt Starter plus SES ($19.50) and needs no external SES account.",
          otherDetail: "Keila S (5,000 emails/mo)",
          otherLineLabel: "Keila S",
          otherPriceDisplay: "€16",
          otherSub: "Includes sending, unlimited contacts",
        },
        {
          label: "50,000",
          mailquiltEmails: 50_000,
          note: "At 50,000 emails a month, Mailquilt Starter plus Amazon SES is $24 compared with €64 on Keila L.",
          otherDetail: "Keila L (50,000 emails/mo)",
          otherLineLabel: "Keila L",
          otherPriceDisplay: "€64",
          otherSub: "Unlimited contacts and projects",
        },
        {
          label: "100,000",
          mailquiltEmails: 100_000,
          note: "At 100,000 emails a month, Mailquilt Starter plus Amazon SES is $29 compared with €128 on Keila XL.",
          otherDetail: "Keila XL (100,000 emails/mo)",
          otherLineLabel: "Keila XL",
          otherPriceDisplay: "€128",
          otherSub: "Unlimited contacts and projects",
        },
        {
          label: "250,000",
          mailquiltEmails: 250_000,
          note: "At 250,000 emails a month, Mailquilt Pro plus Amazon SES is $74 compared with €256 on Keila XXL.",
          otherDetail: "Keila XXL (250,000 emails/mo)",
          otherLineLabel: "Keila XXL",
          otherPriceDisplay: "€256",
          otherSub: "Unlimited contacts and projects",
        },
      ],
      unitLabel: "Emails a month",
    },
    slug: "keila",
    sourceUrl: "https://www.keila.io/pricing",
    stamp: {
      specs: ["Send with Keila or own SMTP", "AGPL\u20113.0, Elixir"],
      sub: "EU Cloud tiers",
      value: "€8+",
    },
    title: "Mailquilt vs Keila: pricing, automations and teams",
  },
  {
    category: "marketing",
    checkedDate: "2026-12-30",
    checkedLabel: `Mailchimp pricing ${CHECKED_INLINE}`,
    chooseMailquilt: [
      {
        lead: "Per-contact tiers are squeezing your budget.",
        text: "At 100,000 subscribers sending weekly, Mailquilt Pro plus Amazon SES is $89 a month compared with around $800 on Mailchimp Standard.",
      },
      {
        lead: "You want marketing and transactional email on one bill.",
        text: "Mailquilt includes the Transactional API on every plan; Mailchimp sells Mandrill as a separate $20-per-block add-on.",
      },
      {
        lead: "You manage multiple brands or agency clients.",
        text: "Five isolated client workspaces cost $149 a month total instead of five separate per-contact subscriptions.",
      },
      {
        lead: "You want EU hosting and an open-source escape hatch.",
        text: "Your sending reputation stays on your own provider account, and you can self-host the AGPL\u20113.0 core anytime.",
      },
    ],
    chooseOther: [
      {
        lead: "You want managed sending with zero provider setup.",
        text: "Mailchimp runs its own IPs out of the box with no AWS SES or relay account to configure.",
      },
      {
        lead: "You rely on Mailchimp’s native app marketplace today.",
        text: "Hundreds of turnkey store, CRM, survey and social-ad integrations work out of the box.",
      },
      {
        lead: "You need built-in landing pages and social ads.",
        text: "Mailchimp bundles broader small-business channels beyond email (landing pages are on Mailquilt’s roadmap).",
      },
    ],
    description:
      "Mailquilt vs Mailchimp: flat volume vs per-contact tiers, Mandrill add-on costs, deliverability brakes and ZIP migration.",
    features: [
      {
        area: "Pricing model",
        mailquilt: "Flat email volume ($19 to $249), unlimited subscribers",
        other: "(Standard ~$135 at 10k, ~$450 at 50k, ~$800 at 100k)",
        otherBold: "Per-contact tiers",
      },
      {
        area: "Who sends the mail",
        mailquilt:
          "Your own provider: SES, Lettermint, Mailgun, Postmark, SendGrid or SMTP",
        other: "Managed Mailchimp infrastructure",
      },
      {
        area: "Transactional email",
        mailquilt: "Included natively on every plan",
        other:
          "Separate paid add-on (Mandrill, $20 per 25k block, requires Standard+)",
      },
      {
        area: "Feature gating",
        mailquilt: "Every feature on every plan",
        other: "Multi-step journeys and roles gated to higher tiers",
      },
      {
        area: "Unsubscribed contacts",
        mailquilt: "$0 forever",
        other: "Can count toward audience contact limits depending on status",
      },
      {
        area: "A/B testing & click accuracy",
        mailquilt:
          "Verified-Human-Click A/B tests with scanner clicks stripped per event",
        other:
          "A/B and multivariate tests gated by tier; account-wide bot filter toggle (not per-event canary A/B winner)",
      },
      {
        area: "Agency workspaces",
        mailquilt:
          "5 isolated workspaces for $149/mo ($15 extra), AWS SES tenants, zero-seat client proofing, and signed live reports",
        other: "Separate client-billed Mailchimp accounts",
      },
      {
        area: "Source and portability",
        mailquilt: "AGPL\u20113.0 open-source core, EU Cloud or self-hosted",
        other: "Proprietary SaaS",
      },
    ],
    heroLead:
      "Mailchimp bills by contact tier (≈ $450/mo at 50k contacts, ≈ $800/mo at 100k, plus Mandrill for transactional email). Mailquilt runs campaigns, automations, and transactional email on your own provider for $69/mo at 50k and $89/mo at 100k.",
    heroMuted: "Flat volume on your own provider, or per-contact tiers.",
    heroTitle: "Mailquilt or Mailchimp?",
    indexKind: "Per-contact SaaS",
    indexNote:
      "Your bill steps up every time your list grows, and transactional email costs extra. Mailquilt keeps subscribers free and runs both in one workspace.",
    indexRate: "Unlimited subscribers",
    letterboxLines: ["No contact", "tax"],
    migration: {
      body: "Pull contacts directly via Mailquilt’s live Mailchimp API importer or upload your export ZIP to map subscribed, unsubscribed, cleaned hard bounces, merge fields, and tags in one pass.",
      primaryHref: "/docs/migrating/mailchimp",
      primaryLabel: "Mailchimp migration guide",
      title: "Moving an audience from Mailchimp?",
    },
    name: "Mailchimp",
    number: "09",
    ogTitle: "Mailquilt vs Mailchimp: $89 vs $800 at 100k",
    receipt: {
      currencyNote:
        "Weekly newsletter estimate (4 sends a month). Mailquilt includes Amazon SES à-la-carte ($0.10/1k, billed by AWS; SES Essentials is $0.16/1k); Mailchimp shows Standard monthly pricing.",
      defaultIndex: 2,
      intro:
        "Mailchimp Standard scales with your audience size and caps at 100,000 contacts. Mailquilt charges by monthly emails sent, with subscribers included.",
      kind: "tiers",
      otherBaseFee: "Contact tier",
      otherFooter: `Mailchimp Standard, ${CHECKED_INLINE}`,
      otherFreeTier: "Limited free tier",
      otherFreeTierSub: "Mandrill transactional billed extra",
      otherHeading: "Mailchimp Standard",
      otherProvider: "Managed IPs",
      otherSubheading: "Monthly tier estimate",
      points: [
        {
          label: "10,000 subs",
          mailquiltEmails: 40_000,
          note: "At 10,000 subscribers sending weekly (40,000 emails), Mailquilt Starter plus Amazon SES is $23 a month compared with around $135 on Mailchimp Standard.",
          otherDetail: "10,000 contact tier (120k send cap)",
          otherLineLabel: "Standard plan",
          otherPriceDisplay: "≈ $135",
          otherSub: "10,000 contact tier",
        },
        {
          label: "50,000 subs",
          mailquiltEmails: 200_000,
          note: "At 50,000 subscribers sending weekly (200,000 emails), Mailquilt Pro plus Amazon SES is $69 a month compared with around $450 on Mailchimp Standard.",
          otherDetail: "50,000 contact tier (600k send cap)",
          otherLineLabel: "Standard plan",
          otherPriceDisplay: "≈ $450",
          otherSub: "50,000 contact tier",
        },
        {
          label: "100,000 subs",
          mailquiltEmails: 400_000,
          note: "At 100,000 subscribers sending weekly (400,000 emails), Mailquilt Pro plus Amazon SES is $89 a month compared with around $800 on Mailchimp Standard.",
          otherDetail: "100,000 contact tier (1.2M cap)",
          otherLineLabel: "Standard plan",
          otherPriceDisplay: "≈ $800",
          otherSub: "100,000 contact tier",
        },
      ],
      unitLabel: "Subscribers (weekly sends)",
    },
    slug: "mailchimp",
    sourceUrl: "https://mailchimp.com/pricing/marketing/",
    stamp: {
      specs: ["Managed IPs", "Mandrill sold extra"],
      sub: "Standard at 10k subs",
      value: "$135+",
    },
    title: "Mailquilt vs Mailchimp: flat pricing alternative & migration",
  },
  {
    category: "marketing",
    checkedDate: "2026-12-30",
    checkedLabel: `Klaviyo pricing ${CHECKED_INLINE}`,
    chooseMailquilt: [
      {
        lead: "You send newsletters, SaaS email or agency campaigns at scale.",
        text: "At 100,000 subscribers sending weekly, Mailquilt Pro plus Amazon SES is $89 a month instead of roughly $1,380 on Klaviyo.",
      },
      {
        lead: "You need marketing and transactional email in one stack.",
        text: "First-class Transactional API on a dedicated priority queue with 24-hour idempotency keys.",
      },
      {
        lead: "You want EU hosting, own-provider reputation or self-hosting.",
        text: "Keep your domain reputation on your own SES, Lettermint or Postmark account under AGPL\u20113.0.",
      },
    ],
    chooseOther: [
      {
        lead: "You run a Shopify or WooCommerce store that needs native catalog flows today.",
        text: "Klaviyo ships turnkey 1-click Shopify/WooCommerce sync, dynamic product blocks, unique coupon pools and revenue attribution today (on Mailquilt’s roadmap).",
      },
      {
        lead: "You need native SMS, MMS and mobile push in one canvas.",
        text: "Klaviyo coordinates email and SMS side by side; Mailquilt stays focused on email.",
      },
    ],
    description:
      "Mailquilt vs Klaviyo: flat email volume vs active-profile tiers, native Shopify and SMS depth today, and Mailquilt’s commerce roadmap.",
    features: [
      {
        area: "Pricing model",
        mailquilt: "Flat email volume ($19 to $249), unlimited contacts",
        other: "(~$150 at 10k, ~$720 at 50k, ~$1,380 at 100k)",
        otherBold: "Active-profile tiers",
      },
      {
        area: "Native Shopify / WooCommerce",
        mailquilt:
          "On the public roadmap (custom events and webhooks work today)",
        other: "1-click sync, product blocks, coupons, revenue attribution",
        otherBold: "Shipped and deep:",
      },
      {
        area: "SMS and mobile push",
        mailquilt:
          "Email-focused (bring-your-own SMS automation webhooks planned in v1.2)",
        other:
          "Native SMS, MMS, WhatsApp and mobile push (separate commitment)",
      },
      {
        area: "Overage & billing predictability",
        mailquilt:
          "80% & 100% alerts, 10% soft buffer, zero auto-billed tier jumps",
        other: "Active-profile tiers auto-upgrade as profiles cross brackets",
      },
      {
        area: "Transactional email",
        mailquilt: "Dedicated Transactional API and SMTP relay",
        other: "Marketing-first (transactional flows require approval)",
      },
      {
        area: "Click accuracy & A/B tests",
        mailquilt:
          "Verified-Human-Click A/B tests strip corporate link scanners per event",
        other: "Open/click tracking with Apple MPP indicators",
      },
      {
        area: "Hosting and license",
        mailquilt: "AGPL\u20113.0, EU Cloud or self-hosted",
        other: "Proprietary Cloud SaaS",
      },
    ],
    heroLead:
      "Klaviyo leads on native Shopify email and SMS, priced by active profile (≈ $720/mo at 50k, ≈ $1,380/mo at 100k). Without store attribution needs today, Mailquilt runs $69/mo at 50k and $89/mo at 100k on your own provider.",
    heroMuted: "Flat email volume, or deep Shopify and SMS today.",
    heroTitle: "Mailquilt or Klaviyo?",
    indexKind: "Ecommerce SaaS",
    indexNote:
      "Built for Shopify stores that need product catalogs and SMS today. Mailquilt is far cheaper for newsletters, SaaS and agencies while commerce is on our roadmap.",
    indexRate: "Volume vs active profiles",
    letterboxLines: ["Flat tiers,", "no profile tax"],
    migration: {
      body: "Export your Klaviyo profiles, suppressions and HTML templates and bring them over with Mailquilt’s dedicated Klaviyo importer.",
      primaryHref: "/docs/migrating/klaviyo",
      primaryLabel: "Klaviyo migration guide",
      title: "Moving lists off Klaviyo?",
    },
    name: "Klaviyo",
    number: "10",
    ogTitle: "Mailquilt vs Klaviyo: flat volume or commerce",
    receipt: {
      currencyNote:
        "Weekly sends (4 per month). Mailquilt includes Amazon SES à-la-carte ($0.10/1k, billed by AWS; SES Essentials is $0.16/1k); Klaviyo shows Email-only active-profile tiers (SMS billed separately).",
      defaultIndex: 2,
      intro:
        "Klaviyo bills by active marketable profiles (suppressed profiles don’t count). Mailquilt bills only by monthly email volume.",
      kind: "tiers",
      otherBaseFee: "Profile tier",
      otherFooter: `Klaviyo Email-only, ${CHECKED_INLINE}`,
      otherFreeTier: "Up to 250 profiles",
      otherFreeTierSub: "SMS/MMS billed separately",
      otherHeading: "Klaviyo Email",
      otherProvider: "Managed IPs",
      otherSubheading: "Active-profile tier estimate",
      points: [
        {
          label: "10,000 profiles",
          mailquiltEmails: 40_000,
          note: "At 10,000 active profiles sending weekly (40,000 emails), Mailquilt Starter plus SES is $23 a month compared with around $150 on Klaviyo Email.",
          otherDetail: "10,000 active profiles (~100k sends)",
          otherLineLabel: "Email plan",
          otherPriceDisplay: "≈ $150",
          otherSub: "10,000 active profiles",
        },
        {
          label: "50,000 profiles",
          mailquiltEmails: 200_000,
          note: "At 50,000 active profiles sending weekly (200,000 emails), Mailquilt Pro plus SES is $69 a month compared with around $720 on Klaviyo Email.",
          otherDetail: "50,000 active profiles (~500k sends)",
          otherLineLabel: "Email plan",
          otherPriceDisplay: "≈ $720",
          otherSub: "50,000 active profiles",
        },
        {
          label: "100,000 profiles",
          mailquiltEmails: 400_000,
          note: "At 100,000 active profiles sending weekly (400,000 emails), Mailquilt Pro plus SES is $89 a month compared with around $1,380 on Klaviyo Email.",
          otherDetail: "100,000 active profiles (~1M sends)",
          otherLineLabel: "Email plan",
          otherPriceDisplay: "≈ $1,380",
          otherSub: "100,000 active profiles",
        },
      ],
      unitLabel: "Active profiles (weekly sends)",
    },
    slug: "klaviyo",
    sourceUrl: "https://www.klaviyo.com/pricing",
    stamp: {
      specs: ["Managed IPs + SMS", "Native Shopify sync"],
      sub: "10k active profiles",
      value: "$150+",
    },
    title: "Mailquilt vs Klaviyo: flat volume vs profile tiers",
  },
  {
    category: "marketing",
    checkedDate: "2026-12-30",
    checkedLabel: `Kit prices ${CHECKED_INLINE}`,
    chooseMailquilt: [
      {
        lead: "Your list is past 10,000 subscribers and the bill keeps climbing.",
        text: "At 100,000 subscribers sending weekly, Mailquilt Pro plus Amazon SES is $89 a month instead of $679 on Kit Creator.",
      },
      {
        lead: "You also send receipts, sign-in codes or alerts.",
        text: "Run newsletters, visual automations and transactional email from one workspace with no feature walls.",
      },
      {
        lead: "You want your own sending provider and EU hosting.",
        text: "Send through Amazon SES, Lettermint, Postmark, Mailgun or SendGrid, or self-host the AGPL\u20113.0 core.",
      },
    ],
    chooseOther: [
      {
        lead: "You sell paid newsletters or digital products to your readers.",
        text: "Kit Commerce handles checkout and subscriptions natively (3.5% + $0.30 per sale); Mailquilt deliberately skips creator monetization.",
      },
      {
        lead: "You grow through Kit’s Creator Network recommendations.",
        text: "Cross-recommendations and the Sponsor Network are built into Kit.",
      },
      {
        lead: "Your list is under 10,000 and you don’t need visual automations.",
        text: "Kit’s Free Newsletter plan covers up to 10,000 subscribers with zero provider setup.",
      },
    ],
    description:
      "Mailquilt vs Kit: flat email volume vs Creator subscriber tiers ($139–$679), creator monetization, automations and transactional email.",
    features: [
      {
        area: "Pricing model",
        mailquilt: "By emails sent ($19 to $249). Unlimited subscribers.",
        other:
          "Free up to 10,000 (no automations); Creator $139 at 10k, $679 at 100k.",
        otherBold: "By subscribers.",
      },
      {
        area: "Who sends the mail",
        mailquilt:
          "Your own provider: SES, Lettermint, Postmark, Mailgun, SendGrid or SMTP",
        other: "Kit’s managed infrastructure",
      },
      {
        area: "Product email (receipts, codes)",
        mailquilt: "Transactional API, SDK and SMTP relay",
        other: "Not offered",
      },
      {
        area: "Automations",
        mailquilt:
          "Visual journeys with event waits, goals and A/B splits on every plan",
        other: "Visual automations and sequences on paid Creator and Pro plans",
      },
      {
        area: "Paid newsletters and recommendations",
        mailquilt: "Not planned",
        other: "Built in (Creator Network, Sponsor Network, Kit Commerce)",
      },
      {
        area: "Landing pages",
        mailquilt: "Hosted signup pages today; full landing pages on roadmap",
        other: "Full landing-page and lead-magnet builder today",
      },
      {
        area: "Hosting and data",
        mailquilt: "EU cloud, or self-host the AGPL\u20113.0 core",
        other: "Proprietary SaaS",
      },
    ],
    heroLead:
      "Kit serves creators selling newsletters on subscriber tiers ($379/mo at 50k, $679/mo at 100k, 10k free). Mailquilt skips the creator network so campaigns, journeys, and product email stay flat-priced ($69 at 50k, $89 at 100k with SES).",
    heroMuted:
      "Flat volume for growing lists, or a creator monetization network.",
    heroTitle: "Mailquilt or Kit?",
    indexKind: "Creator SaaS",
    indexNote:
      "Built for creators selling paid newsletters and growing through recommendations. Mailquilt skips the creator network so large lists stay flat-priced.",
    indexRate: "$89 vs $679 at 100k list",
    letterboxLines: ["Every reader", "included"],
    migration: {
      body: "Pull subscribers directly via Mailquilt’s live Kit API importer or upload a CSV export. It keeps active, canceled, bounced, and complained states plus tags intact.",
      primaryHref: "/docs/migrating/kit",
      primaryLabel: "Kit migration guide",
      title: "Moving a newsletter from Kit?",
    },
    name: "Kit",
    number: "11",
    ogTitle: "Mailquilt vs Kit: $89 vs $679 at 100k subs",
    receipt: {
      currencyNote:
        "Weekly newsletter (4 sends a month). Mailquilt includes Amazon SES à-la-carte ($0.10/1k, billed by AWS; SES Essentials is $0.16/1k); Kit shows monthly Creator plan tiers.",
      defaultIndex: 3,
      intro:
        "Kit is free up to 10,000 subscribers if you only send broadcasts without visual automations. Once you move to the paid Creator plan, the bill climbs with every bracket.",
      kind: "tiers",
      otherBaseFee: "Subscriber tier",
      otherFooter: `Kit Creator monthly, ${CHECKED_INLINE}`,
      otherFreeTier: "Up to 10,000 subs",
      otherFreeTierSub: "Free plan excludes automations",
      otherHeading: "Kit Creator",
      otherProvider: "Managed by Kit",
      otherSubheading: "Monthly tier estimate",
      points: [
        {
          altWins: true,
          label: "5,000 (Free)",
          mailquiltEmails: 20_000,
          note: "Below 10,000 subscribers, Kit’s Free Newsletter plan costs $0 with no provider setup if you don’t need visual automations or transactional email.",
          otherDetail: "Free Newsletter plan (no automations)",
          otherLineLabel: "Newsletter plan",
          otherPriceDisplay: "$0",
          otherSub: "Up to 10,000 subs, Kit branding",
        },
        {
          label: "10,000 subs",
          mailquiltEmails: 40_000,
          note: "At 10,000 subscribers with visual automations (40,000 emails a month), Mailquilt Starter plus SES is $23 compared with $139 on Kit Creator.",
          otherDetail: "10,000 subscriber Creator tier",
          otherLineLabel: "Creator plan",
          otherPriceDisplay: "$139",
          otherSub: "Monthly billing ($116/mo annual)",
        },
        {
          label: "25,000 subs",
          mailquiltEmails: 100_000,
          note: "At 25,000 subscribers sending weekly (100,000 emails), Mailquilt Starter plus SES is $29 compared with $199 on Kit Creator.",
          otherDetail: "25,000 subscriber Creator tier",
          otherLineLabel: "Creator plan",
          otherPriceDisplay: "$199",
          otherSub: "Monthly billing ($166/mo annual)",
        },
        {
          label: "100,000 subs",
          mailquiltEmails: 400_000,
          note: "At 100,000 subscribers sending weekly (400,000 emails), Mailquilt Pro plus SES is $89 a month compared with $679 on Kit Creator.",
          otherDetail: "100,000 subscriber Creator tier",
          otherLineLabel: "Creator plan",
          otherPriceDisplay: "$679",
          otherSub: "Monthly billing ($566/mo annual)",
        },
      ],
      unitLabel: "Subscribers (weekly sends)",
    },
    slug: "kit",
    sourceUrl: "https://kit.com/pricing",
    stamp: {
      specs: ["Managed sending", "Creator Network"],
      sub: "Creator at 10k subs",
      value: "$139+",
    },
    title: "Mailquilt vs Kit: flat pricing alternative for 10k+ lists",
  },
  {
    category: "marketing",
    checkedDate: "2026-12-30",
    checkedLabel: `Beehiiv pricing ${CHECKED_INLINE}`,
    chooseMailquilt: [
      {
        lead: "You already own your website and don’t want a subscriber tax.",
        text: "At 100,000 subscribers sending weekly, Mailquilt Pro plus SES is $89 a month instead of $469 on Beehiiv Lite or $699 on Pro.",
      },
      {
        lead: "You need event-driven automations and transactional email.",
        text: "Run product receipts, onboarding journeys and newsletters from one API and database.",
      },
      {
        lead: "You want full ownership of your domain reputation and data.",
        text: "Send through your own provider account, host in the EU or self-host the AGPL\u20113.0 core.",
      },
    ],
    chooseOther: [
      {
        lead: "You want a bundled media publication website, CMS, and ad network.",
        text: "Beehiiv bundles a hosted publication CMS, Ad Network sponsors, Boosts paid recommendations, referrals and 0%-fee paid subscriptions on Lite and Pro.",
      },
      {
        lead: "Your list is under 2,500 and you want a free hosted newsletter.",
        text: "Beehiiv’s Free plan covers up to 2,500 subscribers with unlimited sends and zero provider setup.",
      },
    ],
    description:
      "Mailquilt vs Beehiiv: flat email volume vs Lite/Pro subscriber tiers, hosted publication CMS and ad network vs own-provider email.",
    features: [
      {
        area: "Pricing model",
        mailquilt: "Flat email volume ($19 to $249), unlimited subscribers",
        other: "Lite $139 at 10k, $199 at 25k, $469 at 100k (monthly)",
        otherBold: "Free up to 2,500;",
      },
      {
        area: "Publication CMS and archive",
        mailquilt: "Built-in Public Web Archive and RSS (not a full blog CMS)",
        other: "Full hosted newsletter website CMS and themes",
      },
      {
        area: "Ads, Boosts and paid tiers",
        mailquilt: "Not planned",
        other:
          "Ad Network, Boosts, referral program and 0%-fee paid subscriptions (Lite+)",
      },
      {
        area: "Automations & A/B testing",
        mailquilt:
          "Event-driven visual journeys and Verified-Human-Click A/B tests on every plan",
        other:
          "Automations and custom domains excluded from Free plan; gated by tier",
      },
      {
        area: "Transactional email",
        mailquilt: "Built-in Transactional API, SDK and SMTP relay",
        other: "Not built for application transactional email",
      },
      {
        area: "Who sends the mail",
        mailquilt:
          "Your own provider: SES, Lettermint, Mailgun, Postmark, SendGrid or SMTP",
        other: "Managed Beehiiv infrastructure",
      },
      {
        area: "Hosting and license",
        mailquilt: "AGPL\u20113.0, EU Cloud or self-hosted",
        other: "Proprietary SaaS",
      },
    ],
    heroLead:
      "Beehiiv bundles a hosted publication website, Ad Network, and referrals on subscriber tiers ($299/mo Lite at 50k, $469/mo at 100k). If you already own your site, Mailquilt runs $69/mo at 50k and $89/mo at 100k on your own provider.",
    heroMuted: "Portable email engine, or a bundled publication CMS.",
    heroTitle: "Mailquilt or Beehiiv?",
    indexKind: "Newsletter platform",
    indexNote:
      "A hosted publication website with an ad network and referral engine. Choose Mailquilt if you already run your own site and want to own your sending.",
    indexRate: "Own your sending",
    letterboxLines: ["Own your", "audience"],
    migration: {
      body: "Export your Beehiiv CSV and bring over subscribers, tags and custom fields with Mailquilt’s dedicated Beehiiv importer.",
      primaryHref: "/docs/migrating/beehiiv",
      primaryLabel: "Beehiiv migration guide",
      title: "Moving a newsletter off Beehiiv?",
    },
    name: "Beehiiv",
    number: "12",
    ogTitle: "Mailquilt vs Beehiiv: portable email engine",
    receipt: {
      currencyNote:
        "Weekly issue (4 sends a month). Mailquilt includes Amazon SES à-la-carte ($0.10/1k, billed by AWS; SES Essentials is $0.16/1k); Beehiiv shows monthly Lite plan pricing (Pro is higher).",
      defaultIndex: 3,
      intro:
        "Beehiiv is free up to 2,500 subscribers. Past that, Lite and Pro plans scale with your active subscriber tier.",
      kind: "tiers",
      otherBaseFee: "Subscriber tier",
      otherFooter: `Beehiiv Lite monthly, ${CHECKED_INLINE}`,
      otherFreeTier: "Up to 2,500 subs",
      otherFreeTierSub: "No custom domain or automations",
      otherHeading: "Beehiiv Lite",
      otherProvider: "Managed sending",
      otherSubheading: "Monthly tier estimate",
      points: [
        {
          altWins: true,
          label: "2,500 (Free)",
          mailquiltEmails: 10_000,
          note: "Under 2,500 subscribers, Beehiiv’s Free plan costs $0 with a hosted publication website and zero provider setup.",
          otherDetail: "Free plan up to 2,500 subscribers",
          otherLineLabel: "Free plan",
          otherPriceDisplay: "$0",
          otherSub: "Unlimited sends, Beehiiv branding",
        },
        {
          label: "10,000 subs",
          mailquiltEmails: 40_000,
          note: "At 10,000 subscribers sending weekly (40,000 emails), Mailquilt Starter plus SES is $23 compared with $139 monthly on Beehiiv Lite.",
          otherDetail: "10,000 subscriber Lite tier",
          otherLineLabel: "Lite plan",
          otherPriceDisplay: "$139",
          otherSub: "Monthly ($119/mo billed yearly)",
        },
        {
          label: "25,000 subs",
          mailquiltEmails: 100_000,
          note: "At 25,000 subscribers sending weekly (100,000 emails), Mailquilt Starter plus SES is $29 compared with $199 monthly on Beehiiv Lite.",
          otherDetail: "25,000 subscriber Lite tier",
          otherLineLabel: "Lite plan",
          otherPriceDisplay: "$199",
          otherSub: "Monthly ($169/mo billed yearly)",
        },
        {
          label: "100,000 subs",
          mailquiltEmails: 400_000,
          note: "At 100,000 subscribers sending weekly (400,000 emails), Mailquilt Pro plus SES is $89 a month compared with $469 monthly on Beehiiv Lite ($699 on Pro).",
          otherDetail: "100,000 subscriber Lite ceiling",
          otherLineLabel: "Lite plan",
          otherPriceDisplay: "$469",
          otherSub: "Monthly ($399/mo billed yearly)",
        },
      ],
      unitLabel: "Subscribers (weekly sends)",
    },
    slug: "beehiiv",
    sourceUrl: "https://www.beehiiv.com/pricing",
    stamp: {
      specs: ["Managed sending", "Web CMS + Ad Network"],
      sub: "Lite at 10k subs",
      value: "$139+",
    },
    title: "Mailquilt vs Beehiiv: own-provider pricing vs newsletter CMS",
  },
  {
    category: "saas-dev",
    checkedDate: "2026-12-30",
    checkedLabel: `Resend pricing ${CHECKED_INLINE}`,
    chooseMailquilt: [
      {
        lead: "You send broadcasts to a growing list without wanting a second contact bill.",
        text: "Resend bills Marketing Broadcasts by stored contacts ($80 at 10k, $250 at 50k, $450 at 100k). Mailquilt includes unlimited subscribers on one volume tier.",
      },
      {
        lead: "You need visual automations, segments and deliverability brakes.",
        text: "Build multi-step event journeys, A/B splits and live SQL segments (up to 25 rules across 11 filter types) alongside your transactional API.",
      },
      {
        lead: "You want your own provider, EU hosting and open-source code.",
        text: "Connect Amazon SES, Lettermint, Postmark or SMTP directly, or self-host under AGPL\u20113.0.",
      },
    ],
    chooseOther: [
      {
        lead: "You want a turnkey managed transactional API with React Email ergonomics.",
        text: "Resend has a polished developer experience, multi-language SDKs and managed sending with no AWS setup.",
      },
      {
        lead: "You only send light transactional mail under 3,000 emails a month.",
        text: "Resend’s Free plan covers 3,000 transactional emails a month (capped at 100 a day) and 1,000 marketing contacts.",
      },
    ],
    description:
      "Mailquilt vs Resend: unified flat volume vs split transactional and per-contact Broadcasts pricing, visual automations and own-provider sending.",
    features: [
      {
        area: "Marketing / Broadcast pricing",
        mailquilt:
          "Included in flat volume tiers ($19 to $249), unlimited contacts",
        other: "($40 at 5k, $80 at 10k, $250 at 50k, $450 at 100k)",
        otherBold: "Billed per stored contact",
      },
      {
        area: "Transactional pricing",
        mailquilt:
          "Shares the same flat monthly volume tier plus your provider",
        other:
          "Separate plan: Free 3k/mo (100/day), Pro $20 (50k) or $35 (100k), Scale from $90",
      },
      {
        area: "Who sends the mail",
        mailquilt:
          "Your own provider: SES, Lettermint, Postmark, Mailgun, SendGrid or SMTP",
        other: "Managed by Resend",
      },
      {
        area: "Automations",
        mailquilt:
          "Visual journeys with event waits, A/B splits, exit goals and simulator",
        other: "API-triggered emails and broadcasts (no visual journey canvas)",
      },
      {
        area: "A/B testing & Stripe sync",
        mailquilt:
          "Verified-Human-Click A/B tests and native 1-click Stripe billing sync included",
        other:
          "Build split testing and billing webhook handlers in your own app",
      },
      {
        area: "Campaign studio & client proofing",
        mailquilt:
          "MJML visual editor, Email Preflight checks, zero-seat client proofing links, and signed live reports",
        other:
          "React Email and Broadcast editor (no zero-seat client proofing links or signed agency reports)",
      },
      {
        area: "Deliverability checks",
        mailquilt:
          "Live DKIM/DMARC send gate, 5% sample-first, 2% bounce auto-pause, bot-click filter",
        other: "Managed sending, domain verification and delivery webhooks",
      },
      {
        area: "Hosting and license",
        mailquilt: "AGPL\u20113.0, EU Cloud or self-hosted",
        other: "Proprietary SaaS",
      },
    ],
    heroLead:
      "Resend pairs React Email with separate transactional volume and Broadcast contact tiers ($250/mo at 50k, $450/mo at 100k). Mailquilt unites transactional API, SMTP relay, automations, and broadcasts on one bill ($69 at 50k, $89 at 100k with SES).",
    heroMuted:
      "One flat bill on your own provider, or split API and contact tiers.",
    heroTitle: "Mailquilt or Resend?",
    indexKind: "Developer SaaS",
    indexNote:
      "Clean developer API with managed sending, plus separate subscriber tiers for broadcasts. Mailquilt connects your own provider and adds visual journeys.",
    indexRate: "No broadcast contact tier",
    letterboxLines: ["One bill,", "both streams"],
    migration: {
      body: "Use Mailquilt’s TypeScript SDK, REST API or drop-in SMTP relay for transactional email while keeping campaigns and journeys in the same workspace.",
      primaryHref: "/docs/migrating/resend",
      primaryLabel: "Resend migration guide",
      title: "Evaluating Mailquilt alongside Resend?",
    },
    name: "Resend",
    number: "13",
    ogTitle: "Mailquilt vs Resend: one bill, no contact tax",
    receipt: {
      currencyNote:
        "Compares Resend’s Marketing/Broadcast contact tiers (weekly sends = 4/mo) against Mailquilt + Amazon SES à-la-carte ($0.10/1k, billed by AWS; SES Essentials is $0.16/1k). Resend’s transactional API is billed on a separate plan.",
      defaultIndex: 3,
      intro:
        "Resend prices Transactional email by volume ($20 for 50k, $35 for 100k), and prices Marketing Broadcasts separately by stored contacts. Mailquilt combines both under one tier.",
      kind: "tiers",
      otherBaseFee: "Contact tier",
      otherFooter: `Resend Marketing Broadcasts, ${CHECKED_INLINE}`,
      otherFreeTier: "1,000 contacts",
      otherFreeTierSub: "Transactional billed separately",
      otherHeading: "Resend Broadcasts",
      otherProvider: "Managed by Resend",
      otherSubheading: "Marketing contact tier",
      points: [
        {
          altWins: true,
          label: "1,000 (Free)",
          mailquiltEmails: 4000,
          note: "Up to 1,000 marketing contacts (plus 3,000 transactional emails/mo capped at 100/day), Resend’s Free plan costs $0 with no provider setup.",
          otherDetail: "Free up to 1,000 stored contacts",
          otherLineLabel: "Broadcasts Free",
          otherPriceDisplay: "$0",
          otherSub: "Unlimited sends to 1,000 contacts",
        },
        {
          label: "10,000 contacts",
          mailquiltEmails: 40_000,
          note: "At 10,000 contacts sending weekly (40,000 emails), Mailquilt Starter plus SES is $23 a month for both broadcasts and transactional email, compared with $80 for Resend Broadcasts alone.",
          otherDetail: "10,000 stored contacts (Broadcasts)",
          otherLineLabel: "Broadcasts Pro",
          otherPriceDisplay: "$80",
          otherSub: "Transactional plan billed separately",
        },
        {
          label: "50,000 contacts",
          mailquiltEmails: 200_000,
          note: "At 50,000 contacts sending weekly (200,000 emails), Mailquilt Pro plus SES is $69 total compared with $250 for Resend Broadcasts alone.",
          otherDetail: "50,000 stored contacts (Broadcasts)",
          otherLineLabel: "Broadcasts Pro",
          otherPriceDisplay: "$250",
          otherSub: "Transactional plan billed separately",
        },
        {
          label: "100,000 contacts",
          mailquiltEmails: 400_000,
          note: "At 100,000 contacts sending weekly (400,000 emails), Mailquilt Pro plus SES is $89 total compared with $450 for Resend Broadcasts alone.",
          otherDetail: "100,000 stored contacts (Broadcasts)",
          otherLineLabel: "Broadcasts Pro",
          otherPriceDisplay: "$450",
          otherSub: "Transactional plan billed separately",
        },
      ],
      unitLabel: "Broadcast contacts (weekly sends)",
    },
    slug: "resend",
    sourceUrl: "https://resend.com/pricing",
    stamp: {
      specs: ["Managed sending", "Tx billed separately"],
      sub: "10k broadcast contacts",
      value: "$80+",
    },
    title: "Mailquilt vs Resend: transactional, broadcasts and pricing",
  },
  {
    category: "saas-dev",
    checkedDate: "2026-12-30",
    checkedLabel: `Brevo pricing ${CHECKED_INLINE}`,
    chooseMailquilt: [
      {
        lead: "You send 100,000+ emails a month and want wholesale sending rates.",
        text: "At 100,000 emails a month, Mailquilt Starter plus SES is $29 instead of ~$139 on Brevo Standard, with zero branding on every plan.",
      },
      {
        lead: "You want full features without tier gates and open-source portability.",
        text: "Mailquilt never locks branding removal or multi-user seats behind higher tiers, and lets you self-host the AGPL\u20113.0 core.",
      },
      {
        lead: "You manage agency client workspaces.",
        text: "Five isolated client workspaces cost $149 a month total instead of enterprise sub-accounts.",
      },
    ],
    chooseOther: [
      {
        lead: "You want a bundled CRM, live chat, SMS and WhatsApp suite.",
        text: "Brevo combines sales CRM, multi-channel messaging and email under one EU login.",
      },
      {
        lead: "You send light volume under 20,000 emails a month with managed IPs.",
        text: "Brevo offers 300 free emails a day and a $9 Starter tier (5,000 emails) with zero provider setup.",
      },
    ],
    description:
      "Mailquilt vs Brevo: wholesale own-provider sending vs managed EU volume tiers, no branding fee, CRM scope and AGPL-3.0 ownership.",
    features: [
      {
        area: "Pricing model",
        mailquilt:
          "Flat volume ($19 for 100k, $49 for 1M) plus wholesale provider",
        other:
          "Free (300/day), Starter from $9 (5k) to ~$82 (100k), Standard ~$139 (100k)",
        otherBold: "Volume tiers:",
      },
      {
        area: "Who sends the mail",
        mailquilt:
          "Your own provider: SES, Lettermint, Mailgun, Postmark, SendGrid or SMTP",
        other: "Managed Brevo infrastructure",
      },
      {
        area: "Branding removal and seats",
        mailquilt: "No Mailquilt badge and unlimited teammates on every plan",
        other:
          "Branding removal and multi-user access start on Standard ($18+)",
      },
      {
        area: "Daily caps & client workspaces",
        mailquilt:
          "No artificial daily cap; 5 isolated agency workspaces ($149/mo) with AWS SES tenants and client proofing",
        other:
          "300 emails/day cap on Free; multi-account management requires Enterprise",
      },
      {
        area: "CRM, SMS and WhatsApp",
        mailquilt: "Email-focused (integrates via API and webhooks)",
        other: "Built-in CRM, SMS, WhatsApp and live chat",
      },
      {
        area: "Deliverability checks",
        mailquilt:
          "Live DKIM/DMARC send gate, 5% sample-first, 2% bounce auto-pause, Verified Human CTR",
        other: "Managed IP reputation and standard bounce handling",
      },
      {
        area: "Hosting and license",
        mailquilt: "AGPL\u20113.0, EU Cloud or self-hosted",
        other: "Proprietary EU SaaS",
      },
    ],
    heroLead:
      "Brevo prices by email volume bundled with CRM, SMS, and WhatsApp (≈ $139/mo Standard at 100k, $499/mo Pro from 150k). Mailquilt drops managed-sending markup on your own provider ($29/mo at 100k with SES) and ships AGPL\u20113.0 source.",
    heroMuted: "Wholesale sending and open source, or a bundled EU CRM.",
    heroTitle: "Mailquilt or Brevo?",
    indexKind: "EU volume SaaS",
    indexNote:
      "An EU email and CRM platform priced by email volume on managed IPs. Mailquilt removes sending markup on your own relay and gives you the source code.",
    indexRate: "Wholesale relay rates",
    letterboxLines: ["Zero sending", "markup"],
    migration: {
      body: "Export your Brevo contacts and blocklists and import them with Mailquilt’s dedicated Brevo CSV importer.",
      primaryHref: "/docs/migrating/brevo",
      primaryLabel: "Brevo migration guide",
      title: "Moving from Brevo to Mailquilt?",
    },
    name: "Brevo",
    number: "14",
    ogTitle: "Mailquilt vs Brevo: own provider, AGPL-3.0",
    receipt: {
      currencyNote:
        "Mailquilt includes Amazon SES à-la-carte ($0.10/1k, billed by AWS; SES Essentials is $0.16/1k). Brevo shows Standard monthly pricing (which removes Brevo branding and unlocks full automations) and Professional from 150k.",
      defaultIndex: 2,
      intro:
        "Both price by monthly emails rather than pure list size. Brevo bundles managed sending into rising volume tiers; Mailquilt stays flat while you pay your provider wholesale.",
      kind: "volume",
      otherBaseFee: "Volume tier",
      otherFooter: `Brevo Standard / Pro, ${CHECKED_INLINE}`,
      otherFreeTier: "300 emails / day",
      otherFreeTierSub: "Includes Brevo branding",
      otherHeading: "Brevo",
      otherProvider: "Managed IPs",
      otherSubheading: "Monthly volume tier",
      points: [
        {
          altWins: true,
          label: "5,000",
          mailquiltEmails: 5000,
          note: "At 5,000 emails a month on Cloud, Brevo Starter ($9) or Standard ($18) is slightly cheaper than Mailquilt Starter ($19.50 with SES) and needs no provider setup.",
          otherDetail: "5,000 emails/mo Standard (Starter $9)",
          otherLineLabel: "Standard plan",
          otherPriceDisplay: "$18",
          otherSub: "Starter is $9 with Brevo badge",
        },
        {
          label: "20,000",
          mailquiltEmails: 20_000,
          note: "At 20,000 emails a month, Mailquilt Starter plus SES is $21 compared with roughly $69 on Brevo Standard ($32 on Starter).",
          otherDetail: "20,000 emails/mo Standard tier",
          otherLineLabel: "Standard plan",
          otherPriceDisplay: "≈ $69",
          otherSub: "Starter is ≈ $32/mo",
        },
        {
          label: "100,000",
          mailquiltEmails: 100_000,
          note: "At 100,000 emails a month, Mailquilt Starter plus SES is $29 compared with roughly $139 on Brevo Standard ($82 on Starter).",
          otherDetail: "100,000 emails/mo Standard tier",
          otherLineLabel: "Standard plan",
          otherPriceDisplay: "≈ $139",
          otherSub: "Starter caps at 100k (≈ $82)",
        },
        {
          label: "150,000",
          mailquiltEmails: 150_000,
          note: "At 150,000 emails a month, Mailquilt Pro plus SES is $64 (up to 1M included) compared with Brevo Professional starting at $499 a month.",
          otherDetail: "Professional starts at 150k/mo",
          otherLineLabel: "Professional plan",
          otherPriceDisplay: "$499",
          otherSub: "Includes CRM, push & 10 seats",
        },
      ],
      unitLabel: "Emails a month",
    },
    slug: "brevo",
    sourceUrl: "https://www.brevo.com/pricing/",
    stamp: {
      specs: ["Managed EU IPs", "Bundled CRM + SMS"],
      sub: "Standard from 5k/mo",
      value: "$18+",
    },
    title: "Mailquilt vs Brevo: volume pricing, providers and CRM scope",
  },
  {
    category: "saas-dev",
    checkedDate: "2026-12-30",
    checkedLabel: `Loops pricing ${CHECKED_INLINE}`,
    chooseMailquilt: [
      {
        lead: "Your product has tens of thousands of users on a subscriber list.",
        text: "At 50,000 contacts sending weekly, Mailquilt Pro plus SES is $69 a month instead of $249 on Loops ($89 vs $399 at 100,000).",
      },
      {
        lead: "You want your own sending provider and EU hosting.",
        text: "Keep sending reputation on your own SES, Lettermint or Postmark account, hosted in the EU with a signed DPA.",
      },
      {
        lead: "You want open-source code and deep deliverability brakes.",
        text: "DKIM/DMARC gate, 5% sample-first, auto-pause at 2% bounces, Verified Human CTR and full Docker self-hosting.",
      },
    ],
    chooseOther: [
      {
        lead: "You want a minimal, managed SaaS email tool with zero AWS setup.",
        text: "Loops handles sending infrastructure, has a clean startup-focused editor, and gives paid tiers unlimited sends.",
      },
      {
        lead: "You’re an early-stage product under 1,000 contacts.",
        text: "Loops’ Free plan covers your 1,000 newest contacts and 4,000 sends per 30 days with full features.",
      },
    ],
    description:
      "Mailquilt vs Loops: flat volume tiers vs contact brackets ($49–$399), own-provider sending, EU hosting and open-source self-hosting.",
    features: [
      {
        area: "Pricing model",
        mailquilt: "Flat email volume ($19 to $249), unlimited contacts",
        other: "$49 (5k), $99 (10k), $199 (25k), $249 (50k), $399 (100k)",
        otherBold: "Subscribed contact tiers:",
      },
      {
        area: "Free tier",
        mailquilt: "14-day Cloud trial (10k emails) or $0 self-hosted",
        other:
          "Free for 1,000 newest contacts and 4,000 sends / 30 days (with footer)",
      },
      {
        area: "Who sends the mail",
        mailquilt:
          "Your own provider: SES, Lettermint, Postmark, Mailgun, SendGrid or SMTP",
        other: "Managed by Loops",
      },
      {
        area: "Marketing and transactional",
        mailquilt: "Both included in one workspace, plus SMTP relay and MCP",
        other: "Both included with unlimited sends on paid tiers",
      },
      {
        area: "Stripe sync & A/B testing",
        mailquilt:
          "Native 1-click Stripe billing sync, SaaS blueprints, and Verified-Human-Click A/B tests",
        other:
          "Native Stripe app for subscription events; basic loop splits without bot-filtered auto-winner",
      },
      {
        area: "Multi-brand & agency isolation",
        mailquilt:
          "Isolated workspaces ($15/mo extra), AWS SES tenants, and zero-seat client proofing",
        other: "Single-team startup workspace model",
      },
      {
        area: "Deliverability checks",
        mailquilt:
          "Live DKIM/DMARC gate, 5% sample-first, 2% bounce auto-pause, Verified Human CTR",
        other: "Managed deliverability and standard bounce handling",
      },
      {
        area: "Hosting and license",
        mailquilt: "AGPL\u20113.0, EU Cloud or self-hosted",
        other: "Proprietary SaaS",
      },
    ],
    heroLead:
      "Loops bundles SaaS campaigns, onboarding loops, and transactional email under contact tiers ($249/mo at 50k, $399/mo at 100k). Mailquilt covers those SaaS workflows on flat email volume ($69/mo at 50k, $89/mo at 100k with SES) and AGPL\u20113.0 code.",
    heroMuted:
      "Flat volume and your own provider, or contact-tiered SaaS email.",
    heroTitle: "Mailquilt or Loops?",
    indexKind: "SaaS email",
    indexNote:
      "Managed SaaS email for startups, priced by total contacts. Mailquilt connects your own provider, removes the subscriber tier and can be self-hosted.",
    indexRate: "Flat volume vs contacts",
    letterboxLines: ["Grow users,", "flat bill"],
    migration: {
      body: "Export your Loops audience CSV and bring over contacts, custom properties and event-driven journeys with Mailquilt’s Events API and visual automations.",
      primaryHref: "/docs/migrating/loops",
      primaryLabel: "Loops migration guide",
      title: "Evaluating Mailquilt for SaaS email?",
    },
    name: "Loops",
    number: "15",
    ogTitle: "Mailquilt vs Loops: flat volume, no contact tax",
    receipt: {
      currencyNote:
        "Weekly newsletter or lifecycle digest (4 sends a month). Mailquilt includes Amazon SES à-la-carte ($0.10/1k, billed by AWS; SES Essentials is $0.16/1k); Loops paid tiers include unlimited sends.",
      defaultIndex: 4,
      intro:
        "Loops counts active subscribed contacts and automatically adjusts your bracket as your user base grows. Mailquilt keeps subscribers free and bills by email volume.",
      kind: "tiers",
      otherBaseFee: "Contact tier",
      otherFooter: `Loops monthly tiers, ${CHECKED_INLINE}`,
      otherFreeTier: "1,000 contacts",
      otherFreeTierSub: "4,000 sends/30d, Loops footer",
      otherHeading: "Loops",
      otherProvider: "Managed sending",
      otherSubheading: "Subscribed contact tier",
      points: [
        {
          altWins: true,
          label: "1,000 (Free)",
          mailquiltEmails: 4000,
          note: "Up to 1,000 newest contacts and 4,000 sends per 30 days, Loops’ Free plan costs $0 with no provider setup.",
          otherDetail: "Up to 1,000 newest contacts",
          otherLineLabel: "Free plan",
          otherPriceDisplay: "$0",
          otherSub: "4,000 sends / 30 days, Loops footer",
        },
        {
          label: "5,000 contacts",
          mailquiltEmails: 20_000,
          note: "At 5,000 subscribed contacts sending weekly (20,000 emails), Mailquilt Starter plus SES is $21 a month compared with $49 on Loops.",
          otherDetail: "1,001 to 5,000 subscribed contacts",
          otherLineLabel: "Loops plan",
          otherPriceDisplay: "$49",
          otherSub: "Unlimited sends included",
        },
        {
          label: "10,000 contacts",
          mailquiltEmails: 40_000,
          note: "At 10,000 subscribed contacts sending weekly (40,000 emails), Mailquilt Starter plus SES is $23 a month compared with $99 on Loops.",
          otherDetail: "5,001 to 10,000 subscribed contacts",
          otherLineLabel: "Loops plan",
          otherPriceDisplay: "$99",
          otherSub: "Unlimited sends included",
        },
        {
          label: "50,000 contacts",
          mailquiltEmails: 200_000,
          note: "At 50,000 subscribed contacts sending weekly (200,000 emails), Mailquilt Pro plus SES is $69 a month compared with $249 on Loops.",
          otherDetail: "25,001 to 50,000 subscribed contacts",
          otherLineLabel: "Loops plan",
          otherPriceDisplay: "$249",
          otherSub: "Unlimited sends included",
        },
        {
          label: "100,000 contacts",
          mailquiltEmails: 400_000,
          note: "At 100,000 subscribed contacts sending weekly (400,000 emails), Mailquilt Pro plus SES is $89 a month compared with $399 on Loops.",
          otherDetail: "50,001 to 100,000 subscribed contacts",
          otherLineLabel: "Loops plan",
          otherPriceDisplay: "$399",
          otherSub: "Unlimited sends included",
        },
      ],
      unitLabel: "Subscribed contacts (weekly sends)",
    },
    slug: "loops",
    sourceUrl: "https://loops.so/pricing",
    stamp: {
      specs: ["Managed sending", "Unlimited sends"],
      sub: "From 5k contacts",
      value: "$49+",
    },
    title: "Mailquilt vs Loops: flat-price SaaS email alternative",
  },
  {
    category: "saas-dev",
    checkedDate: "2026-12-30",
    checkedLabel: `MailerLite pricing ${CHECKED_INLINE}`,
    chooseMailquilt: [
      {
        lead: "Your list is past 5,000 subscribers and rising every quarter.",
        text: "At 25,000 subscribers sending weekly, Mailquilt Starter plus SES is $29 a month instead of $179 on MailerLite Comfort ($319 at 50,000).",
      },
      {
        lead: "You want marketing and transactional email in one tool.",
        text: "Mailquilt includes a Transactional API and SMTP relay natively; MailerLite splits transactional mail into a separate product (MailerSend).",
      },
      {
        lead: "You manage agency clients or want self-hosted ownership.",
        text: "Five isolated client workspaces for $149 a month, plus AGPL\u20113.0 open-source code.",
      },
    ],
    chooseOther: [
      {
        lead: "You need built-in websites, landing pages and digital product sales today.",
        text: "MailerLite Comfort and Power bundle a website builder, landing pages and digital products out of the box (landing pages are on Mailquilt’s roadmap).",
      },
      {
        lead: "You have a small list under 2,500 and want managed sending.",
        text: "MailerLite starts at $12 a month (500 subscribers) with zero provider setup.",
      },
    ],
    description:
      "Mailquilt vs MailerLite: flat volume vs Comfort/Power subscriber tiers, built-in transactional API vs MailerSend, and agency workspaces.",
    features: [
      {
        area: "Pricing model",
        mailquilt: "Flat email volume ($19 to $249), unlimited subscribers",
        other: "Comfort $89 (10k), $179 (25k), $319 (50k); Power higher",
        otherBold: "Active-subscriber tiers:",
      },
      {
        area: "Free tier",
        mailquilt: "14-day Cloud trial (10k emails) or $0 self-hosted",
        other: "Free up to 250 subscribers and 2,500 emails a month",
      },
      {
        area: "Transactional & suppression sync",
        mailquilt:
          "Built-in Transactional API, SDK, and SMTP relay sharing one suppression ledger",
        other:
          "Separate product and invoice (MailerSend); suppressions live in two places",
      },
      {
        area: "A/B testing & client workspaces",
        mailquilt:
          "Verified-Human-Click A/B tests plus 5 isolated agency workspaces ($149/mo) with client proofing",
        other:
          "A/B on Free, multivariate from Comfort; separate client accounts",
      },
      {
        area: "Websites and landing pages",
        mailquilt: "Hosted signup pages today; landing pages on roadmap",
        other: "Full website, landing-page and digital-product builder today",
      },
      {
        area: "Who sends the mail",
        mailquilt:
          "Your own provider: SES, Lettermint, Mailgun, Postmark, SendGrid or SMTP",
        other: "Managed MailerLite infrastructure",
      },
      {
        area: "Hosting and license",
        mailquilt: "AGPL\u20113.0, EU Cloud or self-hosted",
        other: "Proprietary SaaS (EU data centers; US entity outside EEA)",
      },
    ],
    heroLead:
      "MailerLite bundles newsletters, websites, and landing pages on subscriber tiers ($179/mo at 25k, $319/mo at 50k; transactional splits into MailerSend). Mailquilt unites campaigns, automations, and transactional email on one bill ($29 at 25k, $69 at 50k with SES).",
    heroMuted:
      "Flat volume and built-in API, or subscriber-tiered SMB newsletters.",
    heroTitle: "Mailquilt or MailerLite?",
    indexKind: "SMB newsletters",
    indexNote:
      "Straightforward newsletter software for small teams on subscriber tiers. Mailquilt adds separate client workspaces and a transactional API at flat volume rates.",
    indexRate: "Agencies + API included",
    letterboxLines: ["Campaigns", "and API"],
    migration: {
      body: "Export your MailerLite active and unsubscribed lists as CSV and import them into Mailquilt while preserving subscriber fields and consent history.",
      primaryHref: "/docs/migrating/mailerlite",
      primaryLabel: "MailerLite migration guide",
      title: "Switching from MailerLite?",
    },
    name: "MailerLite",
    number: "16",
    ogTitle: "Mailquilt vs MailerLite: campaigns + API in one",
    receipt: {
      currencyNote:
        "Weekly newsletter (4 sends a month). Mailquilt includes Amazon SES à-la-carte ($0.10/1k, billed by AWS; SES Essentials is $0.16/1k); MailerLite shows monthly Comfort plan pricing (Power is higher).",
      defaultIndex: 3,
      intro:
        "MailerLite Comfort caps monthly sends at 10× your subscriber tier and climbs at every bracket. Mailquilt includes unlimited subscribers and transactional email on one plan.",
      kind: "tiers",
      otherBaseFee: "Subscriber tier",
      otherFooter: `MailerLite Comfort monthly, ${CHECKED_INLINE}`,
      otherFreeTier: "Up to 250 subs",
      otherFreeTierSub: "2,500 emails/mo, MailerLite badge",
      otherHeading: "MailerLite Comfort",
      otherProvider: "Managed sending",
      otherSubheading: "Monthly subscriber tier",
      points: [
        {
          label: "5,000 subs",
          mailquiltEmails: 20_000,
          note: "At 5,000 subscribers sending weekly (20,000 emails), Mailquilt Starter plus SES is $21 a month compared with $49 on MailerLite Comfort ($69 on Power).",
          otherDetail: "5,000 subscribers (50k send cap)",
          otherLineLabel: "Comfort plan",
          otherPriceDisplay: "$49",
          otherSub: "Power plan is $69/mo",
        },
        {
          label: "10,000 subs",
          mailquiltEmails: 40_000,
          note: "At 10,000 subscribers sending weekly (40,000 emails), Mailquilt Starter plus SES is $23 a month compared with $89 on MailerLite Comfort ($129 on Power).",
          otherDetail: "10,000 subscribers (100k send cap)",
          otherLineLabel: "Comfort plan",
          otherPriceDisplay: "$89",
          otherSub: "Power plan is $129/mo",
        },
        {
          label: "25,000 subs",
          mailquiltEmails: 100_000,
          note: "At 25,000 subscribers sending weekly (100,000 emails), Mailquilt Starter plus SES is $29 a month compared with $179 on MailerLite Comfort ($239 on Power).",
          otherDetail: "25,000 subscribers (250k send cap)",
          otherLineLabel: "Comfort plan",
          otherPriceDisplay: "$179",
          otherSub: "Power plan is $239/mo",
        },
        {
          label: "50,000 subs",
          mailquiltEmails: 200_000,
          note: "At 50,000 subscribers sending weekly (200,000 emails), Mailquilt Pro plus SES is $69 a month compared with $319 on MailerLite Comfort ($389 on Power).",
          otherDetail: "50,000 subscribers (500k send cap)",
          otherLineLabel: "Comfort plan",
          otherPriceDisplay: "$319",
          otherSub: "Power plan is $389/mo",
        },
      ],
      unitLabel: "Subscribers (weekly sends)",
    },
    slug: "mailerlite",
    sourceUrl: "https://www.mailerlite.com/pricing",
    stamp: {
      specs: ["Managed sending", "MailerSend separate"],
      sub: "Comfort from 5k subs",
      value: "$49+",
    },
    title: "Mailquilt vs MailerLite: pricing, API and workspaces",
  },
];

const COMPARE_BY_SLUG = new Map<string, CompareTool>(
  COMPARE_TOOLS.map((tool) => [tool.slug, tool])
);

/** Look up a comparison record by URL slug, throwing if unknown. */
export const getCompareTool = (slug: string) => {
  const tool = COMPARE_BY_SLUG.get(slug);

  if (!tool) {
    throw new Error(`Unknown comparison slug: ${slug}`);
  }

  return tool;
};
