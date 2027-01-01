import { Schema } from "effect";

/** Organization-wide default tracking privacy profile for Quebec Law 25 and French CNIL compliance. */
export const TrackingPrivacyProfileSchema = Schema.Literals([
  "standard",
  "strict_default_off",
]);

export type TrackingPrivacyProfile = typeof TrackingPrivacyProfileSchema.Type;

interface EffectiveTrackingConsent {
  readonly clickAllowed: boolean;
  readonly openAllowed: boolean;
}

/**
 * Resolves effective per-recipient open-pixel and click-profiling permissions:
 * - `standard` Org profile: `null` inherits `true` (campaign/automation setting decides).
 * - `strict_default_off` Org profile: `null` inherits `false` (must explicitly opt in with `true`).
 */
export const resolveEffectiveTrackingConsent = (input: {
  readonly clickProfilingAllowed: boolean | null | undefined;
  readonly openPixelAllowed: boolean | null | undefined;
  readonly trackingPrivacyProfile: TrackingPrivacyProfile | null | undefined;
}) => {
  const defaultAllowed = input.trackingPrivacyProfile !== "strict_default_off";

  return {
    clickAllowed: input.clickProfilingAllowed ?? defaultAllowed,
    openAllowed: input.openPixelAllowed ?? defaultAllowed,
  } satisfies EffectiveTrackingConsent;
};

const TRUE_CSV_TRACKING_VALUES = new Set([
  "true",
  "1",
  "yes",
  "on",
  "opted_in",
  "allowed",
]);

const FALSE_CSV_TRACKING_VALUES = new Set([
  "false",
  "0",
  "no",
  "off",
  "opted_out",
  "denied",
]);

/**
 * Parses a CSV cell into a tracking consent update:
 * - blank cells return `undefined` (leave existing Contact preferences untouched)
 * - `"default"`, `"inherit"`, or `"null"` return `null` (reset to Org default profile)
 * - truthy/falsy literals return `true` / `false`
 */
export const parseCsvTrackingConsentValue = (raw: string) => {
  const normalized = raw.trim().toLowerCase();

  if (normalized === "") {
    return { ok: true as const, value: undefined };
  }

  if (
    normalized === "default" ||
    normalized === "inherit" ||
    normalized === "null"
  ) {
    return { ok: true as const, value: null };
  }

  if (TRUE_CSV_TRACKING_VALUES.has(normalized)) {
    return { ok: true as const, value: true };
  }

  if (FALSE_CSV_TRACKING_VALUES.has(normalized)) {
    return { ok: true as const, value: false };
  }

  return {
    detail: "Expected true/false, yes/no, 1/0, on/off, default, or blank.",
    ok: false as const,
  };
};

/** Stored metadata for `tracking_consent_updated` rows in `contact_consent_events`. */
export const TrackingConsentEventMetadataSchema = Schema.Struct({
  clickProfilingAllowed: Schema.NullOr(Schema.Boolean),
  openPixelAllowed: Schema.NullOr(Schema.Boolean),
  previousClickProfilingAllowed: Schema.NullOr(Schema.Boolean),
  previousOpenPixelAllowed: Schema.NullOr(Schema.Boolean),
});
