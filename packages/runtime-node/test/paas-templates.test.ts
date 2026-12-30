import { spawnSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants as fsConstants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { parseEncryptionKeys } from "@repo/core";
import { Effect, Schema } from "effect";

import {
  discoverServerEnvVars,
  REPO_ROOT,
  SELF_HOST_COMPOSE_VARS,
} from "./env-manifest-helpers.ts";

const PAAS_ROOT = path.join(REPO_ROOT, "infra", "paas");
const CLOUDRON_START_SH = path.join(PAAS_ROOT, "cloudron", "start.sh");

const EXPECTED_POSTGRES_IMAGE =
  "postgres:18.7-alpine@sha256:ff64c9e3bdf8e2120107d3559de8db314e8305f7e38c5105903c6295876738ff";

const EXPECTED_MAILQUILT_IMAGE_PREFIX = "ghcr.io/mailquilt/mailquilt:";
const EXPECTED_STORAGE_MOUNT_PATH = "/var/lib/mailquilt/storage";

const PLATFORM_CONTROL_VARS = {
  cloudron: new Set([
    "CLOUDRON_APP_ORIGIN",
    "CLOUDRON_POSTGRESQL_URL",
    "HOME",
    "TMPDIR",
  ]),
  coolify: new Set(["SERVICE_URL_MAILQUILT_3000"]),
  dokploy: new Set(["POSTGRES_PASSWORD"]),
  pikapods: new Set(["POSTGRES_PASSWORD"]),
  railway: new Set(["RAILWAY_RUN_UID"]),
} as const;

const EXPORT_VAR_RE = /^export\s+(?<name>[A-Z][A-Z0-9_]+)=/gmu;
const POSIX_DOT_SOURCE_RE = /^\s*\.\s+/mu;
const EVAL_CALL_RE = /\beval\s+/u;

const RAILWAY_SECRET_RE =
  /\$\{\{secret\((?<length>\d+)(?:,\s*"(?<alphabet>[^"]+)")?\)\}\}/gu;

const PLACEHOLDER_SECRET_RE =
  /changeme|placeholder|replace[-_ ]?me|your[-_ ]?secret|supersecret|example[-_ ]?key/iu;

const ComposeServiceSchema = Schema.Struct({
  depends_on: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        condition: Schema.String,
      })
    )
  ),
  environment: Schema.Union([
    Schema.Array(Schema.String),
    Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Number])),
  ]),
  healthcheck: Schema.optional(
    Schema.Struct({
      test: Schema.Array(Schema.String),
    })
  ),
  image: Schema.String,
  stop_grace_period: Schema.optional(Schema.String),
  volumes: Schema.optional(Schema.Array(Schema.String)),
});

const ComposeFileSchema = Schema.Struct({
  services: Schema.Record(Schema.String, ComposeServiceSchema),
  volumes: Schema.optional(
    Schema.Record(Schema.String, Schema.Union([Schema.Null, Schema.Unknown]))
  ),
});

const CoolifyServiceJsonSchema = Schema.Struct({
  category: Schema.String,
  composeFile: Schema.String,
  documentation: Schema.String,
  healthcheckPath: Schema.String,
  id: Schema.String,
  image: Schema.String,
  license: Schema.String,
  name: Schema.String,
  port: Schema.Number,
  slogan: Schema.String,
  source: Schema.String,
  tags: Schema.Array(Schema.String),
  version: Schema.String,
});

const DokployTemplateTomlSchema = Schema.Struct({
  config: Schema.Struct({
    domains: Schema.Array(
      Schema.Struct({
        host: Schema.String,
        path: Schema.optional(Schema.String),
        port: Schema.Number,
        serviceName: Schema.String,
      })
    ),
    env: Schema.Record(Schema.String, Schema.String),
  }),
  variables: Schema.Record(Schema.String, Schema.String),
});

const DokployMetaJsonSchema = Schema.Struct({
  description: Schema.String,
  id: Schema.String,
  links: Schema.Struct({
    docs: Schema.String,
    github: Schema.String,
    website: Schema.String,
  }),
  name: Schema.String,
  tags: Schema.Array(Schema.String),
  version: Schema.String,
});

const CloudronManifestSchema = Schema.Struct({
  addons: Schema.Struct({
    localstorage: Schema.Record(Schema.String, Schema.Unknown),
    postgresql: Schema.Record(Schema.String, Schema.Unknown),
  }),
  documentationUrl: Schema.String,
  healthCheckPath: Schema.String,
  httpPort: Schema.Number,
  id: Schema.String,
  manifestVersion: Schema.Number,
  memoryLimit: Schema.Number,
  minBoxVersion: Schema.String,
  packageUrl: Schema.String,
  tags: Schema.Array(Schema.String),
  title: Schema.String,
  upstreamVersion: Schema.String,
  version: Schema.String,
  website: Schema.String,
});

