import {
  scrubLogText,
  Storage,
  StorageError,
  StorageUnconfigured,
} from "@repo/core";
import { AwsV4Signer } from "aws4fetch";
import {
  Config,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Stream,
} from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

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

const objectUrl = (config: S3StorageConfig, key: string) => {
  const base = trimTrailingSlashes(config.endpoint);
  const bucket = encodeURIComponent(config.bucket);

  const encodedKey = key
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");

  return `${base}/${bucket}/${encodedKey}`;
};

const URL_PATTERN = /\bhttps?:\/\/[^\s)]+/giu;

const sanitizeStorageCause = (message: string) =>
  scrubLogText(message.replaceAll(URL_PATTERN, "[redacted-url]"));

const releaseResponseBody = (response: HttpClientResponse.HttpClientResponse) =>
  Option.match(HttpClientResponse.toWeb(response), {
    onNone: () => Stream.runDrain(response.stream).pipe(Effect.ignore),
    onSome: (web) => {
      const { body } = web;

      return body === null
        ? Effect.void
        : Effect.promise(() => body.cancel()).pipe(Effect.ignore);
    },
  });

const toStorageError = (operation: string, cause: unknown) =>
  new StorageError({
    detail:
      cause instanceof Error && cause.message.length > 0
        ? `S3 ${operation} failed: ${sanitizeStorageCause(cause.message)}`
        : `S3 ${operation} failed.`,
    reason: "unavailable",
  });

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

/**
 * S3-compatible `Storage` adapter signed with AWS Signature Version 4 via
 * `aws4fetch` and executed through Effect's `HttpClient`. Uses path-style URLs
 * so it works identically against AWS S3, Cloudflare R2, and self-hosted MinIO.
 */
export const s3StorageLayer = (config: S3StorageConfig) =>
  Layer.effect(
    Storage,
    Effect.gen(function* s3Storage() {
      const http = yield* HttpClient.HttpClient;

      const signAndSend = (
        method: "GET" | "PUT" | "DELETE",
        key: string,
        body?: Uint8Array,
        contentType?: string
      ) =>
        Effect.gen(function* signedS3Request() {
          const url = objectUrl(config, key);
          const payload = body === undefined ? null : new Uint8Array(body);

          const extraHeaders: Record<string, string> =
            contentType === undefined ? {} : { "content-type": contentType };

          const signed = yield* Effect.tryPromise({
            catch: (cause) => toStorageError(method, cause),
            try: () =>
              new AwsV4Signer({
                accessKeyId: Redacted.value(config.accessKeyId),
                body: payload,
                headers: extraHeaders,
                method,
                region: config.region,
                secretAccessKey: Redacted.value(config.secretAccessKey),
                service: "s3",
                url,
              }).sign(),
          });

          const headers = Object.fromEntries(signed.headers.entries());

          const unsent = HttpClientRequest.make(method)(url).pipe(
            HttpClientRequest.setHeaders(headers)
          );

          const request =
            payload === undefined || payload === null
              ? unsent
              : HttpClientRequest.bodyUint8Array(unsent, payload, contentType);

          return yield* http
            .execute(request)
            .pipe(Effect.mapError((cause) => toStorageError(method, cause)));
        });

      return {
        delete: (key) =>
          withRequestTimeout(
            "DELETE",
            Effect.gen(function* deleteObject() {
              const response = yield* signAndSend("DELETE", key);
              yield* releaseResponseBody(response);

              if (
                response.status === 404 ||
                (response.status >= 200 && response.status < 300)
              ) {
                return;
              }

              return yield* new StorageError({
                detail: `S3 DELETE returned HTTP ${response.status}.`,
                reason: response.status >= 500 ? "unavailable" : "failed",
              });
            })
          ),

        get: (key) =>
          withRequestTimeout(
            "GET",
            Effect.gen(function* getObject() {
              const response = yield* signAndSend("GET", key);

              if (response.status === 404) {
                yield* releaseResponseBody(response);

                return Option.none();
              }

              if (response.status < 200 || response.status >= 300) {
                yield* releaseResponseBody(response);

                return yield* new StorageError({
                  detail: `S3 GET returned HTTP ${response.status}.`,
                  reason: response.status >= 500 ? "unavailable" : "failed",
                });
              }

              const buffer = yield* response.arrayBuffer.pipe(
                Effect.mapError((cause) => toStorageError("GET", cause))
              );

              return Option.some({
                body: new Uint8Array(buffer),
                contentType:
                  response.headers["content-type"] ??
                  "application/octet-stream",
              });
            })
          ),

        put: (key, body, contentType) =>
          withRequestTimeout(
            "PUT",
            Effect.gen(function* putObject() {
              const response = yield* signAndSend(
                "PUT",
                key,
                body,
                contentType
              );

              yield* releaseResponseBody(response);

              if (response.status >= 200 && response.status < 300) {
                return;
              }

              return yield* new StorageError({
                detail: `S3 PUT returned HTTP ${response.status}.`,
                reason: response.status >= 500 ? "unavailable" : "failed",
              });
            })
          ),
      };
    })
  );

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
