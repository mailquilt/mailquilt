import { readFileSync } from "node:fs";
import path from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit, Layer, Option, Redacted } from "effect";

import { SesSetupConfig, SesSetupConfigFromEnv } from "./ses-setup-config.ts";

const readWithEnv = (env: Record<string, string>) =>
  Effect.gen(function* readConfig() {
    return yield* SesSetupConfig;
  }).pipe(
    Effect.provide(
      SesSetupConfigFromEnv.pipe(
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
      )
    )
  );

describe("SesSetupConfigFromEnv env parsing", () => {
  it.effect(
    "treats whitespace-only hosted AWS env vars as unset instead of failing with partial config",
    () =>
      Effect.gen(function* testWhitespaceOnly() {
        const config = yield* readWithEnv({
          HOSTED_AWS_ACCESS_KEY_ID: "   \t ",
          HOSTED_AWS_ACCOUNT_ID: "   ",
          HOSTED_AWS_SECRET_ACCESS_KEY: "\n  ",
        });

        assert.isTrue(Option.isNone(config.hostedAwsAccountId));
        assert.isTrue(Option.isNone(config.hostedAwsCredentials));
      })
  );

  it.effect("trims surrounding whitespace on configured hosted AWS keys", () =>
    Effect.gen(function* testTrimmedKeys() {
      const config = yield* readWithEnv({
        HOSTED_AWS_ACCESS_KEY_ID: "  AKIAIOSFODNN7EXAMPLE  ",
        HOSTED_AWS_ACCOUNT_ID: " 123456789012 ",
        HOSTED_AWS_SECRET_ACCESS_KEY: "  secret-key-value \n",
      });

      assert.strictEqual(
        Option.getOrUndefined(config.hostedAwsAccountId),
        "123456789012"
      );
      assert.isTrue(Option.isSome(config.hostedAwsCredentials));

      if (Option.isSome(config.hostedAwsCredentials)) {
        assert.strictEqual(
          Redacted.value(config.hostedAwsCredentials.value.accessKeyId),
          "AKIAIOSFODNN7EXAMPLE"
        );
        assert.strictEqual(
          Redacted.value(config.hostedAwsCredentials.value.secretAccessKey),
          "secret-key-value"
        );
      }
    })
  );

  it.effect(
    "fails when only a subset of non-blank hosted AWS vars is configured",
    () =>
      Effect.gen(function* testPartialConfig() {
        const exit = yield* readWithEnv({
          HOSTED_AWS_ACCESS_KEY_ID: "   ",
          HOSTED_AWS_ACCOUNT_ID: "123456789012",
          HOSTED_AWS_SECRET_ACCESS_KEY: "secret",
        }).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(exit));
      })
  );
});

describe("SES CloudFormation templates", () => {
  const repoRoot = path.resolve(import.meta.dirname, "../../../../..");

  it.each(["mailquilt-ses-role-v1.yaml", "mailquilt-ses-user-v1.yaml"])(
    "%s allows EventBridge sns:Publish on FeedbackTopicPolicy and grants tenant health and suppression IAM permissions",
    (templateName) => {
      const yaml = readFileSync(
        path.join(repoRoot, "infra/cloudformation", templateName),
        "utf-8"
      );

      assert.include(yaml, "Service: events.amazonaws.com");
      assert.include(yaml, "ses:GetTenant");
      assert.include(yaml, "ses:GetReputationEntity");
      assert.include(yaml, "ses:PutSuppressedDestination");
      assert.include(yaml, "ses:DeleteSuppressedDestination");
    }
  );
});
