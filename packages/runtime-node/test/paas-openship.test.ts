import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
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

const OPENSHIP_DIR = path.join(REPO_ROOT, "infra", "paas", "openship");
const OPENSHIP_MANIFEST = path.join(OPENSHIP_DIR, "mailquilt.json");

const EXPECTED_POSTGRES_IMAGE =
  "postgres:18.7-alpine@sha256:ff64c9e3bdf8e2120107d3559de8db314e8305f7e38c5105903c6295876738ff";

const EXPECTED_MAILQUILT_IMAGE_PREFIX = "ghcr.io/mailquilt/mailquilt:";
const EXPECTED_STORAGE_MOUNT_PATH = "/var/lib/mailquilt/storage";

const ALLOWED_PLATFORM_VARS = new Set([
  "ENCRYPTION_KEY_HEX",
  "POSTGRES_PASSWORD",
]);

const OUTPUT_SOURCE_RE =
  /^(?:env:(?<envSvc>[^:]+):[^:]+|publicUrl:(?<urlSvc>[^:]+)(?::\d+)?|template:.*)$/u;

const PLACEHOLDER_SECRET_RE =
  /changeme|placeholder|replace[-_ ]?me|your[-_ ]?secret|supersecret|example[-_ ]?key/iu;

const OpenshipServiceSchema = Schema.Struct({
  commandArgv: Schema.optional(Schema.Array(Schema.String)),
  dependsOn: Schema.optional(Schema.Array(Schema.String)),
  environment: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  exposed: Schema.optional(Schema.Boolean),
  exposedPort: Schema.optional(Schema.Number),
  healthcheck: Schema.optional(
    Schema.Struct({
      interval: Schema.optional(Schema.String),
      retries: Schema.optional(Schema.Number),
      startPeriod: Schema.optional(Schema.String),
      test: Schema.Array(Schema.String),
      timeout: Schema.optional(Schema.String),
    })
  ),
  image: Schema.String,
  name: Schema.String,
  ports: Schema.optional(Schema.Array(Schema.String)),
  restart: Schema.Literals(["no", "always", "on-failure", "unless-stopped"]),
  routes: Schema.optional(
    Schema.Array(
      Schema.Struct({
        port: Schema.Number,
        slugSuffix: Schema.optional(Schema.String),
      })
    )
  ),
  secretEnv: Schema.optional(Schema.Array(Schema.String)),
  stopGracePeriod: Schema.optional(Schema.String),
  volumes: Schema.optional(Schema.Array(Schema.String)),
});

const OpenshipConfigFieldSchema = Schema.Struct({
  default: Schema.optional(Schema.String),
  generate: Schema.optional(Schema.Literals(["secret", "jwt"])),
  generateGroup: Schema.optional(Schema.String),
  help: Schema.optional(Schema.String),
  key: Schema.String,
  label: Schema.String,
  secret: Schema.optional(Schema.Boolean),
  service: Schema.String,
});

const OpenshipSettingFieldSchema = Schema.Struct({
  advanced: Schema.optional(Schema.Boolean),
  default: Schema.optional(Schema.String),
  falseValue: Schema.optional(Schema.String),
  fullWidth: Schema.optional(Schema.Boolean),
  help: Schema.optional(Schema.String),
  key: Schema.String,
  label: Schema.String,
  placeholder: Schema.optional(Schema.String),
  requiresRedeploy: Schema.optional(Schema.Boolean),
  secret: Schema.optional(Schema.Boolean),
  service: Schema.String,
  trueValue: Schema.optional(Schema.String),
  type: Schema.Literals([
    "text",
    "password",
    "boolean",
    "select",
    "number",
    "multiselect",
    "radio",
    "textarea",
  ]),
});

