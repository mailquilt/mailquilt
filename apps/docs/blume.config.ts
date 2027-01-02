import { defineConfig } from "blume";
import { openapi } from "blume/reference";

import { COMPARE_TOOLS } from "./src/compare/data.ts";
import { GITHUB_REPO_URL, SITE_URL } from "./src/facts.ts";

const COMPARE_OG_TITLES = Object.fromEntries(
  COMPARE_TOOLS.map((tool) => [`/compare/${tool.slug}`, tool.ogTitle])
);

export default defineConfig({
  agents: {
    llmsTxt: {
      details: [
        "Mailquilt is an open-source, flat-price email platform for SaaS teams, newsletters, and agencies that puts campaigns, visual automations, and transactional email in one workspace. Run it on EU-hosted Mailquilt Cloud or self-host the AGPL-3.0 core on Docker and PostgreSQL 18, sending through your own Amazon SES, Lettermint (EU), Mailgun, Postmark, SendGrid, or SMTP Provider Connection with zero per-subscriber fees.",
        "Shipped through v0.14.0:\n- v0.14.0 (Retention, Custom Public Domains & i18n): Preference Center Snooze, opt-in Public Topics and frequency controls, unified UTM-safe Automation Link Triggers with in-editor picker, Automated Sunset Policies backed by verified-human engagement and daily per-Org fan-out workers, custom Public Pages Domains with Caddy on-demand TLS allowlisting and strict host-header tenant isolation, and 6-locale dashboard UI internationalization (en/de/fr/es/it/pt).\n- v0.13.0 (Global Privacy & Statutory Compliance): Quebec Law 25 and French CNIL per-Contact default-off tracking, CASL implied-consent expiry with automatic exclusion and cookieless `/reconfirm`, India DPDPA Rules 2025 readiness with 365-day default logs and Consent Manager withdrawal webhook, GDPR keyed-hash Suppressions with automatic `ENCRYPTION_KEYS` boot re-sealing, durable downstream SES/Mailgun/Postmark/SendGrid suppression sync, Organization-required 2FA, and hCaptcha alongside self-hosted ALTCHA and Turnstile.\n- v0.12.0 (Agency Multi-Org Suite): AWS SES Tenant Isolation, Unified Multi-Org Health Dashboard and per-Org monthly send quotas, Zero-Seat Canvas Client Proofing and timestamped sign-off links invalidated on edit, Shareable Signed Live Campaign Report Links, Cross-Org Blueprint/Template/Segment/Automation Cloning with Locked Brand Regions, Multilingual Template and Campaign Variants across 50 locales with RTL isolation, and self-serve Org ownership transfer.\n- v0.11.0 (Campaign Studio & Stripe Sync): Writing-first Campaign Studio (`<mailquilt-editor>` simple writing sheet, full studio, Markdown, MJML, and raw HTML with automatic draft autosave, living Brand Kit guardrails, synced visual blocks, optional bring-your-own-key AI writing with inline diffs, and `Cmd/Ctrl+K` Command Palette), Campaign A/B testing with Verified-Human-Click auto-winner, and native 1-click Stripe billing sync with SaaS lifecycle blueprints.",
        "Core authoring, deliverability, and developer stack: Visual/Markdown/MJML/HTML Templates (Draft/Published versioning, safe bounded Liquid loops/conditionals, 256 KiB HTML / 512 KiB source caps, 102 KiB Gmail clip meter, preheaders, Apple Intelligence lint, automatic image compression/resizing), local disk image storage (plus optional S3/R2 with `sync-local-to-s3`), 6-provider System Mailer parity, live DKIM/DMARC send gates with Domain Connect 1-click DNS setup, custom Tracking Domains with on-demand TLS, 50 recipient locales (including 4 RTL locales) and customizable legal footers, Signup Form v2 with self-hosted ALTCHA and immutable `consent_artifacts`, Tags, dynamic SQL Segments v2, switcher CSV/live-API/HTML importers (Mailchimp, Klaviyo, Beehiiv, Brevo, Kit, Substack, Sendy, listmonk), built-in and bring-your-own address verification (ZeroBounce, MillionVerifier, Bouncer), progressive warm-up ramps, Preflight Checker, Auto UTM tagging, Sample-first and `2.0%`/`0.08%` Auto-pause guardrails, per-ISP deliverability reports, `List-Id` headers, fast-ack provider webhook queues, SES health polling and bounce-loop preflight, per-event NHI bot-click filtering with Verified Human CTR, Growth and Transactional Analytics, Public Web Archive with RSS 2.0, Events API (`/identify` and `/track`), Contact Activity Timeline, Incoming and signed Outbound Webhooks with retry UI, Transactional Messages API (attachments/CID, CC/BCC, custom headers, batch, scheduling, replay, sandbox, 0-day body redaction) plus opt-in SMTP submission relay, Automations v2 (`event.*` merge tags, `wait_for_event`, Exit Goals, list and A/B split steps, Markdown send steps), remote OAuth 2.1 CIMD MCP server (`/mcp`) with human approval gates, standalone `mailquilt` CLI, MIT-licensed `@mailquilt/sdk` and Agent Skills, official 1-click PaaS templates (Coolify, Dokploy, Openship, Cloudron, Railway, PikaPods), horizontal scaling (`api`/`worker` runtime modes, optional Redis/Valkey, PgBouncer), async large-campaign preparation, Cloud Billing, DPA, and Subprocessors.",
        "Hosted Cloud plans: Starter ($19/month for 1 Organization up to 100k emails/month), Pro ($49/month for 2 Organizations up to 1M emails/month, +$25/month per +1M burst pack), Agency ($149/month for 5 isolated Organizations and a 5M shared email pool, +$15/month per additional Organization), and Scale ($249/month for 3 Organizations up to 10M emails/month, +$150/month per additional 10M emails/month) with a 14-day trial and no per-Contact fees or markup on sending volume. The AGPL-3.0 core can be self-hosted free on Docker and PostgreSQL 18.",
        "Product pages: [Campaigns](https://mailquilt.com/campaigns), [Automations](https://mailquilt.com/automations), [Transactional API](https://mailquilt.com/transactional), [Deliverability](https://mailquilt.com/deliverability), [AI Agents & MCP](https://mailquilt.com/ai-agents), [Providers](https://mailquilt.com/providers), [Integrations](https://mailquilt.com/integrations), and [Self-Host](https://mailquilt.com/self-host).",
        "Free ungated tools: [Free Tools](https://mailquilt.com/tools), [Gmail 102 KB Clip Checker](https://mailquilt.com/tools/gmail-clip-checker), [Email Cost Calculator](https://mailquilt.com/tools/email-cost-calculator), and [DNS Deliverability Checker](https://mailquilt.com/tools/dns-deliverability-check).",
        "Company and trust pages: [About](https://mailquilt.com/about), [Security](https://mailquilt.com/security), [Changelog](https://mailquilt.com/changelog), and [Vishal Lohar](https://mailquilt.com/authors/vishal-lohar).",
        "Reference pages: [Pricing](https://mailquilt.com/pricing.md) for full plan details and Cloud vs. Self-Hosted comparison, [Agencies](https://mailquilt.com/agencies.md) for multi-Organization isolation, [Roadmap](https://mailquilt.com/roadmap.md) for shipped v0.14.0 vs. planned capabilities, [OpenAPI 3.1 Spec](https://mailquilt.com/specs/openapi.json) for the machine-readable HTTP API schema (311 operations), [Migration Guides](https://mailquilt.com/docs/migrating) for Mailchimp, Klaviyo, Beehiiv, Brevo, Dittofeed, AWS Pinpoint, Kit, Substack, Sendy, listmonk, Resend, Loops, MailerLite, Mailcoach, Keila, Plunk, Mautic, Notifuse, and useSend, and [Comparisons](https://mailquilt.com/compare) for side-by-side platform tradeoffs.",
      ].join("\n\n"),
      enabled: true,
    },
  },
  basePath: "/docs",
  deployment: {
    site: SITE_URL,
  },
  description:
    "Flat-price campaigns, visual automations, and transactional email in one workspace on Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, or SMTP.",
  footer: {
    copyright: "© Mailquilt",
    links: [
      { href: "/about", label: "About" },
      { href: "/security", label: "Security" },
      { href: "/changelog", label: "Changelog" },
      { href: "/pricing", label: "Pricing" },
      { href: "/compare", label: "Compare" },
      { href: "/providers", label: "Providers" },
      { href: "/roadmap", label: "Roadmap" },
      { href: "/docs/legal", label: "Legal" },
      { href: "/docs/legal/dpa", label: "DPA" },
      { href: "/docs/legal/subprocessors", label: "Subprocessors" },
    ],
    socials: {
      github: GITHUB_REPO_URL,
    },
  },
  github: {
    dir: "apps/docs",
    owner: "mailquilt",
    repo: "mailquilt",
  },
  logo: {
    href: "/",
    image: {
      alt: "Mailquilt",
      dark: "/mailquilt-logo-dark.svg",
      light: "/mailquilt-logo.svg",
    },
    text: "",
  },
  navigation: {
    tabs: [
      { label: "Deliverability", path: "/deliverability" },
      { label: "Agencies", path: "/agencies" },
      { label: "Pricing", path: "/pricing" },
      { label: "Compare", path: "/compare" },
      { label: "Blog", path: "/blog" },
      { label: "Docs", path: "/docs" },
      { label: "API", path: "/docs/reference" },
    ],
  },
  reference: [
    openapi({
      codeSamples: ["curl", "js", "python"],
      playground: false,
      route: "/reference",
      sources: [
        {
          overlays: ["./overlays/openapi.yaml"],
          seoDescriptionSuffix: false,
          spec: "./openapi.json",
        },
      ],
    }),
  ],
  seo: {
    og: {
      description:
        "Flat-price campaigns, automations, and transactional email on your own provider. Unlimited subscribers, zero markup.",
      enabled: true,
      fonts: [
        {
          name: "Funnel Display",
          src: "./public/fonts/funnel-display-latin-wght-normal.woff2",
          style: "normal",
        },
        {
          name: "Funnel Sans",
          src: "./public/fonts/funnel-sans-latin-wght-normal.woff2",
          style: "normal",
        },
      ],
      logo: "/mailquilt-logo.svg",
      palette: {
        accent: "#D4380F",
        background: "#F6F5F1",
        border: "#D8D6CE",
        foreground: "#111113",
        muted: "#4F4F58",
      },
      site: "mailquilt.com",
      titles: {
        "/": "Every subscriber included. Every email in one place.",
        "/about": "Independent email software, built and run in the open.",
        "/agencies": "Every client in a separate workspace. One login.",
        "/ai-agents": "Let agents draft and diagnose. Never let them hit send.",
        "/authors/vishal-lohar": "Vishal Lohar: Founder of Mailquilt.",
        "/automations":
          "Visual email automations that stop when readers convert.",
        "/blog": "Letters from the build: Mailquilt Blog",
        "/blog/deliverability":
          "Deliverability engineering: DNS gates, pauses & bot filters.",
        "/blog/engineering":
          "Systems engineering: Bun 1.5, Postgres 18 & CI budgets.",
        "/blog/guides": "Email pricing ledgers and technical buying guides.",
        "/blog/product-updates":
          "Mailquilt product updates and milestone release notes.",
        "/campaigns": "Draft fast. Catch clip and DNS issues before send.",
        "/changelog": "Mailquilt changelog: every release shipped.",
        "/compare": "Compare Mailquilt: same emails, different bills.",
        "/deliverability":
          "Authenticated before send. Auto-paused at 2% bounces.",
        "/integrations": "Trigger email directly from Stripe, Tally and Clerk.",
        "/pricing": "Priced by emails sent. Never by subscribers.",
        "/providers": "Your sending account. Wholesale, zero markup.",
        "/roadmap": "Public roadmap: shipped and still to come.",
        "/security": "Security architecture and tenant isolation.",
        "/self-host": "Two containers. No license key, no send cap.",
        "/tools": "Free email deliverability, clip and cost tools.",
        "/tools/dns-deliverability-check":
          "Inspect live SPF, DMARC, DKIM, MX and BIMI records.",
        "/tools/email-cost-calculator":
          "Compare flat email costs against contact tiers.",
        "/tools/gmail-clip-checker":
          "Weigh email HTML against Gmail's 102 KB clip limit.",
        "/transactional": "Receipts and sign-in codes through your own relay.",
        ...COMPARE_OG_TITLES,
      },
    },
    organization: {
      logo: "/mailquilt-logo.svg",
      name: "Mailquilt",
      sameAs: [GITHUB_REPO_URL],
      url: SITE_URL,
    },
    robots: true,
    sitemap: true,
    structuredData: true,
  },
  theme: {
    accent: {
      dark: "#FF7B54",
      light: "#B82E0A",
    },
    action: "#111113",
    background: {
      dark: "#111113",
      light: "#FFFFFF",
    },
    fonts: {
      body: {
        fallback: "sans",
        name: "Instrument Sans Variable",
        variants: [
          {
            src: "./public/fonts/instrument-sans-latin-wght-normal.woff2",
            style: "normal",
            weight: "400..700",
          },
        ],
      },
      display: {
        fallback: "sans",
        name: "Space Grotesk Variable",
        variants: [
          {
            src: "./public/fonts/space-grotesk-latin-wght-normal.woff2",
            style: "normal",
            weight: "300..700",
          },
        ],
      },
    },
    mode: "system",
    radius: "md",
    toggle: true,
  },
  title: "Mailquilt",
});
