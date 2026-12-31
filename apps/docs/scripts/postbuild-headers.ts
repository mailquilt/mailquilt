import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { parseBlogFrontmatter, sortBlogPosts } from "../src/blog/posts.ts";
import type { RawBlogFrontmatter } from "../src/blog/posts.ts";
import { SITE_URL } from "../src/facts.ts";
import { parseIndexNowKey } from "../src/indexnow.ts";

const DOCS_ROOT = path.resolve(import.meta.dirname, "..");
const DIST_DIR = path.resolve(DOCS_ROOT, "dist");
const DIST_HEADERS_PATH = path.resolve(DIST_DIR, "_headers");
const BLOG_CONTENT_DIR = path.resolve(DOCS_ROOT, "content", "blog");
const DIST_RSS_PATH = path.resolve(DIST_DIR, "blog", "rss.xml");
const MARKER = "# mailquilt-static-cache-headers";

const FRONTMATTER_BLOCK_RE = /^---\r?\n(?<frontmatter>[\s\S]*?)\r?\n---/u;
const FRONTMATTER_LINE_RE = /^(?<key>[a-zA-Z0-9_]+):\s*(?<value>.*)$/u;

const CACHE_HEADER_RULES = [
  MARKER,
  "/_astro/*",
  "  Cache-Control: public, max-age=31536000, immutable",
  "/fonts/*",
  "  Cache-Control: public, max-age=31536000, immutable",
  "/images/*",
  "  Cache-Control: public, max-age=604800, stale-while-revalidate=86400",
  "/og/*",
  "  Cache-Control: public, max-age=86400, stale-while-revalidate=604800",
  "/blume-nav/*",
  "  X-Robots-Tag: noindex, nofollow",
].join("\n");

const escapeXml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

const unquoteYamlScalar = (value: string) => {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }

  return value;
};

const parseYamlFrontmatter = (raw: string) => {
  const block = FRONTMATTER_BLOCK_RE.exec(raw)?.groups?.frontmatter;

  if (!block) {
    return {} satisfies RawBlogFrontmatter;
  }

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

    if (!key) {
      continue;
    }

    const rawVal = match?.groups?.value?.trim() ?? "";

    if (rawVal === "true" || rawVal === "false") {
      booleans.set(key, rawVal === "true");
    } else if (/^\d+$/u.test(rawVal)) {
      numbers.set(key, Number(rawVal));
    } else {
      strings.set(key, unquoteYamlScalar(rawVal));
    }
  }

  return {
    airmail: booleans.get("airmail"),
    author: strings.get("author"),
    authorAvatar: strings.get("authorAvatar"),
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

const writeCacheHeaders = () => {
  if (!existsSync(DIST_HEADERS_PATH)) {
    writeFileSync(DIST_HEADERS_PATH, `${CACHE_HEADER_RULES}\n`, "utf-8");

    return;
  }

  const existing = readFileSync(DIST_HEADERS_PATH, "utf-8");

  if (existing.includes(MARKER)) {
    return;
  }

  writeFileSync(
    DIST_HEADERS_PATH,
    `${existing.trimEnd()}\n\n${CACHE_HEADER_RULES}\n`,
    "utf-8"
  );
};

const writeBlogRss = () => {
  if (!existsSync(BLOG_CONTENT_DIR)) {
    return;
  }

  const dirs = readdirSync(BLOG_CONTENT_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  const posts = sortBlogPosts(
    dirs.flatMap((slug) => {
      const mdxPath = path.resolve(BLOG_CONTENT_DIR, slug, "index.mdx");
      const mdPath = path.resolve(BLOG_CONTENT_DIR, slug, "index.md");
      const filePath = existsSync(mdxPath) ? mdxPath : mdPath;

      if (!existsSync(filePath)) {
        return [];
      }

      const frontmatter = parseBlogFrontmatter(
        parseYamlFrontmatter(readFileSync(filePath, "utf-8")),
        slug
      );

      return frontmatter.draft ? [] : [{ frontmatter, slug }];
    })
  );

  const siteBase = SITE_URL.replace(/\/$/u, "");

  const itemsXml = posts
    .map(({ frontmatter, slug }) => {
      const link = `${siteBase}/blog/${slug}`;
      const pubDate = new Date(`${frontmatter.date}T00:00:00Z`).toUTCString();

      return [
        "    <item>",
        `      <title>${escapeXml(frontmatter.title)}</title>`,
        `      <link>${escapeXml(link)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
        `      <pubDate>${pubDate}</pubDate>`,
        `      <category>${escapeXml(frontmatter.category)}</category>`,
        `      <description>${escapeXml(frontmatter.description)}</description>`,
        "    </item>",
      ].join("\n");
    })
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Mailquilt Blog</title>
    <link>${escapeXml(`${siteBase}/blog`)}</link>
    <description>Release notes, deliverability engineering, and architecture dispatches from Mailquilt.</description>
    <language>en-us</language>
    <atom:link href="${escapeXml(`${siteBase}/blog/rss.xml`)}" rel="self" type="application/rss+xml" />
${itemsXml}
  </channel>
</rss>
`;

  mkdirSync(path.dirname(DIST_RSS_PATH), { recursive: true });
  writeFileSync(DIST_RSS_PATH, xml, "utf-8");
};

const writeIndexNowKeyFile = () => {
  const rawKey = process.env.INDEXNOW_KEY?.trim() ?? "";

  if (!rawKey) {
    return;
  }

  const key = parseIndexNowKey(rawKey);

  if (!key) {
    process.stderr.write(
      "INDEXNOW_KEY is invalid (expected 8–128 ASCII letters, digits, or hyphens); skipping IndexNow key file.\n"
    );

    return;
  }

  writeFileSync(path.resolve(DIST_DIR, `${key}.txt`), `${key}\n`, "utf-8");
  process.stdout.write("Wrote IndexNow verification key file.\n");
};

const run = () => {
  if (!existsSync(DIST_DIR)) {
    return;
  }

  writeCacheHeaders();
  writeBlogRss();
  writeIndexNowKeyFile();
};

run();
