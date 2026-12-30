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
      details:
        "Mailquilt is an open-source, flat-price email marketing platform that sends through your own Amazon SES, Lettermint (EU), Mailgun, Postmark, SendGrid, or SMTP Provider Connection. v0.10.0 ships with Visual/Markdown/MJML/HTML Templates (Draft/Published versioning, safe bounded Liquid loops/conditionals, Brand Kit, Saved Reusable Blocks, 256 KiB HTML / 512 KiB source caps, 102 KiB Gmail clip meter, preheaders, Apple Intelligence lint, automatic image compression/resizing), built-in local disk image storage (plus optional S3/R2 with `sync-local-to-s3`), starter Template and Automation blueprint browsers, 6-provider System Mailer parity, Sending Domain DNS checks with Domain Connect 1-click DNS setup, custom Tracking Domains with on-demand TLS, 50 recipient locales (including 4 RTL locales) and customizable legal footers, Signup Form v2 with self-hosted ALTCHA and immutable `consent_artifacts`, Tags, dynamic Segments v2, switcher CSV/live-API/HTML importers (Mailchimp, Klaviyo, Beehiiv, Brevo, Kit, Substack, Sendy, listmonk), built-in and BYO address verification (ZeroBounce, MillionVerifier, Bouncer), progressive warm-up ramps, Preflight Checker, Auto UTM tagging, Sample-first and `2.0%`/`0.08%` Auto-pause guardrails, per-ISP deliverability reports, `List-Id` headers, fast-ack provider webhook queues, SES health polling and bounce-loop preflight, per-event NHI bot-click filtering with Verified Human CTR, Growth and Transactional Analytics, Public Web Archive with RSS 2.0, Events API with `/identify` and `/track` aliases, Contact Activity Timeline, Incoming and signed Outbound Webhooks with delivery/failed-job retry UI, Transactional Messages API (attachments/CID, CC/BCC, custom headers, batch, scheduling, replay, sandbox, 0-day body redaction) plus opt-in SMTP submission relay, Automations v2 (`event.*` merge tags, `wait_for_event`, Exit Goals, list and A/B split steps, Markdown send steps), remote OAuth 2.1 CIMD MCP server (`/mcp`) with human approval gates, standalone `mailquilt` CLI, MIT-licensed `@mailquilt/sdk` and Agent Skills, official 1-click PaaS templates (Coolify, Dokploy, Cloudron, Railway, PikaPods), horizontal scaling (`api`/`worker` runtime modes, optional Redis, PgBouncer), async large-campaign preparation, Cloud Billing, DPA, and Subprocessors. Hosted Cloud plans are Starter ($19/month for 1 Organization up to 100k emails/month), Pro ($49/month for 2 Organizations up to 1M emails/month, +$25/month per +1M burst pack), Agency ($149/month for 5 isolated Organizations and a 5M shared email pool, +$15/month per additional Organization), and Scale ($249/month for 3 Organizations up to 10M emails/month, +$150/month per additional 10M emails/month) with a 14-day trial and no per-Contact fees or markup on sending volume. Product pages: [Campaigns](https://mailquilt.com/campaigns), [Automations](https://mailquilt.com/automations), [Transactional API](https://mailquilt.com/transactional), [Deliverability](https://mailquilt.com/deliverability), [AI Agents & MCP](https://mailquilt.com/ai-agents), [Providers](https://mailquilt.com/providers), [Integrations](https://mailquilt.com/integrations), and [Self-Host](https://mailquilt.com/self-host). Reference pages: [Pricing](https://mailquilt.com/pricing.md) for full plan details and Cloud vs. Self-Hosted comparison, [Agencies](https://mailquilt.com/agencies.md) for multi-Organization isolation, [Roadmap](https://mailquilt.com/roadmap.md) for shipped v0.10.0 vs. planned capabilities, [OpenAPI 3.1 Spec](https://mailquilt.com/specs/openapi.json) for the machine-readable HTTP API schema, [Migration Guides](https://mailquilt.com/docs/migrating) for Mailchimp, Klaviyo, Beehiiv, Brevo, Dittofeed, AWS Pinpoint, Kit, Substack, Sendy, and listmonk, and [Comparisons](https://mailquilt.com/compare) for side-by-side platform tradeoffs. The AGPL-3.0 core can be self-hosted free on Docker and PostgreSQL.",
      enabled: true,
    },
  },
  basePath: "/docs",
  deployment: {
    site: SITE_URL,
  },
  description:
    "Flat-price email marketing on your own Provider. Write Campaigns, verify Sending Domains, and send through Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, or SMTP.",
  footer: {
    copyright: "© Mailquilt",
    links: [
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
        "Flat-price email marketing on your own Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, or SMTP Provider. Zero per-Contact tiers.",
      enabled: true,
      fonts: [
        {
          name: "Space Grotesk Variable",
          src: "./public/fonts/space-grotesk-latin-wght-normal.woff2",
          style: "normal",
        },
        {
          name: "Instrument Sans Variable",
          src: "./public/fonts/instrument-sans-latin-wght-normal.woff2",
          style: "normal",
        },
      ],
      logo: "/mailquilt-mark-dark.svg",
      palette: {
        accent: "#D4380F",
        background: "#111113",
        border: "#2A2A32",
        foreground: "#F0F6FC",
        muted: "#B4B7C0",
      },
      site: "mailquilt.com",
      titles: {
        "/": "Every subscriber included. Every email in one place.",
        "/agencies": "Every client in a separate workspace. One login.",
        "/ai-agents": "Let agents draft and diagnose. Never let them hit send.",
        "/automations": "Journeys that stop when the reader converts.",
        "/blog": "Letters from the build: Mailquilt Blog",
        "/campaigns": "Write once. Check every detail before it leaves.",
        "/compare": "Compare Mailquilt: same emails, different bills.",
        "/deliverability":
          "Checked at the counter. Held at the first sign of trouble.",
        "/integrations":
          "Direct from Stripe, Tally and Clerk. No glue service in between.",
        "/pricing": "Priced by emails sent. Never by subscribers.",
        "/providers": "Your sending account. Wholesale rates, zero markup.",
        "/roadmap": "Mailquilt roadmap: what has shipped and what is next",
        "/self-host": "Two containers. No license key, no send cap.",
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
