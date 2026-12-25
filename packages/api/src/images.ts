import { MailquiltApi } from "@repo/contract";
import {
  consumeRateLimit,
  deleteImage,
  getCachedPublicImage,
  getPublicImage,
  ImageCache,
  ImageCacheConfig,
  listImages,
  makeImageCache,
  serveImageStream,
  uploadImage,
} from "@repo/core";
import { ImageIdSchema, OrganizationIdSchema, RateLimited } from "@repo/domain";
import type { OrganizationId } from "@repo/domain";
import {
  Duration,
  Effect,
  Layer,
  Option,
  Schema,
  Semaphore,
  Stream,
} from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";
import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { matchesIfNoneMatch } from "./http-cache.ts";

const IMAGE_UPLOAD_LIMIT = {
  max: 30,
  window: Duration.minutes(10),
} as const;

const MAX_CONCURRENT_IMAGE_UPLOADS_PER_ORG = 2;
const IMAGE_UPLOAD_BUSY_RETRY_AFTER_SECONDS = 5;

const IMAGE_UPLOAD_SEMAPHORE = Semaphore.makeUnsafe(4);
const activeImageUploadsByOrg = new Map<OrganizationId, number>();

const acquireOrgImageUploadSlot = (organizationId: OrganizationId) =>
  Effect.suspend(() => {
    const inFlight = activeImageUploadsByOrg.get(organizationId) ?? 0;

    if (inFlight >= MAX_CONCURRENT_IMAGE_UPLOADS_PER_ORG) {
      return Effect.fail(
        new RateLimited({
          retryAfterSeconds: IMAGE_UPLOAD_BUSY_RETRY_AFTER_SECONDS,
        })
      );
    }

    activeImageUploadsByOrg.set(organizationId, inFlight + 1);

    return Effect.succeed(inFlight);
  });

const releaseOrgImageUploadSlot = (organizationId: OrganizationId) =>
  Effect.sync(() => {
    const next = (activeImageUploadsByOrg.get(organizationId) ?? 1) - 1;

    if (next <= 0) {
      activeImageUploadsByOrg.delete(organizationId);
    } else {
      activeImageUploadsByOrg.set(organizationId, next);
    }
  });

const decodeOrganizationId = Schema.decodeUnknownOption(OrganizationIdSchema);
const decodeImageId = Schema.decodeUnknownOption(ImageIdSchema);

const IMAGE_CACHE_CONTROL = "public, max-age=31536000, immutable";
const IMAGE_CSP = "default-src 'none'; sandbox";