const RailwayTomlSchema = Schema.Struct({
  deploy: Schema.Struct({
    drainingSeconds: Schema.Number,
    healthcheckPath: Schema.String,
    healthcheckTimeout: Schema.Number,
    overlapSeconds: Schema.Number,
    restartPolicyMaxRetries: Schema.Number,
    restartPolicyType: Schema.String,
  }),
});

const RailwayTemplateJsonSchema = Schema.Struct({
  description: Schema.String,
  documentation: Schema.String,
  name: Schema.String,
  services: Schema.Struct({
    mailquilt: Schema.Struct({
      deploy: Schema.Struct({
        drainingSeconds: Schema.Number,
        healthcheckPath: Schema.String,
        healthcheckTimeout: Schema.Number,
        overlapSeconds: Schema.Number,
        restartPolicyMaxRetries: Schema.Number,
        restartPolicyType: Schema.String,
      }),
      networking: Schema.Struct({
        serviceDomains: Schema.Struct({
          enabled: Schema.Boolean,
          targetPort: Schema.Number,
        }),
      }),
      source: Schema.Struct({
        image: Schema.String,
      }),
      variables: Schema.Record(Schema.String, Schema.String),
      volumes: Schema.Array(
        Schema.Struct({
          mountPath: Schema.String,
          name: Schema.String,
        })
      ),
    }),
    postgres: Schema.Struct({
      deploy: Schema.Struct({
        overlapSeconds: Schema.Number,
        restartPolicyMaxRetries: Schema.Number,
        restartPolicyType: Schema.String,
        startCommand: Schema.String,
      }),
      source: Schema.Struct({
        image: Schema.String,
      }),
      variables: Schema.Record(Schema.String, Schema.String),
      volumes: Schema.Array(
        Schema.Struct({
          mountPath: Schema.String,
          name: Schema.String,
        })
      ),
    }),
  }),
  source: Schema.String,
  version: Schema.String,
});

const PikaPodsEnvSpecSchema = Schema.Struct({
  description: Schema.String,
  generator: Schema.optional(Schema.String),
  name: Schema.String,
  secret: Schema.optional(Schema.Boolean),
});

const PikaPodsManifestSchema = Schema.Struct({
  authByDefault: Schema.Boolean,
  database: Schema.Struct({
    engine: Schema.String,
    migrations: Schema.String,
    version: Schema.String,
  }),
  description: Schema.String,
  documentation: Schema.String,
  environment: Schema.Struct({
    optional: Schema.Array(PikaPodsEnvSpecSchema),
    required: Schema.Array(PikaPodsEnvSpecSchema),
  }),
  healthcheck: Schema.Struct({
    intervalSeconds: Schema.Number,
    path: Schema.String,
    startPeriodSeconds: Schema.Number,
    timeoutSeconds: Schema.Number,
  }),
  id: Schema.String,
  image: Schema.String,
  license: Schema.String,
  name: Schema.String,
  port: Schema.Number,
  resources: Schema.Struct({
    minMemoryMb: Schema.Number,
    recommendedMemoryMb: Schema.Number,
  }),
  shutdownGracePeriodSeconds: Schema.Number,
  source: Schema.String,
  user: Schema.Struct({
    gid: Schema.Number,
    uid: Schema.Number,
  }),
  version: Schema.String,
  volumes: Schema.Array(
    Schema.Struct({
      description: Schema.String,
      mountPath: Schema.String,
    })
  ),
  website: Schema.String,
});

const StartShCaptureSchema = Schema.Struct({
  args: Schema.Array(Schema.String),
  env: Schema.Record(Schema.String, Schema.String),
  umask: Schema.String,
});

const normalizeComposeEnv = (
  env: (typeof ComposeServiceSchema.Type)["environment"]
) => {
  const map = new Map<string, string>();

  if (Array.isArray(env)) {
    for (const entry of env) {
      const eqIndex = entry.indexOf("=");

      if (eqIndex === -1) {
        map.set(entry.trim(), "");
      } else {
        map.set(entry.slice(0, eqIndex).trim(), entry.slice(eqIndex + 1));
      }
    }

    return map;
  }

  for (const [key, value] of Object.entries(env)) {
    map.set(key, String(value));
  }

  return map;
};

const assertHealthcheckCallsHealthEndpoint = (
  testArgs: readonly string[],
  label: string
) => {
  const urlArg = testArgs.find((arg) => arg.endsWith("/health"));

  assert.isDefined(urlArg, `${label} healthcheck must target /health`);

  const parsed = new URL(urlArg ?? "");

  assert.strictEqual(parsed.protocol, "http:");
  assert.strictEqual(parsed.hostname, "127.0.0.1");
  assert.strictEqual(parsed.port, "3000");
  assert.strictEqual(parsed.pathname, "/health");
};

const assertNoHardcodedSecretDefault = (
  name: string,
  value: string,
  label: string
) => {
  assert.isNotEmpty(value, `${label}: ${name} must not be empty`);
  assert.notMatch(
    value,
    PLACEHOLDER_SECRET_RE,
    `${label}: ${name} contains placeholder text`
  );

  const hasDynamicTemplate =
    value.includes("${") || value.includes("${{") || value.includes("$(");

  assert.isTrue(
    hasDynamicTemplate,
    `${label}: ${name} must use a platform generator or required substitution, not a literal secret`
  );
};

