import { readdirSync, readFileSync } from "node:fs";
import nodePath from "node:path";

import { Predicate } from "effect";
import { describe, expect, it } from "vitest";

import {
  calculateCompareSliderState,
  getCompareSliderSpec,
} from "./compare/calculator.ts";
import { COMPARE_TOOLS } from "./compare/data.ts";
import {
  calculateEmailCostBreakdown,
  COST_PROVIDERS,
} from "./tools/cost-calculator.ts";

const DOCS_ROOT = nodePath.resolve(import.meta.dirname, "..");
const REPO_ROOT = nodePath.resolve(DOCS_ROOT, "../..");
const PAGES_DIR = nodePath.resolve(DOCS_ROOT, "pages");
const COMPONENTS_DIR = nodePath.resolve(DOCS_ROOT, "src/components");
const BLOG_CONTENT_DIR = nodePath.resolve(DOCS_ROOT, "content/blog");
const DOCS_CONTENT_DIR = nodePath.resolve(DOCS_ROOT, "docs");
const PUBLIC_DIR = nodePath.resolve(DOCS_ROOT, "public");
const COMPARE_DATA_PATH = nodePath.resolve(DOCS_ROOT, "src/compare/data.ts");

const MARKETING_CLIENT_PATH = nodePath.resolve(
  DOCS_ROOT,
  "src/marketing-client.ts"
);

const README_PATH = nodePath.resolve(REPO_ROOT, "README.md");
const BLUME_CONFIG_PATH = nodePath.resolve(DOCS_ROOT, "blume.config.ts");
const OPENAPI_SPEC_PATH = nodePath.resolve(PUBLIC_DIR, "specs/openapi.json");

const OPENAPI_HTTP_METHODS = new Set([
  "delete",
  "get",
  "head",
  "options",
  "patch",
  "post",
  "put",
]);

const OPENAPI_TOTAL_COUNT_RE =
  /(?<count>\d{3})[-\s]+(?:OpenAPI\s+3\.1\s+)?(?:operations?|endpoints?)\b/giu;

const OPENAPI_SUBSET_CONTEXT_RE =
  /\b(?:bearerAuth|bearer-authenticated|cookieAuth|API-key-compatible|API key|public|session-only)\b/iu;

const MAX_HERO_LEDE_WORDS = 35;
const MAX_RECEIPT_SUB_CHARS = 45;

const H1_OPEN_RE = /<h1\b/u;
const SECTION_CLOSE_RE = /<\/section>/u;

const LEDE_TAG_RE =
  /<p\b[^>]*class="[^"]*\blede\b[^"]*"[^>]*>(?<body>[\s\S]*?)<\/p>/u;

const RECEIPT_SUB_RE = /<div\b[^>]*class="sub"[^>]*>(?<body>[\s\S]*?)<\/div>/gu;
const HTML_TAG_RE = /<[^>]+>/gu;
const ASTRO_EXPR_RE = /\{[^}]+\}/gu;
const FENCED_CODE_RE = /```[\s\S]*?```/gu;
const WHITESPACE_RE = /\s+/gu;

const COMPLIANCE_MISSTATEMENT_RE =
  /\b(?:SOC\s*2(?:\s+Type\s+(?:I{1,2}|[12]))?|HIPAA)\s+certified\b/giu;

const LLM_RESIDUE_RE = /utm_source=chatgpt\.com|\u200B/gu;

const GENERIC_MD_LINK_RE =
  /\[`?(?:click here|here|read more|learn more|\/[a-z0-9/_-]+)[.!?:»→]*`?\]\([^)]+\)/giu;

const GENERIC_HTML_LINK_RE =
  /<a\b[^>]*>\s*(?:click here|here|read more|learn more|\/[a-z0-9/_-]+)[.!?:»→]*\s*<\/a>/giu;

const BANNED_PUBLIC_AI_TELL_RE =
  /\b(?:delve|tapestry|game-changer|plethora|myriad|utilize|supercharge|turbocharge|synergy|paradigm|seamless|seamlessly|robust|streamline|streamlined|unleash|embark)\b|In today['’]s|Let['’]s dive in|Here['’]s the thing|worth (?:noting|stating|flagging)/giu;

const BILLED_TO_RE = /billedTo:\s*"(?<label>[^"]+)"/gu;

const walkFiles = (dir: string, suffix: string) => {
  const results: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = nodePath.resolve(dir, entry.name);

    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath, suffix));
    } else if (entry.isFile() && entry.name.endsWith(suffix)) {
      results.push(fullPath);
    }
  }

  return results.toSorted();
};

const stripMarkupForWordCount = (raw: string) =>
  raw
    .replaceAll(HTML_TAG_RE, " ")
    .replaceAll(ASTRO_EXPR_RE, " expr ")
    .replaceAll(WHITESPACE_RE, " ")
    .trim();

