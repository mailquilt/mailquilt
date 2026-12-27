import { readFileSync } from "node:fs";
import path from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";

import {
  discoverServerEnvVars,
  REPO_ROOT,
  SELF_HOST_COMPOSE_VARS,
} from "./env-manifest-helpers.ts";

const COMPOSE_EXCLUDED_VARS = new Set([
  "CI",
  "DEV_DNS_RECORDS",
  "DO_NOT_TRACK",
  "MAILQUILT_VERSION",
  "NODE_ENV",
  "PORT",
]);

const HOSTED_ONLY_COMPOSE_VARS = new Set([
  "ABUSE_EMAIL",
  "CREEM_API_KEY",
  "CREEM_PRODUCT_AGENCY_ANNUAL",
  "CREEM_PRODUCT_AGENCY_MONTHLY",
  "CREEM_PRODUCT_EXTRA_BURST_ANNUAL",
  "CREEM_PRODUCT_EXTRA_BURST_MONTHLY",
  "CREEM_PRODUCT_EXTRA_ORG_ANNUAL",
  "CREEM_PRODUCT_EXTRA_ORG_MONTHLY",
  "CREEM_PRODUCT_EXTRA_VOLUME_ANNUAL",
  "CREEM_PRODUCT_EXTRA_VOLUME_MONTHLY",
  "CREEM_PRODUCT_PRO_ANNUAL",
  "CREEM_PRODUCT_PRO_MONTHLY",
  "CREEM_PRODUCT_SCALE_ANNUAL",
  "CREEM_PRODUCT_SCALE_MONTHLY",
  "CREEM_PRODUCT_STARTER_ANNUAL",
  "CREEM_PRODUCT_STARTER_MONTHLY",
  "CREEM_WEBHOOK_SECRET",
  "DATABASE_DIRECT_URL",
  "DATABASE_POOL_MAX",
  "DATABASE_POOL_MIN",
  "DATABASE_PREPARE",
  "DOMAIN_CONNECT_KEY_LABEL",
  "DOMAIN_CONNECT_PRIVATE_KEY",
  "DOMAIN_CONNECT_PROVIDER_ID",
  "HOSTED_AWS_ACCESS_KEY_ID",
  "HOSTED_AWS_ACCOUNT_ID",
  "HOSTED_AWS_SECRET_ACCESS_KEY",
  "IMAGE_CACHE_MAX_BYTES",
  "IMAGE_CACHE_TTL_MS",
  "MAILQUILT_HOSTED",
  "MAILQUILT_RUNTIME_MODE",
  "METRICS_SECRET",
  "OPERATOR_POSTAL_ADDRESS",
  "OTEL_EXPORTER_OTLP_ENDPOINT",
  "OTEL_EXPORTER_OTLP_HEADERS",
  "OTEL_SDK_DISABLED",
  "OTEL_SERVICE_NAME",
  "OTEL_TRACES_SAMPLER",
  "OTEL_TRACES_SAMPLER_ARG",
  "POSTHOG_API_KEY",
  "POSTHOG_HOST",
  "PUBLIC_PAGES_URL",
  "QUEUE_CONCURRENCY_AUTOMATION",
  "QUEUE_CONCURRENCY_CAMPAIGN",
  "QUEUE_CONCURRENCY_CAMPAIGN_SCALE",
  "QUEUE_CONCURRENCY_TRANSACTIONAL",
  "QUEUE_LISTEN_NOTIFY",
  "QUEUE_POOL_MAX",
  "RATE_LIMITER_BACKEND",
  "REDIS_URL",
  "SES_CFN_ROLE_TEMPLATE_URL",
  "SMTP_RELAY_HOST",
  "SMTP_RELAY_IDLE_TIMEOUT_MS",
  "SMTP_RELAY_MAX_CONNECTIONS",
  "SMTP_RELAY_MAX_MESSAGE_BYTES",
  "SMTP_RELAY_PORT",
  "SMTP_RELAY_REQUIRE_TLS",
  "SMTP_RELAY_TLS_CERT_FILE",
  "SMTP_RELAY_TLS_KEY_FILE",
  "SYSTEM_MAILER_FROM_EMAIL",
  "SYSTEM_MAILER_FROM_NAME",
  "SYSTEM_MAILER_LETTERMINT_API_TOKEN",
  "SYSTEM_MAILER_LETTERMINT_BROADCAST_ROUTE",
  "SYSTEM_MAILER_LETTERMINT_TRANSACTIONAL_ROUTE",
  "SYSTEM_MAILER_MAILGUN_API_KEY",
  "SYSTEM_MAILER_MAILGUN_DOMAIN",
  "SYSTEM_MAILER_MAILGUN_REGION",
  "SYSTEM_MAILER_POSTMARK_MESSAGE_STREAM",
  "SYSTEM_MAILER_POSTMARK_SERVER_TOKEN",
  "SYSTEM_MAILER_POSTMARK_STREAM_TYPE",
  "SYSTEM_MAILER_SENDGRID_API_KEY",
  "SYSTEM_MAILER_SES_ACCESS_KEY_ID",
  "SYSTEM_MAILER_SES_REGION",
  "SYSTEM_MAILER_SES_SECRET_ACCESS_KEY",
  "SYSTEM_MAILER_SMTP_HOST",
  "SYSTEM_MAILER_SMTP_PASSWORD",
  "SYSTEM_MAILER_SMTP_PORT",
  "SYSTEM_MAILER_SMTP_SECURITY",
  "SYSTEM_MAILER_SMTP_USERNAME",
  "TLS_ALLOW_SECRET",
  "TRACKING_CNAME_TARGET",
]);

