import { assert, describe, it } from "@effect/vitest";
import {
  AbuseContact,
  DeploymentModeFromEnv,
  InvalidToken,
  PublicPagesUrl,
  PublicUrl,
  SignedTokens,
  signedTokensLayer,
  TlsAllowConfig,
  TrackingDomainConfig,
} from "@repo/core";
import type { TokenPurpose } from "@repo/core";
import {
  ConfigProvider,
  DateTime,
  Effect,
  Exit,
  Layer,
  Option,
  Redacted,
} from "effect";
import { Base64 } from "effect/encoding";
import { TestClock } from "effect/testing";

import {
  EmailLinksFromEnv,
  nodeSignedTokensLayer,
} from "../src/email-links.ts";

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

const ALL_PURPOSE_MAP = {
  "altcha-challenge": true,
  "campaign-live-report": true,
  "client-proofing": true,
  confirmation: true,
  "domain-connect": true,
  "incoming-webhook": true,
  invitation: true,
  "lead-magnet-download": true,
  "lettermint-notifications": true,
  "mailgun-notifications": true,
  "onboarding-unsubscribe": true,
  "organization-transfer": true,
  "postmark-notifications": true,
  preferences: true,
  reconfirmation: true,
  "sendgrid-notifications": true,
  "ses-notifications": true,
  "smtp-bounce": true,
  "smtp-notifications": true,
  "smtp-verp": true,
  "track-click": true,
  "track-open": true,
  unsubscribe: true,
} as const satisfies Record<TokenPurpose, true>;

// SAFETY: ALL_PURPOSE_MAP satisfies Record<TokenPurpose, true>, so its keys are all TokenPurpose values.
const ALL_PURPOSES = Object.keys(ALL_PURPOSE_MAP) as readonly TokenPurpose[];

const KEY_1 = `1:${Base64.encode(new Uint8Array(32).fill(1))}`;
const KEY_2 = `2:${Base64.encode(new Uint8Array(32).fill(2))}`;
const REFUSED = Exit.fail(new InvalidToken());
const PAYLOAD = "org_01h455vb4pex5vsknk084sn02q.cnt_01h455vb4pex5vsknk084sn02q";

describe(nodeSignedTokensLayer, () => {
  it.effect(
    "enforces the exhaustive 23x23 cross-purpose refusal matrix and matches WebCrypto signedTokensLayer wire format",
    () =>
      Effect.gen(function* verifyNodeMatrixAndWireCompat() {
        const nodeLayer = nodeSignedTokensLayer(Redacted.make(KEY_1));
        const webCryptoLayer = signedTokensLayer(Redacted.make(KEY_1));

        assert.strictEqual(ALL_PURPOSES.length, 23);

        for (const signPurpose of ALL_PURPOSES) {
          const nodeToken = yield* Effect.gen(function* signWithNode() {
            const tokens = yield* SignedTokens;

            return yield* tokens.sign(signPurpose, PAYLOAD);
          }).pipe(Effect.provide(nodeLayer));

          const webToken = yield* Effect.gen(function* signWithWebCrypto() {
            const tokens = yield* SignedTokens;

            return yield* tokens.sign(signPurpose, PAYLOAD);
          }).pipe(Effect.provide(webCryptoLayer));

          assert.strictEqual(nodeToken, webToken);

          for (const verifyPurpose of ALL_PURPOSES) {
            const result = yield* Effect.gen(function* verifyWithNode() {
              const tokens = yield* SignedTokens;

              return yield* tokens
                .verify(verifyPurpose, nodeToken)
                .pipe(Effect.exit);
            }).pipe(Effect.provide(nodeLayer));

            assert.deepStrictEqual(
              result,
              signPurpose === verifyPurpose ? Exit.succeed(PAYLOAD) : REFUSED,
              `${signPurpose} -> ${verifyPurpose}`
            );
          }
        }
      })
  );

  it.effect(
    "matches WebCrypto compact tokens, key rotation, expiry, and tampering refusals",
    () =>
      Effect.gen(function* verifyCompactRotationAndExpiry() {
        const compactPayload =
          "c.01h455vb4pex5vsknk084sn02q.01h455vb4pex5vsknk084sn02q";

        const nodeCompact = yield* Effect.gen(function* signCompactNode() {
          const tokens = yield* SignedTokens;

          return yield* tokens.signCompact("smtp-verp", compactPayload);
        }).pipe(Effect.provide(nodeSignedTokensLayer(Redacted.make(KEY_1))));

        const webCompact = yield* Effect.gen(function* signCompactWeb() {
          const tokens = yield* SignedTokens;

          return yield* tokens.signCompact("smtp-verp", compactPayload);
        }).pipe(Effect.provide(signedTokensLayer(Redacted.make(KEY_1))));

        assert.strictEqual(nodeCompact, webCompact);

        const rotatedNodeLayer = nodeSignedTokensLayer(
          Redacted.make(`${KEY_1},${KEY_2}`)
        );

        const verifiedRotated = yield* Effect.gen(
          function* verifyCompactRotated() {
            const tokens = yield* SignedTokens;

            return yield* tokens.verifyCompact(
              "smtp-verp",
              nodeCompact.toUpperCase()
            );
          }
        ).pipe(Effect.provide(rotatedNodeLayer));

        assert.strictEqual(verifiedRotated, compactPayload);

        const wrongCompactPurpose = yield* Effect.gen(
          function* rejectWrongCompactPurpose() {
            const tokens = yield* SignedTokens;

            return yield* tokens
              .verifyCompact("smtp-bounce", nodeCompact)
              .pipe(Effect.exit);
          }
        ).pipe(Effect.provide(rotatedNodeLayer));

        assert.deepStrictEqual(wrongCompactPurpose, REFUSED);

        const now = yield* DateTime.now;

        const expiring = yield* Effect.gen(function* signExpiring() {
          const tokens = yield* SignedTokens;

          return yield* tokens.sign("confirmation", PAYLOAD, {
            expiresAt: DateTime.add(now, { hours: 1 }),
          });
        }).pipe(Effect.provide(rotatedNodeLayer));

        assert.isTrue(expiring.startsWith("2."));

        yield* TestClock.adjust("59 minutes");

        const beforeExpiry = yield* Effect.gen(function* checkBeforeExpiry() {
          const tokens = yield* SignedTokens;

          return yield* tokens
            .verify("confirmation", expiring)
            .pipe(Effect.exit);
        }).pipe(Effect.provide(rotatedNodeLayer));

        assert.deepStrictEqual(beforeExpiry, Exit.succeed(PAYLOAD));

        yield* TestClock.adjust("1 minute");

        const afterExpiry = yield* Effect.gen(function* checkAfterExpiry() {
          const tokens = yield* SignedTokens;

          return yield* tokens
            .verify("confirmation", expiring)
            .pipe(Effect.exit);
        }).pipe(Effect.provide(rotatedNodeLayer));

        assert.deepStrictEqual(afterExpiry, REFUSED);
      })
  );
});
