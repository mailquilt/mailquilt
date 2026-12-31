import { Predicate } from "effect";

export const BLOG_CATEGORIES = [
  "Deliverability",
  "Engineering",
  "Guides",
  "Product updates",
] as const;

export type BlogCategory = (typeof BLOG_CATEGORIES)[number];

export const BLOG_CATEGORY_SLUGS: Record<BlogCategory, string> = {
  Deliverability: "deliverability",
  Engineering: "engineering",
  Guides: "guides",
  "Product updates": "product-updates",
};

export const blogCategoryHref = (category: BlogCategory) =>
  `/blog/${BLOG_CATEGORY_SLUGS[category]}`;

export type BlogStampColor = "blue" | "ink" | "ochre" | "red";

export const BLOG_PAGE_SIZE = 10;

const DEFAULT_AUTHOR_AVATARS = new Map<string, string>([
  ["Vishal Lohar", "/images/authors/vishal-lohar.webp"],
]);

export interface RawBlogFrontmatter {
  readonly airmail?: boolean | undefined;
  readonly author?: string | undefined;
  readonly authorAvatar?: string | undefined;
  readonly authorInitials?: string | undefined;
  readonly authorRole?: string | undefined;
  readonly category?: string | undefined;
  readonly date?: Date | string | undefined;
  readonly description?: string | undefined;
  readonly draft?: boolean | undefined;
  readonly envelopeHeading?: string | undefined;
  readonly envelopeTo?: string | undefined;
  readonly ogImage?: string | undefined;
  readonly readMinutes?: number | string | undefined;
  readonly stampCode?: string | undefined;
  readonly stampColor?: string | undefined;
  readonly title?: string | undefined;
  readonly updated?: Date | string | undefined;
}

export interface BlogFrontmatter {
  readonly airmail: boolean;
  readonly author: string;
  readonly authorAvatar: string | undefined;
  readonly authorInitials: string;
  readonly authorRole: string;
  readonly category: BlogCategory;
  readonly date: string;
  readonly description: string;
  readonly draft: boolean;
  readonly envelopeHeading: string;
  readonly envelopeTo: string;
  readonly ogImage: string | undefined;
  readonly readMinutes: number;
  readonly stampCode: string;
  readonly stampColor: BlogStampColor;
  readonly title: string;
  readonly updated: string | undefined;
}

export interface BlogPostHeading {
  readonly depth: number;
  readonly slug: string;
  readonly text: string;
}

export interface BlogPostRecord {
  readonly frontmatter: BlogFrontmatter;
  readonly headings: readonly BlogPostHeading[];
  readonly href: string;
  readonly slug: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const FOLDER_BLOG_SLUG_RE = /\/blog\/(?<slug>[^/]+)\/index\.mdx?$/u;
const FLAT_BLOG_SLUG_RE = /\/blog\/(?<slug>[^/]+)\.mdx?$/u;

const CATEGORY_MAP = new Map<string, BlogCategory>(
  BLOG_CATEGORIES.map((category) => [category, category])
);

const STAMP_COLOR_MAP = new Map<string, BlogStampColor>([
  ["blue", "blue"],
  ["ink", "ink"],
  ["ochre", "ochre"],
  ["red", "red"],
]);

const MONTH_SHORT = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "DEC",
] as const;

const MONTH_HUMAN = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const requireText = (value: string | undefined, key: string, slug: string) => {
  if (!Predicate.isString(value) || value.trim().length === 0) {
    throw new Error(`Blog post "${slug}" is missing required string "${key}".`);
  }

  return value.trim();
};

const optionalText = (value: string | undefined) => {
  if (!Predicate.isString(value)) {
    return;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : undefined;
};

const deriveInitials = (author: string) =>
  author
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

const normalizeIsoDate = (
  value: Date | string | undefined,
  key: string,
  slug: string
) => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }

  if (Predicate.isString(value) && ISO_DATE_RE.test(value.trim())) {
    return value.trim();
  }

  throw new Error(
    `Blog post "${slug}" has invalid "${key}" (expected YYYY-MM-DD).`
  );
};

/**
 * Validate and normalize raw MDX frontmatter for a code-stored blog post.
 * Throws on missing required fields (including named author attribution).
 */
