import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  BLOG_CATEGORIES,
  BLOG_CATEGORY_SLUGS,
  BLOG_PAGE_SIZE,
  formatPostmarkDate,
  parseBlogFrontmatter,
  selectRelatedBlogPosts,
  slugFromBlogPath,
  sortBlogPosts,
  stampPalette,
} from "./posts.ts";
import type { RawBlogFrontmatter } from "./posts.ts";

const DOCS_ROOT = path.resolve(import.meta.dirname, "../..");
const BLOG_CONTENT_DIR = path.resolve(DOCS_ROOT, "content/blog");
const BLOG_PAGES_DIR = path.resolve(DOCS_ROOT, "pages/blog");
const PUBLIC_DIR = path.resolve(DOCS_ROOT, "public");

const FRONTMATTER_BLOCK_RE =
  /^---\r?\n(?<frontmatter>[\s\S]*?)\r?\n---\r?\n(?<body>[\s\S]*)$/u;

const FRONTMATTER_LINE_RE = /^(?<key>[a-zA-Z0-9_]+):\s*(?<value>.*)$/u;
const IMAGE_TAG_RE = /<img\b[^>]*>/gu;
const IMAGE_SRC_RE = /\bsrc="(?<src>[^"]+)"/u;
const H2_RE = /^##\s+\S/gmu;

