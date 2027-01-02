import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import nodePath from "node:path";

import { Predicate } from "effect";
import { describe, expect, it } from "vitest";

import blumeConfig from "../blume.config.ts";
import { COMPARE_TOOLS } from "./compare/data.ts";
import {
  PRICING,
  ROADMAP_ALBUM_PAGES,
  ROADMAP_PHASES,
  SITE_URL,
} from "./facts.ts";

const DOCS_ROOT = nodePath.resolve(import.meta.dirname, "..");
const REPO_ROOT = nodePath.resolve(DOCS_ROOT, "../..");
const PUBLIC_DIR = nodePath.resolve(DOCS_ROOT, "public");
const DIST_DIR = nodePath.resolve(DOCS_ROOT, "dist");
const DOCS_CONTENT_DIR = nodePath.resolve(DOCS_ROOT, "docs");
const PAGES_DIR = nodePath.resolve(DOCS_ROOT, "pages");

const PUBLIC_LLMS_TXT_PATH = nodePath.resolve(PUBLIC_DIR, "llms.txt");
const DIST_LLMS_TXT_PATH = nodePath.resolve(DIST_DIR, "llms.txt");
const DIST_LLMS_FULL_TXT_PATH = nodePath.resolve(DIST_DIR, "llms-full.txt");
const PRICING_MD_PATH = nodePath.resolve(PUBLIC_DIR, "pricing.md");
const ROADMAP_MD_PATH = nodePath.resolve(PUBLIC_DIR, "roadmap.md");
const ROOT_ROADMAP_PATH = nodePath.resolve(REPO_ROOT, "ROADMAP.md");
const WRANGLER_CONFIG_PATH = nodePath.resolve(REPO_ROOT, "wrangler.json");

const MARKDOWN_LINK_RE = /\[[^\]]+\]\((?<href>[^)\s]+)\)/gu;
const HTML_HREF_RE = /\bhref=(?:"(?<dq>[^"]+)"|'(?<sq>[^']+)')/gu;

const BROKEN_DOCS_TOP_LEVEL_LINK_RE =
  /\/docs\/(?:pricing|roadmap|agencies|compare|campaigns|automations|transactional|ai-agents|self-host|blog)(?:[^A-Za-z0-9_-]|$)/gu;

const BLUME_GENERATED_PATHS = new Set([
  "/agent-readability.json",
  "/docs/reference",
  "/llms-full.txt",
  "/sitemap.xml",
]);

const NON_DOCS_TOP_LEVEL_PREFIXES = [
  "/about",
  "/agencies",
  "/ai-agents",
  "/authors",
  "/automations",
  "/blog",
  "/campaigns",
  "/changelog",
  "/compare",
  "/llms",
  "/llms-full.txt",
  "/llms.txt",
  "/pricing",
  "/roadmap",
  "/security",
  "/self-host",
  "/specs",
  "/tools",
  "/transactional",
] as const;

const listMdxSlugs = (subDir: string) =>
  readdirSync(nodePath.resolve(DOCS_CONTENT_DIR, subDir))
    .filter((name) => name.endsWith(".mdx"))
    .map((name) => name.slice(0, -".mdx".length))
    .toSorted();

const collectMdxFiles = (dir: string) => {
  const results: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = nodePath.resolve(dir, entry.name);

    if (entry.isDirectory()) {
      results.push(...collectMdxFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".mdx")) {
      results.push(fullPath);
    }
  }

  return results.toSorted();
};

const extractMarkdownLinks = (markdown: string) => {
  const links: string[] = [];

  for (const match of markdown.matchAll(MARKDOWN_LINK_RE)) {
    const href = match.groups?.href;

    if (href !== undefined) {
      links.push(href);
    }
  }

  return links;
};

const extractHtmlHrefs = (content: string) => {
  const links: string[] = [];

  for (const match of content.matchAll(HTML_HREF_RE)) {
    const href = match.groups?.dq ?? match.groups?.sq;

    if (href !== undefined) {
      links.push(href);
    }
  }

  return links;
};