const OpenshipAppTemplateSchema = Schema.Struct({
  $schema: Schema.String,
  available: Schema.Boolean,
  category: Schema.Literals([
    "backend",
    "database",
    "cms",
    "mail",
    "analytics",
    "automation",
    "ai",
    "other",
  ]),
  configFields: Schema.Array(OpenshipConfigFieldSchema),
  connection: Schema.Struct({
    description: Schema.String,
    firstLogin: Schema.Struct({
      note: Schema.String,
    }),
    guide: Schema.Struct({
      defaultMode: Schema.Literals(["internal", "public"]),
      intro: Schema.String,
      useHint: Schema.String,
    }),
    outputs: Schema.Array(
      Schema.Struct({
        envKey: Schema.optional(Schema.String),
        help: Schema.optional(Schema.String),
        id: Schema.String,
        kind: Schema.optional(Schema.Literals(["text", "url"])),
        label: Schema.String,
        recommended: Schema.optional(Schema.Boolean),
        secret: Schema.optional(Schema.Boolean),
        source: Schema.String,
      })
    ),
    title: Schema.String,
  }),
  description: Schema.String,
  endpoints: Schema.Array(
    Schema.Struct({
      allowedModes: Schema.optional(
        Schema.Array(Schema.Literals(["domain", "port", "publish", "internal"]))
      ),
      defaultMode: Schema.optional(
        Schema.Literals(["domain", "port", "publish", "internal"])
      ),
      kind: Schema.Literals(["http", "tcp"]),
      label: Schema.String,
      port: Schema.Number,
      scope: Schema.optional(Schema.Literals(["public", "internal", "local"])),
      service: Schema.String,
    })
  ),
  framework: Schema.String,
  id: Schema.String,
  kind: Schema.Literals(["template", "flow"]),
  logo: Schema.String,
  management: Schema.Struct({
    kind: Schema.Literal("schema"),
  }),
  marketplace: Schema.Struct({
    features: Schema.Array(
      Schema.Struct({
        description: Schema.String,
        title: Schema.String,
      })
    ),
  }),
  minEngine: Schema.String,
  minResources: Schema.Struct({
    cpuCores: Schema.Number,
    memoryMb: Schema.Number,
  }),
  name: Schema.String,
  repository: Schema.String,
  services: Schema.Array(OpenshipServiceSchema),
  settings: Schema.Array(
    Schema.Struct({
      description: Schema.String,
      fields: Schema.Array(OpenshipSettingFieldSchema),
      id: Schema.String,
      label: Schema.String,
    })
  ),
  tags: Schema.Array(Schema.String),
  verified: Schema.Boolean,
});

const loadTemplate = () =>
  Schema.decodeUnknownSync(OpenshipAppTemplateSchema)(
    JSON.parse(readFileSync(OPENSHIP_MANIFEST, "utf-8"))
  );

const runBootCommand = (
  commandArgv: readonly string[],
  env: Record<string, string | undefined>
) => {
  const rootDir = mkdtempSync(path.join(os.tmpdir(), "mailquilt-openship-"));
  const distDir = path.join(rootDir, "apps", "server", "dist");
  const captureFile = path.join(rootDir, "captured-encryption-keys.txt");

  mkdirSync(distDir, { recursive: true });
  writeFileSync(
    path.join(distDir, "main.mjs"),
    `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(captureFile)}, process.env.ENCRYPTION_KEYS ?? "");
`
  );

  try {
    const [cmd, ...args] = commandArgv;

    if (!cmd) {
      throw new Error("Empty commandArgv");
    }

    const envEntries = new Map<string, string>();

    for (const [key, value] of Object.entries(process.env)) {
      if (
        value !== undefined &&
        key !== "ENCRYPTION_KEYS" &&
        key !== "ENCRYPTION_KEY_HEX"
      ) {
        envEntries.set(key, value);
      }
    }

    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) {
        envEntries.delete(key);
      } else {
        envEntries.set(key, value);
      }
    }

    const result = spawnSync(cmd, args, {
      cwd: rootDir,
      encoding: "utf-8",
      env: Object.fromEntries(envEntries),
    });

    const captured =
      result.status === 0 ? readFileSync(captureFile, "utf-8") : undefined;

    return { captured, result };
  } finally {
    rmSync(rootDir, { force: true, recursive: true });
  }
};

const assertConfigFieldsValid = (
  template: typeof OpenshipAppTemplateSchema.Type,
  servicesByName: ReadonlyMap<string, typeof OpenshipServiceSchema.Type>
) => {
  for (const field of template.configFields) {
    const target = servicesByName.get(field.service);

    assert.isDefined(
      target,
      `configField ${field.key} references unknown service ${field.service}`
    );

    if (field.generate === "secret") {
      assert.isTrue(field.secret, `${field.key} must set secret: true`);
      assert.include(
        target?.secretEnv ?? [],
        field.key,
        `${field.key} must be listed in ${field.service}.secretEnv`
      );
    }
  }
};

