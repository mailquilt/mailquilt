import { Schema } from "effect";

import { noNulCharacters } from "../shared/no-nul-characters.ts";

const MAX_LANDING_PATH_LENGTH = 200;
const MAX_REFERRER_HOST_LENGTH = 120;
const MAX_UTM_TAG_LENGTH = 80;
const MAX_UTM_CAMPAIGN_LENGTH = 120;
const MAX_SELF_REPORTED_SOURCE_LENGTH = 200;

const SAFE_LANDING_PATH_RE = /^\/[^\s?#\p{Cc}]*$/u;

const SAFE_HOSTNAME_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/u;

const AI_SEARCH_HOSTS = new Set([
  "chatgpt.com",
  "chat.openai.com",
  "claude.ai",
  "copilot.microsoft.com",
  "deepseek.com",
  "gemini.google.com",
  "grok.com",
  "meta.ai",
  "perplexity.ai",
  "phind.com",
  "you.com",
]);

const AI_SEARCH_UTM_SOURCES = new Set([
  "chatgpt",
  "chatgpt.com",
  "claude",
  "claude.ai",
  "copilot",
  "copilot.microsoft.com",
  "deepseek",
  "deepseek.com",
  "gemini",
  "gemini.google.com",
  "grok",
  "grok.com",
  "meta.ai",
  "perplexity",
  "perplexity.ai",
  "phind",
  "phind.com",
  "you.com",
]);

const ORGANIC_SEARCH_HOSTS = new Set([
  "bing.com",
  "duckduckgo.com",
  "ecosia.org",
  "kagi.com",
  "search.brave.com",
  "search.yahoo.com",
]);

const DEVELOPER_HOSTS = new Set([
  "dev.to",
  "github.com",
  "hub.docker.com",
  "lobste.rs",
  "news.ycombinator.com",
  "npmjs.com",
  "stackoverflow.com",
]);

const SOCIAL_HOSTS = new Set([
  "bsky.app",
  "linkedin.com",
  "mastodon.social",
  "reddit.com",
  "twitter.com",
  "x.com",
  "youtu.be",
  "youtube.com",
]);

const matchesHostOrSubdomain = (
  host: string,
  exactSet: ReadonlySet<string>
) => {
  if (exactSet.has(host)) {
    return true;
  }

  for (const domain of exactSet) {
    if (host.endsWith(`.${domain}`)) {
      return true;
    }
  }

  return false;
};

const isGoogleSearchHost = (host: string) =>
  host === "google.com" ||
  host === "www.google.com" ||
  /^www\.google\.[a-z]{2,3}(?:\.[a-z]{2})?$/u.test(host) ||
  /^google\.[a-z]{2,3}(?:\.[a-z]{2})?$/u.test(host);

const isYandexSearchHost = (host: string) =>
  host === "yandex.com" ||
  host === "yandex.ru" ||
  host === "www.yandex.com" ||
  host === "www.yandex.ru";

const isAiSearchHost = (host: string) =>
  matchesHostOrSubdomain(host, AI_SEARCH_HOSTS);

const AcquisitionChannelSchema = Schema.Literals([
  "ai_search",
  "organic_search",
  "developer",
  "social",
  "campaign",
  "referral",
  "direct",
]);

const AcquisitionLandingPath = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Landing path must not be empty." }),
  Schema.isMaxLength(MAX_LANDING_PATH_LENGTH, {
    message: `Use at most ${MAX_LANDING_PATH_LENGTH} characters.`,
  }),
  Schema.isPattern(SAFE_LANDING_PATH_RE, {
    message: "Landing path must start with / without query or hash.",
  }),
  noNulCharacters
);

const AcquisitionReferrerHost = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Referrer host must not be empty." }),
  Schema.isMaxLength(MAX_REFERRER_HOST_LENGTH, {
    message: `Use at most ${MAX_REFERRER_HOST_LENGTH} characters.`,
  }),
  Schema.isPattern(SAFE_HOSTNAME_RE, {
    message: "Referrer host must be a lowercase domain name.",
  }),
  noNulCharacters
);

const AcquisitionUtmTag = Schema.Trim.check(
  Schema.isNonEmpty({ message: "UTM tag must not be empty." }),
  Schema.isMaxLength(MAX_UTM_TAG_LENGTH, {
    message: `Use at most ${MAX_UTM_TAG_LENGTH} characters.`,
  }),
  noNulCharacters
);