const isNonDocsTopLevelHref = (href: string) =>
  NON_DOCS_TOP_LEVEL_PREFIXES.some(
    (prefix) =>
      href === prefix ||
      href.startsWith(`${prefix}/`) ||
      href.startsWith(`${prefix}#`) ||
      href.startsWith(`${prefix}?`)
  );

const inspectGeneratedLlmsFullTxtIfPresent = () => {
  const brokenLinks: string[] = [];

  if (!existsSync(DIST_LLMS_FULL_TXT_PATH)) {
    return brokenLinks;
  }

  const lines = readFileSync(DIST_LLMS_FULL_TXT_PATH, "utf-8").split("\n");

  for (const [index, line] of lines.entries()) {
    for (const match of line.matchAll(BROKEN_DOCS_TOP_LEVEL_LINK_RE)) {
      brokenLinks.push(`llms-full.txt:${index + 1} -> ${match[0].trim()}`);
    }
  }

  return brokenLinks;
};

const isResolvableSitePath = (pathname: string) => {
  if (
    BLUME_GENERATED_PATHS.has(pathname) ||
    pathname.startsWith("/docs/reference/")
  ) {
    return true;
  }

  if (existsSync(nodePath.resolve(PUBLIC_DIR, pathname.slice(1)))) {
    return true;
  }

  const astroSlug = pathname === "/" ? "index" : pathname.slice(1);

  if (
    existsSync(nodePath.resolve(PAGES_DIR, `${astroSlug}.astro`)) ||
    existsSync(nodePath.resolve(PAGES_DIR, astroSlug, "index.astro"))
  ) {
    return true;
  }

  if (pathname === "/docs") {
    return existsSync(nodePath.resolve(DOCS_CONTENT_DIR, "index.mdx"));
  }

  if (pathname.startsWith("/docs/")) {
    const docRel = pathname.slice("/docs/".length);

    return (
      existsSync(nodePath.resolve(DOCS_CONTENT_DIR, `${docRel}.mdx`)) ||
      existsSync(nodePath.resolve(DOCS_CONTENT_DIR, docRel, "index.mdx"))
    );
  }

  return false;
};

const isBuiltDistPath = (pathname: string) => {
  const rel = pathname.replace(/^\/+/u, "");

  if (rel === "") {
    return existsSync(nodePath.resolve(DIST_DIR, "index.html"));
  }

  return (
    existsSync(nodePath.resolve(DIST_DIR, rel)) ||
    existsSync(nodePath.resolve(DIST_DIR, rel, "index.html")) ||
    existsSync(nodePath.resolve(DIST_DIR, `${rel}.html`))
  );
};

const inspectGeneratedLlmsTxtIfPresent = (
  siteOrigin: string,
  requiredGeneratedPaths: readonly string[]
) => {
  if (!existsSync(DIST_LLMS_TXT_PATH)) {
    const brokenGeneratedPaths: string[] = [];
    const missingGeneratedPaths: string[] = [];

    return {
      brokenGeneratedPaths,
      hasSummaryQuote: true,
      heading: "# Mailquilt",
      missingGeneratedPaths,
    };
  }

  const generatedLlmsTxt = readFileSync(DIST_LLMS_TXT_PATH, "utf-8");
  const lines = generatedLlmsTxt.split("\n");
  const generatedPaths = new Set<string>();
  const brokenGeneratedPaths: string[] = [];

  for (const href of extractMarkdownLinks(generatedLlmsTxt)) {
    const parsed = new URL(href);

    if (parsed.origin !== siteOrigin) {
      continue;
    }

    generatedPaths.add(parsed.pathname);

    if (!isBuiltDistPath(parsed.pathname)) {
      brokenGeneratedPaths.push(parsed.pathname);
    }
  }

  const missingGeneratedPaths = requiredGeneratedPaths.filter(
    (requiredPath) => !generatedPaths.has(requiredPath)
  );

  return {
    brokenGeneratedPaths,
    hasSummaryQuote: lines.some((line) => line.startsWith("> ")),
    heading: lines[0] ?? "",
    missingGeneratedPaths,
  };
};

