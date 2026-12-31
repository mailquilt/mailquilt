import { sanitizeLandingPath, sanitizeReferrerHost } from "@repo/domain";
import { Option, Schema } from "effect";

const ACQUISITION_STORAGE_KEY = "mailquilt.acquisition.v1";

const StoredAttributionSchema = Schema.Struct({
  landingPath: Schema.NullOr(Schema.String),
  referrerHost: Schema.NullOr(Schema.String),
  utmCampaign: Schema.NullOr(Schema.String),
  utmMedium: Schema.NullOr(Schema.String),
  utmSource: Schema.NullOr(Schema.String),
});

type StoredAttribution = typeof StoredAttributionSchema.Type;

const decodeStoredAttribution = Schema.decodeUnknownOption(
  Schema.fromJsonString(StoredAttributionSchema)
);

const cleanParam = (raw: string | null, maxLength: number) => {
  const cleaned = (raw ?? "")
    .replaceAll("\0", "")
    .trim()
    .slice(0, maxLength)
    .trim();

  return cleaned.length > 0 ? cleaned : null;
};

/** Reads any saved first-touch acquisition metadata from `localStorage`. */
export const readFirstTouchAttribution = () => {
  try {
    const raw = localStorage.getItem(ACQUISITION_STORAGE_KEY);

    if (raw === null) {
      return null;
    }

    const decoded = decodeStoredAttribution(raw);

    return Option.isSome(decoded) ? decoded.value : null;
  } catch {
    return null;
  }
};

/** Clears stored first-touch acquisition metadata once persisted to the Billing Account. */
export const clearFirstTouchAttribution = () => {
  try {
    localStorage.removeItem(ACQUISITION_STORAGE_KEY);

    return true;
  } catch {
    return false;
  }
};

const SECOND_LEVEL_PUBLIC_LABELS = new Set([
  "ac",
  "co",
  "com",
  "edu",
  "gov",
  "net",
  "org",
]);

const stripLeadingSubdomain = (host: string) => {
  const dotIndex = host.indexOf(".");

  return dotIndex > 0 ? host.slice(dotIndex + 1) : host;
};

const isPublicSecondLevelSuffix = (domain: string) => {
  const parts = domain.split(".");

  return (
    parts.length === 2 &&
    SECOND_LEVEL_PUBLIC_LABELS.has(parts[0] ?? "") &&
    (parts[1] ?? "").length === 2
  );
};

const isSameSiteHost = (referrerHost: string, currentHost: string) => {
  if (referrerHost === currentHost) {
    return true;
  }

  if (
    currentHost.endsWith(`.${referrerHost}`) ||
    referrerHost.endsWith(`.${currentHost}`)
  ) {
    return true;
  }

  const currentParent = stripLeadingSubdomain(currentHost);
  const referrerParent = stripLeadingSubdomain(referrerHost);

  return (
    currentParent.includes(".") &&
    !isPublicSecondLevelSuffix(currentParent) &&
    currentParent === referrerParent
  );
};

const extractExternalReferrerHost = (
  rawReferrer: string | null,
  currentHostname: string
) => {
  const host = sanitizeReferrerHost(rawReferrer);

  if (host === null || isSameSiteHost(host, currentHostname.toLowerCase())) {
    return null;
  }

  return host;
};

/**
 * Captures first-touch marketing landing path, external referrer host, and UTM
 * tags once into `localStorage` so they survive email verification or OAuth
 * redirects before the user creates their first hosted Organization.
 */
export const captureFirstTouchAttribution = (
  locationHref: string = window.location.href,
  documentReferrer: string = document.referrer
) => {
  const existing = readFirstTouchAttribution();

  if (existing !== null) {
    return existing;
  }

  const parsed = URL.parse(locationHref);

  if (parsed === null) {
    return null;
  }

  const params = parsed.searchParams;
  const landingPath = sanitizeLandingPath(params.get("mq_lp"));

  const queryReferrerHost = extractExternalReferrerHost(
    params.get("mq_ref"),
    parsed.hostname
  );

  const referrerHost = params.has("mq_lp")
    ? queryReferrerHost
    : (queryReferrerHost ??
      extractExternalReferrerHost(documentReferrer, parsed.hostname));

  const utmSource = cleanParam(params.get("utm_source"), 80);
  const utmMedium = cleanParam(params.get("utm_medium"), 80);
  const utmCampaign = cleanParam(params.get("utm_campaign"), 120);

  if (
    landingPath === null &&
    referrerHost === null &&
    utmSource === null &&
    utmMedium === null &&
    utmCampaign === null
  ) {
    return null;
  }

  const record: StoredAttribution = {
    landingPath,
    referrerHost,
    utmCampaign,
    utmMedium,
    utmSource,
  };

  try {
    localStorage.setItem(ACQUISITION_STORAGE_KEY, JSON.stringify(record));
  } catch {
    return record;
  }

  return record;
};
