import { readFileSync } from "node:fs";

import { parseOptionalBooleanFlag, RuntimeMode } from "@repo/core";
import { Config, Context, Effect, Layer, Option } from "effect";

/** Default bind host for the optional SMTP relay (loopback-only for safety). */
export const DEFAULT_SMTP_RELAY_HOST = "127.0.0.1";

/** Default maximum accepted raw RFC 5322 message size (15 MiB, matching HTTP transactional sends). */
export const DEFAULT_SMTP_RELAY_MAX_MESSAGE_BYTES = 15 * 1024 * 1024;

/** Default maximum concurrent SMTP relay TCP connections. */
export const DEFAULT_SMTP_RELAY_MAX_CONNECTIONS = 100;

/** Default idle socket timeout for SMTP relay connections (30 seconds). */
export const DEFAULT_SMTP_RELAY_IDLE_TIMEOUT_MS = 30_000;

const MIN_SMTP_RELAY_PORT = 1;
const MAX_SMTP_RELAY_PORT = 65_535;
const MIN_SMTP_RELAY_MAX_MESSAGE_BYTES = 16 * 1024;
const MAX_SMTP_RELAY_MAX_MESSAGE_BYTES = 25 * 1024 * 1024;
const MIN_SMTP_RELAY_MAX_CONNECTIONS = 1;
const MAX_SMTP_RELAY_MAX_CONNECTIONS = 10_000;
const MIN_SMTP_RELAY_IDLE_TIMEOUT_MS = 1000;
const MAX_SMTP_RELAY_IDLE_TIMEOUT_MS = 300_000;

const WHOLE_NUMBER = /^(?:0|[1-9]\d*)$/u;

const isLoopbackBindHost = (host: string) => {
  const normalized = host.toLowerCase();

  return (
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized === "[::1]" ||
    normalized === "localhost"
  );
};

const hasWhitespaceOrControl = (value: string) => {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;

    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }

  return false;
};

interface SmtpRelayTlsMaterial {
  readonly cert: string;
  readonly key: string;
}

/** Validated runtime configuration for the optional SMTP submission relay. */
export interface SmtpRelaySettings {
  readonly host: string;
  readonly idleTimeoutMs: number;
  readonly maxConnections: number;
  readonly maxMessageBytes: number;
  readonly port: number;
  readonly requireTls: boolean;
  readonly tls: SmtpRelayTlsMaterial | null;
}

/** Optional SMTP relay settings; `Option.none()` means the relay listener is disabled. */
export class SmtpRelayConfig extends Context.Service<
  SmtpRelayConfig,
  Option.Option<SmtpRelaySettings>
>()("@repo/runtime-node/SmtpRelayConfig") {}

const parseBoundedInteger = (options: {
  readonly defaultValue: number;
  readonly max: number;
  readonly min: number;
  readonly name: string;
  readonly raw: string | undefined;
}) => {
  const trimmed = options.raw?.trim() ?? "";

  if (trimmed === "") {
    return Effect.succeed(options.defaultValue);
  }

  if (!WHOLE_NUMBER.test(trimmed)) {
    return Effect.die(
      new Error(
        `${options.name} must be a whole number from ${options.min} to ${options.max}.`
      )
    );
  }

  const value = Number(trimmed);

  if (
    !Number.isSafeInteger(value) ||
    value < options.min ||
    value > options.max
  ) {
    return Effect.die(
      new Error(
        `${options.name} must be a whole number from ${options.min} to ${options.max}.`
      )
    );
  }

  return Effect.succeed(value);
};

