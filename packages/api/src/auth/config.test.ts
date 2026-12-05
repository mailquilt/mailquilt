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

const VALID_SECRET = "x".repeat(32);

const loadAuthConfig = (env: Record<string, string>) =>
  Effect.gen(function* readAuthConfig() {
    return yield* AuthConfig;
  }).pipe(
    Effect.provide(AuthConfigFromEnv),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env)))
  );

describe("AuthConfigFromEnv CLIENT_IP_HEADER and APP_URL validation", () => {
  it.effect(
    "trims APP_URL and CLIENT_IP_HEADER, treats empty string as unset, and rejects whitespace-only CLIENT_IP_HEADER",
    () =>
      Effect.gen(function* testClientIpHeader() {
        const trimmed = yield* loadAuthConfig({
          APP_URL: "  https://mail.example.com  ",
          AUTH_SECRET: VALID_SECRET,
          CLIENT_IP_HEADER: "  X-Real-IP  ",
        });

        assert.strictEqual(trimmed.appUrl, "https://mail.example.com");
        assert.isTrue(Option.isSome(trimmed.clientIpHeader));

        if (Option.isSome(trimmed.clientIpHeader)) {
          assert.strictEqual(trimmed.clientIpHeader.value, "x-real-ip");
        }

        const emptyString = yield* loadAuthConfig({
          APP_URL: "https://mail.example.com",
          AUTH_SECRET: VALID_SECRET,
          CLIENT_IP_HEADER: "",
        });

        assert.isTrue(Option.isNone(emptyString.clientIpHeader));

        const whitespaceEnv = yield* Effect.exit(
          loadAuthConfig({
            APP_URL: "https://mail.example.com",
            AUTH_SECRET: VALID_SECRET,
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
                secret: Redacted.make(VALID_SECRET),
              })
            )
          )
        );

        assert.isTrue(Exit.isFailure(whitespaceLayer));
      })
  );
});