const assertOnlyKnownEnvVars = (
  names: Iterable<string>,
  knownServerVars: ReadonlySet<string>,
  allowedPlatformVars: ReadonlySet<string>,
  label: string
) => {
  const unknown: string[] = [];

  for (const name of names) {
    assert.notStrictEqual(
      name,
      "BETTER_AUTH_SECRET",
      `${label}: Mailquilt uses AUTH_SECRET, not BETTER_AUTH_SECRET`
    );

    if (!(knownServerVars.has(name) || allowedPlatformVars.has(name))) {
      unknown.push(name);
    }
  }

  assert.deepStrictEqual(
    unknown,
    [],
    `${label}: unexpected env vars not in server manifest`
  );
};

const assertComposePostgresService = (
  compose: typeof ComposeFileSchema.Type,
  label: string
) => {
  const { postgres } = compose.services;

  assert.isDefined(postgres, `${label}: missing postgres service`);
  assert.strictEqual(postgres?.image, EXPECTED_POSTGRES_IMAGE);
  assert.include(
    postgres?.volumes ?? [],
    "postgres:/var/lib/postgresql",
    `${label}: postgres must mount /var/lib/postgresql`
  );
  assert.include(
    postgres?.healthcheck?.test ?? [],
    "pg_isready",
    `${label}: postgres must define pg_isready healthcheck`
  );
};

const expandRailwaySecrets = (template: string) =>
  template.replaceAll(
    RAILWAY_SECRET_RE,
    (_match, rawLength: string, rawAlphabet?: string) => {
      const length = Number(rawLength);

      const alphabet =
        rawAlphabet ??
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

      let out = "";

      for (let i = 0; i < length; i += 1) {
        out += alphabet[i % alphabet.length] ?? "A";
      }

      return out;
    }
  );

const createCloudronStartHarness = () => {
  const rootDir = mkdtempSync(path.join(os.tmpdir(), "mailquilt-cloudron-"));
  const dataDir = path.join(rootDir, "data");
  const binDir = path.join(rootDir, "bin");
  const captureFile = path.join(rootDir, "capture.json");
  const chownLogFile = path.join(rootDir, "chown.log");

  mkdirSync(dataDir, { recursive: true });
  mkdirSync(binDir, { recursive: true });

  const suExecShim = path.join(binDir, "su-exec");

  writeFileSync(
    suExecShim,
    `#!/bin/sh
set -eu
UMASK_VALUE="$(umask)"
export TEST_CAPTURED_UMASK="\${UMASK_VALUE}"
exec "${process.execPath}" -e '
  const fs = require("node:fs");
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) env[k] = v;
  }
  fs.writeFileSync(
    process.env.TEST_CAPTURE_FILE,
    JSON.stringify({
      args: process.argv.slice(1),
      env,
      umask: process.env.TEST_CAPTURED_UMASK,
    })
  );
' "$@"
`
  );
  chmodSync(suExecShim, 0o755);

  const chownShim = path.join(binDir, "chown");

  writeFileSync(
    chownShim,
    `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "${chownLogFile}"
`
  );
  chmodSync(chownShim, 0o755);

  const runStart = (
    extraEnv: Record<string, string | undefined> = {},
    args: readonly string[] = []
  ) => {
    const envEntries = new Map<string, string>([
      ["CLOUDRON_APP_ORIGIN", "https://mail.example.com"],
      ["CLOUDRON_DATA_DIR", dataDir],
      ["CLOUDRON_POSTGRESQL_URL", "postgres://u:p@postgresql:5432/mailquilt"],
      ["PATH", `${binDir}:${process.env.PATH ?? "/usr/bin:/bin"}`],
      ["TEST_CAPTURE_FILE", captureFile],
    ]);

    for (const [key, value] of Object.entries(extraEnv)) {
      if (value === undefined) {
        envEntries.delete(key);
      } else {
        envEntries.set(key, value);
      }
    }

    const result = spawnSync("sh", [CLOUDRON_START_SH, ...args], {
      cwd: rootDir,
      encoding: "utf-8",
      env: Object.fromEntries(envEntries),
    });

    const captured = existsSync(captureFile)
      ? Schema.decodeUnknownSync(StartShCaptureSchema)(
          JSON.parse(readFileSync(captureFile, "utf-8"))
        )
      : undefined;

    const chownCalls = existsSync(chownLogFile)
      ? readFileSync(chownLogFile, "utf-8").trim().split("\n").filter(Boolean)
      : [];

    return { captured, chownCalls, result };
  };

  return {
    cleanup: () => {
      rmSync(rootDir, { force: true, recursive: true });
    },
    dataDir,
    rootDir,
    runStart,
  };
};