const parseOptionalPort = (raw: string | undefined) => {
  const trimmed = raw?.trim() ?? "";

  if (trimmed === "") {
    return Effect.succeed(Option.none<number>());
  }

  if (!WHOLE_NUMBER.test(trimmed)) {
    return Effect.die(
      new Error(
        `SMTP_RELAY_PORT must be a whole number from ${MIN_SMTP_RELAY_PORT} to ${MAX_SMTP_RELAY_PORT}.`
      )
    );
  }

  const port = Number(trimmed);

  if (
    !Number.isSafeInteger(port) ||
    port < MIN_SMTP_RELAY_PORT ||
    port > MAX_SMTP_RELAY_PORT
  ) {
    return Effect.die(
      new Error(
        `SMTP_RELAY_PORT must be a whole number from ${MIN_SMTP_RELAY_PORT} to ${MAX_SMTP_RELAY_PORT}.`
      )
    );
  }

  return Effect.succeed(Option.some(port));
};

const parseHost = (raw: string | undefined) => {
  const trimmed = raw?.trim() ?? "";

  if (trimmed === "") {
    return Effect.succeed(DEFAULT_SMTP_RELAY_HOST);
  }

  if (hasWhitespaceOrControl(trimmed)) {
    return Effect.die(
      new Error("SMTP_RELAY_HOST must be a valid bind hostname or IP address.")
    );
  }

  return Effect.succeed(trimmed);
};

const readPemFile = (envName: string, filePath: string) =>
  Effect.try({
    catch: () =>
      new Error(
        `Failed to read ${envName} from "${filePath}". Check file path and permissions.`
      ),
    try: () => readFileSync(filePath, "utf-8"),
  }).pipe(
    Effect.orDie,
    Effect.flatMap((content) => {
      if (!content.includes("-----BEGIN ")) {
        return Effect.die(
          new Error(`${envName} must contain a PEM-encoded block.`)
        );
      }

      return Effect.succeed(content);
    })
  );

/**
 * Reads and validates all `SMTP_RELAY_*` environment variables on startup
 * before migrations run. Leaving `SMTP_RELAY_PORT` unset disables the relay.
 */
