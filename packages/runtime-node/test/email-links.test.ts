import { assert, describe, it } from "@effect/vitest";
import {
  AbuseContact,
  DeploymentModeFromEnv,
  PublicPagesUrl,
  PublicUrl,
  TlsAllowConfig,
  TrackingDomainConfig,
} from "@repo/core";
import { ConfigProvider, Effect, Exit, Layer, Option, Redacted } from "effect";

import { EmailLinksFromEnv } from "../src/email-links.ts";

const VALID_KEYS = "1:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";

const loadEnv = (env: Record<string, string>) =>
  Effect.gen(function* readServices() {
    const publicUrl = yield* PublicUrl;
    const publicPagesUrl = yield* PublicPagesUrl;
    const trackingDomainConfig = yield* TrackingDomainConfig;
    const tlsAllowConfig = yield* TlsAllowConfig;
    const abuseContact = yield* AbuseContact;

    return {
      abuseContact,
      publicPagesUrl,
      publicUrl,
      tlsAllowConfig,
      trackingDomainConfig,
    };
  }).pipe(
    Effect.provide(
      EmailLinksFromEnv.pipe(Layer.provide(DeploymentModeFromEnv))
    ),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
  );

describe("EmailLinksFromEnv validation", () => {
  it.effect(
    "requires a distinct hostname for PUBLIC_PAGES_URL when MAILQUILT_HOSTED=true",
    () =>
      Effect.gen(function* testHostedPublicPagesUrl() {
        const missingPublicPages = yield* Effect.exit(
          loadEnv({
            APP_URL: "https://app.mailquilt.test",
            ENCRYPTION_KEYS: VALID_KEYS,
            MAILQUILT_HOSTED: "true",
          })
        );

        assert.isTrue(Exit.isFailure(missingPublicPages));

        const sameOrigin = yield* Effect.exit(
          loadEnv({
            APP_URL: "https://app.mailquilt.test",
            ENCRYPTION_KEYS: VALID_KEYS,
            MAILQUILT_HOSTED: "true",
            PUBLIC_PAGES_URL: "https://app.mailquilt.test/pages",
          })
        );

        assert.isTrue(Exit.isFailure(sameOrigin));

        const sameHostDifferentPort = yield* Effect.exit(
          loadEnv({
            APP_URL: "https://app.mailquilt.test:3000",
            ENCRYPTION_KEYS: VALID_KEYS,
            MAILQUILT_HOSTED: "true",
            PUBLIC_PAGES_URL: "https://APP.MAILQUILT.TEST:8443",
          })
        );

        assert.isTrue(Exit.isFailure(sameHostDifferentPort));

        const selfHostedSameHostDiffPort = yield* loadEnv({
          APP_URL: "https://app.mailquilt.test:3000",
          ENCRYPTION_KEYS: VALID_KEYS,
          PUBLIC_PAGES_URL: "https://app.mailquilt.test:8443",
        });

        assert.isFalse(
          selfHostedSameHostDiffPort.publicPagesUrl.separateDomain
        );

        const whitespaceOnlyPublicPages = yield* Effect.exit(
          loadEnv({
            APP_URL: "https://app.mailquilt.test",
            ENCRYPTION_KEYS: VALID_KEYS,
            PUBLIC_PAGES_URL: "   ",
          })
        );

        assert.isTrue(Exit.isFailure(whitespaceOnlyPublicPages));

        const invalidHostedFlag = yield* Effect.exit(
          loadEnv({
            APP_URL: "https://app.mailquilt.test",
            ENCRYPTION_KEYS: VALID_KEYS,
            MAILQUILT_HOSTED: "yes",
            PUBLIC_PAGES_URL: "https://pages.mailquilt.test",
          })
        );

        assert.isTrue(Exit.isFailure(invalidHostedFlag));

        const distinctOrigin = yield* loadEnv({
          APP_URL: "  https://app.mailquilt.test  ",
          ENCRYPTION_KEYS: VALID_KEYS,
          MAILQUILT_HOSTED: "true",
          PUBLIC_PAGES_URL: "  https://pages.mailquilt.test  ",
        });

        assert.strictEqual(
          distinctOrigin.publicPagesUrl.origin,
          "https://pages.mailquilt.test"
        );
        assert.isTrue(distinctOrigin.publicPagesUrl.separateDomain);
      })
  );

  it.effect("validates ABUSE_EMAIL when set", () =>
    Effect.gen(function* testAbuseEmail() {
      const invalid = yield* Effect.exit(
        loadEnv({
          ABUSE_EMAIL: "not-an-email",
          APP_URL: "https://app.mailquilt.test",
          ENCRYPTION_KEYS: VALID_KEYS,
        })
      );

      assert.isTrue(Exit.isFailure(invalid));

      const blankOptional = yield* loadEnv({
        ABUSE_EMAIL: "",
        APP_URL: "https://app.mailquilt.test",
        ENCRYPTION_KEYS: VALID_KEYS,
        MAILQUILT_HOSTED: "",
        PUBLIC_PAGES_URL: "",
      });

      assert.isTrue(Option.isNone(blankOptional.abuseContact.email));
      assert.strictEqual(
        blankOptional.publicPagesUrl.origin,
        "https://app.mailquilt.test"
      );
      assert.isFalse(blankOptional.publicPagesUrl.separateDomain);

      const valid = yield* loadEnv({
        ABUSE_EMAIL: "abuse@mailquilt.test",
        APP_URL: "https://app.mailquilt.test",
        ENCRYPTION_KEYS: VALID_KEYS,
      });

      assert.isTrue(Option.isSome(valid.abuseContact.email));

      if (Option.isSome(valid.abuseContact.email)) {
        assert.strictEqual(
          valid.abuseContact.email.value,
          "abuse@mailquilt.test"
        );
      }
    })
  );

  it.effect(
    "defaults TRACKING_CNAME_TARGET to PUBLIC_PAGES_URL hostname and validates overrides and TLS_ALLOW_SECRET",
    () =>
      Effect.gen(function* testTrackingAndTlsEnv() {
        const defaultTarget = yield* loadEnv({
          APP_URL: "https://app.mailquilt.test",
          ENCRYPTION_KEYS: VALID_KEYS,
          PUBLIC_PAGES_URL: "https://pages.mailquilt.test",
          TLS_ALLOW_SECRET: "",
          TRACKING_CNAME_TARGET: "",
        });

        assert.strictEqual(
          defaultTarget.trackingDomainConfig.cnameTarget,
          "pages.mailquilt.test"
        );
        assert.isTrue(Option.isNone(defaultTarget.tlsAllowConfig.secret));

        const explicit = yield* loadEnv({
          APP_URL: "https://app.mailquilt.test",
          ENCRYPTION_KEYS: VALID_KEYS,
          PUBLIC_PAGES_URL: "https://pages.mailquilt.test",
          TLS_ALLOW_SECRET: "  caddy-shared-secret  ",
          TRACKING_CNAME_TARGET: "  Track.Mailquilt.Test.  ",
        });

        assert.strictEqual(
          explicit.trackingDomainConfig.cnameTarget,
          "track.mailquilt.test"
        );
        assert.isTrue(Option.isSome(explicit.tlsAllowConfig.secret));

        if (Option.isSome(explicit.tlsAllowConfig.secret)) {
          assert.strictEqual(
            Redacted.value(explicit.tlsAllowConfig.secret.value),
            "caddy-shared-secret"
          );
        }

        const invalidCnameTarget = yield* Effect.exit(
          loadEnv({
            APP_URL: "https://app.mailquilt.test",
            ENCRYPTION_KEYS: VALID_KEYS,
            TRACKING_CNAME_TARGET: "https://track.mailquilt.test",
          })
        );

        assert.isTrue(Exit.isFailure(invalidCnameTarget));

        const whitespaceCnameTarget = yield* Effect.exit(
          loadEnv({
            APP_URL: "https://app.mailquilt.test",
            ENCRYPTION_KEYS: VALID_KEYS,
            TRACKING_CNAME_TARGET: "   ",
          })
        );

        assert.isTrue(Exit.isFailure(whitespaceCnameTarget));

        const whitespaceTlsSecret = yield* Effect.exit(
          loadEnv({
            APP_URL: "https://app.mailquilt.test",
            ENCRYPTION_KEYS: VALID_KEYS,
            TLS_ALLOW_SECRET: "   ",
          })
        );

        assert.isTrue(Exit.isFailure(whitespaceTlsSecret));
      })
  );
});
