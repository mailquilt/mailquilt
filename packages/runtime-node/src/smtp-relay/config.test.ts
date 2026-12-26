import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit, Option } from "effect";

import {
  DEFAULT_SMTP_RELAY_HOST,
  DEFAULT_SMTP_RELAY_IDLE_TIMEOUT_MS,
  DEFAULT_SMTP_RELAY_MAX_CONNECTIONS,
  DEFAULT_SMTP_RELAY_MAX_MESSAGE_BYTES,
  readSmtpRelayConfig,
} from "./config.ts";

const generateTestPem = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mailquilt-smtp-cfg-pem-"));
  const certPath = path.join(dir, "cert.pem");
  const keyPath = path.join(dir, "key.pem");

  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-keyout",
        keyPath,
        "-out",
        certPath,
      ],
      { stdio: "ignore" }
    );

    return {
      cert: readFileSync(certPath, "utf-8"),
      key: readFileSync(keyPath, "utf-8"),
    };
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
};

describe("SMTP relay configuration from env", () => {
  it.effect(
    "returns None when SMTP_RELAY_PORT is unset and applies safe defaults when enabled",
    () =>
      Effect.gen(function* testDefaults() {
        const disabled = yield* readSmtpRelayConfig.pipe(
          Effect.provide(
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))
          )
        );

        assert.isTrue(Option.isNone(disabled));

        const enabled = yield* readSmtpRelayConfig.pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: { SMTP_RELAY_PORT: "2587" },
              })
            )
          )
        );

        assert.isTrue(Option.isSome(enabled));

        if (Option.isSome(enabled)) {
          assert.strictEqual(enabled.value.host, DEFAULT_SMTP_RELAY_HOST);
          assert.strictEqual(enabled.value.port, 2587);
          assert.strictEqual(enabled.value.requireTls, false);
          assert.strictEqual(enabled.value.tls, null);
          assert.strictEqual(
            enabled.value.maxMessageBytes,
            DEFAULT_SMTP_RELAY_MAX_MESSAGE_BYTES
          );
          assert.strictEqual(
            enabled.value.maxConnections,
            DEFAULT_SMTP_RELAY_MAX_CONNECTIONS
          );
          assert.strictEqual(
            enabled.value.idleTimeoutMs,
            DEFAULT_SMTP_RELAY_IDLE_TIMEOUT_MS
          );
        }
      })
  );

  it.effect(
    "rejects unpaired TLS files, requireTls without certs, and out-of-range ports",
    () =>
      Effect.gen(function* testValidationFailures() {
        const unpaired = yield* Effect.exit(
          readSmtpRelayConfig.pipe(
            Effect.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: {
                    SMTP_RELAY_PORT: "2587",
                    SMTP_RELAY_TLS_CERT_FILE: "/tmp/cert.pem",
                  },
                })
              )
            )
          )
        );

        assert.isTrue(Exit.isFailure(unpaired));

        const requireWithoutCerts = yield* Effect.exit(
          readSmtpRelayConfig.pipe(
            Effect.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: {
                    SMTP_RELAY_PORT: "2587",
                    SMTP_RELAY_REQUIRE_TLS: "true",
                  },
                })
              )
            )
          )
        );

        assert.isTrue(Exit.isFailure(requireWithoutCerts));

        const badPort = yield* Effect.exit(
          readSmtpRelayConfig.pipe(
            Effect.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: { SMTP_RELAY_PORT: "70000" },
                })
              )
            )
          )
        );

        assert.isTrue(Exit.isFailure(badPort));

        const dir = mkdtempSync(path.join(tmpdir(), "mailquilt-smtp-cfg-"));

        try {
          const certPath = path.join(dir, "cert.pem");
          const keyPath = path.join(dir, "key.pem");
          const pem = generateTestPem();

          writeFileSync(certPath, pem.cert);
          writeFileSync(keyPath, pem.key);

          const withTls = yield* readSmtpRelayConfig.pipe(
            Effect.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: {
                    SMTP_RELAY_HOST: "0.0.0.0",
                    SMTP_RELAY_PORT: "2587",
                    SMTP_RELAY_TLS_CERT_FILE: certPath,
                    SMTP_RELAY_TLS_KEY_FILE: keyPath,
                  },
                })
              )
            )
          );

          assert.isTrue(Option.isSome(withTls));

          if (Option.isSome(withTls)) {
            assert.strictEqual(withTls.value.requireTls, true);
            assert.isNotNull(withTls.value.tls);
          }
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      })
  );

  it.effect(
    "requires TLS by default on non-loopback bind hosts unless SMTP_RELAY_REQUIRE_TLS=false is explicit",
    () =>
      Effect.gen(function* testNonLoopbackTlsPolicy() {
        const disabledNonLoopback = yield* readSmtpRelayConfig.pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: { SMTP_RELAY_HOST: "0.0.0.0" },
              })
            )
          )
        );

        assert.isTrue(Option.isNone(disabledNonLoopback));

        const nonLoopbackWithoutTls = yield* Effect.exit(
          readSmtpRelayConfig.pipe(
            Effect.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: {
                    SMTP_RELAY_HOST: "0.0.0.0",
                    SMTP_RELAY_PORT: "2587",
                  },
                })
              )
            )
          )
        );

        assert.isTrue(Exit.isFailure(nonLoopbackWithoutTls));

        const explicitPlaintext = yield* readSmtpRelayConfig.pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: {
                  SMTP_RELAY_HOST: "0.0.0.0",
                  SMTP_RELAY_PORT: "2587",
                  SMTP_RELAY_REQUIRE_TLS: "false",
                },
              })
            )
          )
        );

        assert.isTrue(Option.isSome(explicitPlaintext));

        if (Option.isSome(explicitPlaintext)) {
          assert.strictEqual(explicitPlaintext.value.host, "0.0.0.0");
          assert.strictEqual(explicitPlaintext.value.requireTls, false);
          assert.isNull(explicitPlaintext.value.tls);
        }
      })
  );
});