export const readSmtpRelayConfig = Effect.gen(function* readRelayConfig() {
  const rawPort = yield* Config.option(Config.String("SMTP_RELAY_PORT")).pipe(
    Effect.orDie
  );

  const rawHost = yield* Config.option(Config.String("SMTP_RELAY_HOST")).pipe(
    Effect.orDie
  );

  const rawCertFile = yield* Config.option(
    Config.String("SMTP_RELAY_TLS_CERT_FILE")
  ).pipe(Effect.orDie);

  const rawKeyFile = yield* Config.option(
    Config.String("SMTP_RELAY_TLS_KEY_FILE")
  ).pipe(Effect.orDie);

  const rawRequireTls = yield* Config.option(
    Config.String("SMTP_RELAY_REQUIRE_TLS")
  ).pipe(Effect.orDie);

  const rawMaxMessageBytes = yield* Config.option(
    Config.String("SMTP_RELAY_MAX_MESSAGE_BYTES")
  ).pipe(Effect.orDie);

  const rawMaxConnections = yield* Config.option(
    Config.String("SMTP_RELAY_MAX_CONNECTIONS")
  ).pipe(Effect.orDie);

  const rawIdleTimeoutMs = yield* Config.option(
    Config.String("SMTP_RELAY_IDLE_TIMEOUT_MS")
  ).pipe(Effect.orDie);

  const portOption = yield* parseOptionalPort(Option.getOrUndefined(rawPort));
  const host = yield* parseHost(Option.getOrUndefined(rawHost));

  const certFile = Option.getOrUndefined(rawCertFile)?.trim() ?? "";
  const keyFile = Option.getOrUndefined(rawKeyFile)?.trim() ?? "";

  if ((certFile === "") !== (keyFile === "")) {
    return yield* Effect.die(
      new Error(
        "SMTP_RELAY_TLS_CERT_FILE and SMTP_RELAY_TLS_KEY_FILE must be set together or both omitted."
      )
    );
  }

  const hasTlsFiles = certFile !== "" && keyFile !== "";
  const requireTlsRaw = Option.getOrUndefined(rawRequireTls)?.trim() ?? "";

  const nonLoopbackEnabled =
    Option.isSome(portOption) && !isLoopbackBindHost(host);

  const requireTls =
    requireTlsRaw === ""
      ? hasTlsFiles || nonLoopbackEnabled
      : yield* parseOptionalBooleanFlag(
          "SMTP_RELAY_REQUIRE_TLS",
          requireTlsRaw
        );

  if (requireTls && !hasTlsFiles) {
    return yield* Effect.die(
      new Error(
        nonLoopbackEnabled && requireTlsRaw === ""
          ? "Binding SMTP_RELAY_HOST to a non-loopback address requires SMTP_RELAY_TLS_CERT_FILE and SMTP_RELAY_TLS_KEY_FILE (or explicitly set SMTP_RELAY_REQUIRE_TLS=false on a trusted private network)."
          : "SMTP_RELAY_REQUIRE_TLS=true requires both SMTP_RELAY_TLS_CERT_FILE and SMTP_RELAY_TLS_KEY_FILE."
      )
    );
  }

  const maxMessageBytes = yield* parseBoundedInteger({
    defaultValue: DEFAULT_SMTP_RELAY_MAX_MESSAGE_BYTES,
    max: MAX_SMTP_RELAY_MAX_MESSAGE_BYTES,
    min: MIN_SMTP_RELAY_MAX_MESSAGE_BYTES,
    name: "SMTP_RELAY_MAX_MESSAGE_BYTES",
    raw: Option.getOrUndefined(rawMaxMessageBytes),
  });

  const maxConnections = yield* parseBoundedInteger({
    defaultValue: DEFAULT_SMTP_RELAY_MAX_CONNECTIONS,
    max: MAX_SMTP_RELAY_MAX_CONNECTIONS,
    min: MIN_SMTP_RELAY_MAX_CONNECTIONS,
    name: "SMTP_RELAY_MAX_CONNECTIONS",
    raw: Option.getOrUndefined(rawMaxConnections),
  });

  const idleTimeoutMs = yield* parseBoundedInteger({
    defaultValue: DEFAULT_SMTP_RELAY_IDLE_TIMEOUT_MS,
    max: MAX_SMTP_RELAY_IDLE_TIMEOUT_MS,
    min: MIN_SMTP_RELAY_IDLE_TIMEOUT_MS,
    name: "SMTP_RELAY_IDLE_TIMEOUT_MS",
    raw: Option.getOrUndefined(rawIdleTimeoutMs),
  });

  if (Option.isNone(portOption)) {
    return Option.none<SmtpRelaySettings>();
  }

  let tls: SmtpRelayTlsMaterial | null = null;

  if (hasTlsFiles) {
    const cert = yield* readPemFile("SMTP_RELAY_TLS_CERT_FILE", certFile);
    const key = yield* readPemFile("SMTP_RELAY_TLS_KEY_FILE", keyFile);
    tls = { cert, key };
  }

  return Option.some<SmtpRelaySettings>({
    host,
    idleTimeoutMs,
    maxConnections,
    maxMessageBytes,
    port: portOption.value,
    requireTls,
    tls,
  });
});

/**
 * Startup validation layer providing `SmtpRelayConfig`. Fails fast on invalid
 * `SMTP_RELAY_*` settings before database migrations run in `all` and `api`
 * runtime modes. In `MAILQUILT_RUNTIME_MODE=worker`, the SMTP relay server does
 * not start, so `SMTP_RELAY_TLS_*` files are not read and `Option.none()` is
 * provided directly.
 */
export const SmtpRelayConfigFromEnv = Layer.effect(
  SmtpRelayConfig,
  Effect.gen(function* resolveSmtpRelayConfigForMode() {
    const runtime = yield* Effect.serviceOption(RuntimeMode);

    if (Option.isSome(runtime) && runtime.value.mode === "worker") {
      return Option.none<SmtpRelaySettings>();
    }

    return yield* readSmtpRelayConfig;
  })
);