const HOSTED_REQUIRED_OVERRIDE_VARS = new Set([
  "TURNSTILE_SECRET_KEY",
  "TURNSTILE_SITE_KEY",
]);

const ADVANCED_OVERRIDE_VARS = new Set([
  "SES_CFN_USER_TEMPLATE_URL",
  "STORAGE_LOCAL_DIR",
]);

const COOLIFY_MAGIC_VARS = new Set(["SERVICE_URL_MAILQUILT_3000"]);

const toSortedArray = (values: Iterable<string>) => [...values].toSorted();

const TurboJson = Schema.Struct({
  tasks: Schema.Struct({
    "server#dev": Schema.Struct({
      passThroughEnv: Schema.Array(Schema.String),
    }),
  }),
});

const COMPOSE_LIST_ENV_RE = /^-\s+(?<name>[A-Z][A-Z0-9_]*)(?:=|$)/u;
const COMPOSE_MAP_ENV_RE = /^(?<name>[A-Z][A-Z0-9_]*):/u;
const REGEX_META_RE = /[.+?^${}()|[\]\\]/gu;
const HEADER_VAR_ENTRY_RE = /^#\s{3}(?<name>[A-Z][A-Z0-9_]+)\b/u;
const HEADER_CONTINUATION_RE = /^#\s{4,}\S/u;
const COMMENT_PREFIX_RE = /^#\s*/u;
const REQUIRED_RE = /\brequired\b/iu;
const DISTINCT_HOSTNAME_RE = /\bdistinct\s+hostname\b/iu;
const DISTINCT_ORIGIN_RE = /\bdistinct\s+origin\b/iu;
const SELF_HOSTED_RE = /\bself-hosted\b/iu;

const parseComposeServiceEnvironment = (yaml: string, serviceName: string) => {
  const lines = yaml.split("\n");
  const serviceHeader = `  ${serviceName}:`;
  const envVars = new Set<string>();
  let inService = false;
  let inEnvironment = false;

  for (const line of lines) {
    if (!inService) {
      if (line === serviceHeader) {
        inService = true;
      }

      continue;
    }

    if (line.length > 0 && !line.startsWith("    ") && !line.startsWith("#")) {
      break;
    }

    if (!inEnvironment) {
      if (line === "    environment:") {
        inEnvironment = true;
      }

      continue;
    }

    const trimmed = line.trim();

    if (trimmed === "" || trimmed.startsWith("#")) {
      continue;
    }

    if (!line.startsWith("      ")) {
      break;
    }

    const listMatch = COMPOSE_LIST_ENV_RE.exec(trimmed);

    if (listMatch?.groups?.name) {
      envVars.add(listMatch.groups.name);
      continue;
    }

    const mapMatch = COMPOSE_MAP_ENV_RE.exec(trimmed);

    if (mapMatch?.groups?.name) {
      envVars.add(mapMatch.groups.name);
    }
  }

  return envVars;
};

const matchesPassThroughPattern = (
  envVar: string,
  patterns: readonly string[]
) =>
  patterns.some((pattern) => {
    const escaped = pattern
      .replaceAll(REGEX_META_RE, String.raw`\$&`)
      .replaceAll("*", ".*");

    return new RegExp(`^${escaped}$`, "u").test(envVar);
  });

