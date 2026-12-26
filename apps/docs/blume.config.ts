import { defineConfig } from "blume";
import { openapi } from "blume/reference";

import { GITHUB_REPO_URL, SITE_URL } from "./src/facts.ts";

export default defineConfig({
  agents: {
    llmsTxt: {
      details:
        "Mailquilt is an open-source, flat-price email marketing platform that sends through your own Amazon SES, Mailgun, Postmark, SendGrid, or SMTP Provider Connection. v0.9.0 ships with Visual/MJML/HTML Templates (256 KiB HTML / 512 KiB source caps, 102 KiB Gmail clip meter, preheaders, Apple Intelligence lint), built-in local disk image storage (plus optional S3/R2 with `sync-local-to-s3`), starter Template and Automation blueprint browsers, 5-provider System Mailer parity, Sending Domain DNS checks, custom Tracking Domains with on-demand TLS, 50 recipient locales (including 4 RTL locales) and customizable legal footers, Signup Form v2 with self-hosted ALTCHA and immutable `consent_artifacts`, Tags, dynamic Segments (including Campaign-activity and Contact date predicates), switcher importers (Mailchimp, Klaviyo, Beehiiv, Brevo, Kit, Substack, Sendy, listmonk), built-in and BYO address verification (ZeroBounce, MillionVerifier, Bouncer), Sample-first and `2.0%`/`0.08%` Auto-pause guardrails, per-ISP deliverability reports, `List-Id` headers, fast-ack provider webhook queues, SES health polling and bounce-loop preflight, per-event NHI bot-click filtering with Verified Human CTR, Events API, Incoming Webhooks, Transactional Messages API, Automations v2 (`event.*` merge tags, `wait_for_event`, Exit Goals, list and A/B split steps), horizontal scaling (`api`/`worker` runtime modes, optional Redis, PgBouncer), async large-campaign preparation, Cloud Billing, DPA, and Subprocessors. Hosted Cloud plans are Starter ($19/month for 1 Organization up to 100k emails/month), Pro ($49/month for 2 Organizations up to 1M emails/month, +$25/month per +1M burst pack), Agency ($149/month for 5 isolated Organizations and a 5M shared email pool, +$15/month per additional Organization), and Scale ($249/month for 3 Organizations up to 10M emails/month, +$150/month per additional 10M emails/month) with a 14-day trial and no per-Contact fees or markup on sending volume. See [Pricing](https://mailquilt.com/pricing.md) for full plan details and Cloud vs. Self-Hosted comparison, [Agencies](https://mailquilt.com/agencies.md) for multi-Organization isolation, [Roadmap](https://mailquilt.com/roadmap.md) for shipped v0.9.0 vs. planned capabilities, [OpenAPI 3.1 Spec](https://mailquilt.com/specs/openapi.json) for the machine-readable HTTP API schema, [Migration Guides](https://mailquilt.com/docs/migrating) for Mailchimp, Klaviyo, Beehiiv, Brevo, Dittofeed, AWS Pinpoint, Kit, Substack, Sendy, and listmonk, and [Comparisons](https://mailquilt.com/docs/compare) for side-by-side platform tradeoffs. The AGPL-3.0 core can be self-hosted free on Docker and PostgreSQL.",
      enabled: true,
    },
  },
  basePath: "/docs",
  deployment: {
    site: SITE_URL,
  },
  description:
    "Flat-price email marketing on your own Provider. Write Campaigns, verify Sending Domains, and send through Amazon SES, Mailgun, Postmark, SendGrid, or SMTP.",
  footer: {
    copyright: "© Mailquilt",
    links: [
      { href: "/", label: "Product" },
      { href: "/pricing", label: "Pricing" },
      { href: "/agencies", label: "Agencies" },
      { href: "/roadmap", label: "Roadmap" },
      { href: "/docs", label: "Docs" },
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
      { label: "Pricing", path: "/pricing" },
      { label: "Agencies", path: "/agencies" },
      { label: "Roadmap", path: "/roadmap" },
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
        "Flat-price email marketing on your own Amazon SES, Mailgun, Postmark, SendGrid, or SMTP Provider. Zero per-Contact tiers.",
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
        "/": "Email marketing at your Provider’s price",
        "/agencies": "Every customer Organization. Simple flat agency pricing.",
        "/pricing": "Simple flat tiers. Your Provider’s wholesale rate.",
        "/roadmap": "Public roadmap — Mailquilt",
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
