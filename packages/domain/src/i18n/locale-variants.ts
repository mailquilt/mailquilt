import { Schema } from "effect";

import {
  CampaignHtml,
  campaignHtmlBytes,
  CampaignMarkdown,
  CampaignPreheader,
  CampaignSubject,
  MAX_CAMPAIGN_HTML_BYTES,
} from "../campaigns/campaign-primitives.ts";
import type { CampaignFormat } from "../campaigns/campaign-primitives.ts";
import { Count } from "../shared/count.ts";
import { renderMarkdownEmailHtml } from "../templates/markdown-email.ts";
import {
  DEFAULT_RECIPIENT_LOCALE,
  RecipientLocaleSchema,
} from "./recipient-locales.ts";
import type { RecipientLocale } from "./recipient-locales.ts";

/** Maximum number of non-default locale variants allowed on one Template or Campaign. */
export const MAX_LOCALE_VARIANTS = 20;

const MAX_LOCALE_VARIANT_SOURCE_BYTES = 512 * 1024;
const MAX_LOCALE_VARIANT_TEXT_BYTES = 256 * 1024;

const VariantMjml = Schema.String.check(
  Schema.isNonEmpty({ message: "Enter the variant’s MJML." }),
  Schema.makeFilter((value) => !value.includes("\0"), {
    message: "Remove invalid NUL characters.",
  }),
  Schema.makeFilter(
    (mjml) => campaignHtmlBytes(mjml) <= MAX_LOCALE_VARIANT_SOURCE_BYTES,
    { message: "The MJML is too large to save. Keep it under 512 KB." }
  )
);

const VariantText = Schema.String.check(
  Schema.makeFilter((value) => !value.includes("\0"), {
    message: "Remove invalid NUL characters.",
  }),
  Schema.makeFilter(
    (text) => campaignHtmlBytes(text) <= MAX_LOCALE_VARIANT_TEXT_BYTES,
    { message: "The plain text is too large to save. Keep it under 256 KB." }
  )
);

/** One non-default localized variant stored on a Template or immutable TemplateVersion. */
export class TemplateLocaleVariant extends Schema.Class<TemplateLocaleVariant>(
  "TemplateLocaleVariant"
)({
  html: CampaignHtml,
  locale: RecipientLocaleSchema,
  markdown: Schema.NullOr(CampaignMarkdown),
  mjml: Schema.NullOr(VariantMjml),
  preheader: Schema.NullOr(CampaignPreheader),
  subject: Schema.NullOr(CampaignSubject),
  text: VariantText,
}) {}

/** Input payload for one non-default Template locale variant. */
export const TemplateLocaleVariantInput = Schema.Struct({
  html: Schema.optionalKey(CampaignHtml),
  locale: RecipientLocaleSchema,
  markdown: Schema.optionalKey(Schema.NullOr(CampaignMarkdown)),
  mjml: Schema.optionalKey(Schema.NullOr(VariantMjml)),
  preheader: Schema.optionalKey(Schema.NullOr(CampaignPreheader)),
  subject: Schema.optionalKey(Schema.NullOr(CampaignSubject)),
  text: Schema.optionalKey(Schema.NullOr(VariantText)),
});

export type TemplateLocaleVariantInputValue =
  typeof TemplateLocaleVariantInput.Type;

/** Lightweight per-locale metadata returned on `CampaignSummary` and stored in `campaigns.locale_variants_json`. */
export class CampaignLocaleVariantSummary extends Schema.Class<CampaignLocaleVariantSummary>(
  "CampaignLocaleVariantSummary"
)({
  locale: RecipientLocaleSchema,
  preheader: Schema.NullOr(CampaignPreheader),
  subject: CampaignSubject,
}) {}

/** Stored non-default variant body payload persisted in `campaigns.locale_variant_content_json`. */
export class CampaignLocaleVariantContent extends Schema.Class<CampaignLocaleVariantContent>(
  "CampaignLocaleVariantContent"
)({
  html: CampaignHtml,
  locale: RecipientLocaleSchema,
  markdown: Schema.NullOr(CampaignMarkdown),
}) {}

/** Full non-default localized variant returned on `Campaign.localeVariants`. */
export class CampaignLocaleVariant extends Schema.Class<CampaignLocaleVariant>(
  "CampaignLocaleVariant"
)({
  html: CampaignHtml,
  locale: RecipientLocaleSchema,
  markdown: Schema.NullOr(CampaignMarkdown),
  preheader: Schema.NullOr(CampaignPreheader),
  subject: CampaignSubject,
}) {}