const stripMarkupForChars = (raw: string) =>
  raw
    .replaceAll(HTML_TAG_RE, " ")
    .replaceAll(ASTRO_EXPR_RE, " ")
    .replaceAll(WHITESPACE_RE, " ")
    .trim();

const countWords = (text: string) => (text ? text.split(" ").length : 0);

const relPath = (filePath: string) => nodePath.relative(REPO_ROOT, filePath);

describe("public copy shift-left guardrails", () => {
  it("keeps every marketing page and shell hero <p class='lede'> concise and scannable", () => {
    const astroFiles = [
      ...walkFiles(PAGES_DIR, ".astro"),
      ...walkFiles(COMPONENTS_DIR, ".astro"),
    ];

    const violations: string[] = [];

    for (const filePath of astroFiles) {
      const source = readFileSync(filePath, "utf-8");
      const h1Match = H1_OPEN_RE.exec(source);

      if (!h1Match) {
        continue;
      }

      const afterH1 = source.slice(h1Match.index);
      const sectionEnd = SECTION_CLOSE_RE.exec(afterH1);

      const heroSlice = sectionEnd
        ? afterH1.slice(0, sectionEnd.index)
        : afterH1;

      const ledeMatch = LEDE_TAG_RE.exec(heroSlice);
      const ledeBody = ledeMatch?.groups?.body;

      if (!ledeBody) {
        continue;
      }

      const text = stripMarkupForWordCount(ledeBody);
      const words = countWords(text);

      if (words > MAX_HERO_LEDE_WORDS) {
        violations.push(
          `${relPath(filePath)}: hero <p class="lede"> is ${words} words (max ${MAX_HERO_LEDE_WORDS}). Spread the 100-word Canonical Entity Summary across kicker + H1 + crisp 2-line lede + opening section (docs/agents/editorial.md).`
        );
      }
    }

    expect(violations).toStrictEqual([]);
  });

  it("keeps static and dynamic thermal-receipt sublines compact and free of inline footnotes", () => {
    const astroFiles = [
      ...walkFiles(PAGES_DIR, ".astro"),
      ...walkFiles(COMPONENTS_DIR, ".astro"),
    ];

    const violations: string[] = [];

    for (const filePath of astroFiles) {
      const source = readFileSync(filePath, "utf-8");

      for (const match of source.matchAll(RECEIPT_SUB_RE)) {
        const text = stripMarkupForChars(match.groups?.body ?? "");

        if (text.length > MAX_RECEIPT_SUB_CHARS) {
          violations.push(
            `${relPath(filePath)}: receipt .sub line is ${text.length} chars (max ${MAX_RECEIPT_SUB_CHARS}): "${text}". Put caveats in the footnote below the card (docs/agents/editorial.md).`
          );
        }
      }
    }

    for (const provider of COST_PROVIDERS) {
      const breakdown = calculateEmailCostBreakdown({
        emailsPerSubPerMonth: 6,
        provider: provider.id,
        subscribers: 500_000,
        workspaces: 1,
      });

      if (breakdown.providerSub.length > MAX_RECEIPT_SUB_CHARS) {
        violations.push(
          `apps/docs/src/tools/cost-calculator.ts (${provider.id}): providerSub is ${breakdown.providerSub.length} chars (max ${MAX_RECEIPT_SUB_CHARS}): "${breakdown.providerSub}".`
        );
      }
    }

    for (const tool of COMPARE_TOOLS) {
      const spec = getCompareSliderSpec(tool.slug);

      if (!spec) {
        continue;
      }

      for (const value of [spec.min, spec.defaultValue, spec.max]) {
        const state = calculateCompareSliderState(tool.slug, value);

        if (state && state.otherSub.length > MAX_RECEIPT_SUB_CHARS) {
          violations.push(
            `apps/docs/src/compare/calculator.ts (${tool.slug} @ ${value}): otherSub is ${state.otherSub.length} chars (max ${MAX_RECEIPT_SUB_CHARS}): "${state.otherSub}".`
          );
        }
      }
    }

    const clientSource = readFileSync(MARKETING_CLIENT_PATH, "utf-8");

    for (const match of clientSource.matchAll(BILLED_TO_RE)) {
      const label = match.groups?.label ?? "";
      const worstCase = `6,000,000 emails, ${label}`;

      if (worstCase.length > MAX_RECEIPT_SUB_CHARS) {
        violations.push(
          `apps/docs/src/marketing-client.ts: pricing provider subline "${worstCase}" is ${worstCase.length} chars (max ${MAX_RECEIPT_SUB_CHARS}).`
        );
      }
    }

    expect(violations).toStrictEqual([]);
  });

  it("blocks forbidden compliance misstatements, LLM residue, generic/raw-URL links, and public AI tells", () => {
    const astroFiles = [
      ...walkFiles(PAGES_DIR, ".astro"),
      ...walkFiles(COMPONENTS_DIR, ".astro"),
    ];

    const allPublicFiles = [
      ...astroFiles,
      COMPARE_DATA_PATH,
      ...walkFiles(BLOG_CONTENT_DIR, ".mdx"),
      ...walkFiles(DOCS_CONTENT_DIR, ".mdx"),
      ...walkFiles(PUBLIC_DIR, ".md"),
      README_PATH,
    ];

    const violations: string[] = [];

    for (const filePath of allPublicFiles) {
      const rawSource = readFileSync(filePath, "utf-8");
      const label = relPath(filePath);

      if (rawSource.slice(1).includes("\uFEFF")) {
        violations.push(`${label}: mid-file UTF-8 BOM (\\uFEFF) found.`);
      }

      const source =
        filePath.endsWith(".md") || filePath.endsWith(".mdx")
          ? rawSource.replaceAll(FENCED_CODE_RE, "")
          : rawSource;

      for (const match of source.matchAll(COMPLIANCE_MISSTATEMENT_RE)) {
        violations.push(
          `${label}: forbidden compliance phrasing "${match[0]}" (use "SOC 2 Type II audited/attested" or "supports HIPAA compliance with a signed BAA"; docs/agents/editorial.md).`
        );
      }

      for (const match of source.matchAll(LLM_RESIDUE_RE)) {
        violations.push(
          `${label}: copy-paste LLM residue "${match[0]}" found (strip tracking params and invisible Unicode).`
        );
      }

      for (const match of source.matchAll(GENERIC_MD_LINK_RE)) {
        violations.push(
          `${label}: non-descriptive or raw-URL markdown link "${match[0]}" (WCAG 2.2 SC 2.4.4; docs/agents/editorial.md).`
        );
      }

      for (const match of source.matchAll(GENERIC_HTML_LINK_RE)) {
        violations.push(
          `${label}: non-descriptive or raw-URL HTML link "${match[0]}" (WCAG 2.2 SC 2.4.4; docs/agents/editorial.md).`
        );
      }

      for (const match of source.matchAll(BANNED_PUBLIC_AI_TELL_RE)) {
        violations.push(
          `${label}: banned AI-tell "${match[0]}" in public surface (docs/agents/editorial.md).`
        );
      }
    }

    expect(violations).toStrictEqual([]);
  });

  it("keeps active public/docs OpenAPI operation counts aligned with public/specs/openapi.json", () => {
    const rawSpec: unknown = JSON.parse(
      readFileSync(OPENAPI_SPEC_PATH, "utf-8")
    );

    if (!Predicate.isObject(rawSpec) || !Predicate.isObject(rawSpec.paths)) {
      throw new TypeError(
        "Expected public/specs/openapi.json to contain a paths object."
      );
    }

    let expectedOps = 0;
    let bearerOps = 0;
    let cookieOnlyOps = 0;

    for (const pathItem of Object.values(rawSpec.paths)) {
      if (!Predicate.isObject(pathItem)) {
        continue;
      }

      for (const [method, rawOp] of Object.entries(pathItem)) {
        if (!OPENAPI_HTTP_METHODS.has(method.toLowerCase())) {
          continue;
        }

        expectedOps += 1;

        const security =
          Predicate.isObject(rawOp) && Array.isArray(rawOp.security)
            ? rawOp.security
            : [];

        const hasBearer = security.some(
          (entry) => Predicate.isObject(entry) && "bearerAuth" in entry
        );

        const hasCookie = security.some(
          (entry) => Predicate.isObject(entry) && "cookieAuth" in entry
        );

        if (hasBearer) {
          bearerOps += 1;
        } else if (hasCookie) {
          cookieOnlyOps += 1;
        }
      }
    }

    const subsetCounts = new Set([String(bearerOps), String(cookieOnlyOps)]);

    const activeFiles = [
      ...walkFiles(PAGES_DIR, ".astro"),
      ...walkFiles(COMPONENTS_DIR, ".astro"),
      ...walkFiles(DOCS_CONTENT_DIR, ".mdx"),
      ...walkFiles(PUBLIC_DIR, ".md"),
      BLUME_CONFIG_PATH,
      README_PATH,
    ];

    const violations: string[] = [];

    for (const filePath of activeFiles) {
      const lines = readFileSync(filePath, "utf-8").split("\n");
      const label = relPath(filePath);

      for (const [index, line] of lines.entries()) {
        for (const match of line.matchAll(OPENAPI_TOTAL_COUNT_RE)) {
          const count = match.groups?.count;

          if (!count) {
            continue;
          }

          const contextWindow = lines
            .slice(Math.max(0, index - 1), index + 3)
            .join(" ");

          if (
            subsetCounts.has(count) &&
            OPENAPI_SUBSET_CONTEXT_RE.test(contextWindow)
          ) {
            continue;
          }

          if (Number(count) !== expectedOps) {
            violations.push(
              `${label}:${index + 1}: reports "${match[0]}" but public/specs/openapi.json has ${expectedOps} operations.`
            );
          }
        }
      }
    }

    expect(violations).toStrictEqual([]);
  });
});
