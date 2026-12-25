import {
  scrubLogText,
  Storage,
  StorageError,
  StorageUnconfigured,
} from "@repo/core";
import type { StoredObjectStream } from "@repo/core";
import { S3Client } from "bun";
import {
  Config,
  Duration,
  Effect,
  Function as Fn,
  Layer,
  Option,
  Redacted,
  Schema,
  Stream,
} from "effect";

const REQUEST_TIMEOUT = Duration.seconds(30);

const DEFAULT_S3_REGION = "us-east-1";

const trimTrailingSlashes = (value: string) => {
  let end = value.length;

  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }

  return value.slice(0, end);
};

/** Configuration for an S3-compatible object store (S3, R2, MinIO, etc.). */
export interface S3StorageConfig {
  readonly endpoint: string;
  readonly bucket: string;
  readonly region: string;
  readonly accessKeyId: Redacted.Redacted;
  readonly secretAccessKey: Redacted.Redacted;
}

const URL_PATTERN = /\bhttps?:\/\/[^\s)]+/giu;

const S3ErrorFieldsSchema = Schema.Struct({
  code: Schema.optional(Schema.String),
});

const decodeS3ErrorFields = Schema.decodeUnknownOption(S3ErrorFieldsSchema);

const S3_NOT_FOUND_CODES = new Set(["ERR_S3_NOT_FOUND", "NoSuchKey"]);

const S3_CLIENT_ERROR_CODES = new Set([
  "AccessDenied",
  "AuthorizationHeaderMalformed",
  "BadRequest",
  "EntityTooLarge",
  "ExpiredToken",
  "Forbidden",
  "IllegalLocationConstraintException",
  "InvalidAccessKeyId",
  "InvalidArgument",
  "InvalidBucketName",
  "InvalidRequest",
  "InvalidToken",
  "KeyTooLongError",
  "MalformedXML",
  "MethodNotAllowed",
  "NoSuchBucket",
  "PermanentRedirect",
  "PreconditionFailed",
  "SignatureDoesNotMatch",
]);

const s3ErrorCodeOf = (cause: unknown) => {
  const fields = decodeS3ErrorFields(cause);

  return Option.isSome(fields) ? fields.value.code : undefined;
};

const isNotFoundS3Error = (cause: unknown) => {
  const code = s3ErrorCodeOf(cause);

  return code !== undefined && S3_NOT_FOUND_CODES.has(code);
};

const sanitizeStorageCause = (message: string) =>
  scrubLogText(message.replaceAll(URL_PATTERN, "[redacted-url]"));

const toStorageError = (operation: string, cause: unknown) => {
  const code = s3ErrorCodeOf(cause);

  const reason =
    code !== undefined && S3_CLIENT_ERROR_CODES.has(code)
      ? "failed"
      : "unavailable";

  if (cause instanceof Error && cause.message.length > 0) {
    return new StorageError({
      detail: `S3 ${operation} failed: ${sanitizeStorageCause(cause.message)}`,
      reason,
    });
  }

  return new StorageError({
    detail: `S3 ${operation} failed.`,
    reason,
  });
};

const withRequestTimeout = <A, R>(
  operation: string,
  effect: Effect.Effect<A, StorageError, R>
) =>
  effect.pipe(
    Effect.timeoutOrElse({
      duration: REQUEST_TIMEOUT,
      orElse: () =>
        Effect.fail(
          new StorageError({
            detail: `S3 ${operation} timed out after ${Duration.format(REQUEST_TIMEOUT)}.`,
            reason: "unavailable",
          })
        ),
    })
  );

interface StreamChunkReader {
  readonly cancel: () => Promise<void>;
  readonly read: () => Promise<
    | { readonly done: true; readonly value?: Uint8Array | undefined }
    | { readonly done: false; readonly value: Uint8Array }
  >;
}

const makeCancelOnAbort = (reader: StreamChunkReader) => () => {
  reader.cancel().catch(Fn.constVoid);
};

