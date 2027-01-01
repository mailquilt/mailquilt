import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/** Repository root resolved from `packages/runtime-node/test`. */
export const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");

/** Self-host essential environment variables forwarded by Compose and PaaS templates. */
export const SELF_HOST_COMPOSE_VARS = new Set([
  "APP_URL",
  "AUTH_CAPTCHA_PROVIDER",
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
  "HCAPTCHA_SECRET_KEY",
  "HCAPTCHA_SITE_KEY",
  "S3_ACCESS_KEY_ID",
  "S3_BUCKET",
  "S3_ENDPOINT",
  "S3_REGION",
  "S3_SECRET_ACCESS_KEY",
  "SECURITY_LOG_RETENTION_DAYS",
  "TURNSTILE_SECRET_KEY",
  "TURNSTILE_SITE_KEY",
]);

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

  return [...found];
};

/** Discovers all server `Config.*` environment variable names across workspace sources. */
export const discoverServerEnvVars = () => {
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
