import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit, Layer, Option, Redacted } from "effect";

import {
  SystemMailerConfig,
  SystemMailerConfigFromEnv,
} from "./system-mailer-config.ts";

const COMPLETE_SMTP = {
  SYSTEM_MAILER_FROM_EMAIL: "accounts@example.com",
  SYSTEM_MAILER_FROM_NAME: "Example",
  SYSTEM_MAILER_SMTP_HOST: "smtp.example.com",
  SYSTEM_MAILER_SMTP_PASSWORD: "secret-password",
  SYSTEM_MAILER_SMTP_PORT: "587",
  SYSTEM_MAILER_SMTP_SECURITY: "starttls",
  SYSTEM_MAILER_SMTP_USERNAME: "user",
};

const COMPLETE_SES = {
  SYSTEM_MAILER_FROM_EMAIL: "accounts@example.com",
  SYSTEM_MAILER_FROM_NAME: "Example",
  SYSTEM_MAILER_SES_ACCESS_KEY_ID: "AKIAIOSFODNN7EXAMPLE",
  SYSTEM_MAILER_SES_REGION: "eu-west-1",
  SYSTEM_MAILER_SES_SECRET_ACCESS_KEY:
    "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
};

const COMPLETE_CLOUDFLARE = {
  SYSTEM_MAILER_CLOUDFLARE_ACCOUNT_ID: "023e105f4ecef8ad9ca31a8372d0c353",
  SYSTEM_MAILER_CLOUDFLARE_API_TOKEN: "cf-secret-token",
  SYSTEM_MAILER_FROM_EMAIL: "accounts@example.com",
  SYSTEM_MAILER_FROM_NAME: "Example",
};

const readFrom = (env: Record<string, string>) =>
  Effect.gen(function* readSystemMailerConfig() {
    return yield* SystemMailerConfig;
  }).pipe(
    Effect.provide(
      SystemMailerConfigFromEnv.pipe(
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
      )
    )
  );

const withoutKey = <T extends Record<string, string>>(env: T, key: keyof T) =>
  Object.fromEntries(Object.entries(env).filter(([name]) => name !== key));

