import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");

const COMPOSE_EXCLUDED_VARS = new Set([
  "CI",
  "DEV_DNS_RECORDS",
  "DO_NOT_TRACK",
  "MAILQUILT_VERSION",
  "NODE_ENV",
  "PORT",
]);

const TurboJson = Schema.Struct({
  tasks: Schema.Struct({
    "server#dev": Schema.Struct({
      passThroughEnv: Schema.Array(Schema.String),
    }),
  }),
});

const CONFIG_LITERAL_RES = [
  /Config\.(?:String|NonEmptyString|Boolean|Port|Redacted|Number|Integer|Url|Literal|Array)\(\s*"(?<name>[A-Z][A-Z0-9_]+)"/gu,
  /Config\.schema\(\s*[^,]+,\s*"(?<name>[A-Z][A-Z0-9_]+)"/gu,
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

const UNION_PARAM_RE =
  /(?<param>\w+)\s*:\s*(?<union>(?:"[A-Z0-9_]+"(?:\s*\|\s*"[A-Z0-9_]+")+))/gu;

const QUOTED_LITERAL_RE = /"(?<literal>[A-Z0-9_]+)"/gu;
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

  for (const match of source.matchAll(UNION_PARAM_RE)) {
    const param = match.groups?.param;
    const union = match.groups?.union;

    if (!(param && union)) {
      continue;
    }

    const literals: string[] = [];

    for (const item of union.matchAll(QUOTED_LITERAL_RE)) {
      const literal = item.groups?.literal;

      if (literal !== undefined) {
        literals.push(literal);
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

  return [...found];
};

const discoverServerEnvVars = () => {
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

  return [...vars].toSorted();
};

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
  });

  it("forwards every runtime env var in compose.yaml and documents OTEL_SDK_DISABLED and hosted PUBLIC_PAGES_URL", () => {
    const yaml = readFileSync(path.join(REPO_ROOT, "compose.yaml"), "utf-8");
    const forwarded = parseComposeServiceEnvironment(yaml, "app");

    const missing = serverEnvVars.filter(
      (name) => !(COMPOSE_EXCLUDED_VARS.has(name) || forwarded.has(name))
    );

    assert.deepStrictEqual(missing, []);

    const header = extractHeaderComments(yaml);
    assert.include(header, "OTEL_SDK_DISABLED");
    assertHostedPublicPagesDocs(header);
  });

  it("forwards every runtime env var in compose.coolify.yaml and documents OTEL_SDK_DISABLED and hosted PUBLIC_PAGES_URL", () => {
    const yaml = readFileSync(
      path.join(REPO_ROOT, "compose.coolify.yaml"),
      "utf-8"
    );

    const forwarded = parseComposeServiceEnvironment(yaml, "mailquilt");

    const missing = serverEnvVars.filter(
      (name) => !(COMPOSE_EXCLUDED_VARS.has(name) || forwarded.has(name))
    );

    assert.deepStrictEqual(missing, []);

    const header = extractHeaderComments(yaml);
    assert.include(header, "OTEL_SDK_DISABLED");
    assertHostedPublicPagesDocs(header);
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
