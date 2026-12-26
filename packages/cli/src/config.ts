import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fchmodSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { ENV_VARS, EXIT_CODES } from "./constants.ts";
import { isJsonObject, isJsonString, parseJsonText } from "./json.ts";
import type { CliIo, GlobalFlags } from "./types.ts";

interface StoredConfig {
  readonly apiKey?: string;
  readonly orgId?: string;
  readonly url?: string;
}

type ConfigSource = "config" | "env" | "flag" | "unset";

/** Resolved runtime authentication and endpoint configuration. */
export interface ResolvedAuthConfig {
  readonly apiKey: string | undefined;
  readonly apiKeySource: ConfigSource;
  readonly configPath: string;
  readonly orgId: string | undefined;
  readonly orgIdSource: ConfigSource;
  readonly url: string | undefined;
  readonly urlSource: ConfigSource;
}

const stripTrailingSlashes = (value: string) => {
  let end = value.length;

  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }

  return value.slice(0, end);
};

const normalizeBaseUrl = (rawUrl: string) => {
  const trimmed = rawUrl.trim();

  if (trimmed.length === 0) {
    return { error: "Base URL cannot be empty.", ok: false as const };
  }

  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      error: `Invalid Mailquilt URL: "${trimmed}". Use an http:// or https:// URL.`,
      ok: false as const,
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      error: `Unsupported URL protocol "${parsed.protocol}". Use http:// or https://.`,
      ok: false as const,
    };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return {
      error: "Base URL must not contain embedded credentials.",
      ok: false as const,
    };
  }

  if (
    parsed.search !== "" ||
    parsed.hash !== "" ||
    trimmed.includes("?") ||
    trimmed.includes("#")
  ) {
    return {
      error: "Base URL must not contain a query string or fragment.",
      ok: false as const,
    };
  }

  return {
    ok: true as const,
    url: stripTrailingSlashes(parsed.toString()),
  };
};

/** Redacts an API key so secrets are never written to stdout, logs, or JSON output. */
export const redactApiKey = (apiKey: string | undefined) => {
  if (apiKey === undefined || apiKey.length === 0) {
    return null;
  }

  if (apiKey.length <= 14) {
    return "***";
  }

  const prefix = apiKey.startsWith("mq_")
    ? apiKey.slice(0, 6)
    : apiKey.slice(0, 4);

  const suffix = apiKey.slice(-4);

  return `${prefix}...${suffix}`;
};

const resolveConfigPath = (
  flagConfigPath: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  homeDir: string
) => {
  const fromFlag = flagConfigPath?.trim();

  if (fromFlag !== undefined && fromFlag.length > 0) {
    return path.resolve(fromFlag);
  }

  const fromEnv = env[ENV_VARS.CONFIG_PATH]?.trim();

  if (fromEnv !== undefined && fromEnv.length > 0) {
    return path.resolve(fromEnv);
  }

  return path.join(homeDir, ".config", "mailquilt", "config.json");
};

