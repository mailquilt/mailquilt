import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit, Option, Redacted } from "effect";

import {
  AuthConfig,
  AuthConfigFromEnv,
  authConfigLayer,
  parseOptionalOAuthProvider,
} from "./config.ts";

describe("optional OAuth provider config", () => {
  it.effect(
    "returns None when both client ID and secret are absent or blank",
    () =>
      Effect.gen(function* bothAbsent() {
        assert.isTrue(
          Option.isNone(
            yield* parseOptionalOAuthProvider(undefined, undefined, "GOOGLE")
          )
        );
        assert.isTrue(
          Option.isNone(yield* parseOptionalOAuthProvider("   ", "", "GITHUB"))
        );
      })
  );

  it.effect("returns trimmed credentials when both are set", () =>
    Effect.gen(function* bothSet() {
      const parsed = yield* parseOptionalOAuthProvider(
        "  client-id  ",
        "  client-secret  ",
        "GOOGLE"
      );

      assert.isTrue(Option.isSome(parsed));

      if (Option.isSome(parsed)) {
        assert.strictEqual(parsed.value.clientId, "client-id");
        assert.strictEqual(
          Redacted.value(parsed.value.clientSecret),
          "client-secret"
        );
      }
    })
  );

  it.effect("dies when only one of the pair is configured", () =>
    Effect.gen(function* partialConfig() {
      const idOnly = yield* Effect.exit(
        parseOptionalOAuthProvider("client-id", undefined, "GOOGLE")
      );

      const secretOnly = yield* Effect.exit(
        parseOptionalOAuthProvider(undefined, "client-secret", "GITHUB")
      );

      assert.isTrue(Exit.isFailure(idOnly));
      assert.isTrue(Exit.isFailure(secretOnly));
    })
  );
});

const VALID_AUTH_VALUE = "x".repeat(32);
const SHORT_AUTH_VALUE = "x".repeat(31);
const OAUTH_CREDENTIAL = "o".repeat(24);

const loadAuthConfig = (env: Record<string, string>) =>
  Effect.gen(function* readAuthConfig() {
    return yield* AuthConfig;
  }).pipe(
    Effect.provide(AuthConfigFromEnv),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
  );

