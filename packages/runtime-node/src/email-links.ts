import {
  AbuseContact,
  BounceDomain,
  PublicPagesUrl,
  PublicUrl,
  signedTokensLayer,
} from "@repo/core";
import { Config, Effect, Layer, Option } from "effect";

const parseHttpUrl = (value: string, name: string) => {
  const parsed = URL.parse(value);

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

/**
 * What links in emails and public pages need: `SignedTokens` keyed from
 * `ENCRYPTION_KEYS` (ADR 0016), `PublicUrl` from `APP_URL`, `PublicPagesUrl`
 * from optional `PUBLIC_PAGES_URL` (falling back to `APP_URL`), and optional
 * `AbuseContact` from `ABUSE_EMAIL`. Docker receives no bounces yet, so it has
 * no `BounceDomain` (ADR 0021).
 */
export const EmailLinksFromEnv = Layer.unwrap(
  Effect.gen(function* emailLinksFromEnv() {
    const keys = yield* Config.Redacted("ENCRYPTION_KEYS");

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

    const rawAbuseEmail = yield* Config.option(
      Config.NonEmptyString("ABUSE_EMAIL")
    );

    const abuseEmail = rawAbuseEmail.pipe(
      Option.map((value) => value.trim()),
      Option.filter((value) => value.length > 0)
    );

    return Layer.mergeAll(
      signedTokensLayer(keys),
      Layer.succeed(PublicUrl, { origin: appUrl.origin }),
      Layer.succeed(PublicPagesUrl, {
        origin: publicPagesUrl.origin,
        separateDomain: publicPagesUrl.origin !== appUrl.origin,
      }),
      Layer.succeed(AbuseContact, { email: abuseEmail }),
      Layer.succeed(BounceDomain, { domain: Option.none() })
    );
  })
);
