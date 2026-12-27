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

const COMPLETE_MAILGUN = {
  SYSTEM_MAILER_FROM_EMAIL: "accounts@example.com",
  SYSTEM_MAILER_FROM_NAME: "Example",
  SYSTEM_MAILER_MAILGUN_API_KEY: "key-mailgun-secret",
  SYSTEM_MAILER_MAILGUN_DOMAIN: "mg.example.com",
  SYSTEM_MAILER_MAILGUN_REGION: "eu",
};

const COMPLETE_POSTMARK = {
  SYSTEM_MAILER_FROM_EMAIL: "accounts@example.com",
  SYSTEM_MAILER_FROM_NAME: "Example",
  SYSTEM_MAILER_POSTMARK_MESSAGE_STREAM: "outbound",
  SYSTEM_MAILER_POSTMARK_SERVER_TOKEN: "pm-server-token-secret",
};

const COMPLETE_SENDGRID = {
  SYSTEM_MAILER_FROM_EMAIL: "accounts@example.com",
  SYSTEM_MAILER_FROM_NAME: "Example",
  SYSTEM_MAILER_SENDGRID_API_KEY: "SG.secret-key-value",
};

const COMPLETE_LETTERMINT = {
  SYSTEM_MAILER_FROM_EMAIL: "accounts@example.com",
  SYSTEM_MAILER_FROM_NAME: "Example",
  SYSTEM_MAILER_LETTERMINT_API_TOKEN: "lm_secret_token_value",
  SYSTEM_MAILER_LETTERMINT_TRANSACTIONAL_ROUTE: "transactional-route",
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

  it.effect("reads Mailgun region, domain, sender and API key", () =>
    Effect.gen(function* completeMailgun() {
      const config = yield* readFrom(COMPLETE_MAILGUN);

      assert.isTrue(Option.isSome(config));

      if (Option.isNone(config) || config.value.provider !== "mailgun") {
        assert.fail("expected a Mailgun system mailer config");

        return;
      }

      assert.deepStrictEqual(config.value.from, {
        email: "accounts@example.com",
        name: "Example",
      });
      assert.deepStrictEqual(config.value.mailgun, {
        domain: "mg.example.com",
        region: "eu",
      });
      assert.strictEqual(
        Redacted.value(config.value.credentials.apiKey),
        COMPLETE_MAILGUN.SYSTEM_MAILER_MAILGUN_API_KEY
      );
    })
  );

  it.effect(
    "reads Postmark stream and token, defaulting stream type to transactional and honoring explicit broadcast",
    () =>
      Effect.gen(function* completePostmark() {
        const defaultConfig = yield* readFrom(COMPLETE_POSTMARK);

        assert.isTrue(Option.isSome(defaultConfig));

        if (
          Option.isNone(defaultConfig) ||
          defaultConfig.value.provider !== "postmark"
        ) {
          assert.fail("expected a Postmark system mailer config");

          return;
        }

        assert.deepStrictEqual(defaultConfig.value.postmark, {
          messageStream: "outbound",
          streamType: "transactional",
        });
        assert.strictEqual(
          Redacted.value(defaultConfig.value.credentials.serverToken),
          COMPLETE_POSTMARK.SYSTEM_MAILER_POSTMARK_SERVER_TOKEN
        );

        const broadcastConfig = yield* readFrom({
          ...COMPLETE_POSTMARK,
          SYSTEM_MAILER_POSTMARK_STREAM_TYPE: "broadcast",
        });

        assert.isTrue(Option.isSome(broadcastConfig));

        if (
          Option.isNone(broadcastConfig) ||
          broadcastConfig.value.provider !== "postmark"
        ) {
          assert.fail("expected a Postmark broadcast system mailer config");

          return;
        }

        assert.strictEqual(
          broadcastConfig.value.postmark.streamType,
          "broadcast"
        );
      })
  );

  it.effect("reads SendGrid sender and API key", () =>
    Effect.gen(function* completeSendGrid() {
      const config = yield* readFrom(COMPLETE_SENDGRID);

      assert.isTrue(Option.isSome(config));

      if (Option.isNone(config) || config.value.provider !== "sendgrid") {
        assert.fail("expected a SendGrid system mailer config");

        return;
      }

      assert.deepStrictEqual(config.value.from, {
        email: "accounts@example.com",
        name: "Example",
      });
      assert.strictEqual(
        Redacted.value(config.value.credentials.apiKey),
        COMPLETE_SENDGRID.SYSTEM_MAILER_SENDGRID_API_KEY
      );
    })
  );

  it.effect(
    "reads Lettermint routes and token with optional broadcast route",
    () =>
      Effect.gen(function* completeLettermint() {
        const defaultConfig = yield* readFrom(COMPLETE_LETTERMINT);

        assert.isTrue(Option.isSome(defaultConfig));

        if (
          Option.isNone(defaultConfig) ||
          defaultConfig.value.provider !== "lettermint"
        ) {
          assert.fail("expected a Lettermint system mailer config");

          return;
        }

        assert.deepStrictEqual(defaultConfig.value.from, {
          email: "accounts@example.com",
          name: "Example",
        });
        assert.deepStrictEqual(defaultConfig.value.lettermint, {
          broadcastRoute: null,
          sandboxRoute: null,
          transactionalRoute: "transactional-route",
        });
        assert.strictEqual(
          Redacted.value(defaultConfig.value.credentials.apiToken),
          COMPLETE_LETTERMINT.SYSTEM_MAILER_LETTERMINT_API_TOKEN
        );

        const withBroadcast = yield* readFrom({
          ...COMPLETE_LETTERMINT,
          SYSTEM_MAILER_LETTERMINT_BROADCAST_ROUTE: "broadcast-route",
        });

        assert.isTrue(Option.isSome(withBroadcast));

        if (
          Option.isNone(withBroadcast) ||
          withBroadcast.value.provider !== "lettermint"
        ) {
          assert.fail("expected a Lettermint broadcast system mailer config");

          return;
        }

        assert.strictEqual(
          withBroadcast.value.lettermint.broadcastRoute,
          "broadcast-route"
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
        withoutKey(COMPLETE_MAILGUN, "SYSTEM_MAILER_MAILGUN_DOMAIN"),
        withoutKey(COMPLETE_MAILGUN, "SYSTEM_MAILER_MAILGUN_REGION"),
        withoutKey(COMPLETE_MAILGUN, "SYSTEM_MAILER_MAILGUN_API_KEY"),
        withoutKey(COMPLETE_POSTMARK, "SYSTEM_MAILER_POSTMARK_MESSAGE_STREAM"),
        withoutKey(COMPLETE_POSTMARK, "SYSTEM_MAILER_POSTMARK_SERVER_TOKEN"),
        withoutKey(COMPLETE_SENDGRID, "SYSTEM_MAILER_FROM_EMAIL"),
        withoutKey(COMPLETE_LETTERMINT, "SYSTEM_MAILER_LETTERMINT_API_TOKEN"),
        withoutKey(
          COMPLETE_LETTERMINT,
          "SYSTEM_MAILER_LETTERMINT_TRANSACTIONAL_ROUTE"
        ),
      ]) {
        const exit = yield* readFrom(env).pipe(Effect.exit);

        assert.isTrue(Exit.hasDies(exit));
      }
    })
  );

  it.effect(
    "stops the app when variables from more than one provider are mixed",
    () =>
      Effect.gen(function* mixedProviders() {
        for (const env of [
          {
            ...COMPLETE_SMTP,
            SYSTEM_MAILER_SES_REGION: COMPLETE_SES.SYSTEM_MAILER_SES_REGION,
          },
          {
            ...COMPLETE_SMTP,
            SYSTEM_MAILER_MAILGUN_REGION:
              COMPLETE_MAILGUN.SYSTEM_MAILER_MAILGUN_REGION,
          },
          {
            ...COMPLETE_SES,
            SYSTEM_MAILER_POSTMARK_MESSAGE_STREAM:
              COMPLETE_POSTMARK.SYSTEM_MAILER_POSTMARK_MESSAGE_STREAM,
          },
          {
            ...COMPLETE_MAILGUN,
            SYSTEM_MAILER_SENDGRID_API_KEY:
              COMPLETE_SENDGRID.SYSTEM_MAILER_SENDGRID_API_KEY,
          },
          {
            ...COMPLETE_SENDGRID,
            SYSTEM_MAILER_LETTERMINT_API_TOKEN:
              COMPLETE_LETTERMINT.SYSTEM_MAILER_LETTERMINT_API_TOKEN,
          },
        ]) {
          const mixed = yield* readFrom(env).pipe(Effect.exit);

          assert.isTrue(Exit.hasDies(mixed));
        }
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
          { ...COMPLETE_MAILGUN, SYSTEM_MAILER_MAILGUN_API_KEY: longSecret },
          {
            ...COMPLETE_POSTMARK,
            SYSTEM_MAILER_POSTMARK_SERVER_TOKEN: longSecret,
          },
          { ...COMPLETE_SENDGRID, SYSTEM_MAILER_SENDGRID_API_KEY: longSecret },
          {
            ...COMPLETE_LETTERMINT,
            SYSTEM_MAILER_LETTERMINT_API_TOKEN: longSecret,
          },
          {
            ...COMPLETE_MAILGUN,
            SYSTEM_MAILER_MAILGUN_API_KEY: "bad\nmailgun-secret",
          },
          {
            ...COMPLETE_POSTMARK,
            SYSTEM_MAILER_POSTMARK_SERVER_TOKEN: "bad\npostmark-secret",
          },
          {
            ...COMPLETE_SENDGRID,
            SYSTEM_MAILER_SENDGRID_API_KEY: "bad\nsendgrid-secret",
          },
          {
            ...COMPLETE_LETTERMINT,
            SYSTEM_MAILER_LETTERMINT_API_TOKEN: "bad\nlettermint-secret",
          },
        ]) {
          const exit = yield* readFrom(env).pipe(Effect.exit);

          assert.isTrue(Exit.hasDies(exit));
          assert.notInclude(String(exit), longSecret);
          assert.notInclude(String(exit), "bad\nmailgun-secret");
          assert.notInclude(String(exit), "bad\npostmark-secret");
          assert.notInclude(String(exit), "bad\nsendgrid-secret");
          assert.notInclude(String(exit), "bad\nlettermint-secret");
        }
      })
  );
});