const includesIgnoreCase = (haystack: string, needle: string) =>
  haystack.toLowerCase().includes(needle.toLowerCase());

const parseLevel2Sections = (markdown: string) => {
  const sections = new Map<string, string>();
  let currentHeading: string | null = null;
  let buffer: string[] = [];

  for (const line of markdown.split("\n")) {
    if (line.startsWith("## ")) {
      if (currentHeading !== null) {
        sections.set(currentHeading, buffer.join("\n"));
      }

      currentHeading = line.slice(3).trim();
      buffer = [];
    } else if (currentHeading !== null) {
      buffer.push(line);
    }
  }

  if (currentHeading !== null) {
    sections.set(currentHeading, buffer.join("\n"));
  }

  return sections;
};

const findSectionByPrefix = (
  sections: ReadonlyMap<string, string>,
  prefix: string
) => {
  for (const [heading, body] of sections) {
    if (heading.startsWith(prefix)) {
      return body;
    }
  }

  return "";
};

const HTML_TITLE_RE = /<title>(?<title>[^<]+)<\/title>/u;

const JSON_LD_SCRIPT_RE =
  /<script[^>]*type="application\/ld\+json"[^>]*>(?<json>[^<]+)<\/script>/gu;

const VISIBLE_TIME_TAG_RE = /<time\s+datetime="\d{4}-\d{2}-\d{2}"/u;

const MAX_MARKETING_HTML_BYTES = 250 * 1024;
const MAX_ANY_DIST_HTML_BYTES = 500 * 1024;

const collectHtmlFiles = (dir: string) => {
  const results: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = nodePath.resolve(dir, entry.name);

    if (entry.isDirectory()) {
      results.push(...collectHtmlFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".html")) {
      results.push(fullPath);
    }
  }

  return results.toSorted();
};

const auditBuiltRobotsTxt = () => {
  const issues: string[] = [];
  const robotsPath = nodePath.resolve(DIST_DIR, "robots.txt");

  if (!existsSync(robotsPath)) {
    issues.push("dist/robots.txt missing");

    return issues;
  }

  const robots = readFileSync(robotsPath, "utf-8");

  if (!robots.includes("Allow: /")) {
    issues.push("robots.txt missing Allow: /");
  }

  if (robots.includes("Disallow: /")) {
    issues.push("robots.txt unexpectedly contains Disallow: /");
  }

  if (!robots.includes(`Sitemap: ${SITE_URL}/sitemap.xml`)) {
    issues.push("robots.txt missing canonical Sitemap directive");
  }

  return issues;
};

const auditBuiltCompareSchema = (relPath: string, html: string) => {
  const issues: string[] = [];

  for (const match of html.matchAll(JSON_LD_SCRIPT_RE)) {
    const rawJson = match.groups?.json;

    if (!rawJson) {
      continue;
    }

    const parsed: unknown = JSON.parse(rawJson);

    if (!Predicate.isObject(parsed) || !Array.isArray(parsed["@graph"])) {
      continue;
    }

    for (const node of parsed["@graph"]) {
      if (
        Predicate.isObject(node) &&
        node["@type"] === "SoftwareApplication" &&
        !("offers" in node)
      ) {
        issues.push(`${relPath}: SoftwareApplication missing offers`);
      }
    }
  }

  return issues;
};