const readNextStreamChunk = async <S extends StreamChunkReader>(
  current: S,
  chunkSignal: AbortSignal
) => {
  const onChunkAbort = makeCancelOnAbort(current);

  chunkSignal.addEventListener("abort", onChunkAbort, { once: true });

  try {
    const next = await current.read();

    return next.done ? undefined : ([next.value, current] as const);
  } finally {
    chunkSignal.removeEventListener("abort", onChunkAbort);
  }
};

const DEFAULT_S3_CONTENT_TYPE = "application/octet-stream";

const resolveContentType = (_file: ReturnType<S3Client["file"]>) =>
  DEFAULT_S3_CONTENT_TYPE;

/**
 * S3-compatible `Storage` adapter backed by Bun's native `S3Client` (Zig
 * SigV4 signing and HTTP client). Uses path-style URLs so it works identically
 * against AWS S3, Cloudflare R2, and self-hosted MinIO.
 *
 * `get()` and `getStream()` return `"application/octet-stream"` as `contentType`
 * to avoid an extra `HEAD` round-trip per object read; callers serving user
 * uploads must use persisted metadata for HTTP `Content-Type`.
 */
export const s3StorageLayer = (config: S3StorageConfig) =>
  Layer.sync(Storage, () => {
    const client = new S3Client({
      accessKeyId: Redacted.value(config.accessKeyId),
      bucket: config.bucket,
      endpoint: trimTrailingSlashes(config.endpoint),
      region: config.region,
      secretAccessKey: Redacted.value(config.secretAccessKey),
    });

    return {
      configured: true,
      delete: (key) =>
        withRequestTimeout(
          "DELETE",
          Effect.tryPromise({
            catch: (cause) => toStorageError("DELETE", cause),
            try: async () => {
              try {
                await client.delete(key);
              } catch (error) {
                if (!isNotFoundS3Error(error)) {
                  throw error;
                }
              }
            },
          })
        ),

      get: (key) =>
        withRequestTimeout(
          "GET",
          Effect.tryPromise({
            catch: (cause) => toStorageError("GET", cause),
            try: async () => {
              const file = client.file(key);

              try {
                const body = await file.bytes();
                const contentType = resolveContentType(file);

                return Option.some({
                  body,
                  contentType,
                });
              } catch (error) {
                if (isNotFoundS3Error(error)) {
                  return Option.none();
                }

                throw error;
              }
            },
          })
        ),

      getStream: (key) =>
        withRequestTimeout(
          "GET",
          Effect.tryPromise({
            catch: (cause) => toStorageError("GET", cause),
            try: async (signal) => {
              const file = client.file(key);
              const reader = file.stream().getReader();

              const cancelOnAbort = () => {
                reader.cancel().catch(Fn.constVoid);
              };

              signal.addEventListener("abort", cancelOnAbort, { once: true });

              try {
                const first = await reader.read();
                const contentType = resolveContentType(file);

                signal.removeEventListener("abort", cancelOnAbort);

                if (first.done) {
                  reader.releaseLock();

                  return Option.some<StoredObjectStream>({
                    body: Stream.empty,
                    contentType,
                  });
                }

                const body = Stream.unwrap(
                  Effect.acquireRelease(Effect.succeed(reader), (active) =>
                    Effect.promise(() => active.cancel()).pipe(Effect.ignore)
                  ).pipe(
                    Effect.map((active) =>
                      Stream.concat(
                        Stream.succeed(first.value),
                        Stream.unfold(active, (current) =>
                          withRequestTimeout(
                            "GET",
                            Effect.tryPromise({
                              catch: (cause) => toStorageError("GET", cause),
                              try: (chunkSignal) =>
                                readNextStreamChunk(current, chunkSignal),
                            })
                          )
                        )
                      )
                    )
                  )
                );

                return Option.some<StoredObjectStream>({
                  body,
                  contentType,
                });
              } catch (error) {
                signal.removeEventListener("abort", cancelOnAbort);
                await reader.cancel().catch(Fn.constVoid);

                if (isNotFoundS3Error(error)) {
                  return Option.none();
                }

                throw error;
              }
            },
          })
        ),

      put: (key, body, contentType) =>
        withRequestTimeout(
          "PUT",
          Effect.tryPromise({
            catch: (cause) => toStorageError("PUT", cause),
            try: () => client.write(key, body, { type: contentType }),
          }).pipe(Effect.asVoid)
        ),
    };
  });

