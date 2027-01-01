import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit, Layer } from "effect";

import { ServerPort, validateServerConfig } from "./boot.ts";

const VALID_BASE_ENV = {
  APP_URL: "https://mail.example.com",
  AUTH_SECRET: "a".repeat(32),
  DATABASE_URL: "postgres://mailquilt:pw@127.0.0.1:5432/mailquilt",
  ENCRYPTION_KEYS: "1:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=",
} as const;

const runValidateConfig = (env: Record<string, string>) =>
  Effect.gen(function* readValidatedPort() {
    return yield* ServerPort;
  }).pipe(
    Effect.provide(
      validateServerConfig.pipe(
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
      )
    )
  );

describe("validateServerConfig runtime-mode SMTP relay gating", () => {
  it.effect(
    "skips SMTP_RELAY_TLS_* PEM loading in worker mode while still validating them in api and all modes",
    () =>
      Effect.gen(function* verifyWorkerSkipsSmtpRelayTls() {
        const smtpEnvWithMissingPem = {
          ...VALID_BASE_ENV,
          SMTP_RELAY_PORT: "2525",
          SMTP_RELAY_TLS_CERT_FILE: "/nonexistent/mailquilt-smtp-cert.pem",
          SMTP_RELAY_TLS_KEY_FILE: "/nonexistent/mailquilt-smtp-key.pem",
        };

        const workerPort = yield* runValidateConfig({
          ...smtpEnvWithMissingPem,
          MAILQUILT_RUNTIME_MODE: "worker",
        });

        assert.strictEqual(workerPort, 3000);

        const apiExit = yield* Effect.exit(
          runValidateConfig({
            ...smtpEnvWithMissingPem,
            MAILQUILT_RUNTIME_MODE: "api",
          })
        );

        assert.isTrue(Exit.isFailure(apiExit));

        const allExit = yield* Effect.exit(
          runValidateConfig({
            ...smtpEnvWithMissingPem,
            MAILQUILT_RUNTIME_MODE: "all",
          })
        );

        assert.isTrue(Exit.isFailure(allExit));
      })
  );
});
