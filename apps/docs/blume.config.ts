import { defineConfig } from "blume";
import { openapi } from "blume/reference";

import { GITHUB_REPO_URL, SITE_URL } from "./src/facts.ts";

export default defineConfig({
  agents: {
    llmsTxt: {
      details:
        "Mailquilt is a flat-price email marketing platform that sends through your own Amazon SES, Cloudflare Email (beta), or SMTP Provider Connection. Hosted Cloud plans are Pro ($39/month for 1 Organization up to 1M emails/month), Scale ($149/month up to 10M emails/month, +$150/month per additional 10M emails/month), and Agency ($99/month for 5 isolated Organizations + $15/month per additional Organization), free at $0 during invite-only hosted beta with no per-Contact fees and no markup on sending volume. See [Pricing](https://mailquilt.com/pricing.md) for full plan details and data retention policies, [Agencies](https://mailquilt.com/agencies.md) for multi-Organization isolation, and [Roadmap](https://mailquilt.com/roadmap.md) for shipped vs. planned capabilities. The AGPL-3.0 core can also be self-hosted on Docker and PostgreSQL.",
      enabled: true,
    },
  },
  basePath: "/docs",
  deployment: {
    site: SITE_URL,
  },
  description:
    "Flat-price email marketing on your own Provider. Write Campaigns, verify Sending Domains, and send through Amazon SES, Cloudflare Email (beta), or SMTP.",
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
    ],
  },
  reference: [
    openapi({
      codeSamples: ["curl", "js", "python"],
      overlays: ["./overlays/openapi.yaml"],
      playground: false,
      route: "/reference",
      spec: "./openapi.json",
    }),
  ],
  seo: {
    og: {
      description:
        "Flat-price email marketing on your own Amazon SES, Cloudflare Email (beta), or SMTP Provider. Zero per-Contact tiers.",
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