const auditBuiltTitle = (relPath: string, html: string) => {
  const rawTitle = HTML_TITLE_RE.exec(html)?.groups?.title;

  if (!rawTitle) {
    return [];
  }

  const decodedTitle = rawTitle.replaceAll("&amp;", "&");
  const issues: string[] = [];

  if (decodedTitle.length > 60) {
    issues.push(
      `${relPath}: title too long (${decodedTitle.length}): ${decodedTitle}`
    );
  }

  if (decodedTitle.includes("|")) {
    issues.push(`${relPath}: title uses pipe separator`);
  }

  return issues;
};

const auditBuiltBlogDates = (blogSlugs: readonly string[]) => {
  const issues: string[] = [];

  for (const slug of blogSlugs) {
    const htmlPath = nodePath.resolve(DIST_DIR, "blog", slug, "index.html");

    if (
      existsSync(htmlPath) &&
      !VISIBLE_TIME_TAG_RE.test(readFileSync(htmlPath, "utf-8"))
    ) {
      issues.push(`blog/${slug}: missing visible <time datetime="...">`);
    }
  }

  return issues;
};

const auditBuiltHtmlSeo = (blogSlugs: readonly string[]) => {
  const dateIssues: string[] = [];
  const robotsIssues: string[] = [];
  const titleIssues: string[] = [];
  const schemaIssues: string[] = [];
  const sizeIssues: string[] = [];

  if (!existsSync(DIST_DIR)) {
    return {
      dateIssues,
      robotsIssues,
      schemaIssues,
      sizeIssues,
      titleIssues,
    };
  }

  for (const filePath of collectHtmlFiles(DIST_DIR)) {
    const relPath = nodePath.relative(DIST_DIR, filePath);
    const bytes = statSync(filePath).size;

    if (bytes > MAX_ANY_DIST_HTML_BYTES) {
      sizeIssues.push(`${relPath}: ${bytes}B > ${MAX_ANY_DIST_HTML_BYTES}B`);
    }

    if (relPath.startsWith("docs/") || relPath === "404.html") {
      continue;
    }

    if (bytes > MAX_MARKETING_HTML_BYTES) {
      sizeIssues.push(`${relPath}: ${bytes}B > ${MAX_MARKETING_HTML_BYTES}B`);
    }

    const html = readFileSync(filePath, "utf-8");

    titleIssues.push(...auditBuiltTitle(relPath, html));

    if (relPath.startsWith("compare/") && relPath !== "compare/index.html") {
      schemaIssues.push(...auditBuiltCompareSchema(relPath, html));
    }
  }

  return {
    dateIssues: auditBuiltBlogDates(blogSlugs),
    robotsIssues: auditBuiltRobotsTxt(),
    schemaIssues,
    sizeIssues,
    titleIssues,
  };
};

