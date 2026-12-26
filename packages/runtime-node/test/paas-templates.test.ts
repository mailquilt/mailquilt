import {
  accessSync,
  constants as fsConstants,
  existsSync,
  readdirSync,
  readFileSync,
} from "node:fs";
import path from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { parseEncryptionKeys } from "@repo/core";
import { Effect, Schema } from "effect";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const PAAS_ROOT = path.join(REPO_ROOT, "infra", "paas");

const EXPECTED_POSTGRES_IMAGE =
  "postgres:18.7-alpine@sha256:ff64c9e3bdf8e2120107d3559de8db314e8305f7e38c5105903c6295876738ff";

const EXPECTED_MAILQUILT_IMAGE_PREFIX = "ghcr.io/mailquilt/mailquilt:";
const EXPECTED_STORAGE_MOUNT_PATH = "/var/lib/mailquilt/storage";

const SELF_HOST_ESSENTIAL_VARS = new Set([
  "APP_URL",
  "AUTH_SECRET",
  "BLOCK_PRIVATE_NETWORKS",
  "CLIENT_IP_HEADER",
  "DATABASE_URL",
  "DISABLE_TELEMETRY",
  "DISABLE_UPDATE_CHECK",
  "DNS_SERVERS",
  "ENCRYPTION_KEYS",
  "EVENT_RETENTION_MONTHS",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "S3_ACCESS_KEY_ID",
  "S3_BUCKET",
  "S3_ENDPOINT",
  "S3_REGION",
  "S3_SECRET_ACCESS_KEY",
  "TURNSTILE_SECRET_KEY",
  "TURNSTILE_SITE_KEY",
]);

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

const CONFIG_LITERAL_RES = [
  /Config\.(?:String|NonEmptyString|Boolean|Port|Redacted|Number|Integer|Url|Literal|Array)\(\s*"(?<name>[A-Z][A-Z0-9_]+)"/gu,
  /Config\.schema\(\s*[^,]+,\s*"(?<name>[A-Z][A-Z0-9_]+)"/gu,
  /\boptional(?:Trimmed|Redacted)\(\s*"(?<name>[A-Z][A-Z0-9_]+)"/gu,
];

const CONFIG_IDENT_RES = [
  /Config\.(?:String|NonEmptyString|Boolean|Port|Redacted|Number|Integer|Url|Literal|Array)\(\s*(?<ident>[A-Z][A-Z0-9_]+)\s*\)/gu,
  /Config\.schema\(\s*[^,]+,\s*(?<ident>[A-Z][A-Z0-9_]+)\s*\)/gu,
];

const CONFIG_MEMBER_RES = [
  /Config\.(?:String|NonEmptyString|Boolean|Port|Redacted|Number|Integer|Url|Literal|Array)\(\s*(?<obj>[A-Za-z_][A-Za-z0-9_]*)\.(?<prop>[A-Za-z_][A-Za-z0-9_]*)\s*\)/gu,
  /Config\.schema\(\s*[^,]+,\s*(?<obj>[A-Za-z_][A-Za-z0-9_]*)\.(?<prop>[A-Za-z_][A-Za-z0-9_]*)\s*\)/gu,
];

const CONFIG_TEMPLATE_RE =
  /Config\.(?:String|NonEmptyString|Boolean|Port|Redacted|Number|Integer|Url|Literal|Array)\(\s*`\$\{(?<param>\w+)\}_(?<suffix>[A-Z0-9_]+)`\s*\)/gu;

const CONST_STRING_RE =
  /const\s+(?<name>[A-Z][A-Z0-9_]+)\s*=\s*"(?<value>[A-Z][A-Z0-9_]+)"/gu;

const CONST_OBJECT_RE =
  /const\s+(?<name>[A-Za-z_][A-Za-z0-9_]*)\s*=\s*\{(?<body>[^}]+)\}/gu;

const OBJECT_ENTRY_RE =
  /(?<key>[A-Za-z_][A-Za-z0-9_]*)\s*:\s*"(?<value>[A-Z][A-Z0-9_]+)"/gu;

const UNION_ANNOTATION_RE =
  /(?<param>\w+)\s*:\s*(?<union>"[A-Z0-9_]+"[^,)\n;]*)/gu;

const QUOTED_LITERAL_RE = /"(?<literal>[A-Z0-9_]+)"/gu;
const EXPORT_VAR_RE = /^export\s+(?<name>[A-Z][A-Z0-9_]+)=/gmu;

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

const listSourceFiles = (dir: string) => {
  const results: string[] = [];
  const stack = [dir];

  while (stack.length > 0) {
    const current = stack.pop();

    if (!current) {
      continue;
    }

    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (
        entry.name === "node_modules" ||
        entry.name === "dist" ||
        entry.name === ".turbo"
      ) {
        continue;
      }

      const fullPath = path.join(current, entry.name);

      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (
        entry.name.endsWith(".ts") &&
        !entry.name.endsWith(".test.ts")
      ) {
        results.push(fullPath);
      }
    }
  }

  return results;
};

const collectConstStrings = (source: string) => {
  const result = new Map<string, string>();

  for (const match of source.matchAll(CONST_STRING_RE)) {
    const name = match.groups?.name;
    const value = match.groups?.value;

    if (name && value) {
      result.set(name, value);
    }
  }

  return result;
};

