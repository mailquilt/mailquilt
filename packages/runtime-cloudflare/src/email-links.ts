import {
  AbuseContact,
  BounceDomain,
  PublicPagesUrl,
  PublicUrl,
  signedTokensLayer,
} from "@repo/core";
import { Effect, Layer, Option } from "effect";
import type { Redacted } from "effect";

// WARNING: a domain name only, as Email Routing receives mail for one, in lowercase so it matches however a bounce writes it.
const DOMAIN_NAME =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/u;

const parseHttpUrl = (value: string, name: string) => {
  const url = URL.parse(value);

  return url === null || (url.protocol !== "https:" && url.protocol !== "http:")
    ? Effect.die(new Error(`${name} must be an absolute http or https URL`))
    : Effect.succeed(url);
};

const bounceDomainLayer = (bounceDomain: string | undefined) =>
  Layer.effect(
    BounceDomain,
    Effect.suspend(() => {
      if (bounceDomain === undefined || bounceDomain === "") {
        return Effect.succeed({ domain: Option.none<string>() });
      }

      return DOMAIN_NAME.test(bounceDomain)
        ? Effect.succeed({ domain: Option.some(bounceDomain) })
        : Effect.die(
            new Error(
              "BOUNCE_DOMAIN must be a domain name in lowercase, such as bounces.mail.example.com"
            )
          );
    })
  );

/**
 * What links in emails and public pages need: `SignedTokens` keyed from
 * `ENCRYPTION_KEYS` (ADR 0016), `PublicUrl` from `APP_URL`, `PublicPagesUrl`
 * from optional `PUBLIC_PAGES_URL` (falling back to `APP_URL`), optional
 * `AbuseContact` from `ABUSE_EMAIL`, and `BounceDomain` from `BOUNCE_DOMAIN`
 * (ADR 0021). A bad `APP_URL`, `PUBLIC_PAGES_URL`, or `BOUNCE_DOMAIN` fails
 * every request, queue delivery and email.
 */
export const emailLinksLive = (
  appUrl: string,
  encryptionKeys: Redacted.Redacted<string>,
  bounceDomain: string | undefined,
  publicPagesUrl?: string | undefined,
  abuseEmail?: string | undefined
) => {
  const trimmedAbuseEmail = abuseEmail?.trim() ?? "";

  return Layer.mergeAll(
    signedTokensLayer(encryptionKeys),
    bounceDomainLayer(bounceDomain),
    Layer.succeed(AbuseContact, {
      email:
        trimmedAbuseEmail.length > 0
          ? Option.some(trimmedAbuseEmail)
          : Option.none(),
    }),
    Layer.unwrap(
      Effect.gen(function* resolveOrigins() {
        const parsedAppUrl = yield* parseHttpUrl(appUrl, "APP_URL");
        const trimmedPublicPages = publicPagesUrl?.trim() ?? "";

        const parsedPublicPages =
          trimmedPublicPages.length > 0
            ? yield* parseHttpUrl(trimmedPublicPages, "PUBLIC_PAGES_URL")
            : parsedAppUrl;

        return Layer.mergeAll(
          Layer.succeed(PublicUrl, { origin: parsedAppUrl.origin }),
          Layer.succeed(PublicPagesUrl, {
            origin: parsedPublicPages.origin,
            separateDomain: parsedPublicPages.origin !== parsedAppUrl.origin,
          })
        );
      })
    )
  );
};