const assertEndpointsAndOutputsValid = (
  template: typeof OpenshipAppTemplateSchema.Type,
  servicesByName: ReadonlyMap<string, typeof OpenshipServiceSchema.Type>
) => {
  const dbEndpoint = template.endpoints.find(
    (endpoint) => endpoint.service === "mailquilt-db"
  );

  assert.isDefined(dbEndpoint);
  assert.strictEqual(dbEndpoint?.kind, "tcp");
  assert.strictEqual(dbEndpoint?.scope, "internal");
  assert.strictEqual(dbEndpoint?.defaultMode, "internal");
  assert.deepStrictEqual(dbEndpoint?.allowedModes, ["internal"]);

  for (const endpoint of template.endpoints) {
    assert.isTrue(servicesByName.has(endpoint.service));
  }

  for (const output of template.connection.outputs) {
    const match = OUTPUT_SOURCE_RE.exec(output.source);

    assert.isNotNull(match, `Invalid output source: ${output.source}`);

    const referencedService = match?.groups?.envSvc ?? match?.groups?.urlSvc;

    if (referencedService) {
      assert.isTrue(
        servicesByName.has(referencedService),
        `Output ${output.id} references unknown service ${referencedService}`
      );
    }
  }
};

const collectMailquiltEnvVars = (
  template: typeof OpenshipAppTemplateSchema.Type,
  servicesByName: ReadonlyMap<string, typeof OpenshipServiceSchema.Type>
) => {
  const app = servicesByName.get("mailquilt");
  const appVarNames = new Set<string>(Object.keys(app?.environment ?? {}));

  for (const field of template.configFields) {
    if (field.service === "mailquilt") {
      appVarNames.add(field.key);
    }
  }

  for (const group of template.settings) {
    for (const field of group.fields) {
      assert.isTrue(
        servicesByName.has(field.service),
        `setting ${field.key} references unknown service ${field.service}`
      );

      if (field.secret) {
        assert.include(
          servicesByName.get(field.service)?.secretEnv ?? [],
          field.key,
          `secret setting ${field.key} must be listed in secretEnv`
        );
      }

      if (field.service === "mailquilt") {
        appVarNames.add(field.key);
      }
    }
  }

  return appVarNames;
};