export const parseBlogFrontmatter = (raw: RawBlogFrontmatter, slug: string) => {
  const title = requireText(raw.title, "title", slug);
  const description = requireText(raw.description, "description", slug);
  const date = normalizeIsoDate(raw.date, "date", slug);

  const updated =
    raw.updated === undefined
      ? undefined
      : normalizeIsoDate(raw.updated, "updated", slug);

  const rawCategory = requireText(raw.category, "category", slug);
  const category = CATEGORY_MAP.get(rawCategory);

  if (!category) {
    throw new Error(
      `Blog post "${slug}" has unsupported category "${rawCategory}".`
    );
  }

  const author = requireText(raw.author, "author", slug);
  const authorRole = requireText(raw.authorRole, "authorRole", slug);

  const authorInitials =
    optionalText(raw.authorInitials) ?? deriveInitials(author);

  const authorAvatar =
    optionalText(raw.authorAvatar) ?? DEFAULT_AUTHOR_AVATARS.get(author);

  const rawMinutes = Number(raw.readMinutes);

  if (!Number.isFinite(rawMinutes) || rawMinutes < 1) {
    throw new Error(
      `Blog post "${slug}" requires a positive numeric "readMinutes".`
    );
  }

  const stampCode = requireText(raw.stampCode, "stampCode", slug);
  const rawColor = optionalText(raw.stampColor) ?? "red";
  const stampColor = STAMP_COLOR_MAP.get(rawColor);

  if (!stampColor) {
    throw new Error(
      `Blog post "${slug}" has unsupported stampColor "${rawColor}".`
    );
  }

  return {
    airmail: Boolean(raw.airmail),
    author,
    authorAvatar,
    authorInitials,
    authorRole,
    category,
    date,
    description,
    draft: Boolean(raw.draft),
    envelopeHeading: optionalText(raw.envelopeHeading) ?? title,
    envelopeTo: optionalText(raw.envelopeTo) ?? category,
    ogImage: optionalText(raw.ogImage),
    readMinutes: Math.round(rawMinutes),
    stampCode,
    stampColor,
    title,
    updated,
  } satisfies BlogFrontmatter;
};

/** Format an ISO YYYY-MM-DD date for Post Office postmarks (`29 DEC` / `2026`). */
export const formatPostmarkDate = (isoDate: string) => {
  const [year = "2026", monthStr = "01", dayStr = "01"] = isoDate.split("-");
  const monthIdx = Math.max(0, Math.min(11, Number(monthStr) - 1));
  const day = dayStr.padStart(2, "0");

  return {
    day: `${day} ${MONTH_SHORT[monthIdx]}`,
    human: `${Number(dayStr)} ${MONTH_HUMAN[monthIdx]} ${year}`,
    year,
  };
};

/** Extract the URL slug from a glob path like `../../content/blog/my-post/index.mdx`. */
export const slugFromBlogPath = (filePath: string) => {
  const normalized = filePath.replaceAll("\\", "/");
  const folderSlug = FOLDER_BLOG_SLUG_RE.exec(normalized)?.groups?.slug;

  if (folderSlug) {
    return folderSlug;
  }

  const flatSlug = FLAT_BLOG_SLUG_RE.exec(normalized)?.groups?.slug;

  if (flatSlug) {
    return flatSlug;
  }

  throw new Error(`Cannot derive blog slug from path "${filePath}".`);
};

/**
 * Sort blog posts newest-first by ISO date, breaking same-day ties by
 * natural descending slug order (e.g. `v0-5-...` before `v0-4-...`).
 */
export const sortBlogPosts = <
  T extends {
    readonly frontmatter: { readonly date: string };
    readonly slug: string;
  },
>(
  posts: readonly T[]
) =>
  posts.toSorted(
    (a, b) =>
      b.frontmatter.date.localeCompare(a.frontmatter.date) ||
      b.slug.localeCompare(a.slug, undefined, { numeric: true })
  );

/**
 * Pick up to `limit` related letters for a post: adjacent releases first
 * (newer/older neighbors), then same-category letters, then newest fallback.
 */
export const selectRelatedBlogPosts = <
  T extends {
    readonly frontmatter: { readonly category: BlogCategory };
    readonly slug: string;
  },
>(
  orderedPosts: readonly T[],
  currentSlug: string,
  limit = 3
) => {
  const index = orderedPosts.findIndex((post) => post.slug === currentSlug);
  const current = index === -1 ? undefined : orderedPosts[index];
  const picked: T[] = [];
  const seen = new Set<string>([currentSlug]);

  const add = (candidate: T | undefined) => {
    if (!candidate || seen.has(candidate.slug) || picked.length >= limit) {
      return;
    }

    seen.add(candidate.slug);
    picked.push(candidate);
  };

  if (index > 0) {
    add(orderedPosts[index - 1]);
  }

  if (index !== -1 && index + 1 < orderedPosts.length) {
    add(orderedPosts[index + 1]);
  }

  if (current) {
    for (const candidate of orderedPosts) {
      if (candidate.frontmatter.category === current.frontmatter.category) {
        add(candidate);
      }
    }
  }

  for (const candidate of orderedPosts) {
    add(candidate);
  }

  return picked;
};

/** Map a blog stamp color token to its background and ink color. */
export const stampPalette = (color: BlogStampColor) => {
  if (color === "ochre") {
    return { background: "#e9b83b", color: "#111113" };
  }

  if (color === "blue") {
    return { background: "#1d3fbf", color: "#ffffff" };
  }

  if (color === "ink") {
    return { background: "#111113", color: "#ffffff" };
  }

  return { background: "#d4380f", color: "#ffffff" };
};
