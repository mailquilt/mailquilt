import { Effect, Result, Schema } from "effect";
import { Url } from "effect/http";

import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** Allowlisted email-safe font stack identifiers for an Organization's Brand Kit. */
export const BRAND_KIT_FONT_FAMILIES = [
  "system-sans",
  "serif",
  "georgia",
  "helvetica",
  "monospace",
] as const;

const BrandKitFontFamilySchema = Schema.Literals(BRAND_KIT_FONT_FAMILIES);

export type BrandKitFontFamily = typeof BrandKitFontFamilySchema.Type;

const BRAND_KIT_FONT_STACKS: Readonly<Record<BrandKitFontFamily, string>> = {
  georgia: "Georgia, Cambria, 'Times New Roman', Times, serif",
  helvetica: "'Helvetica Neue', Helvetica, Arial, sans-serif",
  monospace:
    "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace",
  serif: "Georgia, 'Times New Roman', Times, serif",
  "system-sans":
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
};

/** Human-readable labels for each Brand Kit font stack option. */
export const BRAND_KIT_FONT_LABELS: Readonly<
  Record<BrandKitFontFamily, string>
> = {
  georgia: "Georgia",
  helvetica: "Helvetica",
  monospace: "Monospace",
  serif: "Serif",
  "system-sans": "System sans-serif",
};

/** Maximum number of social links allowed in an Organization's Brand Kit. */
export const MAX_BRAND_KIT_SOCIAL_LINKS = 6;

const MIN_BRAND_KIT_MAX_HTML_KB = 20;

const MAX_BRAND_KIT_MAX_HTML_KB = 500;

/** Default Check Mode HTML size guardrail matching Gmail's 102 KB clip threshold. */
export const DEFAULT_BRAND_KIT_MAX_HTML_KB = 102;

/** Recommended presets offered in the Brand guardrails HTML size selector (stricter than or equal to Gmail's 102 KB clip limit). */
export const BRAND_KIT_MAX_HTML_KB_PRESETS = [60, 80, 90, 102] as const;

const BrandKitMaxHtmlKilobytes = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(MIN_BRAND_KIT_MAX_HTML_KB, {
    message: `Enter at least ${MIN_BRAND_KIT_MAX_HTML_KB} KB.`,
  }),
  Schema.isLessThanOrEqualTo(MAX_BRAND_KIT_MAX_HTML_KB, {
    message: `Enter at most ${MAX_BRAND_KIT_MAX_HTML_KB} KB.`,
  })
);

const MAX_BRAND_KIT_FOOTER_ADDRESS_LENGTH = 300;

const MAX_BRAND_KIT_URL_LENGTH = 2048;

const MAX_SOCIAL_LABEL_LENGTH = 40;

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/u;

const ORG_IMAGE_PATH_PATTERN = /^\/images\/[a-zA-Z0-9/_-]+$/u;

const hasControlOrWhitespace = (value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index) ?? 0;

    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }

  return false;
};

const isSafeHttpsUrl = (value: string) => {
  if (
    value.length === 0 ||
    value.length > MAX_BRAND_KIT_URL_LENGTH ||
    hasControlOrWhitespace(value) ||
    value.includes("\\")
  ) {
    return false;
  }

  const parsed = Url.fromString(value);

  if (Result.isFailure(parsed)) {
    return false;
  }

  const url = parsed.success;

  return (
    url.protocol === "https:" &&
    url.hostname.length > 0 &&
    url.username === "" &&
    url.password === ""
  );
};

const normalizePublicPagesOrigin = (
  publicPagesOrigin: string | null | undefined
) => {
  if (publicPagesOrigin === undefined || publicPagesOrigin === null) {
    return null;
  }

  const trimmed = publicPagesOrigin.trim();

  if (
    trimmed.length === 0 ||
    hasControlOrWhitespace(trimmed) ||
    trimmed.includes("\\")
  ) {
    return null;
  }

  const parsed = Url.fromString(trimmed);

  if (Result.isFailure(parsed)) {
    return null;
  }

  const originUrl = parsed.success;

  if (
    (originUrl.protocol !== "https:" && originUrl.protocol !== "http:") ||
    originUrl.hostname.length === 0 ||
    originUrl.username !== "" ||
    originUrl.password !== ""
  ) {
    return null;
  }

  return originUrl.origin;
};

/**
 * Resolves a Mailquilt-hosted `/images/...` asset path against the operator's
 * `PublicPagesUrl` origin (never a custom `public_pages_domain`, which does not
 * serve `/images/*`). Preserves valid `https://` and `http://` URLs and leaves
 * relative `/images/...` paths intact when `publicPagesOrigin` is omitted for
 * same-origin dashboard previews. Returns `null` for unsafe schemes or
 * malformed paths.
 */
export const absolutizePublicAssetUrl = (
  rawUrl: string,
  publicPagesOrigin?: string | null
) => {
  const trimmed = rawUrl.trim();

  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_BRAND_KIT_URL_LENGTH ||
    hasControlOrWhitespace(trimmed) ||
    trimmed.includes("\\")
  ) {
    return null;
  }

  if (trimmed.startsWith("/images/")) {
    if (trimmed.includes("..") || !ORG_IMAGE_PATH_PATTERN.test(trimmed)) {
      return null;
    }

    const origin = normalizePublicPagesOrigin(publicPagesOrigin);

    return origin === null ? trimmed : `${origin}${trimmed}`;
  }

  const parsed = Url.fromString(trimmed);

  if (Result.isFailure(parsed)) {
    return null;
  }

  const parsedUrl = parsed.success;

  if (
    (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") ||
    parsedUrl.hostname.length === 0 ||
    parsedUrl.username !== "" ||
    parsedUrl.password !== ""
  ) {
    return null;
  }

  return trimmed;
};