describe("official Openship app catalog template", () => {
  const knownServerVars = new Set(discoverServerEnvVars());

  it("matches Openship catalog schema and Mailquilt service invariants", () => {
    const template = loadTemplate();

    assert.strictEqual(template.$schema, "https://openship.io/app.schema.json");
    assert.strictEqual(template.id, "mailquilt");
    assert.strictEqual(template.kind, "template");
    assert.strictEqual(template.category, "mail");
    assert.strictEqual(template.minEngine, "0.9.0");
    assert.isTrue(template.available);
    assert.isTrue(template.verified);

    const servicesByName = new Map(
      template.services.map((service) => [service.name, service])
    );

    const app = servicesByName.get("mailquilt");
    const db = servicesByName.get("mailquilt-db");

    if (!app || !db) {
      assert.fail("Expected both mailquilt and mailquilt-db services");
    }

    assert.isTrue(app.image.startsWith(EXPECTED_MAILQUILT_IMAGE_PREFIX));
    assert.isTrue(app.exposed);
    assert.strictEqual(app.exposedPort, 3000);
    assert.strictEqual(app.stopGracePeriod, "90s");
    assert.include(app.dependsOn ?? [], "mailquilt-db");
    assert.include(
      app.volumes ?? [],
      `mailquilt_storage:${EXPECTED_STORAGE_MOUNT_PATH}`
    );
    assert.include(
      app.healthcheck?.test.join(" ") ?? "",
      "http://127.0.0.1:3000/health"
    );
    assert.strictEqual(app.environment?.APP_URL, "{{publicUrl:mailquilt}}");
    assert.strictEqual(app.environment?.CLIENT_IP_HEADER, "X-Real-IP");
    assert.strictEqual(
      app.environment?.DATABASE_URL,
      "postgres://mailquilt:{{config:POSTGRES_PASSWORD}}@mailquilt-db:5432/mailquilt"
    );
    assert.include(app.secretEnv ?? [], "DATABASE_URL");

    assert.strictEqual(db.image, EXPECTED_POSTGRES_IMAGE);
    assert.include(db.volumes ?? [], "mailquilt_postgres:/var/lib/postgresql");
    assert.include(db.healthcheck?.test.join(" ") ?? "", "pg_isready");
    assert.include(db.commandArgv ?? [], "max_connections=200");
    assert.include(db.commandArgv ?? [], "work_mem=16MB");
  });

  it("enforces Openship referential integrity, secret hygiene, and env manifest parity", () => {
    const template = loadTemplate();

    const servicesByName = new Map(
      template.services.map((service) => [service.name, service])
    );

    assertConfigFieldsValid(template, servicesByName);
    assertEndpointsAndOutputsValid(template, servicesByName);

    const appVarNames = collectMailquiltEnvVars(template, servicesByName);

    for (const name of appVarNames) {
      assert.notStrictEqual(name, "BETTER_AUTH_SECRET");
      assert.isTrue(
        knownServerVars.has(name) || ALLOWED_PLATFORM_VARS.has(name),
        `Unexpected env var in Openship template: ${name}`
      );
    }

    const expectedVars = [...SELF_HOST_COMPOSE_VARS, "ENCRYPTION_KEY_HEX"];

    assert.deepStrictEqual(
      [...appVarNames].toSorted(),
      expectedVars.toSorted()
    );

    const app = servicesByName.get("mailquilt");

    for (const [key, value] of Object.entries(app?.environment ?? {})) {
      assert.notMatch(
        value,
        PLACEHOLDER_SECRET_RE,
        `environment.${key} contains placeholder secret text`
      );
    }
  });

  it("derives valid base64 ENCRYPTION_KEYS from Openship hex secret, honors explicit overrides, and rejects malformed hex", () => {
    const template = loadTemplate();

    const app = template.services.find(
      (service) => service.name === "mailquilt"
    );

    assert.isDefined(app?.commandArgv);

    const generatedHex = randomBytes(32).toString("hex");

    const derivedRun = runBootCommand(app?.commandArgv ?? [], {
      ENCRYPTION_KEY_HEX: generatedHex,
    });

    assert.strictEqual(derivedRun.result.status, 0, derivedRun.result.stderr);
    assert.isDefined(derivedRun.captured);

    const parsedDerived = Effect.runSync(
      parseEncryptionKeys(derivedRun.captured ?? "")
    );

    assert.strictEqual(parsedDerived.newestVersion, 1);
    assert.strictEqual(parsedDerived.byVersion.get(1)?.byteLength, 32);
    assert.strictEqual(
      Buffer.from(parsedDerived.byVersion.get(1) ?? []).toString("hex"),
      generatedHex
    );

    const emptyOverrideRun = runBootCommand(app?.commandArgv ?? [], {
      ENCRYPTION_KEY_HEX: generatedHex,
      ENCRYPTION_KEYS: "",
    });

    assert.strictEqual(
      emptyOverrideRun.result.status,
      0,
      emptyOverrideRun.result.stderr
    );
    assert.strictEqual(emptyOverrideRun.captured, derivedRun.captured);

    const rotatedValue = `2:${randomBytes(32).toString("base64")},1:${randomBytes(32).toString("base64")}`;

    const overrideRun = runBootCommand(app?.commandArgv ?? [], {
      ENCRYPTION_KEY_HEX: generatedHex,
      ENCRYPTION_KEYS: rotatedValue,
    });

    assert.strictEqual(overrideRun.result.status, 0, overrideRun.result.stderr);
    assert.strictEqual(overrideRun.captured, rotatedValue);

    const badHexRun = runBootCommand(app?.commandArgv ?? [], {
      ENCRYPTION_KEY_HEX: "not-64-hex-chars",
    });

    assert.notStrictEqual(badHexRun.result.status, 0);
    assert.include(
      badHexRun.result.stderr,
      "ENCRYPTION_KEY_HEX must be 64 hex characters"
    );

    const missingHexRun = runBootCommand(app?.commandArgv ?? [], {});

    assert.notStrictEqual(missingHexRun.result.status, 0);
    assert.include(
      missingHexRun.result.stderr,
      "ENCRYPTION_KEY_HEX must be 64 hex characters"
    );
  });
});
