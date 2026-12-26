import { isJsonString } from "./json.ts";
import type { FlagSpec, GlobalFlags, ParsedArgs } from "./types.ts";

/** Global flag definitions valid on every CLI invocation. */
export const GLOBAL_FLAG_SPECS = {
  "api-key": { type: "string" },
  config: { type: "string" },
  help: { alias: "h", type: "boolean" },
  json: { type: "boolean" },
  org: { type: "string" },
  url: { type: "string" },
  version: { alias: "v", type: "boolean" },
} as const satisfies Record<string, FlagSpec>;

const buildAliasMap = (specs: Readonly<Record<string, FlagSpec>>) => {
  const aliases = new Map<string, string>();

  for (const [name, spec] of Object.entries(specs)) {
    if (spec.alias !== undefined) {
      aliases.set(spec.alias, name);
    }
  }

  return aliases;
};

const parseLongFlag = (
  token: string,
  nextValue: string | undefined,
  specs: Readonly<Record<string, FlagSpec>>,
  flags: Map<string, string | boolean>
) => {
  const eqIndex = token.indexOf("=");
  const rawName = eqIndex === -1 ? token.slice(2) : token.slice(2, eqIndex);
  const inlineValue = eqIndex === -1 ? undefined : token.slice(eqIndex + 1);
  const spec = specs[rawName];

  if (spec === undefined) {
    return { error: `Unknown flag: --${rawName}`, ok: false as const };
  }

  if (spec.type === "boolean") {
    if (inlineValue === undefined || inlineValue === "true") {
      flags.set(rawName, true);

      return { consumed: 1, ok: true as const };
    }

    if (inlineValue === "false") {
      flags.set(rawName, false);

      return { consumed: 1, ok: true as const };
    }

    return {
      error: `Invalid boolean value for --${rawName}: ${inlineValue}`,
      ok: false as const,
    };
  }

  if (inlineValue !== undefined) {
    flags.set(rawName, inlineValue);

    return { consumed: 1, ok: true as const };
  }

  if (nextValue === undefined) {
    return {
      error: `Missing value for flag: --${rawName}`,
      ok: false as const,
    };
  }

  flags.set(rawName, nextValue);

  return { consumed: 2, ok: true as const };
};

const parseShortFlag = (
  token: string,
  nextValue: string | undefined,
  aliases: ReadonlyMap<string, string>,
  specs: Readonly<Record<string, FlagSpec>>,
  flags: Map<string, string | boolean>
) => {
  const shortName = token.slice(1);
  const longName = aliases.get(shortName);
  const spec = longName === undefined ? undefined : specs[longName];

  if (longName === undefined || spec === undefined) {
    return { error: `Unknown flag: -${shortName}`, ok: false as const };
  }

  if (spec.type === "boolean") {
    flags.set(longName, true);

    return { consumed: 1, ok: true as const };
  }

  if (nextValue === undefined) {
    return {
      error: `Missing value for flag: -${shortName}`,
      ok: false as const,
    };
  }

  flags.set(longName, nextValue);

  return { consumed: 2, ok: true as const };
};

/** Parses CLI arguments against an explicit allowlist of flag definitions. */
export const parseArgs = (
  argv: readonly string[],
  specs: Readonly<Record<string, FlagSpec>>
) => {
  const aliases = buildAliasMap(specs);
  const flags = new Map<string, string | boolean>();
  const positionals: string[] = [];
  let stopFlags = false;
  let index = 0;

  while (index < argv.length) {
    const token = argv[index] ?? "";

    if (stopFlags) {
      positionals.push(token);
      index += 1;
      continue;
    }

    if (token === "--") {
      stopFlags = true;
      index += 1;
      continue;
    }

    if (token.startsWith("--") && token.length > 2) {
      const step = parseLongFlag(token, argv[index + 1], specs, flags);

      if (!step.ok) {
        return step;
      }

      index += step.consumed;
      continue;
    }

    if (token.startsWith("-") && token.length > 1) {
      if (token.length > 2) {
        return { error: `Unknown flag: ${token}`, ok: false as const };
      }

      const step = parseShortFlag(
        token,
        argv[index + 1],
        aliases,
        specs,
        flags
      );

      if (!step.ok) {
        return step;
      }

      index += step.consumed;
      continue;
    }

    positionals.push(token);
    index += 1;
  }

  return {
    ok: true as const,
    parsed: { flags, positionals } satisfies ParsedArgs,
  };
};

/** Reads a string flag value from parsed CLI flags. */
export const getStringFlag = (
  flags: ReadonlyMap<string, string | boolean>,
  name: string
) => {
  const value = flags.get(name);

  return isJsonString(value) ? value : undefined;
};

/** Reads a boolean flag value from parsed CLI flags. */
export const getBooleanFlag = (
  flags: ReadonlyMap<string, string | boolean>,
  name: string
) => flags.get(name) === true;

/** Extracts normalized global flags from a parsed flag map. */
export const extractGlobalFlags = (
  flags: ReadonlyMap<string, string | boolean>
) =>
  ({
    apiKey: getStringFlag(flags, "api-key"),
    configPath: getStringFlag(flags, "config"),
    help: getBooleanFlag(flags, "help"),
    json: getBooleanFlag(flags, "json"),
    org: getStringFlag(flags, "org"),
    url: getStringFlag(flags, "url"),
    version: getBooleanFlag(flags, "version"),
  }) satisfies GlobalFlags;