/** Returns `true` when `value` is a safe `https://` URL or uploaded `/images/...` path for a Brand Kit logo. */
export const isSafeBrandLogoUrl = (value: string) => {
  if (value.startsWith("/images/")) {
    return (
      value.length <= MAX_BRAND_KIT_URL_LENGTH &&
      !value.includes("..") &&
      ORG_IMAGE_PATH_PATTERN.test(value)
    );
  }

  return isSafeHttpsUrl(value);
};

const BrandKitHexColor = Schema.Trim.check(
  Schema.isPattern(HEX_COLOR_PATTERN, {
    message: "Enter a 6-digit hex color such as #111113.",
  })
);

const BrandKitLogoUrl = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a logo URL or leave it blank." }),
  Schema.isMaxLength(MAX_BRAND_KIT_URL_LENGTH, {
    message: `Use at most ${MAX_BRAND_KIT_URL_LENGTH} characters.`,
  }),
  noNulCharacters,
  Schema.makeFilter(isSafeBrandLogoUrl, {
    message:
      "Logo URL must be a valid https:// URL or an uploaded Mailquilt image path.",
  })
);

const BrandKitFooterAddress = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a footer address or leave it blank." }),
  Schema.isMaxLength(MAX_BRAND_KIT_FOOTER_ADDRESS_LENGTH, {
    message: `Use at most ${MAX_BRAND_KIT_FOOTER_ADDRESS_LENGTH} characters.`,
  }),
  noNulCharacters
);

const BrandKitSocialLabel = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a social link label." }),
  Schema.isMaxLength(MAX_SOCIAL_LABEL_LENGTH, {
    message: `Use at most ${MAX_SOCIAL_LABEL_LENGTH} characters.`,
  }),
  noNulCharacters
);

const BrandKitSocialUrl = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an https:// URL." }),
  Schema.isMaxLength(MAX_BRAND_KIT_URL_LENGTH, {
    message: `Use at most ${MAX_BRAND_KIT_URL_LENGTH} characters.`,
  }),
  noNulCharacters,
  Schema.makeFilter(isSafeHttpsUrl, {
    message: "Social links must be valid https:// URLs.",
  })
);

const BrandKitSocialLinkSchema = Schema.Struct({
  label: BrandKitSocialLabel,
  url: BrandKitSocialUrl,
});

const BrandKitSocialLinks = Schema.Array(BrandKitSocialLinkSchema).check(
  Schema.isMaxLength(MAX_BRAND_KIT_SOCIAL_LINKS, {
    message: `Add at most ${MAX_BRAND_KIT_SOCIAL_LINKS} social links.`,
  })
);

/**
 * Organization-level brand identity and Check Mode guardrails applied as
 * defaults in Mailquilt's Markdown and visual email renderers.
 */
export const BrandKitSchema = Schema.Struct({
  accentColor: Schema.NullOr(BrandKitHexColor),
  backgroundColor: Schema.NullOr(BrandKitHexColor),
  enforceBrandInCheck: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(true))
  ),
  fontFamily: BrandKitFontFamilySchema,
  footerAddress: Schema.NullOr(BrandKitFooterAddress),
  lockEmailStyleForMembers: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false))
  ),
  logoUrl: Schema.NullOr(BrandKitLogoUrl),
  maxHtmlKilobytes: Schema.NullOr(BrandKitMaxHtmlKilobytes).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(DEFAULT_BRAND_KIT_MAX_HTML_KB))
  ),
  primaryColor: Schema.NullOr(BrandKitHexColor),
  socialLinks: BrandKitSocialLinks,
  textColor: Schema.NullOr(BrandKitHexColor),
});

export type BrandKit = typeof BrandKitSchema.Type;

/** Default styling tokens used when an Organization has not configured a Brand Kit. */
export const DEFAULT_BRAND_KIT = {
  accentColor: "#d4380f",
  backgroundColor: "#f4f4f5",
  enforceBrandInCheck: true,
  fontFamily: "system-sans",
  footerAddress: null,
  lockEmailStyleForMembers: false,
  logoUrl: null,
  maxHtmlKilobytes: DEFAULT_BRAND_KIT_MAX_HTML_KB,
  primaryColor: "#111113",
  socialLinks: [],
  textColor: "#18181b",
} as const satisfies BrandKit;

/** Resolves a nullable Brand Kit into concrete email rendering colors, font stack, and guardrails. */
export const resolveBrandKitStyles = (
  brandKit: BrandKit | null | undefined
) => {
  const effective = brandKit ?? DEFAULT_BRAND_KIT;

  return {
    accentColor: effective.accentColor ?? DEFAULT_BRAND_KIT.accentColor,
    backgroundColor:
      effective.backgroundColor ?? DEFAULT_BRAND_KIT.backgroundColor,
    enforceBrandInCheck: effective.enforceBrandInCheck,
    fontFamily: effective.fontFamily,
    fontStack: BRAND_KIT_FONT_STACKS[effective.fontFamily],
    footerAddress: effective.footerAddress,
    lockEmailStyleForMembers: effective.lockEmailStyleForMembers,
    logoUrl: effective.logoUrl,
    maxHtmlKilobytes: effective.maxHtmlKilobytes,
    primaryColor: effective.primaryColor ?? DEFAULT_BRAND_KIT.primaryColor,
    socialLinks: effective.socialLinks,
    textColor: effective.textColor ?? DEFAULT_BRAND_KIT.textColor,
  };
};