const BANNED_COPY_RE =
  /\b(?:delve|tapestry|game-changer|plethora|myriad|utilize|supercharge|turbocharge|synergy|paradigm|seamless|seamlessly|robust|streamline|streamlined|unleash|embark)\b|In today['’]s|Let['’]s dive in|Here['’]s the thing|worth (?:noting|stating|flagging)|Ready to [a-z]/iu;

const parseSimpleYamlFrontmatter = (block: string) => {
  const strings = new Map<string, string>();
  const booleans = new Map<string, boolean>();
  const numbers = new Map<string, number>();

  for (const rawLine of block.split(/\r?\n/u)) {
    const trimmed = rawLine.trim();

    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const match = FRONTMATTER_LINE_RE.exec(trimmed);
    const key = match?.groups?.key;
    const rawVal = match?.groups?.value?.trim() ?? "";

    if (!key) {
      continue;
    }

    if (rawVal === "true") {
      booleans.set(key, true);
    } else if (rawVal === "false") {
      booleans.set(key, false);
    } else if (/^\d+$/u.test(rawVal)) {
      numbers.set(key, Number(rawVal));
    } else if (
      (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'"))
    ) {
      strings.set(key, rawVal.slice(1, -1));
    } else {
      strings.set(key, rawVal);
    }
  }

  return {
    airmail: booleans.get("airmail"),
    author: strings.get("author"),
    authorInitials: strings.get("authorInitials"),
    authorRole: strings.get("authorRole"),
    category: strings.get("category"),
    date: strings.get("date"),
    description: strings.get("description"),
    draft: booleans.get("draft"),
    envelopeHeading: strings.get("envelopeHeading"),
    envelopeTo: strings.get("envelopeTo"),
    ogImage: strings.get("ogImage"),
    readMinutes: numbers.get("readMinutes"),
    stampCode: strings.get("stampCode"),
    stampColor: strings.get("stampColor"),
    title: strings.get("title"),
    updated: strings.get("updated"),
  } satisfies RawBlogFrontmatter;
};

const auditPostImages = (slug: string, body: string) => {
  const issues: string[] = [];

  for (const imgTagMatch of body.matchAll(IMAGE_TAG_RE)) {
    const [tag] = imgTagMatch;
    const src = IMAGE_SRC_RE.exec(tag)?.groups?.src;

    if (!src?.startsWith("/")) {
      continue;
    }

    if (!existsSync(path.resolve(PUBLIC_DIR, src.slice(1)))) {
      issues.push(`${slug}: missing embedded image ${src}`);
    }

    if (!(tag.includes("width=") && tag.includes("height="))) {
      issues.push(`${slug}: missing width/height on ${src}`);
    }
  }

  return issues;
};

const auditCommittedPost = (slug: string) => {
  const issues: string[] = [];
  const mdxPath = path.resolve(BLOG_CONTENT_DIR, slug, "index.mdx");
  const mdPath = path.resolve(BLOG_CONTENT_DIR, slug, "index.md");
  const filePath = existsSync(mdxPath) ? mdxPath : mdPath;

  if (!existsSync(filePath)) {
    return { issues: [`Missing index.mdx for ${slug}`], post: null };
  }

  const raw = readFileSync(filePath, "utf-8");
  const match = FRONTMATTER_BLOCK_RE.exec(raw);

  if (!(match?.groups?.frontmatter && match.groups.body)) {
    return { issues: [`Invalid frontmatter block in ${slug}`], post: null };
  }

  const parsed = parseBlogFrontmatter(
    parseSimpleYamlFrontmatter(match.groups.frontmatter),
    slug
  );

  const { body } = match.groups;

  if (parsed.title.length > 48) {
    issues.push(`${slug}: title too long (${parsed.title.length} > 48)`);
  }

  if (parsed.description.length > 155) {
    issues.push(
      `${slug}: description too long (${parsed.description.length} > 155)`
    );
  }

  if (parsed.envelopeHeading.length > 45) {
    issues.push(`${slug}: envelopeHeading too long`);
  }

  if (!parsed.ogImage) {
    issues.push(`${slug}: missing ogImage`);
  } else if (!existsSync(path.resolve(PUBLIC_DIR, parsed.ogImage.slice(1)))) {
    issues.push(`${slug}: missing OG file ${parsed.ogImage}`);
  }

  if (
    parsed.authorAvatar?.startsWith("/") &&
    !existsSync(path.resolve(PUBLIC_DIR, parsed.authorAvatar.slice(1)))
  ) {
    issues.push(`${slug}: missing authorAvatar ${parsed.authorAvatar}`);
  }

  if ((body.match(H2_RE) ?? []).length < 3) {
    issues.push(`${slug}: fewer than 3 H2 sections`);
  }

  issues.push(...auditPostImages(slug, body));

  const banned = BANNED_COPY_RE.exec(
    `${parsed.title}\n${parsed.description}\n${body}`
  );

  if (banned) {
    issues.push(`${slug}: banned AI-tell "${banned[0]}"`);
  }

  return { issues, post: { frontmatter: parsed, slug } };
};

describe("code-first blog loader helpers", () => {
  it("parses valid blog frontmatter and derives author initials and envelope defaults", () => {
    const parsed = parseBlogFrontmatter(
      {
        airmail: true,
        author: "Vishal Lohar",
        authorRole: "Founder of Mailquilt",
        category: "Deliverability",
        date: "2026-12-29",
        description: "How tracking links push HTML emails over 102 KB.",
        readMinutes: 8,
        stampCode: "102",
        stampColor: "red",
        title: "Gmail clips at 102 KB",
      },
      "gmail-clip-102kb"
    );

    expect(parsed).toStrictEqual({
      airmail: true,
      author: "Vishal Lohar",
      authorAvatar: "/images/authors/vishal-lohar.webp",
      authorInitials: "VL",
      authorRole: "Founder of Mailquilt",
      category: "Deliverability",
      date: "2026-12-29",
      description: "How tracking links push HTML emails over 102 KB.",
      draft: false,
      envelopeHeading: "Gmail clips at 102 KB",
      envelopeTo: "Deliverability",
      ogImage: undefined,
      readMinutes: 8,
      stampCode: "102",
      stampColor: "red",
      title: "Gmail clips at 102 KB",
      updated: undefined,
    });
  });

  it("rejects posts without named author, invalid date, or unsupported category", () => {
    expect(() =>
      parseBlogFrontmatter(
        {
          authorRole: "Founder",
          category: "Deliverability",
          date: "2026-12-29",
          description: "Summary",
          readMinutes: 5,
          stampCode: "102",
          title: "Missing author",
        },
        "missing-author"
      )
    ).toThrow(/author/u);

    expect(() =>
      parseBlogFrontmatter(
        {
          author: "Vishal Lohar",
          authorRole: "Founder",
          category: "Random",
          date: "2026-12-29",
          description: "Summary",
          readMinutes: 5,
          stampCode: "102",
          title: "Bad category",
        },
        "bad-cat"
      )
    ).toThrow(/category/u);
  });

  it("formats postmark dates, derives slugs from folder and flat paths, and maps stamp palettes", () => {
    expect(formatPostmarkDate("2026-12-29")).toStrictEqual({
      day: "29 DEC",
      human: "29 Dec 2026",
      year: "2026",
    });

    expect(
      slugFromBlogPath("../../content/blog/gmail-clip-102kb/index.mdx")
    ).toBe("gmail-clip-102kb");

    expect(stampPalette("ochre")).toStrictEqual({
      background: "#e9b83b",
      color: "#111113",
    });
  });

  it("validates every committed blog post's frontmatter, assets, structure, and copy bar", () => {
    const dirs = existsSync(BLOG_CONTENT_DIR)
      ? readdirSync(BLOG_CONTENT_DIR, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
          .toSorted()
      : [];

    const allIssues: string[] = [];

    const parsedPosts: {
      readonly frontmatter: ReturnType<typeof parseBlogFrontmatter>;
      readonly slug: string;
    }[] = [];

    for (const slug of dirs) {
      const { issues, post } = auditCommittedPost(slug);

      allIssues.push(...issues);

      if (post) {
        parsedPosts.push(post);

        if (
          !post.frontmatter.draft &&
          !existsSync(path.resolve(BLOG_PAGES_DIR, `${slug}.astro`))
        ) {
          allIssues.push(
            `${slug}: missing static route pages/blog/${slug}.astro (required so Blume indexes the post in sitemap.xml)`
          );
        }
      }
    }

    const ordered = sortBlogPosts(parsedPosts);

    const publishedCount = ordered.filter(
      (item) => !item.frontmatter.draft
    ).length;

    const totalPages = Math.max(1, Math.ceil(publishedCount / BLOG_PAGE_SIZE));

    for (let page = 2; page <= totalPages; page += 1) {
      if (!existsSync(path.resolve(BLOG_PAGES_DIR, "page", `${page}.astro`))) {
        allIssues.push(
          `missing static blog pagination route pages/blog/page/${page}.astro`
        );
      }

      if (
        !existsSync(
          path.resolve(
            DOCS_ROOT,
            "pages/authors/vishal-lohar/page",
            `${page}.astro`
          )
        )
      ) {
        allIssues.push(
          `missing static author pagination route pages/authors/vishal-lohar/page/${page}.astro`
        );
      }
    }

    for (const category of BLOG_CATEGORIES) {
      const hasPosts = ordered.some(
        (item) =>
          !item.frontmatter.draft && item.frontmatter.category === category
      );

      const slug = BLOG_CATEGORY_SLUGS[category];

      if (
        hasPosts &&
        !existsSync(path.resolve(BLOG_PAGES_DIR, `${slug}.astro`))
      ) {
        allIssues.push(
          `missing static blog category route pages/blog/${slug}.astro`
        );
      }
    }

    const orderedSlugs = ordered.map((item) => item.slug);

    const relatedForMid = selectRelatedBlogPosts(
      ordered,
      "v0-5-moving-mailquilt-to-bun-aot",
      3
    );

    expect(allIssues).toStrictEqual([]);
    expect(orderedSlugs).toStrictEqual([
      "v0-14-retention-custom-domains-i18n",
      "v0-13-global-privacy-and-compliance",
      "v0-12-agency-multi-org-suite",
      "email-cost-across-16-platforms",
      "v0-11-campaign-studio-ab-testing-stripe",
      "performance-budgets-and-hot-path-speedups",
      "v0-10-mcp-server-cli-lettermint-transactional",
      "v0-9-bot-click-filtering-auto-pause-locales",
      "v0-8-horizontal-scaling-local-storage",
      "v0-7-system-mailer-blueprints-transactional-inspector",
      "v0-6-mailgun-postmark-sendgrid-smtp-feedback",
      "v0-5-moving-mailquilt-to-bun-aot",
      "v0-4-fair-sending-queues-cloud-billing",
      "v0-3-visual-automations-transactional-api-webhooks",
      "v0-2-live-sql-segments-importers-deliverability-guardrails",
      "v0-1-why-we-built-mailquilt-phase-1-mvp",
    ]);
    expect(relatedForMid.map((post) => post.slug)).toStrictEqual([
      "performance-budgets-and-hot-path-speedups",
      "v0-8-horizontal-scaling-local-storage",
      "v0-4-fair-sending-queues-cloud-billing",
    ]);
  });
});