const extractHeaderComments = (yaml: string) => {
  const lines: string[] = [];

  for (const line of yaml.split("\n")) {
    if (line.startsWith("services:")) {
      break;
    }

    if (line.startsWith("#")) {
      lines.push(line);
    }
  }

  return lines.join("\n");
};

const extractHeaderDocBlock = (header: string, envVar: string) => {
  const collected: string[] = [];
  let inBlock = false;

  for (const line of header.split("\n")) {
    if (!inBlock) {
      const match = HEADER_VAR_ENTRY_RE.exec(line);

      if (match?.groups?.name === envVar) {
        inBlock = true;
        collected.push(line.replace(COMMENT_PREFIX_RE, "").trim());
      }

      continue;
    }

    if (HEADER_CONTINUATION_RE.test(line)) {
      collected.push(line.replace(COMMENT_PREFIX_RE, "").trim());
      continue;
    }

    break;
  }

  return collected.join(" ");
};

const assertHostedPublicPagesDocs = (header: string) => {
  const publicPagesDoc = extractHeaderDocBlock(header, "PUBLIC_PAGES_URL");
  const hostedDoc = extractHeaderDocBlock(header, "MAILQUILT_HOSTED");

  assert.isNotEmpty(publicPagesDoc);
  assert.include(publicPagesDoc, "MAILQUILT_HOSTED=true");
  assert.include(publicPagesDoc, "APP_URL");
  assert.match(publicPagesDoc, REQUIRED_RE);
  assert.match(publicPagesDoc, DISTINCT_HOSTNAME_RE);
  assert.notMatch(publicPagesDoc, DISTINCT_ORIGIN_RE);
  assert.match(publicPagesDoc, SELF_HOSTED_RE);

  assert.isNotEmpty(hostedDoc);
  assert.include(hostedDoc, "PUBLIC_PAGES_URL");
  assert.include(hostedDoc, "APP_URL");
  assert.match(hostedDoc, DISTINCT_HOSTNAME_RE);
  assert.notMatch(hostedDoc, DISTINCT_ORIGIN_RE);
};