describe("AuthConfigFromEnv and authConfigLayer validation", () => {
  it.effect(
    "trims APP_URL and CLIENT_IP_HEADER, strips APP_URL path to origin, treats empty string as unset, and rejects whitespace-only CLIENT_IP_HEADER",
    () =>
      Effect.gen(function* testClientIpHeader() {
        const trimmed = yield* loadAuthConfig({
          APP_URL: "  https://mail.example.com/dashboard  ",
          AUTH_SECRET: VALID_AUTH_VALUE,
          CLIENT_IP_HEADER: "  X-Real-IP  ",
        });

        assert.strictEqual(trimmed.appUrl, "https://mail.example.com");
        assert.isTrue(Option.isSome(trimmed.clientIpHeader));

        if (Option.isSome(trimmed.clientIpHeader)) {
          assert.strictEqual(trimmed.clientIpHeader.value, "x-real-ip");
        }

        const httpLocal = yield* loadAuthConfig({
          APP_URL: "http://localhost:3000",
          AUTH_SECRET: VALID_AUTH_VALUE,
        });

        assert.strictEqual(httpLocal.appUrl, "http://localhost:3000");
        assert.isTrue(Option.isNone(httpLocal.clientIpHeader));

        const emptyString = yield* loadAuthConfig({
          APP_URL: "https://mail.example.com",
          AUTH_SECRET: VALID_AUTH_VALUE,
          CLIENT_IP_HEADER: "",
        });

        assert.isTrue(Option.isNone(emptyString.clientIpHeader));

        const whitespaceEnv = yield* Effect.exit(
          loadAuthConfig({
            APP_URL: "https://mail.example.com",
            AUTH_SECRET: VALID_AUTH_VALUE,
            CLIENT_IP_HEADER: "   ",
          })
        );

        assert.isTrue(Exit.isFailure(whitespaceEnv));

        const whitespaceLayer = yield* Effect.exit(
          Effect.gen(function* readDirect() {
            return yield* AuthConfig;
          }).pipe(
            Effect.provide(
              authConfigLayer({
                appUrl: "https://mail.example.com",
                clientIpHeader: Option.some("   "),
                secret: Redacted.make(VALID_AUTH_VALUE),
              })
            )
          )
        );

        assert.isTrue(Exit.isFailure(whitespaceLayer));
      })
  );

  it.effect(
    "rejects missing or non-http(s) APP_URL and missing or short AUTH_SECRET",
    () =>
      Effect.gen(function* testStartupGuards() {
        const missingAppUrl = yield* Effect.exit(
          loadAuthConfig({ AUTH_SECRET: VALID_AUTH_VALUE })
        );

        const ftpAppUrl = yield* Effect.exit(
          loadAuthConfig({
            APP_URL: "ftp://mail.example.com",
            AUTH_SECRET: VALID_AUTH_VALUE,
          })
        );

        const invalidAppUrl = yield* Effect.exit(
          loadAuthConfig({
            APP_URL: "not-a-url",
            AUTH_SECRET: VALID_AUTH_VALUE,
          })
        );

        const missingSecret = yield* Effect.exit(
          loadAuthConfig({ APP_URL: "https://mail.example.com" })
        );

        const shortSecret = yield* Effect.exit(
          loadAuthConfig({
            APP_URL: "https://mail.example.com",
            AUTH_SECRET: SHORT_AUTH_VALUE,
          })
        );

        const directShortSecret = yield* Effect.exit(
          Effect.gen(function* readDirect() {
            return yield* AuthConfig;
          }).pipe(
            Effect.provide(
              authConfigLayer({
                appUrl: "https://mail.example.com",
                clientIpHeader: Option.none(),
                secret: Redacted.make(SHORT_AUTH_VALUE),
              })
            )
          )
        );

        for (const exit of [
          missingAppUrl,
          ftpAppUrl,
          invalidAppUrl,
          missingSecret,
          shortSecret,
          directShortSecret,
        ]) {
          assert.isTrue(Exit.isFailure(exit));
        }
      })
  );

  it.effect("wires optional Google and GitHub OAuth pairs from env", () =>
    Effect.gen(function* testOAuthEnvWiring() {
      const configured = yield* loadAuthConfig({
        APP_URL: "https://mail.example.com",
        AUTH_SECRET: VALID_AUTH_VALUE,
        GITHUB_CLIENT_ID: "  gh-id  ",
        GITHUB_CLIENT_SECRET: `  ${OAUTH_CREDENTIAL}  `,
        GOOGLE_CLIENT_ID: "  google-id  ",
        GOOGLE_CLIENT_SECRET: `  ${OAUTH_CREDENTIAL}  `,
      });

      assert.isTrue(Option.isSome(configured.socialProviders.github));
      assert.isTrue(Option.isSome(configured.socialProviders.google));

      if (Option.isSome(configured.socialProviders.github)) {
        assert.strictEqual(
          configured.socialProviders.github.value.clientId,
          "gh-id"
        );
        assert.strictEqual(
          Redacted.value(configured.socialProviders.github.value.clientSecret),
          OAUTH_CREDENTIAL
        );
      }

      const partialGoogle = yield* Effect.exit(
        loadAuthConfig({
          APP_URL: "https://mail.example.com",
          AUTH_SECRET: VALID_AUTH_VALUE,
          GOOGLE_CLIENT_ID: "google-id",
        })
      );

      const partialGithub = yield* Effect.exit(
        loadAuthConfig({
          APP_URL: "https://mail.example.com",
          AUTH_SECRET: VALID_AUTH_VALUE,
          GITHUB_CLIENT_SECRET: OAUTH_CREDENTIAL,
        })
      );

      assert.isTrue(Exit.isFailure(partialGoogle));
      assert.isTrue(Exit.isFailure(partialGithub));
    })
  );
});
