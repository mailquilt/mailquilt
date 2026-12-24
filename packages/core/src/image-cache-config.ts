import { Config, Context, Effect, Layer, Option } from "effect";

const WHOLE_NUMBER = /^(?:0|[1-9]\d*)$/u;

/** Default byte budget for the in-memory public image LRU cache (32 MiB). */
export const DEFAULT_IMAGE_CACHE_MAX_BYTES = 33_554_432;

/** Minimum allowed byte budget for `IMAGE_CACHE_MAX_BYTES` (`0` disables caching). */
export const MIN_IMAGE_CACHE_MAX_BYTES = 0;

/** Maximum allowed byte budget for `IMAGE_CACHE_MAX_BYTES` (512 MiB). */
export const MAX_IMAGE_CACHE_MAX_BYTES = 536_870_912;

/** Default TTL for cached public images (5 minutes). */
export const DEFAULT_IMAGE_CACHE_TTL_MS = 300_000;

/** Minimum allowed TTL for `IMAGE_CACHE_TTL_MS` (1 second). */
export const MIN_IMAGE_CACHE_TTL_MS = 1000;

/** Maximum allowed TTL for `IMAGE_CACHE_TTL_MS` (24 hours). */
export const MAX_IMAGE_CACHE_TTL_MS = 86_400_000;

/** Validated startup configuration for `ImageCache`. */
export class ImageCacheConfig extends Context.Service<
  ImageCacheConfig,
  {
    readonly maxBytes: number;
    readonly ttlMs: number;
  }
>()("@repo/core/ImageCacheConfig") {}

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
 * Reads and validates `IMAGE_CACHE_MAX_BYTES` (default 33,554,432 = 32 MiB,
 * range 0..536,870,912; 0 disables caching) and `IMAGE_CACHE_TTL_MS` (default
 * 300,000 = 5 minutes, range 1,000..86,400,000). Fails fast on invalid values.
 */
export const readImageCacheConfig = Effect.gen(function* imageCacheConfig() {
  const rawMaxBytes = yield* Config.option(
    Config.String("IMAGE_CACHE_MAX_BYTES")
  ).pipe(Effect.orDie);

  const rawTtlMs = yield* Config.option(
    Config.String("IMAGE_CACHE_TTL_MS")
  ).pipe(Effect.orDie);

  const maxBytes = yield* parseBoundedIntegerEnv({
    defaultValue: DEFAULT_IMAGE_CACHE_MAX_BYTES,
    max: MAX_IMAGE_CACHE_MAX_BYTES,
    min: MIN_IMAGE_CACHE_MAX_BYTES,
    name: "IMAGE_CACHE_MAX_BYTES",
    raw: Option.getOrUndefined(rawMaxBytes),
  });

  const ttlMs = yield* parseBoundedIntegerEnv({
    defaultValue: DEFAULT_IMAGE_CACHE_TTL_MS,
    max: MAX_IMAGE_CACHE_TTL_MS,
    min: MIN_IMAGE_CACHE_TTL_MS,
    name: "IMAGE_CACHE_TTL_MS",
    raw: Option.getOrUndefined(rawTtlMs),
  });

  return { maxBytes, ttlMs };
});

/**
 * Startup validation layer that fails fast on invalid `IMAGE_CACHE_MAX_BYTES`
 * or `IMAGE_CACHE_TTL_MS` values before boot migrations run.
 */
export const ImageCacheConfigFromEnv = Layer.effect(
  ImageCacheConfig,
  readImageCacheConfig
);