describe("official 1-click PaaS deployment templates", () => {
  const knownServerVars = new Set(discoverServerEnvVars());

  it("keeps infra/paas/README.md indexed across all 6 PaaS targets", () => {
    const readme = readFileSync(path.join(PAAS_ROOT, "README.md"), "utf-8");

    for (const platform of [
      "Coolify",
      "Dokploy",
      "Openship",
      "Cloudron",
      "Railway",
      "PikaPods",
    ]) {
      assert.include(readme, platform);
    }
  });

  it("keeps Coolify template synced with compose.coolify.yaml and valid", () => {
    const rootYaml = readFileSync(
      path.join(REPO_ROOT, "compose.coolify.yaml"),
      "utf-8"
    );

    const catalogYaml = readFileSync(
      path.join(PAAS_ROOT, "coolify", "mailquilt.yaml"),
      "utf-8"
    );

    assert.strictEqual(catalogYaml, rootYaml);

    const compose = Schema.decodeUnknownSync(ComposeFileSchema)(
      Bun.YAML.parse(catalogYaml)
    );

    const { mailquilt } = compose.services;

    assert.isDefined(mailquilt);
    assert.isTrue(mailquilt?.image.startsWith(EXPECTED_MAILQUILT_IMAGE_PREFIX));
    assert.strictEqual(mailquilt?.stop_grace_period, "90s");
    assert.strictEqual(
      mailquilt?.depends_on?.postgres?.condition,
      "service_healthy"
    );
    assert.include(
      mailquilt?.volumes ?? [],
      `storage:${EXPECTED_STORAGE_MOUNT_PATH}`
    );
    assertHealthcheckCallsHealthEndpoint(
      mailquilt?.healthcheck?.test ?? [],
      "coolify"
    );
    assertComposePostgresService(compose, "coolify");

    const env = normalizeComposeEnv(mailquilt?.environment ?? []);

    assertOnlyKnownEnvVars(
      env.keys(),
      knownServerVars,
      PLATFORM_CONTROL_VARS.coolify,
      "coolify"
    );
    assertNoHardcodedSecretDefault(
      "AUTH_SECRET",
      env.get("AUTH_SECRET") ?? "",
      "coolify"
    );
    assertNoHardcodedSecretDefault(
      "ENCRYPTION_KEYS",
      env.get("ENCRYPTION_KEYS") ?? "",
      "coolify"
    );
    assertNoHardcodedSecretDefault(
      "DATABASE_URL",
      env.get("DATABASE_URL") ?? "",
      "coolify"
    );

    const serviceJson = Schema.decodeUnknownSync(CoolifyServiceJsonSchema)(
      JSON.parse(
        readFileSync(path.join(PAAS_ROOT, "coolify", "service.json"), "utf-8")
      )
    );

    assert.strictEqual(serviceJson.composeFile, "./mailquilt.yaml");
    assert.strictEqual(serviceJson.port, 3000);
    assert.strictEqual(serviceJson.healthcheckPath, "/health");
    assert.strictEqual(serviceJson.image, "ghcr.io/mailquilt/mailquilt");
    assert.isTrue(
      existsSync(path.resolve(PAAS_ROOT, "coolify", serviceJson.composeFile))
    );
  });

  it("validates Dokploy docker-compose.yml, template.toml, and meta.json", () => {
    const compose = Schema.decodeUnknownSync(ComposeFileSchema)(
      Bun.YAML.parse(
        readFileSync(
          path.join(PAAS_ROOT, "dokploy", "docker-compose.yml"),
          "utf-8"
        )
      )
    );

    const template = Schema.decodeUnknownSync(DokployTemplateTomlSchema)(
      Bun.TOML.parse(
        readFileSync(path.join(PAAS_ROOT, "dokploy", "template.toml"), "utf-8")
      )
    );

    const meta = Schema.decodeUnknownSync(DokployMetaJsonSchema)(
      JSON.parse(
        readFileSync(path.join(PAAS_ROOT, "dokploy", "meta.json"), "utf-8")
      )
    );

    const { mailquilt } = compose.services;

    assert.isDefined(mailquilt);
    assert.isTrue(mailquilt?.image.startsWith(EXPECTED_MAILQUILT_IMAGE_PREFIX));
    assert.strictEqual(mailquilt?.stop_grace_period, "90s");
    assert.strictEqual(
      mailquilt?.depends_on?.postgres?.condition,
      "service_healthy"
    );
    assert.include(
      mailquilt?.volumes ?? [],
      `storage:${EXPECTED_STORAGE_MOUNT_PATH}`
    );
    assertHealthcheckCallsHealthEndpoint(
      mailquilt?.healthcheck?.test ?? [],
      "dokploy"
    );
    assertComposePostgresService(compose, "dokploy");

    const composeEnv = normalizeComposeEnv(mailquilt?.environment ?? []);

    assert.deepStrictEqual(
      [...composeEnv.keys()].toSorted(),
      [...SELF_HOST_COMPOSE_VARS].toSorted()
    );
    assertOnlyKnownEnvVars(
      Object.keys(template.config.env),
      knownServerVars,
      PLATFORM_CONTROL_VARS.dokploy,
      "dokploy template.toml"
    );

    for (const secretName of [
      "AUTH_SECRET",
      "ENCRYPTION_KEYS",
      "DATABASE_URL",
    ]) {
      assertNoHardcodedSecretDefault(
        secretName,
        composeEnv.get(secretName) ?? "",
        "dokploy compose"
      );
    }

    for (const secretName of [
      "AUTH_SECRET",
      "ENCRYPTION_KEYS",
      "POSTGRES_PASSWORD",
    ]) {
      assertNoHardcodedSecretDefault(
        secretName,
        template.config.env[secretName] ?? "",
        "dokploy template.toml"
      );
    }

    assert.strictEqual(template.variables.auth_secret, `${"$"}{base64:32}`);
    assert.strictEqual(template.variables.encryption_key, `${"$"}{base64:32}`);
    assert.strictEqual(template.variables.postgres_password, `${"$"}{hash:32}`);
    assert.strictEqual(template.config.domains[0]?.serviceName, "mailquilt");
    assert.strictEqual(template.config.domains[0]?.port, 3000);
    assert.strictEqual(meta.id, "mailquilt");
  });

  it("validates Cloudron CloudronManifest.json, Dockerfile, and start.sh static invariants", () => {
    const manifest = Schema.decodeUnknownSync(CloudronManifestSchema)(
      JSON.parse(
        readFileSync(
          path.join(PAAS_ROOT, "cloudron", "CloudronManifest.json"),
          "utf-8"
        )
      )
    );

    assert.strictEqual(manifest.manifestVersion, 2);
    assert.strictEqual(manifest.httpPort, 3000);
    assert.strictEqual(manifest.healthCheckPath, "/health");
    assert.isAtLeast(manifest.memoryLimit, 536_870_912);

    const dockerfile = readFileSync(
      path.join(PAAS_ROOT, "cloudron", "Dockerfile"),
      "utf-8"
    );

    assert.include(dockerfile, "FROM ghcr.io/mailquilt/mailquilt:");
    assert.include(dockerfile, "EXPOSE 3000");
    assert.include(dockerfile, 'CMD ["/app/pkg/start.sh"]');

    accessSync(CLOUDRON_START_SH, fsConstants.X_OK);

    const startSh = readFileSync(CLOUDRON_START_SH, "utf-8");

    assert.include(startSh, "openssl rand -base64 32");
    assert.include(startSh, "ENCRYPTION_KEYS=1:");
    assert.include(startSh, "chmod 0600");
    assert.include(startSh, "CLOUDRON_APP_ORIGIN");
    assert.include(startSh, "CLOUDRON_POSTGRESQL_URL");
    assert.include(startSh, `STORAGE_LOCAL_DIR="${"$"}{LOCAL_STORAGE_DIR}"`);
    assert.include(
      startSh,
      "exec su-exec bun:bun bun /app/apps/server/dist/main.mjs"
    );
    assert.notInclude(startSh, "chown bun:bun");
    assert.notMatch(startSh, POSIX_DOT_SOURCE_RE);
    assert.notMatch(startSh, EVAL_CALL_RE);

    const exportedVars = new Set<string>();

    for (const match of startSh.matchAll(EXPORT_VAR_RE)) {
      if (match.groups?.name) {
        exportedVars.add(match.groups.name);
      }
    }

    assert.isAbove(exportedVars.size, 0);
    assertOnlyKnownEnvVars(
      exportedVars,
      knownServerVars,
      PLATFORM_CONTROL_VARS.cloudron,
      "cloudron start.sh"
    );
    assert.notMatch(startSh, PLACEHOLDER_SECRET_RE);
  });

  it("generates Cloudron secrets atomically without chowning secrets.env or leaking umask 077", () => {
    const harness = createCloudronStartHarness();

    try {
      const { captured, chownCalls, result } = harness.runStart();

      assert.strictEqual(result.status, 0, result.stderr);
      assert.isDefined(captured);
      assert.deepStrictEqual(captured?.args, [
        "bun:bun",
        "bun",
        "/app/apps/server/dist/main.mjs",
      ]);

      const secretsPath = path.join(harness.dataDir, "secrets.env");

      assert.isTrue(existsSync(secretsPath));
      assert.strictEqual(statSync(secretsPath).mode % 0o1000, 0o600);
      assert.notStrictEqual(captured?.umask, "0077");
      assert.deepStrictEqual(chownCalls, [
        `-R bun:bun ${path.join(harness.dataDir, "storage")}`,
      ]);

      const authSecret = captured?.env.AUTH_SECRET ?? "";
      const encryptionKeys = captured?.env.ENCRYPTION_KEYS ?? "";

      assert.isAtLeast(authSecret.length, 32);

      const parsedKey = Effect.runSync(parseEncryptionKeys(encryptionKeys));

      assert.strictEqual(parsedKey.newestVersion, 1);
      assert.strictEqual(parsedKey.byVersion.get(1)?.byteLength, 32);
      assert.strictEqual(
        captured?.env.STORAGE_LOCAL_DIR,
        path.join(harness.dataDir, "storage")
      );
      assert.strictEqual(captured?.env.APP_URL, "https://mail.example.com");
      assert.strictEqual(captured?.env.CLIENT_IP_HEADER, "X-Real-IP");
    } finally {
      harness.cleanup();
    }
  });

  it("parses /app/data/env safely without shell expansion and rejects malformed entries", () => {
    const harness = createCloudronStartHarness();

    try {
      const markerFile = path.join(harness.rootDir, "pwned-marker");
      const envFile = path.join(harness.dataDir, "env");

      writeFileSync(
        envFile,
        [
          "# comment line",
          "   # indented comment",
          "",
          `S3_SECRET_ACCESS_KEY="a$HOME $(touch ${markerFile}) \`touch ${markerFile}\`; touch ${markerFile}"\r`,
          `export S3_ACCESS_KEY_ID='single $VAR \`id\`; spaces =='\r`,
          "  export   DISABLE_TELEMETRY=true",
          "DNS_SERVERS=1.1.1.1,8.8.8.8",
          "S3_ENDPOINT=https://r2.example.com",
        ].join("\n")
      );

      const { captured, result } = harness.runStart();

      assert.strictEqual(result.status, 0, result.stderr);
      assert.isFalse(existsSync(markerFile));
      assert.strictEqual(
        captured?.env.S3_SECRET_ACCESS_KEY,
        `a$HOME $(touch ${markerFile}) \`touch ${markerFile}\`; touch ${markerFile}`
      );
      assert.strictEqual(
        captured?.env.S3_ACCESS_KEY_ID,
        "single $VAR `id`; spaces =="
      );
      assert.strictEqual(captured?.env.DISABLE_TELEMETRY, "true");
      assert.strictEqual(captured?.env.DNS_SERVERS, "1.1.1.1,8.8.8.8");
      assert.isUndefined(captured?.env.STORAGE_LOCAL_DIR);

      writeFileSync(envFile, "lowercase_key=1\n");

      const badKeyResult = harness.runStart();

      assert.notStrictEqual(badKeyResult.result.status, 0);
      assert.include(badKeyResult.result.stderr, "Invalid variable name");

      writeFileSync(envFile, "NOT_A_KEY_VALUE_LINE\n");

      const badLineResult = harness.runStart();

      assert.notStrictEqual(badLineResult.result.status, 0);
      assert.include(badLineResult.result.stderr, "expected KEY=VALUE");
    } finally {
      harness.cleanup();
    }
  });

  it("refuses symlinks on secrets.env, env, and storage", () => {
    const harness = createCloudronStartHarness();

    try {
      const outsideTarget = path.join(harness.rootDir, "outside.env");

      writeFileSync(outsideTarget, "DISABLE_TELEMETRY=true\n");

      const envPath = path.join(harness.dataDir, "env");

      symlinkSync(outsideTarget, envPath);

      const envSymlinkResult = harness.runStart();

      assert.notStrictEqual(envSymlinkResult.result.status, 0);
      assert.include(envSymlinkResult.result.stderr, "Refusing symlink");

      const syncEnvSymlinkResult = harness.runStart({}, ["sync-local-to-s3"]);

      assert.notStrictEqual(syncEnvSymlinkResult.result.status, 0);
      assert.include(syncEnvSymlinkResult.result.stderr, "Refusing symlink");
      rmSync(envPath);

      const secretsPath = path.join(harness.dataDir, "secrets.env");

      symlinkSync(path.join(harness.rootDir, "dangling-target"), secretsPath);

      const secretsSymlinkResult = harness.runStart();

      assert.notStrictEqual(secretsSymlinkResult.result.status, 0);
      assert.include(secretsSymlinkResult.result.stderr, "Refusing symlink");
      rmSync(secretsPath);

      const storagePath = path.join(harness.dataDir, "storage");

      rmSync(storagePath, { force: true, recursive: true });
      symlinkSync(harness.rootDir, storagePath);

      const storageSymlinkResult = harness.runStart();

      assert.notStrictEqual(storageSymlinkResult.result.status, 0);
      assert.include(storageSymlinkResult.result.stderr, "Refusing symlink");
    } finally {
      harness.cleanup();
    }
  });

  it("percent-encodes Cloudron PostgreSQL credentials with URI-reserved chars and supports sync-local-to-s3", () => {
    const harness = createCloudronStartHarness();

    try {
      const { captured, result } = harness.runStart({
        CLOUDRON_POSTGRESQL_DATABASE: "mail/quilt",
        CLOUDRON_POSTGRESQL_HOST: "postgresql",
        CLOUDRON_POSTGRESQL_PASSWORD: "p@ss:w/rd?#% 1",
        CLOUDRON_POSTGRESQL_PORT: "5432",
        CLOUDRON_POSTGRESQL_URL:
          "postgres://user@name:p@ss:w/rd?#% 1@postgresql:5432/mail%2Fquilt?sslmode=require",
        CLOUDRON_POSTGRESQL_USERNAME: "user@name",
      });

      assert.strictEqual(result.status, 0, result.stderr);
      assert.strictEqual(
        captured?.env.DATABASE_URL,
        "postgres://user%40name:p%40ss%3Aw%2Frd%3F%23%25%201@postgresql:5432/mail%2Fquilt?sslmode=require"
      );

      const passwordQuestionNoQuery = harness.runStart({
        CLOUDRON_POSTGRESQL_DATABASE: "mailquilt",
        CLOUDRON_POSTGRESQL_HOST: "postgresql",
        CLOUDRON_POSTGRESQL_PASSWORD: "foo?secret_tail",
        CLOUDRON_POSTGRESQL_PORT: "5432",
        CLOUDRON_POSTGRESQL_URL:
          "postgres://u:foo?secret_tail@postgresql:5432/mailquilt",
        CLOUDRON_POSTGRESQL_USERNAME: "u",
      });

      assert.strictEqual(
        passwordQuestionNoQuery.result.status,
        0,
        passwordQuestionNoQuery.result.stderr
      );
      assert.strictEqual(
        passwordQuestionNoQuery.captured?.env.DATABASE_URL,
        "postgres://u:foo%3Fsecret_tail@postgresql:5432/mailquilt"
      );
      assert.notInclude(
        passwordQuestionNoQuery.captured?.env.DATABASE_URL ?? "",
        "?"
      );

      const passwordQuestionWithQuery = harness.runStart({
        CLOUDRON_POSTGRESQL_DATABASE: "mailquilt",
        CLOUDRON_POSTGRESQL_HOST: "postgresql",
        CLOUDRON_POSTGRESQL_PASSWORD: "foo?secret_tail",
        CLOUDRON_POSTGRESQL_PORT: "5432",
        CLOUDRON_POSTGRESQL_URL:
          "postgres://u:foo?secret_tail@postgresql:5432/mailquilt?sslmode=require",
        CLOUDRON_POSTGRESQL_USERNAME: "u",
      });

      assert.strictEqual(
        passwordQuestionWithQuery.result.status,
        0,
        passwordQuestionWithQuery.result.stderr
      );
      assert.strictEqual(
        passwordQuestionWithQuery.captured?.env.DATABASE_URL,
        "postgres://u:foo%3Fsecret_tail@postgresql:5432/mailquilt?sslmode=require"
      );

      const badUrlResult = harness.runStart({
        CLOUDRON_POSTGRESQL_URL: "http://not-postgres:5432/db",
      });

      assert.notStrictEqual(badUrlResult.result.status, 0);

      writeFileSync(
        path.join(harness.dataDir, "env"),
        'S3_ENDPOINT="https://r2.example.com"\nS3_BUCKET=uploads\n'
      );

      const syncRun = harness.runStart(
        {
          CLOUDRON_APP_ORIGIN: undefined,
          CLOUDRON_POSTGRESQL_URL: undefined,
        },
        ["sync-local-to-s3"]
      );

      assert.strictEqual(syncRun.result.status, 0, syncRun.result.stderr);
      assert.deepStrictEqual(syncRun.captured?.args, [
        "bun:bun",
        "bun",
        "/app/apps/server/dist/main.mjs",
        "sync-local-to-s3",
        "--source",
        path.join(harness.dataDir, "storage"),
      ]);
      assert.strictEqual(
        syncRun.captured?.env.S3_ENDPOINT,
        "https://r2.example.com"
      );
      assert.strictEqual(syncRun.captured?.env.S3_BUCKET, "uploads");
    } finally {
      harness.cleanup();
    }
  });

  it("validates Railway railway.toml, template.json, and canonical base64 ENCRYPTION_KEYS generation", () => {
    const railwayToml = Schema.decodeUnknownSync(RailwayTomlSchema)(
      Bun.TOML.parse(
        readFileSync(path.join(PAAS_ROOT, "railway", "railway.toml"), "utf-8")
      )
    );

    const template = Schema.decodeUnknownSync(RailwayTemplateJsonSchema)(
      JSON.parse(
        readFileSync(path.join(PAAS_ROOT, "railway", "template.json"), "utf-8")
      )
    );

    assert.strictEqual(railwayToml.deploy.healthcheckPath, "/health");
    assert.strictEqual(railwayToml.deploy.drainingSeconds, 90);
    assert.strictEqual(railwayToml.deploy.overlapSeconds, 0);

    const { mailquilt, postgres } = template.services;

    assert.isTrue(
      mailquilt.source.image.startsWith(EXPECTED_MAILQUILT_IMAGE_PREFIX)
    );
    assert.strictEqual(postgres.source.image, EXPECTED_POSTGRES_IMAGE);
    assert.strictEqual(mailquilt.deploy.healthcheckPath, "/health");
    assert.strictEqual(mailquilt.deploy.drainingSeconds, 90);
    assert.strictEqual(mailquilt.deploy.overlapSeconds, 0);
    assert.strictEqual(mailquilt.networking.serviceDomains.targetPort, 3000);
    assert.isTrue(
      mailquilt.volumes.some(
        (volume) => volume.mountPath === EXPECTED_STORAGE_MOUNT_PATH
      )
    );
    assert.isTrue(
      postgres.volumes.some(
        (volume) => volume.mountPath === "/var/lib/postgresql"
      )
    );

    assertOnlyKnownEnvVars(
      Object.keys(mailquilt.variables),
      knownServerVars,
      PLATFORM_CONTROL_VARS.railway,
      "railway template.json"
    );

    for (const secretName of [
      "AUTH_SECRET",
      "ENCRYPTION_KEYS",
      "DATABASE_URL",
    ]) {
      assertNoHardcodedSecretDefault(
        secretName,
        mailquilt.variables[secretName] ?? "",
        "railway mailquilt"
      );
    }

    assertNoHardcodedSecretDefault(
      "POSTGRES_PASSWORD",
      postgres.variables.POSTGRES_PASSWORD ?? "",
      "railway postgres"
    );

    const expandedKey = expandRailwaySecrets(
      mailquilt.variables.ENCRYPTION_KEYS ?? ""
    );

    const parsedKey = Effect.runSync(parseEncryptionKeys(expandedKey));

    assert.strictEqual(parsedKey.newestVersion, 1);
    assert.strictEqual(parsedKey.byVersion.get(1)?.byteLength, 32);

    const expandedAuth = expandRailwaySecrets(
      mailquilt.variables.AUTH_SECRET ?? ""
    );

    assert.isAtLeast(expandedAuth.length, 32);
  });

  it("validates PikaPods docker-compose.yml and manifest.json", () => {
    const compose = Schema.decodeUnknownSync(ComposeFileSchema)(
      Bun.YAML.parse(
        readFileSync(
          path.join(PAAS_ROOT, "pikapods", "docker-compose.yml"),
          "utf-8"
        )
      )
    );

    const manifest = Schema.decodeUnknownSync(PikaPodsManifestSchema)(
      JSON.parse(
        readFileSync(path.join(PAAS_ROOT, "pikapods", "manifest.json"), "utf-8")
      )
    );

    const { mailquilt } = compose.services;

    assert.isDefined(mailquilt);
    assert.isTrue(mailquilt?.image.startsWith(EXPECTED_MAILQUILT_IMAGE_PREFIX));
    assert.strictEqual(mailquilt?.stop_grace_period, "90s");
    assert.strictEqual(
      mailquilt?.depends_on?.postgres?.condition,
      "service_healthy"
    );
    assert.include(
      mailquilt?.volumes ?? [],
      `storage:${EXPECTED_STORAGE_MOUNT_PATH}`
    );
    assertHealthcheckCallsHealthEndpoint(
      mailquilt?.healthcheck?.test ?? [],
      "pikapods"
    );
    assertComposePostgresService(compose, "pikapods");

    const composeEnv = normalizeComposeEnv(mailquilt?.environment ?? []);

    assert.deepStrictEqual(
      [...composeEnv.keys()].toSorted(),
      [...SELF_HOST_COMPOSE_VARS].toSorted()
    );
    assert.strictEqual(
      composeEnv.get("CLIENT_IP_HEADER"),
      `${"$"}{CLIENT_IP_HEADER:-}`
    );

    for (const secretName of [
      "AUTH_SECRET",
      "ENCRYPTION_KEYS",
      "DATABASE_URL",
    ]) {
      assertNoHardcodedSecretDefault(
        secretName,
        composeEnv.get(secretName) ?? "",
        "pikapods compose"
      );
    }

    assert.isTrue(manifest.authByDefault);
    assert.isTrue(manifest.image.startsWith(EXPECTED_MAILQUILT_IMAGE_PREFIX));
    assert.strictEqual(manifest.port, 3000);
    assert.strictEqual(manifest.healthcheck.path, "/health");
    assert.strictEqual(manifest.shutdownGracePeriodSeconds, 90);
    assert.strictEqual(manifest.database.engine, "postgresql");
    assert.strictEqual(manifest.database.migrations, "automatic-on-boot");
    assert.strictEqual(manifest.user.uid, 1000);
    assert.strictEqual(manifest.user.gid, 1000);
    assert.isTrue(
      manifest.volumes.some(
        (volume) => volume.mountPath === EXPECTED_STORAGE_MOUNT_PATH
      )
    );

    const manifestEnvNames = [
      ...manifest.environment.required.map((entry) => entry.name),
      ...manifest.environment.optional.map((entry) => entry.name),
    ];

    assert.deepStrictEqual(
      manifestEnvNames.toSorted(),
      [...SELF_HOST_COMPOSE_VARS].toSorted()
    );
    assertOnlyKnownEnvVars(
      manifestEnvNames,
      knownServerVars,
      PLATFORM_CONTROL_VARS.pikapods,
      "pikapods manifest.json"
    );
  });
});
