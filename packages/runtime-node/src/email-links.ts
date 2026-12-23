import {
  AbuseContact,
  DeploymentMode,
  normalizeDnsHostname,
  OperatorPostalAddress,
  PublicPagesUrl,
  PublicUrl,
  signedTokensLayer,
  TlsAllowConfig,
  TrackingDomainConfig,
} from "@repo/core";
import { DomainName, EmailAddress } from "@repo/domain";
import { Config, Effect, Layer, Option, Redacted, Schema } from "effect";

const isValidEmailAddress = Schema.is(EmailAddress);

const decodeDomainName = Schema.decodeUnknownOption(DomainName);

const parseHttpUrl = (value: string, name: string) => {
  const trimmed = value.trim();

  if (trimmed === "") {
    return Effect.die(
      new Error(`${name} must be an absolute http or https URL`)
    );
  }

  const parsed = URL.parse(trimmed);

  if (
    parsed === null ||
    (parsed.protocol !== "https:" && parsed.protocol !== "http:")
  ) {
    return Effect.die(
      new Error(`${name} must be an absolute http or https URL`)
    );
  }

  return Effect.succeed(parsed);
};

const parseOptionalAbuseEmail = (raw: Option.Option<string>) => {
  const trimmed = raw.pipe(
    Option.map((value) => value.trim()),
    Option.filter((value) => value.length > 0)
  );

  if (Option.isSome(trimmed) && !isValidEmailAddress(trimmed.value)) {
    return Effect.die(new Error("ABUSE_EMAIL must be a valid email address"));
  }

  return Effect.succeed(trimmed);
};

const parseTrackingCnameTarget = (
  raw: Option.Option<string>,
  fallbackHostname: string
) => {
  if (Option.isNone(raw)) {
    return Effect.succeed(normalizeDnsHostname(fallbackHostname));
  }

  const normalized = normalizeDnsHostname(raw.value);

  if (normalized === "") {
    return Effect.die(
      new Error("TRACKING_CNAME_TARGET must be a valid hostname")
    );
  }

  const decoded = decodeDomainName(normalized);

  if (Option.isNone(decoded)) {
    return Effect.die(
      new Error("TRACKING_CNAME_TARGET must be a valid hostname")
    );
  }

  return Effect.succeed(decoded.value);
};

const parseOptionalTlsAllowSecret = (
  raw: Option.Option<Redacted.Redacted<string>>
) => {
  if (Option.isNone(raw)) {
    return Effect.succeed(Option.none<Redacted.Redacted<string>>());
  }

  const value = Redacted.value(raw.value);

  if (value === "") {
    return Effect.succeed(Option.none<Redacted.Redacted<string>>());
  }

  const trimmed = value.trim();

  if (trimmed === "") {
    return Effect.die(
      new Error("TLS_ALLOW_SECRET must not be blank whitespace")
    );
  }

  return Effect.succeed(Option.some(Redacted.make(trimmed)));
};

/**
 * What links in emails, public pages, and custom Tracking Domains need:
 * `SignedTokens` keyed from `ENCRYPTION_KEYS` (ADR 0016), `PublicUrl` from
 * `APP_URL`, `PublicPagesUrl` from optional `PUBLIC_PAGES_URL` (falling back
 * to `APP_URL`, or required with a distinct hostname when
 * `MAILQUILT_HOSTED=true`), `TrackingDomainConfig` from optional
 * `TRACKING_CNAME_TARGET` (defaulting to `PUBLIC_PAGES_URL` hostname),
 * `TlsAllowConfig` from optional `TLS_ALLOW_SECRET`, and optional
 * `AbuseContact` from `ABUSE_EMAIL`.
 */
export const EmailLinksFromEnv = Layer.unwrap(
  Effect.gen(function* emailLinksFromEnv() {
    const keys = yield* Config.Redacted("ENCRYPTION_KEYS");
    const { hosted } = yield* DeploymentMode;

    const appUrl = yield* parseHttpUrl(
      yield* Config.NonEmptyString("APP_URL"),
      "APP_URL"
    );

    const rawPublicPagesUrl = yield* Config.option(
      Config.NonEmptyString("PUBLIC_PAGES_URL")
    );

    const publicPagesUrl = Option.isSome(rawPublicPagesUrl)
      ? yield* parseHttpUrl(rawPublicPagesUrl.value, "PUBLIC_PAGES_URL")
      : appUrl;

    // WARNING: cookies are scoped by hostname, not port (RFC 6265), so compare hostnames rather than origins.
    const separateDomain =
      publicPagesUrl.hostname.toLowerCase() !== appUrl.hostname.toLowerCase();

    if (hosted && !separateDomain) {
      return yield* Effect.die(
        new Error(
          "MAILQUILT_HOSTED=true requires PUBLIC_PAGES_URL to be set to a distinct hostname from APP_URL"
        )
      );
    }

    const rawTrackingCnameTarget = yield* Config.option(
      Config.NonEmptyString("TRACKING_CNAME_TARGET")
    );

    const cnameTarget = yield* parseTrackingCnameTarget(
      rawTrackingCnameTarget,
      publicPagesUrl.hostname
    );

    const rawTlsAllowSecret = yield* Config.option(
      Config.Redacted("TLS_ALLOW_SECRET")
    );

    const tlsAllowSecret =
      yield* parseOptionalTlsAllowSecret(rawTlsAllowSecret);

    const rawAbuseEmail = yield* Config.option(
      Config.NonEmptyString("ABUSE_EMAIL")
    );

    const abuseEmail = yield* parseOptionalAbuseEmail(rawAbuseEmail);

    const rawOperatorPostalAddress = yield* Config.option(
      Config.NonEmptyString("OPERATOR_POSTAL_ADDRESS")
    );

    const operatorPostalAddress = rawOperatorPostalAddress.pipe(
      Option.map((value) => value.trim()),
      Option.filter((value) => value.length > 0)
    );

    return Layer.mergeAll(
      signedTokensLayer(keys),
      Layer.succeed(PublicUrl, { origin: appUrl.origin }),
      Layer.succeed(PublicPagesUrl, {
        origin: publicPagesUrl.origin,
        separateDomain,
      }),
      Layer.succeed(TrackingDomainConfig, { cnameTarget }),
      Layer.succeed(TlsAllowConfig, { secret: tlsAllowSecret }),
      Layer.succeed(AbuseContact, { email: abuseEmail }),
      Layer.succeed(OperatorPostalAddress, { address: operatorPostalAddress })
    );
  })
);
