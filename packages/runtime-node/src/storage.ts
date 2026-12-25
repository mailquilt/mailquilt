import { createHash, randomUUID } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rmdir,
  stat,
  unlink,
} from "node:fs/promises";
import path from "node:path";

import {
  DeploymentMode,
  RuntimeMode,
  scrubLogText,
  Storage,
  StorageError,
  StorageUnconfigured,
} from "@repo/core";
import type { StoredObjectStream } from "@repo/core";
import { sniffImageContentType } from "@repo/domain";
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

const SYNC_LOCAL_TO_S3_CONCURRENCY = 8;

const DEFAULT_LOCAL_STORAGE_DIR = "/var/lib/mailquilt/storage";
const LOCAL_STREAM_CHUNK_BYTES = 64 * 1024;
const LOCAL_TEMP_PREFIX = ".tmp-";
const LOCAL_PROBE_PREFIX = ".mailquilt-write-probe-";
const LOCAL_SYNC_MARKER_FILE = ".mailquilt-synced-to-s3";

const OPEN_READ_NOFOLLOW = fsConstants.O_RDONLY + (fsConstants.O_NOFOLLOW ?? 0);

const OPEN_WRITE_EXCLUSIVE_NOFOLLOW =
  fsConstants.O_WRONLY +
  fsConstants.O_CREAT +
  fsConstants.O_EXCL +
  (fsConstants.O_NOFOLLOW ?? 0);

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
export const s3StorageLayer = (
  config: S3StorageConfig,
  options?: {
    readonly hasPendingLocalSync?: Effect.Effect<boolean> | undefined;
  }
) =>
  Layer.sync(Storage, () => {
    const client = new S3Client({
      accessKeyId: Redacted.value(config.accessKeyId),
      bucket: config.bucket,
      endpoint: trimTrailingSlashes(config.endpoint),
      region: config.region,
      secretAccessKey: Redacted.value(config.secretAccessKey),
    });

    return {
      backend: "s3" as const,
      configured: true,
      hasPendingLocalSync: options?.hasPendingLocalSync,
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

const FsErrorFieldsSchema = Schema.Struct({
  code: Schema.optional(Schema.String),
});

const decodeFsErrorFields = Schema.decodeUnknownOption(FsErrorFieldsSchema);

const fsErrorCodeOf = (cause: unknown) => {
  const fields = decodeFsErrorFields(cause);

  return Option.isSome(fields) ? fields.value.code : undefined;
};

const isNotFoundFsError = (cause: unknown) => {
  const code = fsErrorCodeOf(cause);

  return code === "ENOENT" || code === "ENOTDIR";
};

const sanitizeLocalStorageCause = (rootDir: string, message: string) =>
  scrubLogText(
    message
      .replaceAll(rootDir, "[storage-root]")
      .replaceAll(URL_PATTERN, "[redacted-url]")
  );

const toLocalStorageError = (
  operation: string,
  rootDir: string,
  cause: unknown
) => {
  const code = fsErrorCodeOf(cause);

  if (code === "ELOOP") {
    return new StorageError({
      detail: `Local storage ${operation} failed: symbolic links are not allowed.`,
      reason: "failed",
    });
  }

  const reason =
    code === "EINVAL" || code === "EISDIR" ? "failed" : "unavailable";

  if (cause instanceof Error && cause.message.length > 0) {
    return new StorageError({
      detail: `Local storage ${operation} failed: ${sanitizeLocalStorageCause(rootDir, cause.message)}`,
      reason,
    });
  }

  return new StorageError({
    detail: `Local storage ${operation} failed.`,
    reason,
  });
};

const rootPrefixFor = (rootRealPath: string) =>
  rootRealPath.endsWith(path.sep) ? rootRealPath : `${rootRealPath}${path.sep}`;

const resolveSafeLocalPath = (rootRealPath: string, key: string) =>
  Effect.gen(function* resolveLocalPath() {
    if (
      key.length === 0 ||
      key.includes("\0") ||
      key.includes("\\") ||
      key.startsWith("/") ||
      key.endsWith("/")
    ) {
      return yield* new StorageError({
        detail: "Invalid storage key.",
        reason: "failed",
      });
    }

    const segments = key.split("/");

    for (const segment of segments) {
      if (
        segment === "" ||
        segment === "." ||
        segment === ".." ||
        segment.startsWith(".")
      ) {
        return yield* new StorageError({
          detail: "Invalid storage key.",
          reason: "failed",
        });
      }
    }

    const resolved = path.resolve(rootRealPath, ...segments);

    if (!resolved.startsWith(rootPrefixFor(rootRealPath))) {
      return yield* new StorageError({
        detail: "Invalid storage key.",
        reason: "failed",
      });
    }

    return {
      resolved,
      segments,
    };
  });

const assertParentDirectoriesSafe = async (
  rootRealPath: string,
  segments: readonly string[],
  options: { readonly allowMissing?: boolean } = {}
) => {
  const parentPaths: string[] = [];
  let current = rootRealPath;

  for (const segment of segments.slice(0, -1)) {
    current = path.join(current, segment);
    parentPaths.push(current);
  }

  const results = await Promise.allSettled(
    parentPaths.map((dirPath) => lstat(dirPath))
  );

  for (const result of results) {
    if (result.status === "rejected") {
      if (options.allowMissing && isNotFoundFsError(result.reason)) {
        return;
      }

      throw result.reason;
    }

    if (result.value.isSymbolicLink()) {
      const error = new Error("Symbolic link directory is not allowed.");

      Object.assign(error, { code: "ELOOP" });

      throw error;
    }

    if (!result.value.isDirectory()) {
      const error = new Error("Expected a directory along storage path.");

      Object.assign(error, { code: "ENOTDIR" });

      throw error;
    }
  }
};

const pruneEmptyParentDirectories = (
  rootRealPath: string,
  startDir: string
) => {
  const prefix = rootPrefixFor(rootRealPath);
  const dirs: string[] = [];
  let current = startDir;

  while (current !== rootRealPath && current.startsWith(prefix)) {
    dirs.push(current);
    current = path.dirname(current);
  }

  return Effect.forEach(dirs, (dir) => Effect.tryPromise(() => rmdir(dir)), {
    discard: true,
  }).pipe(Effect.ignore);
};

const readLocalStreamChunk = async (
  handle: Awaited<ReturnType<typeof open>>
) => {
  const buffer = new Uint8Array(LOCAL_STREAM_CHUNK_BYTES);
  const { bytesRead } = await handle.read(buffer, 0, buffer.byteLength, null);

  return bytesRead <= 0
    ? undefined
    : ([buffer.subarray(0, bytesRead), handle] as const);
};

/**
 * Local filesystem `Storage` adapter for single-node self-hosted installs
 * (ADR 0031). Uses atomic temp-file writes, strict key/root containment,
 * `O_NOFOLLOW` / ancestor symlink checks, and resource-safe chunked streaming.
 *
 * `get()` and `getStream()` return `"application/octet-stream"` as `contentType`,
 * matching `s3StorageLayer`; callers serving user uploads use persisted Postgres
 * metadata for HTTP `Content-Type`.
 */
export const localStorageLayer = (rootDir: string) =>
  Layer.effect(
    Storage,
    Effect.tryPromise({
      catch: (cause) =>
        new Error(
          `Failed to initialize local image storage at ${rootDir}: ${
            cause instanceof Error ? cause.message : String(cause)
          }`
        ),
      try: () => realpath(rootDir),
    }).pipe(
      Effect.orDie,
      Effect.map((rootRealPath) => ({
        backend: "local" as const,
        configured: true,
        delete: (key) =>
          resolveSafeLocalPath(rootRealPath, key).pipe(
            Effect.flatMap(({ resolved, segments }) =>
              Effect.tryPromise({
                catch: (cause) =>
                  toLocalStorageError("DELETE", rootRealPath, cause),
                try: async () => {
                  try {
                    await assertParentDirectoriesSafe(rootRealPath, segments);
                    await unlink(resolved);
                  } catch (error) {
                    if (isNotFoundFsError(error)) {
                      return;
                    }

                    throw error;
                  }
                },
              }).pipe(
                Effect.andThen(
                  pruneEmptyParentDirectories(
                    rootRealPath,
                    path.dirname(resolved)
                  )
                )
              )
            )
          ),

        get: (key) =>
          resolveSafeLocalPath(rootRealPath, key).pipe(
            Effect.flatMap(({ resolved, segments }) =>
              Effect.tryPromise({
                catch: (cause) =>
                  toLocalStorageError("GET", rootRealPath, cause),
                try: async () => {
                  try {
                    await assertParentDirectoriesSafe(rootRealPath, segments);
                  } catch (error) {
                    if (isNotFoundFsError(error)) {
                      return Option.none();
                    }

                    throw error;
                  }

                  let handle: Awaited<ReturnType<typeof open>>;

                  try {
                    handle = await open(resolved, OPEN_READ_NOFOLLOW);
                  } catch (error) {
                    if (isNotFoundFsError(error)) {
                      return Option.none();
                    }

                    throw error;
                  }

                  try {
                    const info = await handle.stat();

                    if (!info.isFile()) {
                      return Option.none();
                    }

                    const body = new Uint8Array(await handle.readFile());

                    return Option.some({
                      body,
                      contentType: DEFAULT_S3_CONTENT_TYPE,
                    });
                  } finally {
                    await handle.close().catch(Fn.constVoid);
                  }
                },
              })
            )
          ),

        getStream: (key) =>
          resolveSafeLocalPath(rootRealPath, key).pipe(
            Effect.flatMap(({ resolved, segments }) =>
              Effect.tryPromise({
                catch: (cause) =>
                  toLocalStorageError("GET", rootRealPath, cause),
                try: async () => {
                  try {
                    await assertParentDirectoriesSafe(rootRealPath, segments);

                    const info = await lstat(resolved);

                    if (info.isSymbolicLink()) {
                      const error = new Error(
                        "Symbolic links are not allowed."
                      );

                      Object.assign(error, { code: "ELOOP" });

                      throw error;
                    }

                    if (!info.isFile()) {
                      return Option.none<StoredObjectStream>();
                    }

                    const body = Stream.unwrap(
                      Effect.acquireRelease(
                        Effect.tryPromise({
                          catch: (cause) =>
                            toLocalStorageError("GET", rootRealPath, cause),
                          try: async () => {
                            await assertParentDirectoriesSafe(
                              rootRealPath,
                              segments
                            );

                            const handle = await open(
                              resolved,
                              OPEN_READ_NOFOLLOW
                            );

                            try {
                              const statInfo = await handle.stat();

                              if (!statInfo.isFile()) {
                                await handle.close().catch(Fn.constVoid);

                                const error = new Error(
                                  "Storage target is not a regular file."
                                );

                                Object.assign(error, { code: "EISDIR" });

                                throw error;
                              }

                              return handle;
                            } catch (error) {
                              await handle.close().catch(Fn.constVoid);

                              throw error;
                            }
                          },
                        }),
                        (active) =>
                          Effect.promise(() => active.close()).pipe(
                            Effect.ignore
                          )
                      ).pipe(
                        Effect.map((active) =>
                          Stream.unfold(active, (current) =>
                            Effect.tryPromise({
                              catch: (cause) =>
                                toLocalStorageError("GET", rootRealPath, cause),
                              try: () => readLocalStreamChunk(current),
                            })
                          )
                        )
                      )
                    );

                    return Option.some<StoredObjectStream>({
                      body,
                      contentLength: info.size,
                      contentType: DEFAULT_S3_CONTENT_TYPE,
                    });
                  } catch (error) {
                    if (isNotFoundFsError(error)) {
                      return Option.none<StoredObjectStream>();
                    }

                    throw error;
                  }
                },
              })
            )
          ),

        put: (key, body) =>
          resolveSafeLocalPath(rootRealPath, key).pipe(
            Effect.flatMap(({ resolved, segments }) =>
              Effect.tryPromise({
                catch: (cause) =>
                  toLocalStorageError("PUT", rootRealPath, cause),
                try: async () => {
                  const parentDir = path.dirname(resolved);

                  const ensureParentDir = async () => {
                    await assertParentDirectoriesSafe(rootRealPath, segments, {
                      allowMissing: true,
                    });
                    await mkdir(parentDir, { recursive: true });
                    await assertParentDirectoriesSafe(rootRealPath, segments);
                  };

                  await ensureParentDir();

                  try {
                    const existing = await lstat(resolved);

                    if (existing.isSymbolicLink()) {
                      const error = new Error(
                        "Refusing to write through a symbolic link."
                      );

                      Object.assign(error, { code: "ELOOP" });

                      throw error;
                    }
                  } catch (error) {
                    if (!isNotFoundFsError(error)) {
                      throw error;
                    }
                  }

                  const tmpPath = path.join(
                    parentDir,
                    `${LOCAL_TEMP_PREFIX}${randomUUID()}`
                  );

                  const openTempHandle = async () => {
                    try {
                      return await open(
                        tmpPath,
                        OPEN_WRITE_EXCLUSIVE_NOFOLLOW,
                        0o644
                      );
                    } catch (error) {
                      if (fsErrorCodeOf(error) !== "ENOENT") {
                        throw error;
                      }

                      await ensureParentDir();

                      return await open(
                        tmpPath,
                        OPEN_WRITE_EXCLUSIVE_NOFOLLOW,
                        0o644
                      );
                    }
                  };

                  let handle: Awaited<ReturnType<typeof open>> | null = null;

                  try {
                    handle = await openTempHandle();
                    await handle.writeFile(body);
                    await handle.close();
                    handle = null;
                    await rename(tmpPath, resolved);
                    await unlink(
                      path.join(rootRealPath, LOCAL_SYNC_MARKER_FILE)
                    ).catch(Fn.constVoid);
                  } catch (error) {
                    if (handle !== null) {
                      await handle.close().catch(Fn.constVoid);
                    }

                    await unlink(tmpPath).catch(Fn.constVoid);

                    throw error;
                  }
                },
              })
            )
          ),
      }))
    )
  );

const unescapeMountinfoPath = (raw: string) =>
  raw
    .replaceAll("\\040", " ")
    .replaceAll("\\011", "\t")
    .replaceAll("\\012", "\n")
    .replaceAll("\\134", "\\");

const normalizeMountTarget = (targetPath: string) => {
  const trimmed = trimTrailingSlashes(targetPath);

  return trimmed === "" ? "/" : trimmed;
};

/**
 * Checks whether `targetPath` appears as an exact mount point in Linux
 * `/proc/self/mountinfo` contents.
 */
export const hasMountpointInMountinfo = (
  mountinfo: string,
  targetPath: string
) => {
  const expected = normalizeMountTarget(targetPath);

  for (const line of mountinfo.split("\n")) {
    if (line.trim() === "") {
      continue;
    }

    const mountPoint = line.split(" ").at(4);

    if (
      mountPoint !== undefined &&
      unescapeMountinfoPath(mountPoint) === expected
    ) {
      return true;
    }
  }

  return false;
};

const defaultDetectMountpoint = async (targetPath: string) => {
  try {
    const mountinfo = await readFile("/proc/self/mountinfo", "utf-8");

    return hasMountpointInMountinfo(mountinfo, targetPath);
  } catch {
    try {
      const [targetStat, parentStat] = await Promise.all([
        stat(targetPath),
        stat(path.dirname(targetPath)),
      ]);

      return targetStat.dev !== parentStat.dev;
    } catch {
      return false;
    }
  }
};

const defaultPathExists = async (targetPath: string) => {
  try {
    const info = await stat(targetPath);

    return info.isDirectory();
  } catch {
    return false;
  }
};

const probeWritableDirectory = async (
  dirPath: string,
  options: { readonly createIfMissing: boolean }
) => {
  if (options.createIfMissing) {
    await mkdir(dirPath, { recursive: true });
  }

  const resolved = await realpath(dirPath);
  const info = await stat(resolved);

  if (!info.isDirectory()) {
    throw new Error(`${dirPath} is not a directory.`);
  }

  const probePath = path.join(resolved, `${LOCAL_PROBE_PREFIX}${randomUUID()}`);
  let handle: Awaited<ReturnType<typeof open>> | null = null;

  try {
    handle = await open(probePath, OPEN_WRITE_EXCLUSIVE_NOFOLLOW, 0o600);
    await handle.close();
    handle = null;
  } finally {
    if (handle !== null) {
      await handle.close().catch(Fn.constVoid);
    }

    await unlink(probePath).catch(Fn.constVoid);
  }

  return resolved;
};

const formatUidHint = () => {
  const uid = process.getuid?.();

  return uid === undefined ? "" : ` by uid ${uid}`;
};

const parseOptionalS3Storage = (env: {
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

const defaultHasLocalFiles = async (targetPath: string) => {
  const orgRoot = path.join(targetPath, "organizations");

  try {
    const info = await lstat(orgRoot);

    if (!info.isDirectory() || info.isSymbolicLink()) {
      return false;
    }

    const entries = await readdir(orgRoot);

    return entries.some((name) => !name.startsWith("."));
  } catch {
    return false;
  }
};

const s3SyncFingerprint = (s3: S3StorageConfig) =>
  createHash("sha256")
    .update(`${trimTrailingSlashes(s3.endpoint)}\0${s3.bucket}`)
    .digest("hex");

const hasPendingLocalStorageSync = async (
  targetPath: string,
  s3: S3StorageConfig,
  hasLocalFiles: (dir: string) => Promise<boolean>
) => {
  const localFilesPresent = await hasLocalFiles(targetPath);

  if (!localFilesPresent) {
    return false;
  }

  try {
    const markerPath = path.join(targetPath, LOCAL_SYNC_MARKER_FILE);
    const markerStat = await lstat(markerPath);

    if (!markerStat.isFile() || markerStat.isSymbolicLink()) {
      return true;
    }

    const rawMarker = await readFile(markerPath, "utf-8");

    return rawMarker.trim() !== s3SyncFingerprint(s3);
  } catch {
    return true;
  }
};

const markLocalStorageSyncedToS3 = async (
  sourceRealPath: string,
  s3: S3StorageConfig
) => {
  const markerPath = path.join(sourceRealPath, LOCAL_SYNC_MARKER_FILE);

  const tmpPath = path.join(
    sourceRealPath,
    `${LOCAL_TEMP_PREFIX}${randomUUID()}`
  );

  let handle: Awaited<ReturnType<typeof open>> | null = null;

  try {
    handle = await open(tmpPath, OPEN_WRITE_EXCLUSIVE_NOFOLLOW, 0o644);
    await handle.writeFile(`${s3SyncFingerprint(s3)}\n`, "utf-8");
    await handle.close();
    handle = null;
    await rename(tmpPath, markerPath);
  } catch {
    // WARNING: best-effort marker write; read-only volumes still finish syncing cleanly.
    if (handle !== null) {
      await handle.close().catch(Fn.constVoid);
    }

    await unlink(tmpPath).catch(Fn.constVoid);
  }
};

const listLocalStorageKeys = (rootRealPath: string) =>
  Effect.gen(function* collectLocalKeys() {
    const orgRoot = path.join(rootRealPath, "organizations");

    const initialExists = yield* Effect.tryPromise({
      catch: (cause) => toLocalStorageError("LIST", rootRealPath, cause),
      try: async () => {
        try {
          const entry = await lstat(orgRoot);

          if (entry.isSymbolicLink()) {
            const error = new Error("Symbolic link directory is not allowed.");

            Object.assign(error, { code: "ELOOP" });

            throw error;
          }

          if (!entry.isDirectory()) {
            const error = new Error("Expected a directory at organizations.");

            Object.assign(error, { code: "ENOTDIR" });

            throw error;
          }

          return true;
        } catch (error) {
          if (fsErrorCodeOf(error) === "ENOENT") {
            return false;
          }

          throw error;
        }
      },
    });

    if (!initialExists) {
      return [];
    }

    const keys: string[] = [];
    let queue: string[] = [orgRoot];

    while (queue.length > 0) {
      const batch = yield* Effect.forEach(
        queue,
        (dir) =>
          Effect.tryPromise({
            catch: (cause) => toLocalStorageError("LIST", rootRealPath, cause),
            try: () => readdir(dir, { withFileTypes: true }),
          }).pipe(Effect.map((entries) => ({ dir, entries }))),
        { concurrency: 4 }
      );

      const nextQueue: string[] = [];

      for (const { dir, entries } of batch) {
        for (const entry of entries) {
          if (entry.name.startsWith(".") || entry.isSymbolicLink()) {
            continue;
          }

          const fullPath = path.join(dir, entry.name);

          if (entry.isDirectory()) {
            nextQueue.push(fullPath);
          } else if (entry.isFile()) {
            const rel = path
              .relative(rootRealPath, fullPath)
              .split(path.sep)
              .join("/");

            keys.push(rel);
          }
        }
      }

      queue = nextQueue;
    }

    return keys.toSorted();
  });

interface SyncLocalToS3Result {
  readonly failed: number;
  readonly skipped: number;
  readonly total: number;
  readonly uploaded: number;
}

/**
 * Idempotently copies local storage files under `<sourceDir>/organizations/**`
 * into an S3-compatible bucket without deleting local files. Skips objects that
 * already exist in S3, ignores symlinks and dotfiles, and reports per-file
 * failures without aborting remaining uploads.
 */
export const syncLocalToS3 = (options: {
  readonly s3: S3StorageConfig;
  readonly sourceDir: string;
}) =>
  Effect.gen(function* runSyncLocalToS3() {
    const sourceRealPath = yield* Effect.tryPromise({
      catch: (cause) =>
        new Error(
          `Failed to access local storage at ${options.sourceDir}: ${
            cause instanceof Error ? cause.message : String(cause)
          }`
        ),
      try: async () => {
        const resolved = await realpath(options.sourceDir);
        const info = await stat(resolved);

        if (!info.isDirectory()) {
          throw new Error(`${options.sourceDir} is not a directory.`);
        }

        return resolved;
      },
    }).pipe(Effect.orDie);

    const keys = yield* listLocalStorageKeys(sourceRealPath);

    if (keys.length === 0) {
      yield* Effect.promise(() =>
        markLocalStorageSyncedToS3(sourceRealPath, options.s3)
      );

      return {
        failed: 0,
        skipped: 0,
        total: 0,
        uploaded: 0,
      } satisfies SyncLocalToS3Result;
    }

    const s3Client = new S3Client({
      accessKeyId: Redacted.value(options.s3.accessKeyId),
      bucket: options.s3.bucket,
      endpoint: trimTrailingSlashes(options.s3.endpoint),
      region: options.s3.region,
      secretAccessKey: Redacted.value(options.s3.secretAccessKey),
    });

    const localStorage = yield* Effect.provide(
      Storage,
      localStorageLayer(sourceRealPath)
    );

    let uploaded = 0;
    let skipped = 0;
    let failed = 0;

    yield* Effect.forEach(
      keys,
      (key) =>
        Effect.gen(function* syncOneObject() {
          const exists = yield* withRequestTimeout(
            "HEAD",
            Effect.tryPromise({
              catch: (cause) => toStorageError("HEAD", cause),
              try: () => s3Client.exists(key),
            })
          );

          if (exists) {
            skipped += 1;

            return;
          }

          const stored = yield* localStorage.get(key);

          if (Option.isNone(stored)) {
            skipped += 1;

            return;
          }

          const contentType =
            sniffImageContentType(stored.value.body) ?? DEFAULT_S3_CONTENT_TYPE;

          yield* withRequestTimeout(
            "PUT",
            Effect.tryPromise({
              catch: (cause) => toStorageError("PUT", cause),
              try: () =>
                s3Client.write(key, stored.value.body, { type: contentType }),
            }).pipe(Effect.asVoid)
          );

          uploaded += 1;
        }).pipe(
          Effect.catchTag("StorageError", (error) =>
            Effect.logWarning("Failed to sync local storage object to S3", {
              detail: error.detail,
              key,
              reason: error.reason,
            }).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  failed += 1;
                })
              )
            )
          )
        ),
      { concurrency: SYNC_LOCAL_TO_S3_CONCURRENCY, discard: true }
    );

    if (failed === 0) {
      yield* Effect.promise(() =>
        markLocalStorageSyncedToS3(sourceRealPath, options.s3)
      );
    }

    return {
      failed,
      skipped,
      total: keys.length,
      uploaded,
    } satisfies SyncLocalToS3Result;
  });

const parseSyncSourceDir = (argv: readonly string[]) => {
  let sourceDir = DEFAULT_LOCAL_STORAGE_DIR;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv.at(i);

    if (arg === "--source") {
      const value = argv.at(i + 1)?.trim() ?? "";

      if (value === "") {
        return Effect.die(
          new Error("Missing value for --source (expected an absolute path).")
        );
      }

      sourceDir = value;
      i += 1;
      continue;
    }

    if (arg?.startsWith("--source=")) {
      const value = arg.slice("--source=".length).trim();

      if (value === "") {
        return Effect.die(
          new Error("Missing value for --source (expected an absolute path).")
        );
      }

      sourceDir = value;
      continue;
    }

    return Effect.die(
      new Error(
        `Unknown argument "${arg ?? ""}". Usage: sync-local-to-s3 [--source /absolute/path]`
      )
    );
  }

  if (!path.isAbsolute(sourceDir)) {
    return Effect.die(
      new Error("--source must be an absolute directory path.")
    );
  }

  return Effect.succeed(sourceDir);
};