/**
 * Parses optional S3 environment variables (`S3_ENDPOINT`, `S3_BUCKET`,
 * `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`). Returns
 * `Option.none()` when none are set, or dies if only a subset of required
 * variables is set.
 */
export const parseOptionalS3Storage = (env: {
  readonly endpoint: string | undefined;
  readonly bucket: string | undefined;
  readonly region: string | undefined;
  readonly accessKeyId: string | undefined;
  readonly secretAccessKey: string | undefined;
}) => {
  const required = [
    ["S3_ENDPOINT", env.endpoint?.trim() ?? ""],
    ["S3_BUCKET", env.bucket?.trim() ?? ""],
    ["S3_ACCESS_KEY_ID", env.accessKeyId?.trim() ?? ""],
    ["S3_SECRET_ACCESS_KEY", env.secretAccessKey?.trim() ?? ""],
  ] as const;

  const region = env.region?.trim() ?? "";
  const anySet = region !== "" || required.some(([, value]) => value !== "");

  if (!anySet) {
    return Effect.succeed(Option.none<S3StorageConfig>());
  }

  const missing = required.flatMap(([name, value]) =>
    value === "" ? [name] : []
  );

  if (missing.length > 0) {
    return Effect.die(
      new Error(
        `S3 storage is partially configured; missing ${missing.join(", ")}. Set all required S3_* variables or none.`
      )
    );
  }

  const parsedEndpoint = URL.parse(required[0][1]);

  if (
    parsedEndpoint === null ||
    (parsedEndpoint.protocol !== "https:" &&
      parsedEndpoint.protocol !== "http:")
  ) {
    return Effect.die(
      new Error("S3_ENDPOINT must be an absolute http or https URL.")
    );
  }

  return Effect.succeed(
    Option.some({
      accessKeyId: Redacted.make(required[2][1]),
      bucket: required[1][1],
      endpoint: required[0][1],
      region: region === "" ? DEFAULT_S3_REGION : region,
      secretAccessKey: Redacted.make(required[3][1]),
    } satisfies S3StorageConfig)
  );
};

/**
 * Builds `Storage` from `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`,
 * `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY`. When none are set, provides
 * `StorageUnconfigured`; when partially set, stops startup.
 */
export const StorageFromEnv = Layer.unwrap(
  Effect.gen(function* storageFromEnv() {
    const endpoint = yield* Config.option(Config.String("S3_ENDPOINT")).pipe(
      Effect.orDie
    );

    const bucket = yield* Config.option(Config.String("S3_BUCKET")).pipe(
      Effect.orDie
    );

    const region = yield* Config.option(Config.String("S3_REGION")).pipe(
      Effect.orDie
    );

    const accessKeyId = yield* Config.option(
      Config.Redacted("S3_ACCESS_KEY_ID")
    ).pipe(Effect.orDie);

    const secretAccessKey = yield* Config.option(
      Config.Redacted("S3_SECRET_ACCESS_KEY")
    ).pipe(Effect.orDie);

    const parsed = yield* parseOptionalS3Storage({
      accessKeyId: accessKeyId.pipe(
        Option.map(Redacted.value),
        Option.getOrUndefined
      ),
      bucket: Option.getOrUndefined(bucket),
      endpoint: Option.getOrUndefined(endpoint),
      region: Option.getOrUndefined(region),
      secretAccessKey: secretAccessKey.pipe(
        Option.map(Redacted.value),
        Option.getOrUndefined
      ),
    });

    return Option.match(parsed, {
      onNone: () => StorageUnconfigured,
      onSome: (config) => s3StorageLayer(config),
    });
  })
);
