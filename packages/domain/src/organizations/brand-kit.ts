import { Result, Schema } from "effect";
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

const isSafeBrandLogoUrl = (value: string) => {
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
 * Organization-level brand identity applied as defaults in Mailquilt's
 * Markdown and visual email renderers.
 */
export const BrandKitSchema = Schema.Struct({
  accentColor: Schema.NullOr(BrandKitHexColor),
  backgroundColor: Schema.NullOr(BrandKitHexColor),
  fontFamily: BrandKitFontFamilySchema,
  footerAddress: Schema.NullOr(BrandKitFooterAddress),
  logoUrl: Schema.NullOr(BrandKitLogoUrl),
  primaryColor: Schema.NullOr(BrandKitHexColor),
  socialLinks: BrandKitSocialLinks,
  textColor: Schema.NullOr(BrandKitHexColor),
});

export type BrandKit = typeof BrandKitSchema.Type;

/** Default styling tokens used when an Organization has not configured a Brand Kit. */
export const DEFAULT_BRAND_KIT = {
  accentColor: "#d4380f",
  backgroundColor: "#f4f4f5",
  fontFamily: "system-sans",
  footerAddress: null,
  logoUrl: null,
  primaryColor: "#111113",
  socialLinks: [],
  textColor: "#18181b",
} as const satisfies BrandKit;

/** Resolves a nullable Brand Kit into concrete email rendering colors and font stack. */
export const resolveBrandKitStyles = (
  brandKit: BrandKit | null | undefined
) => {
  const effective = brandKit ?? DEFAULT_BRAND_KIT;

  return {
    accentColor: effective.accentColor ?? DEFAULT_BRAND_KIT.accentColor,
    backgroundColor:
      effective.backgroundColor ?? DEFAULT_BRAND_KIT.backgroundColor,
    fontFamily: effective.fontFamily,
    fontStack: BRAND_KIT_FONT_STACKS[effective.fontFamily],
    footerAddress: effective.footerAddress,
    logoUrl: effective.logoUrl,
    primaryColor: effective.primaryColor ?? DEFAULT_BRAND_KIT.primaryColor,
    socialLinks: effective.socialLinks,
    textColor: effective.textColor ?? DEFAULT_BRAND_KIT.textColor,
  };
};