const collectConstObjects = (source: string) => {
  const result = new Map<string, Map<string, string>>();

  for (const match of source.matchAll(CONST_OBJECT_RE)) {
    const objName = match.groups?.name;
    const body = match.groups?.body;

    if (!(objName && body)) {
      continue;
    }

    const entries = new Map<string, string>();

    for (const entryMatch of body.matchAll(OBJECT_ENTRY_RE)) {
      const key = entryMatch.groups?.key;
      const value = entryMatch.groups?.value;

      if (key && value) {
        entries.set(key, value);
      }
    }

    if (entries.size > 0) {
      result.set(objName, entries);
    }
  }

  return result;
};

const collectUnionParams = (source: string) => {
  const result = new Map<string, string[]>();

  for (const match of source.matchAll(UNION_ANNOTATION_RE)) {
    const param = match.groups?.param;
    const union = match.groups?.union;

    if (!(param && union) || !union.includes("|")) {
      continue;
    }

    const literals: string[] = [];

    for (const part of union.split("|")) {
      const literalMatch = QUOTED_LITERAL_RE.exec(part.trim());

      QUOTED_LITERAL_RE.lastIndex = 0;

      if (literalMatch?.groups?.literal !== undefined) {
        literals.push(literalMatch.groups.literal);
      }
    }

    if (literals.length > 0) {
      result.set(param, literals);
    }
  }

  return result;
};

const addMatches = (
  source: string,
  regexes: readonly RegExp[],
  found: Set<string>,
  resolveMatch: (
    groups: Record<string, string> | undefined
  ) => string | undefined
) => {
  for (const regex of regexes) {
    for (const match of source.matchAll(regex)) {
      const resolved = resolveMatch(match.groups);

      if (resolved) {
        found.add(resolved);
      }
    }
  }
};

const extractEnvVarsFromSource = (source: string) => {
  const found = new Set<string>();
  const constStrings = collectConstStrings(source);
  const constObjects = collectConstObjects(source);
  const unionParams = collectUnionParams(source);

  addMatches(source, CONFIG_LITERAL_RES, found, (groups) => groups?.name);

  addMatches(source, CONFIG_IDENT_RES, found, (groups) =>
    groups?.ident ? constStrings.get(groups.ident) : undefined
  );

  addMatches(source, CONFIG_MEMBER_RES, found, (groups) =>
    groups?.obj && groups.prop
      ? constObjects.get(groups.obj)?.get(groups.prop)
      : undefined
  );

  for (const match of source.matchAll(CONFIG_TEMPLATE_RE)) {
    const param = match.groups?.param;
    const suffix = match.groups?.suffix;

    if (!(param && suffix)) {
      continue;
    }

    for (const prefix of unionParams.get(param) ?? []) {
      found.add(`${prefix}_${suffix}`);
    }
  }

  return found;
};

const discoverKnownServerEnvVars = () => {
  const roots = [path.join(REPO_ROOT, "apps", "server", "src")];
  const packagesDir = path.join(REPO_ROOT, "packages");

  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }

    const srcDir = path.join(packagesDir, entry.name, "src");

    if (existsSync(srcDir)) {
      roots.push(srcDir);
    }
  }

  const vars = new Set<string>();

  for (const root of roots) {
    for (const file of listSourceFiles(root)) {
      const source = readFileSync(file, "utf-8");

      for (const name of extractEnvVarsFromSource(source)) {
        vars.add(name);
      }
    }
  }

  return vars;
};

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

describe("official 1-click PaaS deployment templates", () => {
  const knownServerVars = discoverKnownServerEnvVars();

  it("keeps infra/paas/README.md indexed across all 5 PaaS targets", () => {
    const readme = readFileSync(path.join(PAAS_ROOT, "README.md"), "utf-8");

    for (const platform of [
      "Coolify",
      "Dokploy",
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
      [...SELF_HOST_ESSENTIAL_VARS].toSorted()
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

  it("validates Cloudron CloudronManifest.json, Dockerfile, and start.sh", () => {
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

    const startShPath = path.join(PAAS_ROOT, "cloudron", "start.sh");

    accessSync(startShPath, fsConstants.X_OK);

    const startSh = readFileSync(startShPath, "utf-8");

    assert.include(startSh, "openssl rand -base64 32");
    assert.include(startSh, "ENCRYPTION_KEYS=1:");
    assert.include(startSh, "chmod 0600");
    assert.include(startSh, "CLOUDRON_APP_ORIGIN");
    assert.include(startSh, "CLOUDRON_POSTGRESQL_URL");
    assert.include(startSh, `STORAGE_LOCAL_DIR="${"$"}{LOCAL_STORAGE_DIR}"`);
    assert.include(
      startSh,
      "exec su-exec bun:bun bun apps/server/dist/main.mjs"
    );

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
      [...SELF_HOST_ESSENTIAL_VARS].toSorted()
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
      [...SELF_HOST_ESSENTIAL_VARS].toSorted()
    );
    assertOnlyKnownEnvVars(
      manifestEnvNames,
      knownServerVars,
      PLATFORM_CONTROL_VARS.pikapods,
      "pikapods manifest.json"
    );
  });
});