const AcquisitionUtmCampaign = Schema.Trim.check(
  Schema.isNonEmpty({ message: "UTM campaign must not be empty." }),
  Schema.isMaxLength(MAX_UTM_CAMPAIGN_LENGTH, {
    message: `Use at most ${MAX_UTM_CAMPAIGN_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Optional free-text response to "How did you hear about Mailquilt?". */
export const SelfReportedSource = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter how you heard about Mailquilt." }),
  Schema.isMaxLength(MAX_SELF_REPORTED_SOURCE_LENGTH, {
    message: `Use at most ${MAX_SELF_REPORTED_SOURCE_LENGTH} characters.`,
  }),
  noNulCharacters
);

/**
 * First-touch marketing and self-reported acquisition attribution captured once
 * on a hosted Billing Account during initial Organization creation.
 */
export const AcquisitionAttributionSchema = Schema.Struct({
  channel: AcquisitionChannelSchema,
  landingPath: Schema.NullOr(AcquisitionLandingPath),
  referrerHost: Schema.NullOr(AcquisitionReferrerHost),
  selfReportedSource: Schema.NullOr(SelfReportedSource),
  utmCampaign: Schema.NullOr(AcquisitionUtmCampaign),
  utmMedium: Schema.NullOr(AcquisitionUtmTag),
  utmSource: Schema.NullOr(AcquisitionUtmTag),
});

export type AcquisitionAttribution = typeof AcquisitionAttributionSchema.Type;

/** Classify a normalized referrer host and UTM source into an acquisition channel bucket. */
export const classifyAcquisitionChannel = (input: {
  readonly referrerHost?: string | null | undefined;
  readonly utmSource?: string | null | undefined;
}) => {
  const host = (input.referrerHost ?? "").trim().toLowerCase();
  const utmSource = (input.utmSource ?? "").trim().toLowerCase();

  if (host.length > 0) {
    if (isAiSearchHost(host)) {
      return "ai_search" as const;
    }

    if (
      isGoogleSearchHost(host) ||
      isYandexSearchHost(host) ||
      matchesHostOrSubdomain(host, ORGANIC_SEARCH_HOSTS)
    ) {
      return "organic_search" as const;
    }

    if (matchesHostOrSubdomain(host, DEVELOPER_HOSTS)) {
      return "developer" as const;
    }

    if (matchesHostOrSubdomain(host, SOCIAL_HOSTS)) {
      return "social" as const;
    }

    if (AI_SEARCH_UTM_SOURCES.has(utmSource)) {
      return "ai_search" as const;
    }

    return "referral" as const;
  }

  if (AI_SEARCH_UTM_SOURCES.has(utmSource)) {
    return "ai_search" as const;
  }

  if (utmSource.length > 0) {
    return "campaign" as const;
  }

  return "direct" as const;
};

const cleanOptionalText = (
  raw: string | null | undefined,
  maxLength: number
) => {
  const cleaned = (raw ?? "")
    .replaceAll("\0", "")
    .trim()
    .slice(0, maxLength)
    .trim();

  return cleaned.length > 0 ? cleaned : null;
};

/** Sanitize a raw landing path string to a clean pathname without query or fragment. */
export const sanitizeLandingPath = (raw: string | null | undefined) => {
  const trimmed = (raw ?? "").trim();

  if (!trimmed.startsWith("/")) {
    return null;
  }

  const [beforeQuery] = trimmed.split(/[?#]/u);
  const cleaned = (beforeQuery ?? "").slice(0, MAX_LANDING_PATH_LENGTH);

  return SAFE_LANDING_PATH_RE.test(cleaned) ? cleaned : null;
};

const extractHostnameFromUrlString = (value: string) => {
  const withoutScheme = value.startsWith("https://")
    ? value.slice("https://".length)
    : value.slice("http://".length);

  const authorityEnd = withoutScheme.search(/[/?#]/u);

  const authority =
    authorityEnd === -1 ? withoutScheme : withoutScheme.slice(0, authorityEnd);

  if (authority.includes("@")) {
    return null;
  }

  const colonIndex = authority.indexOf(":");

  return colonIndex === -1 ? authority : authority.slice(0, colonIndex);
};

/** Sanitize a raw hostname or URL string to a lowercase domain name. */
export const sanitizeReferrerHost = (raw: string | null | undefined) => {
  const trimmed = (raw ?? "").trim();

  if (trimmed.length === 0) {
    return null;
  }

  let candidate = trimmed.toLowerCase();

  if (candidate.startsWith("http://") || candidate.startsWith("https://")) {
    const extracted = extractHostnameFromUrlString(candidate);

    if (extracted === null) {
      return null;
    }

    candidate = extracted;
  }

  if (candidate.endsWith(".")) {
    candidate = candidate.slice(0, -1);
  }

  if (
    candidate.length === 0 ||
    candidate.length > MAX_REFERRER_HOST_LENGTH ||
    !SAFE_HOSTNAME_RE.test(candidate)
  ) {
    return null;
  }

  return candidate;
};

/**
 * Normalize raw browser/onboarding inputs into a valid `AcquisitionAttribution`,
 * or return `null` when every field is empty.
 */
export const buildAcquisitionAttribution = (input: {
  readonly landingPath?: string | null | undefined;
  readonly referrerHost?: string | null | undefined;
  readonly selfReportedSource?: string | null | undefined;
  readonly utmCampaign?: string | null | undefined;
  readonly utmMedium?: string | null | undefined;
  readonly utmSource?: string | null | undefined;
}) => {
  const landingPath = sanitizeLandingPath(input.landingPath);
  const referrerHost = sanitizeReferrerHost(input.referrerHost);

  const selfReportedSource = cleanOptionalText(
    input.selfReportedSource,
    MAX_SELF_REPORTED_SOURCE_LENGTH
  );

  const utmSource = cleanOptionalText(input.utmSource, MAX_UTM_TAG_LENGTH);
  const utmMedium = cleanOptionalText(input.utmMedium, MAX_UTM_TAG_LENGTH);

  const utmCampaign = cleanOptionalText(
    input.utmCampaign,
    MAX_UTM_CAMPAIGN_LENGTH
  );

  if (
    landingPath === null &&
    referrerHost === null &&
    selfReportedSource === null &&
    utmSource === null &&
    utmMedium === null &&
    utmCampaign === null
  ) {
    return null;
  }

  return {
    channel: classifyAcquisitionChannel({ referrerHost, utmSource }),
    landingPath,
    referrerHost,
    selfReportedSource,
    utmCampaign,
    utmMedium,
    utmSource,
  };
};