/** An Organization's uploaded images, for its members or scoped API keys (ADR 0007). */
export const ImagesHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "images",
  (handlers) =>
    handlers
      .handle("list", ({ params, query }) =>
        listImages(query).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:read",
          })
        )
      )
      .handle("upload", ({ params, payload, query }) =>
        consumeRateLimit(
          `image-upload:org:${params.organizationId}`,
          IMAGE_UPLOAD_LIMIT
        ).pipe(
          Effect.andThen(
            Effect.acquireUseRelease(
              acquireOrgImageUploadSlot(params.organizationId),
              () =>
                IMAGE_UPLOAD_SEMAPHORE.withPermitsIfAvailable(1)(
                  uploadImage(query.filename ?? null, Stream.orDie(payload))
                ).pipe(
                  Effect.flatMap((result) =>
                    Option.isSome(result)
                      ? Effect.succeed(result.value)
                      : Effect.fail(
                          new RateLimited({
                            retryAfterSeconds:
                              IMAGE_UPLOAD_BUSY_RETRY_AFTER_SECONDS,
                          })
                        )
                  )
                ),
              () => releaseOrgImageUploadSlot(params.organizationId)
            )
          ),
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: IMAGE_UPLOAD_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("remove", ({ params }) =>
        deleteImage(params.imageId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
);

const notModifiedResponse = (etag: string) =>
  HttpServerResponse.empty({
    headers: {
      "cache-control": IMAGE_CACHE_CONTROL,
      "content-security-policy": IMAGE_CSP,
      etag,
    },
    status: 304,
  });

const imageHeaders = (filename: string, etag: string) => ({
  "cache-control": IMAGE_CACHE_CONTROL,
  "content-disposition": `inline; filename="${filename}"`,
  "content-security-policy": IMAGE_CSP,
  etag,
  "x-content-type-options": "nosniff",
});

const headResponse = (
  contentType: string,
  byteSize: number,
  filename: string,
  etag: string
) =>
  HttpServerResponse.empty({
    headers: {
      ...imageHeaders(filename, etag),
      "content-length": String(byteSize),
      "content-type": contentType,
    },
    status: 200,
  });

const serveUploadedImage = Effect.gen(function* serveUploadedImageHandler() {
  const params = yield* HttpRouter.params;
  const request = yield* HttpServerRequest.HttpServerRequest;
  const headOnly = request.method === "HEAD";
  const organizationId = decodeOrganizationId(params.organizationId);
  const imageId = decodeImageId(params.imageId);

  if (Option.isNone(organizationId) || Option.isNone(imageId)) {
    return HttpServerResponse.empty({ status: 404 });
  }

  const etag = `"${imageId.value}"`;

  const isNotModified = matchesIfNoneMatch(
    request.headers["if-none-match"],
    etag
  );

  const cached = yield* getCachedPublicImage(
    organizationId.value,
    imageId.value
  );

  if (Option.isSome(cached)) {
    if (isNotModified) {
      return notModifiedResponse(etag);
    }

    if (headOnly) {
      return headResponse(
        cached.value.contentType,
        cached.value.byteSize,
        cached.value.filename,
        etag
      );
    }

    return HttpServerResponse.uint8Array(cached.value.body, {
      contentType: cached.value.contentType,
      headers: imageHeaders(cached.value.filename, etag),
      status: 200,
    });
  }

  if (isNotModified || headOnly) {
    return yield* getPublicImage(organizationId.value, imageId.value).pipe(
      Effect.map((record) =>
        isNotModified
          ? notModifiedResponse(etag)
          : headResponse(
              record.contentType,
              record.byteSize,
              record.filename,
              etag
            )
      ),
      Effect.catchTag("ImageNotFound", () =>
        Effect.succeed(HttpServerResponse.empty({ status: 404 }))
      )
    );
  }

  return yield* serveImageStream(organizationId.value, imageId.value).pipe(
    Effect.map((image) =>
      image.kind === "buffered"
        ? HttpServerResponse.uint8Array(image.body, {
            contentType: image.contentType,
            headers: imageHeaders(image.filename, etag),
            status: 200,
          })
        : HttpServerResponse.stream(image.body, {
            contentLength: image.byteSize,
            contentType: image.contentType,
            headers: imageHeaders(image.filename, etag),
            status: 200,
          })
    ),
    Effect.catchTag("ImageNotFound", () =>
      Effect.succeed(HttpServerResponse.empty({ status: 404 }))
    ),
    Effect.catchTag("StorageUnavailable", () =>
      Effect.succeed(HttpServerResponse.empty({ status: 503 }))
    )
  );
});

/**
 * Route-scoped middleware that provides a shared bounded `ImageCache` per
 * router instance unless a caller already supplied one in request context.
 * Uses `ImageCacheConfig` from the layer context when available.
 */
export const DefaultImageCacheMiddleware = HttpRouter.middleware(
  Effect.gen(function* makeDefaultImageCacheMiddleware() {
    const config = yield* Effect.serviceOption(ImageCacheConfig);

    const cache = makeImageCache(
      Option.isSome(config)
        ? { maxBytes: config.value.maxBytes, ttlMs: config.value.ttlMs }
        : undefined
    );

    return <E, R>(
      httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
    ) =>
      Effect.serviceOption(ImageCache).pipe(
        Effect.flatMap((existing) =>
          Option.isSome(existing)
            ? httpEffect
            : httpEffect.pipe(Effect.provideService(ImageCache, cache))
        )
      );
  })
).layer;

/**
 * Public email-embeddable image serving routes (`GET` and `HEAD`). Checks both
 * `organizationId` and `imageId` together so Organization B cannot serve
 * Organization A's image under Organization B's path, and always sets
 * `X-Content-Type-Options: nosniff`, `Content-Disposition`, the sniffed
 * `Content-Type`, and a sandboxed CSP.
 */
export const ImageServeRoutes = HttpRouter.add(
  "GET",
  "/images/:organizationId/:imageId",
  serveUploadedImage
).pipe(Layer.provide(DefaultImageCacheMiddleware));
