import { createPrivateKey } from "node:crypto";

import { DomainName } from "@repo/domain";
import {
  Config,
  Context,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
} from "effect";

const DEFAULT_PROVIDER_ID = "mailquilt.com";

const DNS_KEY_LABEL = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/iu;

const isDomainName = Schema.is(DomainName);

/** Active RSA signing configuration for hosted Domain Connect Sync UX redirects. */
export interface DomainConnectSigningConfig {
  readonly keyLabel: string;
  readonly privateKeyPem: Redacted.Redacted<string>;
  readonly providerId: string;
}

/**
 * Port: deployment configuration for signed Domain Connect Sync UX redirects
 * (ADR 0046). When `signing` is `Option.none()` (default on self-hosted
 * installs), Domain Connect degrades cleanly to manual DNS + ephemeral
 * Cloudflare token setup (ADR 0023).
 */
export class DomainConnectConfig extends Context.Service<
  DomainConnectConfig,
  {
    readonly signing: Option.Option<DomainConnectSigningConfig>;
  }
>()("@repo/core/DomainConnectConfig") {}

const optionalTrimmed = (name: string) =>
  Config.String(name).pipe(
    Config.option,
    Config.map(
      Option.flatMap((value) => {
        const trimmed = value.trim();

        return trimmed === "" ? Option.none() : Option.some(trimmed);
      })
    )
  );

const optionalRedacted = (name: string) =>
  Config.Redacted(name).pipe(
    Config.option,
    Config.map(
      Option.flatMap((value) => {
        const trimmed = Redacted.value(value).trim();

        return trimmed === ""
          ? Option.none()
          : Option.some(Redacted.make(trimmed));
      })
    )
  );

const normalizePem = (raw: string) =>
  raw.includes("\\n") ? raw.replaceAll("\\n", "\n") : raw;

const validateRsaPrivateKeyPem = (pem: string) => {
  try {
    const key = createPrivateKey(pem);

    return key.asymmetricKeyType === "rsa";
  } catch {
    return false;
  }
};

/**
 * Reads optional hosted Domain Connect signing configuration from environment
 * variables (`DOMAIN_CONNECT_PRIVATE_KEY`, `DOMAIN_CONNECT_KEY_LABEL`, and
 * optional `DOMAIN_CONNECT_PROVIDER_ID`). Half-configured or invalid RSA keys
 * fail fast on boot.
 */
export const DomainConnectConfigFromEnv = Layer.effect(
  DomainConnectConfig,
  Effect.gen(function* readDomainConnectConfig() {
    const privateKey = yield* optionalRedacted("DOMAIN_CONNECT_PRIVATE_KEY");
    const keyLabel = yield* optionalTrimmed("DOMAIN_CONNECT_KEY_LABEL");
    const rawProviderId = yield* optionalTrimmed("DOMAIN_CONNECT_PROVIDER_ID");

    const hasPrivateKey = Option.isSome(privateKey);
    const hasKeyLabel = Option.isSome(keyLabel);

    if (hasPrivateKey !== hasKeyLabel) {
      return yield* Effect.fail(
        new Error(
          "Set DOMAIN_CONNECT_PRIVATE_KEY and DOMAIN_CONNECT_KEY_LABEL together, or leave both unset."
        )
      );
    }

    const providerId = Option.getOrElse(
      rawProviderId,
      () => DEFAULT_PROVIDER_ID
    ).toLowerCase();

    if (!isDomainName(providerId)) {
      return yield* Effect.fail(
        new Error("DOMAIN_CONNECT_PROVIDER_ID must be a valid domain name.")
      );
    }

    if (Option.isNone(privateKey) || Option.isNone(keyLabel)) {
      return { signing: Option.none() };
    }

    if (!DNS_KEY_LABEL.test(keyLabel.value)) {
      return yield* Effect.fail(
        new Error(
          "DOMAIN_CONNECT_KEY_LABEL must be a valid DNS label (letters, digits, underscores, and hyphens)."
        )
      );
    }

    const normalizedPem = normalizePem(Redacted.value(privateKey.value));

    if (!validateRsaPrivateKeyPem(normalizedPem)) {
      return yield* Effect.fail(
        new Error(
          "DOMAIN_CONNECT_PRIVATE_KEY must be a valid PEM-encoded RSA private key."
        )
      );
    }

    return {
      signing: Option.some({
        keyLabel: keyLabel.value,
        privateKeyPem: Redacted.make(normalizedPem),
        providerId,
      } satisfies DomainConnectSigningConfig),
    };
  })
);

/** Static `DomainConnectConfig` layer for tests (unconfigured by default). */
export const domainConnectConfigLayer = (
  signing: Option.Option<DomainConnectSigningConfig> = Option.none()
) => Layer.succeed(DomainConnectConfig, { signing });
