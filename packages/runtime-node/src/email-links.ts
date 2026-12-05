import {
  AbuseContact,
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
  signedTokensLayer,
} from "@repo/core";
import { EmailAddress } from "@repo/domain";
import { Config, Effect, Layer, Option, Schema } from "effect";

const isValidEmailAddress = Schema.is(EmailAddress);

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

/**
 * What links in emails and public pages need: `SignedTokens` keyed from
 * `ENCRYPTION_KEYS` (ADR 0016), `PublicUrl` from `APP_URL`, `PublicPagesUrl`
 * from optional `PUBLIC_PAGES_URL` (falling back to `APP_URL`, or required
 * with a distinct hostname when `MAILQUILT_HOSTED=true`), and optional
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

    const rawAbuseEmail = yield* Config.option(
      Config.NonEmptyString("ABUSE_EMAIL")
    );

    const abuseEmail = yield* parseOptionalAbuseEmail(rawAbuseEmail);

    return Layer.mergeAll(
      signedTokensLayer(keys),
      Layer.succeed(PublicUrl, { origin: appUrl.origin }),
      Layer.succeed(PublicPagesUrl, {
        origin: publicPagesUrl.origin,
        separateDomain,
      }),
      Layer.succeed(AbuseContact, { email: abuseEmail })
    );
  })
);