/** Input payload for one non-default Campaign locale variant. */
export const CampaignLocaleVariantInput = Schema.Struct({
  html: Schema.optionalKey(CampaignHtml),
  locale: RecipientLocaleSchema,
  markdown: Schema.optionalKey(Schema.NullOr(CampaignMarkdown)),
  preheader: Schema.optionalKey(Schema.NullOr(CampaignPreheader)),
  subject: CampaignSubject,
});

export type CampaignLocaleVariantInputValue =
  typeof CampaignLocaleVariantInput.Type;

/** Per-locale recipient delivery breakdown entry returned by Campaign preflight. */
export class LocalePreflightBreakdownEntry extends Schema.Class<LocalePreflightBreakdownEntry>(
  "LocalePreflightBreakdownEntry"
)({
  exactCount: Count,
  fallbackCount: Count,
  isDefault: Schema.Boolean,
  locale: RecipientLocaleSchema,
  prefixCount: Count,
  samplePrefixLocale: Schema.NullOr(Schema.String),
  totalCount: Count,
}) {}

/** Per-locale clip and subject readiness entry returned by Campaign preflight. */
export class LocalePreflightReadinessEntry extends Schema.Class<LocalePreflightReadinessEntry>(
  "LocalePreflightReadinessEntry"
)({
  clipStatus: Schema.Literals(["ok", "warning", "clipping"]),
  estimatedDeliveredBytes: Schema.Int,
  hasSubject: Schema.Boolean,
  htmlBytes: Schema.Int,
  isDefault: Schema.Boolean,
  locale: RecipientLocaleSchema,
}) {}

/** Checks that variant locales are unique, bounded by `MAX_LOCALE_VARIANTS`, and exclude `defaultLocale`. */
export const hasValidLocaleVariantKeys = (
  defaultLocale: RecipientLocale | undefined,
  variants: readonly { readonly locale: RecipientLocale }[] | undefined
) => {
  if (variants === undefined || variants.length === 0) {
    return true;
  }

  if (variants.length > MAX_LOCALE_VARIANTS) {
    return false;
  }

  const effectiveDefault = defaultLocale ?? DEFAULT_RECIPIENT_LOCALE;
  const seen = new Set<RecipientLocale>();

  for (const variant of variants) {
    if (variant.locale === effectiveDefault || seen.has(variant.locale)) {
      return false;
    }

    seen.add(variant.locale);
  }

  return true;
};

/** Validates source/HTML fields of every Campaign locale variant against the Campaign's authoring format. */
export const matchesCampaignLocaleVariantSources = (
  format: CampaignFormat | undefined,
  variants: readonly CampaignLocaleVariantInputValue[] | undefined
) => {
  if (variants === undefined || variants.length === 0) {
    return true;
  }

  const effectiveFormat = format ?? "html";

  for (const variant of variants) {
    const hasHtml = variant.html !== undefined;

    const hasMarkdown =
      variant.markdown !== undefined && variant.markdown !== null;

    if (effectiveFormat === "markdown") {
      if (!hasMarkdown) {
        return false;
      }

      if (
        campaignHtmlBytes(renderMarkdownEmailHtml(variant.markdown)) >
        MAX_CAMPAIGN_HTML_BYTES
      ) {
        return false;
      }
    } else if (!hasHtml || hasMarkdown) {
      return false;
    }
  }

  return true;
};

/** Validates source/HTML fields of every Template locale variant against the Template's authoring format. */
export const matchesTemplateLocaleVariantSources = (
  format: "visual" | "html" | "mjml" | "markdown",
  variants: readonly TemplateLocaleVariantInputValue[] | undefined
) => {
  if (variants === undefined || variants.length === 0) {
    return true;
  }

  for (const variant of variants) {
    const hasHtml = variant.html !== undefined;

    const hasMarkdown =
      variant.markdown !== undefined && variant.markdown !== null;

    const hasMjml = variant.mjml !== undefined && variant.mjml !== null;

    if (format === "mjml") {
      if (!hasMjml || !hasHtml || hasMarkdown) {
        return false;
      }
    } else if (format === "markdown") {
      if (!hasMarkdown || hasMjml) {
        return false;
      }

      if (
        campaignHtmlBytes(renderMarkdownEmailHtml(variant.markdown)) >
        MAX_CAMPAIGN_HTML_BYTES
      ) {
        return false;
      }
    } else if (!hasHtml || hasMarkdown || hasMjml) {
      return false;
    }
  }

  return true;
};