describe("server environment variable manifests", () => {
  const serverEnvVars = discoverServerEnvVars();

  it("discovers server Config.* environment variables from source", () => {
    assert.isAbove(serverEnvVars.length, 0);

    for (const expected of [
      "APP_URL",
      "DEV_DNS_RECORDS",
      "DISABLE_TELEMETRY",
      "GITHUB_CLIENT_ID",
      "GOOGLE_CLIENT_ID",
      "MAILQUILT_HOSTED",
      "OTEL_SDK_DISABLED",
      "POSTHOG_API_KEY",
      "POSTHOG_HOST",
      "PUBLIC_PAGES_URL",
      "S3_ENDPOINT",
      "SYSTEM_MAILER_SMTP_HOST",
      "TURNSTILE_SITE_KEY",
    ]) {
      assert.include(serverEnvVars, expected);
    }

    assert.notInclude(serverEnvVars, "SYSTEM_MAILER_PROVIDER");
  });

  it("partitions every discovered env var into disjoint manifest buckets", () => {
    const buckets = [
      ["COMPOSE_EXCLUDED_VARS", COMPOSE_EXCLUDED_VARS],
      ["SELF_HOST_COMPOSE_VARS", SELF_HOST_COMPOSE_VARS],
      ["HOSTED_ONLY_COMPOSE_VARS", HOSTED_ONLY_COMPOSE_VARS],
      ["ADVANCED_OVERRIDE_VARS", ADVANCED_OVERRIDE_VARS],
    ] as const;

    const seen = new Map<string, string>();

    for (const [bucketName, bucket] of buckets) {
      for (const name of bucket) {
        const previous = seen.get(name);

        if (previous !== undefined) {
          assert.fail(
            `Env var ${name} appears in both ${previous} and ${bucketName}`
          );
        }

        seen.set(name, bucketName);
      }
    }

    assert.deepStrictEqual(toSortedArray(seen.keys()), serverEnvVars);
  });

  it("forwards the exact self-host essentials in compose.yaml", () => {
    const yaml = readFileSync(path.join(REPO_ROOT, "compose.yaml"), "utf-8");
    const forwarded = parseComposeServiceEnvironment(yaml, "app");

    assert.deepStrictEqual(
      toSortedArray(forwarded),
      toSortedArray(SELF_HOST_COMPOSE_VARS)
    );
  });

  it("forwards the exact self-host essentials in compose.coolify.yaml", () => {
    const yaml = readFileSync(
      path.join(REPO_ROOT, "compose.coolify.yaml"),
      "utf-8"
    );

    const forwarded = parseComposeServiceEnvironment(yaml, "mailquilt");

    const nonMagic = [...forwarded].filter(
      (name) => !COOLIFY_MAGIC_VARS.has(name)
    );

    assert.deepStrictEqual(
      toSortedArray(nonMagic),
      toSortedArray(SELF_HOST_COMPOSE_VARS)
    );
  });

  it("forwards the exact hosted and operator vars in compose.hosted.yaml and documents OTEL_SDK_DISABLED and hosted PUBLIC_PAGES_URL", () => {
    const yaml = readFileSync(
      path.join(REPO_ROOT, "compose.hosted.yaml"),
      "utf-8"
    );

    const forwarded = parseComposeServiceEnvironment(yaml, "app");

    const expected = new Set([
      ...HOSTED_ONLY_COMPOSE_VARS,
      ...HOSTED_REQUIRED_OVERRIDE_VARS,
    ]);

    assert.deepStrictEqual(toSortedArray(forwarded), toSortedArray(expected));

    const header = extractHeaderComments(yaml);
    assert.include(header, "OTEL_SDK_DISABLED");
    assertHostedPublicPagesDocs(header);
  });

  it("forwards all self-host and hosted env vars in compose.cloud.yaml with PgBouncer, Valkey, and split api/worker roles", () => {
    const yaml = readFileSync(
      path.join(REPO_ROOT, "compose.cloud.yaml"),
      "utf-8"
    );

    const anchorVars = parseComposeServiceEnvironment(
      `services:\n  mailquilt_env:\n    environment:\n${yaml
        .split("x-mailquilt-env: &mailquilt-env\n")[1]
        ?.split("\nservices:")[0]
        ?.split("\n")
        .map((line) => (line.startsWith("  ") ? `    ${line}` : line))
        .join("\n")}`,
      "mailquilt_env"
    );

    const apiVars = parseComposeServiceEnvironment(yaml, "api");
    const workerVars = parseComposeServiceEnvironment(yaml, "worker");

    const expectedAll = new Set([
      ...SELF_HOST_COMPOSE_VARS,
      ...HOSTED_ONLY_COMPOSE_VARS,
      ...HOSTED_REQUIRED_OVERRIDE_VARS,
    ]);

    assert.deepStrictEqual(
      toSortedArray(new Set([...anchorVars, ...apiVars])),
      toSortedArray(expectedAll)
    );
    assert.deepStrictEqual(
      toSortedArray(new Set([...anchorVars, ...workerVars])),
      toSortedArray(expectedAll)
    );
    assert.include(yaml, "MAILQUILT_RUNTIME_MODE: api");
    assert.include(yaml, "MAILQUILT_RUNTIME_MODE: worker");
    assert.include(yaml, "@pgbouncer:6432/mailquilt");
    assert.include(yaml, "@postgres:5432/mailquilt");
    assert.match(yaml, /DATABASE_PREPARE:\s*\$\{DATABASE_PREPARE:-false\}/u);
    assert.match(
      yaml,
      /REDIS_URL:\s*redis:\/\/:\$\{VALKEY_PASSWORD:\?Set VALKEY_PASSWORD\}@valkey:6379/u
    );
    assert.match(
      yaml,
      /image:\s+edoburu\/pgbouncer:[^\s@]+@sha256:[a-f0-9]{64}/u
    );
    assert.match(yaml, /image:\s+valkey\/valkey:[^\s@]+@sha256:[a-f0-9]{64}/u);
    assert.include(yaml, "--requirepass");
    assert.include(yaml, "REDISCLI_AUTH");
    assert.match(
      yaml,
      /IMAGE_CACHE_MAX_BYTES:\s*\$\{IMAGE_CACHE_MAX_BYTES:-0\}/u
    );
    assert.include(yaml, "POOL_MODE: transaction");
  });

  it("passes every server env var through turbo.json server#dev.passThroughEnv", () => {
    const turbo = Schema.decodeUnknownSync(TurboJson)(
      JSON.parse(readFileSync(path.join(REPO_ROOT, "turbo.json"), "utf-8"))
    );

    const patterns = turbo.tasks["server#dev"].passThroughEnv;

    const missing = serverEnvVars.filter(
      (name) => !matchesPassThroughPattern(name, patterns)
    );

    assert.deepStrictEqual(missing, []);
  });
});