const nonEmptyTrimmed = (value: string | undefined) => {
  if (value === undefined) {
    return;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : undefined;
};

interface MutableStoredConfig {
  apiKey?: string;
  orgId?: string;
  url?: string;
}

const buildStoredConfig = (
  url: string | undefined,
  orgId: string | undefined,
  apiKey: string | undefined
) => {
  const next: MutableStoredConfig = {};

  if (url !== undefined) {
    next.url = url;
  }

  if (orgId !== undefined) {
    next.orgId = orgId;
  }

  if (apiKey !== undefined) {
    next.apiKey = apiKey;
  }

  return next satisfies StoredConfig;
};

const OPEN_READ_NOFOLLOW = constants.O_RDONLY + (constants.O_NOFOLLOW ?? 0);

const OPEN_WRITE_EXCL_NOFOLLOW =
  constants.O_WRONLY +
  constants.O_CREAT +
  constants.O_EXCL +
  (constants.O_NOFOLLOW ?? 0);

const hasErrnoCode = (error: Error, code: string) =>
  "code" in error && error.code === code;

const cleanupTempFile = (tempPath: string) => {
  try {
    unlinkSync(tempPath);

    return true;
  } catch {
    return false;
  }
};

const lstatIfExists = (targetPath: string) => {
  try {
    return lstatSync(targetPath);
  } catch (error) {
    if (error instanceof Error && hasErrnoCode(error, "ENOENT")) {
      return null;
    }

    throw error;
  }
};

const readConfigTextNoFollow = (configPath: string) => {
  const parentDir = path.dirname(configPath);
  const parentStat = lstatIfExists(parentDir);

  if (parentStat !== null && parentStat.isSymbolicLink()) {
    return {
      error: `Refusing symbolic link config directory: ${parentDir}`,
      ok: false as const,
    };
  }

  const stat = lstatIfExists(configPath);

  if (stat === null) {
    return { exists: false as const, ok: true as const, text: "" };
  }

  if (stat.isSymbolicLink()) {
    return {
      error: `Refusing symbolic link config file: ${configPath}`,
      ok: false as const,
    };
  }

  if (!stat.isFile()) {
    return {
      error: `Config path is not a regular file: ${configPath}`,
      ok: false as const,
    };
  }

  let fd: number;

  try {
    fd = openSync(configPath, OPEN_READ_NOFOLLOW);
  } catch (error) {
    if (error instanceof Error && hasErrnoCode(error, "ELOOP")) {
      return {
        error: `Refusing symbolic link config file: ${configPath}`,
        ok: false as const,
      };
    }

    throw error;
  }

  try {
    return {
      exists: true as const,
      ok: true as const,
      text: readFileSync(fd, "utf-8"),
    };
  } finally {
    closeSync(fd);
  }
};

const readConfigFile = (configPath: string) => {
  const raw = readConfigTextNoFollow(configPath);

  if (!raw.ok) {
    return raw;
  }

  if (!raw.exists) {
    return {
      config: {} satisfies StoredConfig,
      exists: false,
      ok: true as const,
    };
  }

  const parsed = parseJsonText(raw.text);

  if (!parsed.ok) {
    return {
      error: `Could not parse config file ${configPath}: ${parsed.error}`,
      ok: false as const,
    };
  }

  if (!isJsonObject(parsed.value)) {
    return {
      error: `Config file ${configPath} must contain a JSON object.`,
      ok: false as const,
    };
  }

  const url = isJsonString(parsed.value.url)
    ? nonEmptyTrimmed(parsed.value.url)
    : undefined;

  const apiKey = isJsonString(parsed.value.apiKey)
    ? nonEmptyTrimmed(parsed.value.apiKey)
    : undefined;

  const orgId = isJsonString(parsed.value.orgId)
    ? nonEmptyTrimmed(parsed.value.orgId)
    : undefined;

  return {
    config: buildStoredConfig(url, orgId, apiKey),
    exists: true,
    ok: true as const,
  };
};

const writeConfigFile = (configPath: string, config: StoredConfig) => {
  const parentDir = path.dirname(configPath);
  const existingParent = lstatIfExists(parentDir);

  if (existingParent !== null && existingParent.isSymbolicLink()) {
    throw new Error(`Refusing symbolic link config directory: ${parentDir}`);
  }

  mkdirSync(parentDir, { mode: 0o700, recursive: true });

  if (lstatSync(parentDir).isSymbolicLink()) {
    throw new Error(`Refusing symbolic link config directory: ${parentDir}`);
  }

  const existingConfig = lstatIfExists(configPath);

  if (existingConfig !== null && existingConfig.isSymbolicLink()) {
    throw new Error(`Refusing symbolic link config file: ${configPath}`);
  }

  if (existingConfig !== null && existingConfig.isDirectory()) {
    throw new Error(`Refusing to overwrite directory: ${configPath}`);
  }

  const ordered = buildStoredConfig(
    nonEmptyTrimmed(config.url),
    nonEmptyTrimmed(config.orgId),
    nonEmptyTrimmed(config.apiKey)
  );

  const payload = `${JSON.stringify(ordered, null, 2)}\n`;

  const tempPath = path.join(
    parentDir,
    `.${path.basename(configPath)}.${randomUUID()}.tmp`
  );

  const fd = openSync(tempPath, OPEN_WRITE_EXCL_NOFOLLOW, 0o600);

  let closed = false;

  try {
    fchmodSync(fd, 0o600);
    writeFileSync(fd, payload, "utf-8");
    fsyncSync(fd);
    closeSync(fd);
    closed = true;
    renameSync(tempPath, configPath);
  } catch (error) {
    if (!closed) {
      closeSync(fd);
    }

    cleanupTempFile(tempPath);

    throw error;
  }
};

const pickSetting = (
  flagValue: string | undefined,
  envValue: string | undefined,
  fileValue: string | undefined
) => {
  const fromFlag = nonEmptyTrimmed(flagValue);

  if (fromFlag !== undefined) {
    return { source: "flag" as const, value: fromFlag };
  }

  const fromEnv = nonEmptyTrimmed(envValue);

  if (fromEnv !== undefined) {
    return { source: "env" as const, value: fromEnv };
  }

  const fromFile = nonEmptyTrimmed(fileValue);

  if (fromFile !== undefined) {
    return { source: "config" as const, value: fromFile };
  }

  return { source: "unset" as const, value: undefined };
};

/** Resolves effective auth configuration using precedence: CLI flag > env var > config file. */
export const resolveAuthConfig = (globalFlags: GlobalFlags, io: CliIo) => {
  const configPath = resolveConfigPath(
    globalFlags.configPath,
    io.env,
    io.homeDir
  );

  const loaded = readConfigFile(configPath);

  if (!loaded.ok) {
    return loaded;
  }

  const rawUrl = pickSetting(
    globalFlags.url,
    io.env[ENV_VARS.URL],
    loaded.config.url
  );

  let normalizedUrl: string | undefined;

  if (rawUrl.value !== undefined) {
    const checked = normalizeBaseUrl(rawUrl.value);

    if (!checked.ok) {
      return checked;
    }

    normalizedUrl = checked.url;
  }

  const apiKey = pickSetting(
    globalFlags.apiKey,
    io.env[ENV_VARS.API_KEY],
    loaded.config.apiKey
  );

  const orgId = pickSetting(
    globalFlags.org,
    io.env[ENV_VARS.ORG_ID],
    loaded.config.orgId
  );

  return {
    config: {
      apiKey: apiKey.value,
      apiKeySource: apiKey.source,
      configPath,
      orgId: orgId.value,
      orgIdSource: orgId.source,
      url: normalizedUrl,
      urlSource: rawUrl.source,
    } satisfies ResolvedAuthConfig,
    ok: true as const,
  };
};

/** Ensures URL, API key, and Organization ID are configured for authenticated org API calls. */
export const requireOrgAuth = (resolved: ResolvedAuthConfig) => {
  const { apiKey, orgId, url } = resolved;

  if (url === undefined || apiKey === undefined || orgId === undefined) {
    const missing: string[] = [];

    if (url === undefined) {
      missing.push(`--url / ${ENV_VARS.URL}`);
    }

    if (apiKey === undefined) {
      missing.push(`--api-key / ${ENV_VARS.API_KEY}`);
    }

    if (orgId === undefined) {
      missing.push(`--org / ${ENV_VARS.ORG_ID}`);
    }

    return {
      error: `Missing required authentication settings: ${missing.join(", ")}. Configure them via flags, environment variables, or \`mailquilt config set\`.`,
      exitCode: EXIT_CODES.USAGE,
      ok: false as const,
    };
  }

  return {
    auth: { apiKey, orgId, url },
    ok: true as const,
  };
};

const runConfigShow = (globalFlags: GlobalFlags, io: CliIo) => {
  const resolved = resolveAuthConfig(globalFlags, io);

  if (!resolved.ok) {
    io.stderr(`Error: ${resolved.error}\n`);

    return EXIT_CODES.ERROR;
  }

  const { config } = resolved;

  const payload = {
    apiKey: redactApiKey(config.apiKey),
    apiKeyConfigured: config.apiKey !== undefined,
    apiKeySource: config.apiKeySource,
    configPath: config.configPath,
    orgId: config.orgId ?? null,
    orgIdSource: config.orgIdSource,
    url: config.url ?? null,
    urlSource: config.urlSource,
  };

  if (globalFlags.json) {
    io.stdout(`${JSON.stringify(payload, null, 2)}\n`);

    return EXIT_CODES.OK;
  }

  io.stdout(`Config file: ${payload.configPath}\n`);
  io.stdout(
    `URL:         ${payload.url ?? "(unset)"} [${payload.urlSource}]\n`
  );
  io.stdout(
    `Org ID:      ${payload.orgId ?? "(unset)"} [${payload.orgIdSource}]\n`
  );
  io.stdout(
    `API key:     ${payload.apiKey ?? "(unset)"} [${payload.apiKeySource}]\n`
  );

  return EXIT_CODES.OK;
};

const applyConfigPair = (current: StoredConfig, key: string, value: string) => {
  if (key === "url") {
    const checked = normalizeBaseUrl(value);

    if (!checked.ok) {
      return checked;
    }

    return {
      config: buildStoredConfig(checked.url, current.orgId, current.apiKey),
      ok: true as const,
    };
  }

  if (key === "api-key" || key === "apiKey") {
    const trimmed = nonEmptyTrimmed(value);

    if (trimmed === undefined) {
      return { error: "API key cannot be empty.", ok: false as const };
    }

    return {
      config: buildStoredConfig(current.url, current.orgId, trimmed),
      ok: true as const,
    };
  }

  if (key === "org" || key === "orgId") {
    const trimmed = nonEmptyTrimmed(value);

    if (trimmed === undefined) {
      return { error: "Organization ID cannot be empty.", ok: false as const };
    }

    return {
      config: buildStoredConfig(current.url, trimmed, current.apiKey),
      ok: true as const,
    };
  }

  return {
    error: `Unknown config key "${key}". Use url, api-key, or org.`,
    ok: false as const,
  };
};

const runConfigSet = (
  configPath: string,
  positionals: readonly string[],
  globalFlags: GlobalFlags,
  io: CliIo
) => {
  const loaded = readConfigFile(configPath);

  if (!loaded.ok) {
    io.stderr(`Error: ${loaded.error}\n`);

    return EXIT_CODES.ERROR;
  }

  const updates: [string, string][] = [];

  if (globalFlags.url !== undefined) {
    updates.push(["url", globalFlags.url]);
  }

  if (globalFlags.apiKey !== undefined) {
    updates.push(["api-key", globalFlags.apiKey]);
  }

  if (globalFlags.org !== undefined) {
    updates.push(["org", globalFlags.org]);
  }

  if (positionals.length > 0) {
    const [posKey, posValue] = positionals;

    if (
      positionals.length !== 2 ||
      posKey === undefined ||
      posValue === undefined
    ) {
      io.stderr(
        "Error: Usage: mailquilt config set <url|api-key|org> <value> (or pass --url/--api-key/--org).\n"
      );

      return EXIT_CODES.USAGE;
    }

    updates.push([posKey, posValue]);
  }

  if (updates.length === 0) {
    io.stderr(
      "Error: Provide at least one value via --url, --api-key, --org, or `<key> <value>`.\n"
    );

    return EXIT_CODES.USAGE;
  }

  let next = loaded.config;

  for (const [key, value] of updates) {
    const applied = applyConfigPair(next, key, value);

    if (!applied.ok) {
      io.stderr(`Error: ${applied.error}\n`);

      return EXIT_CODES.USAGE;
    }

    next = applied.config;
  }

  writeConfigFile(configPath, next);

  const summary = {
    apiKey: redactApiKey(next.apiKey),
    configPath,
    ok: true,
    orgId: next.orgId ?? null,
    permissions: "0600",
    url: next.url ?? null,
  };

  if (globalFlags.json) {
    io.stdout(`${JSON.stringify(summary, null, 2)}\n`);

    return EXIT_CODES.OK;
  }

  io.stdout(`Saved Mailquilt CLI config to ${configPath} (mode 0600).\n`);
  io.stdout(`URL:     ${summary.url ?? "(unset)"}\n`);
  io.stdout(`Org ID:  ${summary.orgId ?? "(unset)"}\n`);
  io.stdout(`API key: ${summary.apiKey ?? "(unset)"}\n`);

  return EXIT_CODES.OK;
};

const runConfigUnset = (
  configPath: string,
  positionals: readonly string[],
  globalFlags: GlobalFlags,
  io: CliIo
) => {
  const [key] = positionals;

  if (key === undefined || positionals.length !== 1) {
    io.stderr("Error: Usage: mailquilt config unset <url|api-key|org>.\n");

    return EXIT_CODES.USAGE;
  }

  const loaded = readConfigFile(configPath);

  if (!loaded.ok) {
    io.stderr(`Error: ${loaded.error}\n`);

    return EXIT_CODES.ERROR;
  }

  let next: StoredConfig;

  if (key === "url") {
    next = buildStoredConfig(
      undefined,
      loaded.config.orgId,
      loaded.config.apiKey
    );
  } else if (key === "api-key" || key === "apiKey") {
    next = buildStoredConfig(loaded.config.url, loaded.config.orgId, undefined);
  } else if (key === "org" || key === "orgId") {
    next = buildStoredConfig(
      loaded.config.url,
      undefined,
      loaded.config.apiKey
    );
  } else {
    io.stderr(
      `Error: Unknown config key "${key}". Use url, api-key, or org.\n`
    );

    return EXIT_CODES.USAGE;
  }

  writeConfigFile(configPath, next);

  if (globalFlags.json) {
    io.stdout(
      `${JSON.stringify({ configPath, ok: true, unset: key }, null, 2)}\n`
    );

    return EXIT_CODES.OK;
  }

  io.stdout(`Removed "${key}" from ${configPath}.\n`);

  return EXIT_CODES.OK;
};

/** Runs `mailquilt config <set|show|unset>`. */
export const runConfigCommand = (
  subcommand: string | undefined,
  positionals: readonly string[],
  globalFlags: GlobalFlags,
  io: CliIo
) => {
  const configPath = resolveConfigPath(
    globalFlags.configPath,
    io.env,
    io.homeDir
  );

  if (subcommand === "show") {
    return runConfigShow(globalFlags, io);
  }

  if (subcommand === "set") {
    return runConfigSet(configPath, positionals, globalFlags, io);
  }

  if (subcommand === "unset") {
    return runConfigUnset(configPath, positionals, globalFlags, io);
  }

  io.stderr(
    "Error: Unknown config subcommand. Use `mailquilt config show`, `mailquilt config set`, or `mailquilt config unset`.\n"
  );

  return EXIT_CODES.USAGE;
};