describe("System Mailer from environment variables", () => {
  it.effect("is none when no SYSTEM_MAILER_ variable is set", () =>
    Effect.gen(function* none() {
      assert.isTrue(Option.isNone(yield* readFrom({ PORT: "3000" })));
    })
  );

  it.effect("reads SMTP server, sender and credentials", () =>
    Effect.gen(function* completeSmtp() {
      const config = yield* readFrom(COMPLETE_SMTP);

      assert.isTrue(Option.isSome(config));

      if (Option.isNone(config) || config.value.provider !== "smtp") {
        assert.fail("expected an SMTP system mailer config");

        return;
      }

      assert.deepStrictEqual(config.value.from, {
        email: "accounts@example.com",
        name: "Example",
      });
      assert.deepStrictEqual(config.value.smtp, {
        host: "smtp.example.com",
        port: 587,
        security: "starttls",
      });
      assert.deepStrictEqual(
        config.value.credentials.pipe(
          Option.map((credentials) => [
            Redacted.value(credentials.username),
            Redacted.value(credentials.password),
          ])
        ),
        Option.some(["user", "secret-password"])
      );
    })
  );

  it.effect("reads Amazon SES region, sender and access key", () =>
    Effect.gen(function* completeSes() {
      const config = yield* readFrom(COMPLETE_SES);

      assert.isTrue(Option.isSome(config));

      if (Option.isNone(config) || config.value.provider !== "ses") {
        assert.fail("expected an SES system mailer config");

        return;
      }

      assert.deepStrictEqual(config.value.from, {
        email: "accounts@example.com",
        name: "Example",
      });
      assert.deepStrictEqual(config.value.ses, { region: "eu-west-1" });
      assert.strictEqual(
        Redacted.value(config.value.credentials.accessKeyId),
        COMPLETE_SES.SYSTEM_MAILER_SES_ACCESS_KEY_ID
      );
      assert.strictEqual(
        Redacted.value(config.value.credentials.secretAccessKey),
        COMPLETE_SES.SYSTEM_MAILER_SES_SECRET_ACCESS_KEY
      );
    })
  );

  it.effect("reads Cloudflare Email account, sender and API token", () =>
    Effect.gen(function* completeCloudflare() {
      const config = yield* readFrom({
        ...COMPLETE_CLOUDFLARE,
        SYSTEM_MAILER_PROVIDER: "cloudflare",
      });

      assert.isTrue(Option.isSome(config));

      if (Option.isNone(config) || config.value.provider !== "cloudflare") {
        assert.fail("expected a Cloudflare system mailer config");

        return;
      }

      assert.deepStrictEqual(config.value.from, {
        email: "accounts@example.com",
        name: "Example",
      });
      assert.deepStrictEqual(config.value.cloudflare, {
        accountId: COMPLETE_CLOUDFLARE.SYSTEM_MAILER_CLOUDFLARE_ACCOUNT_ID,
      });
      assert.strictEqual(
        Redacted.value(config.value.credentials.apiToken),
        COMPLETE_CLOUDFLARE.SYSTEM_MAILER_CLOUDFLARE_API_TOKEN
      );
    })
  );

  it.effect("sends from the address alone when the from name is blank", () =>
    Effect.gen(function* blankName() {
      const config = yield* readFrom({
        ...COMPLETE_SMTP,
        SYSTEM_MAILER_FROM_NAME: "   ",
      });

      assert.deepStrictEqual(
        config.pipe(Option.map((mailer) => mailer.from)),
        Option.some({ email: "accounts@example.com", name: null })
      );
    })
  );

  it.effect("stops the app when a variable it needs is missing", () =>
    Effect.gen(function* missing() {
      for (const env of [
        withoutKey(COMPLETE_SMTP, "SYSTEM_MAILER_SMTP_PORT"),
        withoutKey(COMPLETE_SES, "SYSTEM_MAILER_SES_SECRET_ACCESS_KEY"),
        withoutKey(COMPLETE_CLOUDFLARE, "SYSTEM_MAILER_CLOUDFLARE_API_TOKEN"),
      ]) {
        const exit = yield* readFrom(env).pipe(Effect.exit);

        assert.isTrue(Exit.hasDies(exit));
      }
    })
  );

  it.effect(
    "stops the app when variables from more than one provider are mixed or disagree with SYSTEM_MAILER_PROVIDER",
    () =>
      Effect.gen(function* mixedProviders() {
        const mixed = yield* readFrom({
          ...COMPLETE_SMTP,
          SYSTEM_MAILER_CLOUDFLARE_ACCOUNT_ID:
            COMPLETE_CLOUDFLARE.SYSTEM_MAILER_CLOUDFLARE_ACCOUNT_ID,
        }).pipe(Effect.exit);

        assert.isTrue(Exit.hasDies(mixed));

        const mismatched = yield* readFrom({
          ...COMPLETE_SES,
          SYSTEM_MAILER_PROVIDER: "cloudflare",
        }).pipe(Effect.exit);

        assert.isTrue(Exit.hasDies(mismatched));
      })
  );

  it.effect("stops the app when only one of username and password is set", () =>
    Effect.gen(function* halfCredentials() {
      const exit = yield* readFrom(
        withoutKey(COMPLETE_SMTP, "SYSTEM_MAILER_SMTP_PASSWORD")
      ).pipe(Effect.exit);

      assert.isTrue(Exit.hasDies(exit));
    })
  );

  it.effect(
    "stops the app on a value that fails its check, without quoting a credential",
    () =>
      Effect.gen(function* invalid() {
        const longSecret = "p".repeat(1001);

        for (const env of [
          { ...COMPLETE_SMTP, SYSTEM_MAILER_SMTP_PASSWORD: longSecret },
          { ...COMPLETE_SES, SYSTEM_MAILER_SES_SECRET_ACCESS_KEY: longSecret },
          {
            ...COMPLETE_CLOUDFLARE,
            SYSTEM_MAILER_CLOUDFLARE_API_TOKEN: longSecret,
          },
        ]) {
          const exit = yield* readFrom(env).pipe(Effect.exit);

          assert.isTrue(Exit.hasDies(exit));
          assert.notInclude(String(exit), longSecret);
        }
      })
  );
});