/**
 * One-shot CLI command (`sync-local-to-s3`) copying local disk storage objects
 * into the configured `S3_*` bucket. Exits with an error if `S3_*` is missing
 * or any object fails to upload.
 */
export const syncLocalToS3FromEnv = (argv: readonly string[]) =>
  Effect.gen(function* runSyncCli() {
    const sourceDir = yield* parseSyncSourceDir(argv);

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

    const parsedS3 = yield* parseOptionalS3Storage({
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

    if (Option.isNone(parsedS3)) {
      return yield* Effect.die(
        new Error(
          "S3_* environment variables must be configured to run sync-local-to-s3."
        )
      );
    }

    const result = yield* syncLocalToS3({
      s3: parsedS3.value,
      sourceDir,
    });

    yield* Effect.logInfo("Completed local-to-S3 storage sync", {
      failed: result.failed,
      skipped: result.skipped,
      total: result.total,
      uploaded: result.uploaded,
    });

    if (result.failed > 0) {
      return yield* Effect.die(
        new Error(
          `Failed to sync ${result.failed} of ${result.total} local storage object(s) to S3.`
        )
      );
    }

    return result;
  });

/** Injectable filesystem probes for deterministic `StorageFromEnv` tests. */
interface StorageEnvOptions {
  readonly defaultLocalDir?: string | undefined;
  readonly detectMountpoint?:
    | ((targetPath: string) => Promise<boolean>)
    | undefined;
  readonly hasLocalFiles?:
    | ((targetPath: string) => Promise<boolean>)
    | undefined;
  readonly pathExists?: ((targetPath: string) => Promise<boolean>) | undefined;
}

/**
 * Builds `Storage` from `S3_*`, optional `STORAGE_LOCAL_DIR`, or the mounted
 * default local volume (`/var/lib/mailquilt/storage`) in single-node self-hosted
 * mode (ADR 0031).
 */
export const makeStorageFromEnv = (options: StorageEnvOptions = {}) =>
  Layer.unwrap(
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

      const rawLocalDir = yield* Config.option(
        Config.String("STORAGE_LOCAL_DIR")
      ).pipe(Effect.orDie);

      const explicitLocalDir = Option.getOrUndefined(rawLocalDir)?.trim() ?? "";

      const parsedS3 = yield* parseOptionalS3Storage({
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

      const deployment = yield* Effect.serviceOption(DeploymentMode);
      const runtime = yield* Effect.serviceOption(RuntimeMode);

      const hosted = Option.isSome(deployment) && deployment.value.hosted;

      const runtimeMode = Option.isSome(runtime)
        ? runtime.value.mode
        : ("all" as const);

      const singleNodeSelfHosted = !hosted && runtimeMode === "all";

      const defaultLocalDir =
        options.defaultLocalDir ?? DEFAULT_LOCAL_STORAGE_DIR;

      if (Option.isSome(parsedS3)) {
        if (explicitLocalDir !== "") {
          return yield* Effect.die(
            new Error(
              "Both S3_* and STORAGE_LOCAL_DIR are set; configure only one image storage backend."
            )
          );
        }

        if (!singleNodeSelfHosted) {
          return s3StorageLayer(parsedS3.value);
        }

        const hasLocalFiles = options.hasLocalFiles ?? defaultHasLocalFiles;

        const checkPendingSync = Effect.promise(() =>
          hasPendingLocalStorageSync(
            defaultLocalDir,
            parsedS3.value,
            hasLocalFiles
          )
        );

        const pendingSync = yield* checkPendingSync;

        if (pendingSync) {
          yield* Effect.logWarning(
            `S3 storage is active, but ${defaultLocalDir} still contains local files. Run "sync-local-to-s3" inside the container to copy them to your S3 bucket so previously uploaded images stay available.`
          );
        }

        return s3StorageLayer(parsedS3.value, {
          hasPendingLocalSync: checkPendingSync,
        });
      }

      if (explicitLocalDir !== "") {
        if (!singleNodeSelfHosted) {
          return yield* Effect.die(
            new Error(
              "STORAGE_LOCAL_DIR is only supported for single-node self-hosted installs (MAILQUILT_HOSTED=false and MAILQUILT_RUNTIME_MODE=all). Configure S3_* instead."
            )
          );
        }

        if (!path.isAbsolute(explicitLocalDir)) {
          return yield* Effect.die(
            new Error("STORAGE_LOCAL_DIR must be an absolute directory path.")
          );
        }

        const resolvedDir = yield* Effect.tryPromise({
          catch: (cause) =>
            new Error(
              `STORAGE_LOCAL_DIR (${explicitLocalDir}) is not writable${formatUidHint()}: ${
                cause instanceof Error ? cause.message : String(cause)
              }`
            ),
          try: () =>
            probeWritableDirectory(explicitLocalDir, {
              createIfMissing: true,
            }),
        }).pipe(Effect.orDie);

        return localStorageLayer(resolvedDir);
      }

      if (!singleNodeSelfHosted) {
        return StorageUnconfigured;
      }

      const detectMountpoint =
        options.detectMountpoint ?? defaultDetectMountpoint;

      const pathExists = options.pathExists ?? defaultPathExists;

      const isMounted = yield* Effect.promise(() =>
        detectMountpoint(defaultLocalDir)
      );

      if (isMounted) {
        const resolvedDir = yield* Effect.tryPromise({
          catch: (cause) =>
            new Error(
              `Mounted image storage volume at ${defaultLocalDir} is not writable${formatUidHint()}. Fix volume ownership or configure S3_*: ${
                cause instanceof Error ? cause.message : String(cause)
              }`
            ),
          try: () =>
            probeWritableDirectory(defaultLocalDir, {
              createIfMissing: false,
            }),
        }).pipe(Effect.orDie);

        return localStorageLayer(resolvedDir);
      }

      const dirExists = yield* Effect.promise(() =>
        pathExists(defaultLocalDir)
      );

      if (dirExists) {
        yield* Effect.logWarning(
          `Default local image directory ${defaultLocalDir} is not backed by a persistent volume; image uploads remain disabled. Mount a volume at ${defaultLocalDir}, set STORAGE_LOCAL_DIR, or configure S3_*.`
        );
      }

      return StorageUnconfigured;
    })
  );

/**
 * Builds `Storage` from `S3_*`, optional `STORAGE_LOCAL_DIR`, or the mounted
 * default local volume (`/var/lib/mailquilt/storage`) in single-node self-hosted
 * mode (ADR 0031).
 */
export const StorageFromEnv = makeStorageFromEnv();
