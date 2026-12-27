import { parseOptionalBooleanFlag } from "@repo/core";
import { Config, Effect, Layer, Option, Redacted } from "effect";

const WHOLE_NUMBER = /^(?:0|[1-9]\d*)$/u;

const WHITESPACE_PATTERN = /\s/u;

export const DEFAULT_DATABASE_POOL_MAX = 25;

export const MIN_DATABASE_POOL_MAX = 2;

export const MAX_DATABASE_POOL_MAX = 200;

export const DEFAULT_DATABASE_POOL_MIN = 2;

export const MIN_DATABASE_POOL_MIN = 0;

export const MAX_DATABASE_POOL_MIN = 50;

export const DEFAULT_DATABASE_PREPARE = true;

const DATABASE_DIRECT_URL_ERROR =
  "DATABASE_DIRECT_URL must be a valid postgres:// or postgresql:// URL.";

const canDecodeUriComponent = (value: string) => {
  try {
    decodeURIComponent(value);

    return true;
  } catch {
    return false;
  }
};

const tryParseUrl = (value: string) => {
  try {
    return Option.some(new URL(value));
  } catch {
    return Option.none<URL>();
  }
};

const parseDatabaseDirectUrl = (raw: string | undefined) => {
  const trimmed = raw?.trim() ?? "";

  if (trimmed === "") {
    return Effect.succeed(Option.none<Redacted.Redacted<string>>());
  }

  if (WHITESPACE_PATTERN.test(trimmed)) {
    return Effect.die(new Error(DATABASE_DIRECT_URL_ERROR));
  }

  const parsed = tryParseUrl(trimmed);

  if (
    Option.isNone(parsed) ||
    (parsed.value.protocol !== "postgres:" &&
      parsed.value.protocol !== "postgresql:") ||
    parsed.value.hostname.length === 0 ||
    !canDecodeUriComponent(parsed.value.username) ||
    !canDecodeUriComponent(parsed.value.password)
  ) {
    return Effect.die(new Error(DATABASE_DIRECT_URL_ERROR));
  }

  return Effect.succeed(Option.some(Redacted.make(trimmed)));
};

const parseDatabasePrepare = (raw: string | undefined) => {
  const trimmed = raw?.trim() ?? "";

  if (trimmed === "") {
    return Effect.succeed(DEFAULT_DATABASE_PREPARE);
  }

  return parseOptionalBooleanFlag("DATABASE_PREPARE", trimmed);
};

/**
 * Reads and validates optional `DATABASE_DIRECT_URL` from the environment,
 * failing fast without echoing credentials on invalid values.
 */
export const readDatabaseDirectUrl = Effect.gen(
  function* readDirectUrlFromEnv() {
    const raw = yield* Config.option(
      Config.Redacted("DATABASE_DIRECT_URL")
    ).pipe(Effect.orDie);

    return yield* parseDatabaseDirectUrl(
      raw.pipe(Option.map(Redacted.value), Option.getOrUndefined)
    );
  }
);

/**
 * Reads and validates `DATABASE_PREPARE` (default `true`) from the environment.
 */
export const readDatabasePrepare = Effect.gen(function* readPrepareFromEnv() {
  const raw = yield* Config.option(Config.String("DATABASE_PREPARE")).pipe(
    Effect.orDie
  );

  return yield* parseDatabasePrepare(Option.getOrUndefined(raw));
});

/**
 * Resolves the direct PostgreSQL connection URL for session-level and DDL
 * operations (`DATABASE_DIRECT_URL` when set, falling back to `DATABASE_URL`).
 */
export const resolveDirectDatabaseUrl = Effect.gen(
  function* resolveDirectUrl() {
    const directUrl = yield* readDatabaseDirectUrl;

    if (Option.isSome(directUrl)) {
      return directUrl.value;
    }

    return yield* Config.Redacted("DATABASE_URL");
  }
);

const parseBoundedIntegerEnv = (options: {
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

/**
 * Reads and validates `DATABASE_POOL_MAX` (default 25, range 2..200),
 * `DATABASE_POOL_MIN` (default 2, range 0..50, <= `DATABASE_POOL_MAX`),
 * `DATABASE_DIRECT_URL` (optional direct `postgres://`/`postgresql://` URL),
 * and `DATABASE_PREPARE` (default `true`) from the environment. Fails fast on
 * invalid values before boot migrations run.
 */
export const readDatabasePoolConfig = Effect.gen(
  function* databasePoolConfig() {
    const rawMax = yield* Config.option(
      Config.String("DATABASE_POOL_MAX")
    ).pipe(Effect.orDie);

    const rawMin = yield* Config.option(
      Config.String("DATABASE_POOL_MIN")
    ).pipe(Effect.orDie);

    const maxConnections = yield* parseBoundedIntegerEnv({
      defaultValue: DEFAULT_DATABASE_POOL_MAX,
      max: MAX_DATABASE_POOL_MAX,
      min: MIN_DATABASE_POOL_MAX,
      name: "DATABASE_POOL_MAX",
      raw: Option.getOrUndefined(rawMax),
    });

    const minConnections = yield* parseBoundedIntegerEnv({
      defaultValue: DEFAULT_DATABASE_POOL_MIN,
      max: MAX_DATABASE_POOL_MIN,
      min: MIN_DATABASE_POOL_MIN,
      name: "DATABASE_POOL_MIN",
      raw: Option.getOrUndefined(rawMin),
    });

    if (minConnections > maxConnections) {
      return yield* Effect.die(
        new Error(
          `DATABASE_POOL_MIN (${minConnections}) must be less than or equal to DATABASE_POOL_MAX (${maxConnections}).`
        )
      );
    }

    const directUrl = yield* readDatabaseDirectUrl;
    const prepare = yield* readDatabasePrepare;

    return { directUrl, maxConnections, minConnections, prepare };
  }
);

/**
 * Fails startup when `DATABASE_PREPARE=false` is set without
 * `DATABASE_DIRECT_URL` in `all`, `api`, or `worker` runtime modes.
 * Boot migrations run in all three modes, and `pg-boss` `LISTEN`/`NOTIFY`,
 * concurrent reindexing, and monthly partition maintenance require direct
 * PostgreSQL sessions outside transaction-mode PgBouncer.
 */
export const requireDirectUrlForPooledMode = (mode: "all" | "api" | "worker") =>
  Effect.gen(function* checkDirectUrlRequirement() {
    const { directUrl, prepare } = yield* readDatabasePoolConfig;

    if (!prepare && Option.isNone(directUrl)) {
      return yield* Effect.die(
        new Error(
          `DATABASE_PREPARE=false requires DATABASE_DIRECT_URL in ${mode} mode. Set DATABASE_DIRECT_URL to a direct postgres:// or postgresql:// URL bypassing transaction-mode PgBouncer so boot migrations, pg-boss LISTEN/NOTIFY, reindexing, and partition maintenance use direct PostgreSQL sessions.`
        )
      );
    }
  });

/**
 * Startup validation layer that fails fast on invalid `DATABASE_POOL_MAX`,
 * `DATABASE_POOL_MIN`, `DATABASE_DIRECT_URL`, or `DATABASE_PREPARE` values
 * before boot migrations run.
 */
export const DatabasePoolConfigFromEnv = Layer.effectDiscard(
  readDatabasePoolConfig
);