describe("GEO and machine-readable markdown parity", () => {
  it("configures blume.config.ts agents.llmsTxt cleanly without public/llms.txt shadowing", () => {
    const llmsTxtConfig = blumeConfig.agents?.llmsTxt;

    const llmsTxtObject =
      llmsTxtConfig !== undefined && !Predicate.isBoolean(llmsTxtConfig)
        ? llmsTxtConfig
        : undefined;

    const details = llmsTxtObject?.details ?? "";

    const enabled = Predicate.isBoolean(llmsTxtConfig)
      ? llmsTxtConfig
      : (llmsTxtObject?.enabled ?? false);

    const siteOrigin = new URL(SITE_URL).origin;
    const detailLinks = extractMarkdownLinks(details);
    const detailPaths = new Set<string>();
    const brokenDetailPaths: string[] = [];

    for (const href of detailLinks) {
      const parsed = new URL(href);

      if (parsed.origin !== siteOrigin) {
        continue;
      }

      detailPaths.add(parsed.pathname);

      if (!isResolvableSitePath(parsed.pathname)) {
        brokenDetailPaths.push(parsed.pathname);
      }
    }

    const requiredDetailPaths = [
      "/about",
      "/security",
      "/changelog",
      "/authors/vishal-lohar",
      "/tools",
      "/pricing.md",
      "/agencies.md",
      "/roadmap.md",
      "/specs/openapi.json",
      "/docs/migrating",
      "/compare",
    ];

    const missingDetailPaths = requiredDetailPaths.filter(
      (requiredPath) => !detailPaths.has(requiredPath)
    );

    const migrationSlugs = listMdxSlugs("migrating").filter(
      (slug) => slug !== "index"
    );

    const compareSlugs = COMPARE_TOOLS.map((tool) => tool.slug).toSorted();

    const missingComparePages = compareSlugs.filter(
      (slug) =>
        !existsSync(nodePath.resolve(PAGES_DIR, "compare", `${slug}.astro`))
    );

    const generatedCheck = inspectGeneratedLlmsTxtIfPresent(siteOrigin, [
      ...requiredDetailPaths,
      "/docs",
      "/docs/reference",
      ...migrationSlugs.map((slug) => `/docs/migrating/${slug}`),
    ]);

    expect({
      brokenDetailPaths,
      compareSlugs,
      enabled,
      generatedCheck,
      hasPublicLlmsTxtShadow: existsSync(PUBLIC_LLMS_TXT_PATH),
      missingComparePages,
      missingDetailPaths,
      missingMigrationGuides: ["mailchimp", "dittofeed", "aws-pinpoint"].filter(
        (slug) => !migrationSlugs.includes(slug)
      ),
    }).toStrictEqual({
      brokenDetailPaths: [],
      compareSlugs: [
        "beehiiv",
        "brevo",
        "keila",
        "kit",
        "klaviyo",
        "listmonk",
        "loops",
        "mailchimp",
        "mailcoach",
        "mailerlite",
        "mautic",
        "notifuse",
        "plunk",
        "resend",
        "sendy",
        "usesend",
      ],
      enabled: true,
      generatedCheck: {
        brokenGeneratedPaths: [],
        hasSummaryQuote: true,
        heading: "# Mailquilt",
        missingGeneratedPaths: [],
      },
      hasPublicLlmsTxtShadow: false,
      missingComparePages: [],
      missingDetailPaths: [],
      missingMigrationGuides: [],
    });
  });

  it("avoids root-relative Markdown and HTML links to top-level non-/docs pages in MDX files and generated llms-full.txt", () => {
    const offendingMdxLinks: string[] = [];

    for (const filePath of collectMdxFiles(DOCS_CONTENT_DIR)) {
      const relPath = nodePath.relative(DOCS_ROOT, filePath);
      const content = readFileSync(filePath, "utf-8");

      for (const href of extractMarkdownLinks(content)) {
        if (isNonDocsTopLevelHref(href)) {
          offendingMdxLinks.push(`${relPath} -> ${href}`);
        }
      }

      for (const href of extractHtmlHrefs(content)) {
        if (isNonDocsTopLevelHref(href)) {
          offendingMdxLinks.push(`${relPath} -> ${href}`);
        }
      }
    }

    expect({
      brokenLlmsFullLinks: inspectGeneratedLlmsFullTxtIfPresent(),
      offendingMdxLinks,
    }).toStrictEqual({
      brokenLlmsFullLinks: [],
      offendingMdxLinks: [],
    });
  });

  it("keeps public/pricing.md in parity with PRICING constants in src/facts.ts", () => {
    const pricingMd = readFileSync(PRICING_MD_PATH, "utf-8");

    const requiredTokens = [
      `$${PRICING.starterMonthly}/mo`,
      `$${PRICING.starterAnnualYearly}/yr`,
      `$${PRICING.proMonthly}/mo`,
      `$${PRICING.proAnnualYearly}/yr`,
      `$${PRICING.agencyMonthly}/mo`,
      `$${PRICING.agencyAnnualYearly.toLocaleString("en-US")}/yr`,
      `$${PRICING.scaleMonthly}/mo`,
      `$${PRICING.scaleAnnualYearly.toLocaleString("en-US")}/yr`,
      `+$${PRICING.extraOrgMonthly}`,
      `+$${PRICING.extraBurstMonthly}`,
      `+$${PRICING.scaleExtraBlockMonthly}`,
      `${PRICING.trialDaysAtLaunch}-day`,
      `${PRICING.rawEventRetentionMonths} months`,
      `${PRICING.postCancelExportDays} days`,
      `$${PRICING.eeBusinessYearly}/yr`,
      `$${PRICING.eeAgencyYearly.toLocaleString("en-US")}/yr`,
      `$${PRICING.eeEnterpriseStartingYearly.toLocaleString("en-US")}/yr`,
    ];

    const missingTokens = requiredTokens.filter(
      (token) => !pricingMd.includes(token)
    );

    expect(missingTokens).toStrictEqual([]);
  });

  it("keeps public/roadmap.md shipped-vs-planned sections aligned with ROADMAP.md and ROADMAP_PHASES", () => {
    const roadmapMd = readFileSync(ROADMAP_MD_PATH, "utf-8");
    const rootRoadmap = readFileSync(ROOT_ROADMAP_PATH, "utf-8");

    const publicSections = parseLevel2Sections(roadmapMd);
    const rootSections = parseLevel2Sections(rootRoadmap);

    const publicShipped = [
      findSectionByPrefix(publicSections, "Phase 1 · Shipped"),
      findSectionByPrefix(publicSections, "Phase 2 & Waves 1–2"),
    ].join("\n");

    const publicBuildingNext = findSectionByPrefix(
      publicSections,
      "Phase 2b · Building Next"
    );

    const publicPhase3 = findSectionByPrefix(publicSections, "Phase 3");
    const publicPhase4 = findSectionByPrefix(publicSections, "Phase 4");

    const publicNonGoals = findSectionByPrefix(
      publicSections,
      "Deliberate Non-Goals"
    );

    const rootP1 = findSectionByPrefix(rootSections, "P1:");
    const rootP2 = findSectionByPrefix(rootSections, "P2 Core:");
    const rootP2b = findSectionByPrefix(rootSections, "P2b:");

    const [, rootP2bAfterShippedHeader = ""] = rootP2b.split("### Shipped in");

    const [rootP2bShipped = "", rootP2bPlanned = ""] =
      rootP2bAfterShippedHeader.split("### Wave 3");

    const rootShipped = [rootP1, rootP2, rootP2bShipped].join("\n");
    const rootP3 = findSectionByPrefix(rootSections, "P3:");
    const rootP4 = findSectionByPrefix(rootSections, "P4:");
    const rootNotPlanned = findSectionByPrefix(rootSections, "Not planned");

    const shippedCapabilities = [
      "Automations v2",
      "Verified Human CTR",
      "ALTCHA",
      "Sample-first",
      "Transactional Messages API",
      "Cloud Billing",
      "Lettermint",
      "/mcp",
      "@mailquilt/sdk",
      "SMTP relay",
      "Campaign Studio",
      "Command Palette",
      "Stripe",
      "AWS SES Tenant Isolation",
      "Multi-Org Health Dashboard",
      "DPDPA",
      "Snooze",
      "Sunset",
    ];

    const wave3PlannedCapabilities = ["anti-abuse"];

    const phase3PlannedCapabilities = [
      "WooCommerce",
      "Shopify",
      "Google Postmaster Tools v2",
      "exit_on_reply",
    ];

    const phase4PlannedCapabilities = ["SAML 2.0", "SCIM", "offline signed"];

    const allPlannedExclusiveCapabilities = [
      ...wave3PlannedCapabilities,
      ...phase3PlannedCapabilities,
      ...phase4PlannedCapabilities,
    ];

    expect({
      leakedIntoPublicShipped: allPlannedExclusiveCapabilities.filter((token) =>
        includesIgnoreCase(publicShipped, token)
      ),
      leakedIntoRootShipped: allPlannedExclusiveCapabilities.filter((token) =>
        includesIgnoreCase(rootShipped, token)
      ),
      missingNonGoalMarkers: ["PostgreSQL", "Provider"].filter(
        (token) =>
          !(
            includesIgnoreCase(publicNonGoals, token) &&
            includesIgnoreCase(rootNotPlanned, "ADR")
          )
      ),
      missingPublicPhase3: phase3PlannedCapabilities.filter(
        (token) => !includesIgnoreCase(publicPhase3, token)
      ),
      missingPublicPhase4: phase4PlannedCapabilities.filter(
        (token) => !includesIgnoreCase(publicPhase4, token)
      ),
      missingPublicShipped: shippedCapabilities.filter(
        (token) => !includesIgnoreCase(publicShipped, token)
      ),
      missingPublicWave3: wave3PlannedCapabilities.filter(
        (token) => !includesIgnoreCase(publicBuildingNext, token)
      ),
      missingRootPhase3: phase3PlannedCapabilities.filter(
        (token) => !includesIgnoreCase(rootP3, token)
      ),
      missingRootPhase4: phase4PlannedCapabilities.filter(
        (token) => !includesIgnoreCase(rootP4, token)
      ),
      missingRootShipped: shippedCapabilities.filter(
        (token) => !includesIgnoreCase(rootShipped, token)
      ),
      missingRootWave3: wave3PlannedCapabilities.filter(
        (token) => !includesIgnoreCase(rootP2bPlanned, token)
      ),
      albumPagesParity: ROADMAP_ALBUM_PAGES.map((page) => ({
        issued: page.issued,
        staleLiveToolsInPlanned: page.issued
          ? []
          : page.stamps
              .filter((stamp) =>
                includesIgnoreCase(stamp.name, "free dns and clip tools")
              )
              .map((stamp) => stamp.name),
        title: page.title,
      })),
      phaseStates: ROADMAP_PHASES.map((phase) => ({
        id: phase.id,
        state: phase.state,
      })),
    }).toStrictEqual({
      albumPagesParity: [
        { issued: true, staleLiveToolsInPlanned: [], title: "v0.1 to v0.10" },
        { issued: true, staleLiveToolsInPlanned: [], title: "v0.11" },
        { issued: true, staleLiveToolsInPlanned: [], title: "v0.12" },
        { issued: true, staleLiveToolsInPlanned: [], title: "v0.13" },
        { issued: true, staleLiveToolsInPlanned: [], title: "v0.14" },
        { issued: false, staleLiveToolsInPlanned: [], title: "v1.0" },
        { issued: false, staleLiveToolsInPlanned: [], title: "v1.1 to v1.4" },
      ],
      leakedIntoPublicShipped: [],
      leakedIntoRootShipped: [],
      missingNonGoalMarkers: [],
      missingPublicPhase3: [],
      missingPublicPhase4: [],
      missingPublicShipped: [],
      missingPublicWave3: [],
      missingRootPhase3: [],
      missingRootPhase4: [],
      missingRootShipped: [],
      missingRootWave3: [],
      phaseStates: [
        { id: "p1", state: "done" },
        { id: "p2", state: "done" },
        { id: "p2b", state: "next" },
        { id: "p3", state: "planned" },
        { id: "p4", state: "planned" },
      ],
    });
  });

  it("includes every blog post and compare route in dist/sitemap.xml, emits dist/blog/rss.xml, and caches assets in dist/_headers when built", () => {
    const sitemapPath = nodePath.resolve(DIST_DIR, "sitemap.xml");
    const headersPath = nodePath.resolve(DIST_DIR, "_headers");
    const rssPath = nodePath.resolve(DIST_DIR, "blog/rss.xml");
    const blogDir = nodePath.resolve(DOCS_ROOT, "content/blog");

    const blogSlugs = existsSync(blogDir)
      ? readdirSync(blogDir, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
      : [];

    const missingSitemapUrls: string[] = [];

    if (existsSync(sitemapPath)) {
      const sitemap = readFileSync(sitemapPath, "utf-8");

      for (const slug of blogSlugs) {
        const loc = `<loc>${SITE_URL}/blog/${slug}</loc>`;

        if (!sitemap.includes(loc)) {
          missingSitemapUrls.push(loc);
        }
      }

      for (const tool of COMPARE_TOOLS) {
        const loc = `<loc>${SITE_URL}/compare/${tool.slug}</loc>`;

        if (!sitemap.includes(loc)) {
          missingSitemapUrls.push(loc);
        }
      }

      for (const staticRoute of [
        "/about",
        "/security",
        "/changelog",
        "/tools",
        "/authors/vishal-lohar",
        "/authors/vishal-lohar/page/2",
        "/blog/page/2",
        "/blog/deliverability",
        "/blog/engineering",
        "/blog/guides",
        "/blog/product-updates",
      ]) {
        const loc = `<loc>${SITE_URL}${staticRoute}</loc>`;

        if (!sitemap.includes(loc)) {
          missingSitemapUrls.push(loc);
        }
      }
    }

    const missingRssLinks: string[] = [];

    if (existsSync(rssPath)) {
      const rss = readFileSync(rssPath, "utf-8");

      for (const slug of blogSlugs) {
        const link = `<link>${SITE_URL}/blog/${slug}</link>`;

        if (!rss.includes(link)) {
          missingRssLinks.push(link);
        }
      }
    }

    const missingHeaderTokens: string[] = [];

    if (existsSync(headersPath)) {
      const headers = readFileSync(headersPath, "utf-8");

      for (const token of [
        "/fonts/*",
        "max-age=31536000, immutable",
        "/_astro/*",
        "/images/*",
        "/og/*",
        "/blume-nav/*",
        "X-Robots-Tag: noindex, nofollow",
      ]) {
        if (!headers.includes(token)) {
          missingHeaderTokens.push(token);
        }
      }
    }

    const brokenBlogLinkIssues: string[] = [];

    for (const slug of blogSlugs) {
      const postHtmlPath = nodePath.resolve(
        DIST_DIR,
        "blog",
        slug,
        "index.html"
      );

      if (!existsSync(postHtmlPath)) {
        continue;
      }

      const postHtml = readFileSync(postHtmlPath, "utf-8");

      if (postHtml.includes('href="/docs/tools/')) {
        brokenBlogLinkIssues.push(`${slug}: unstripped /docs/tools/ href`);
      }

      if (postHtml.includes('href="/compare/"')) {
        brokenBlogLinkIssues.push(`${slug}: truncated /compare/ href`);
      }

      if (postHtml.includes('href="/blog/"')) {
        brokenBlogLinkIssues.push(`${slug}: truncated /blog/ href`);
      }
    }

    expect({
      brokenBlogLinkIssues,
      builtSeo: auditBuiltHtmlSeo(blogSlugs),
      missingHeaderTokens,
      missingRssLinks,
      missingSitemapUrls,
    }).toStrictEqual({
      brokenBlogLinkIssues: [],
      builtSeo: {
        dateIssues: [],
        robotsIssues: [],
        schemaIssues: [],
        sizeIssues: [],
        titleIssues: [],
      },
      missingHeaderTokens: [],
      missingRssLinks: [],
      missingSitemapUrls: [],
    });
  });

  it("configures root wrangler.json with drop-trailing-slash so static hosting matches no-slash canonicals", () => {
    const config: unknown = JSON.parse(
      readFileSync(WRANGLER_CONFIG_PATH, "utf-8")
    );

    expect(config).toMatchObject({
      assets: {
        directory: "./apps/docs/dist",
        html_handling: "drop-trailing-slash",
        not_found_handling: "404-page",
      },
      name: "mailquilt",
      preview_urls: false,
      workers_dev: false,
    });
  });
});
