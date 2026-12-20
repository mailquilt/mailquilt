import { MailquiltApi } from "@repo/contract";
import {
  deleteImage,
  getPublicImage,
  listImages,
  serveImage,
  uploadImage,
} from "@repo/core";
import { ImageIdSchema, OrganizationIdSchema } from "@repo/domain";
import { Effect, Option, Schema, Stream } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";

const decodeOrganizationId = Schema.decodeUnknownOption(OrganizationIdSchema);
const decodeImageId = Schema.decodeUnknownOption(ImageIdSchema);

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
        uploadImage(query.filename ?? null, Stream.orDie(payload)).pipe(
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

const matchesIfNoneMatch = (header: string | undefined, etag: string) => {
  if (header === undefined) {
    return false;
  }

  const trimmed = header.trim();

  if (trimmed === "*") {
    return true;
  }

  for (const part of trimmed.split(",")) {
    const candidate = part.trim().replace(/^W\//u, "");

    if (candidate === etag) {
      return true;
    }
  }

  return false;
};

const serveUploadedImage = Effect.gen(function* serveUploadedImageHandler() {
  const params = yield* HttpRouter.params;
  const request = yield* HttpServerRequest.HttpServerRequest;
  const organizationId = decodeOrganizationId(params.organizationId);
  const imageId = decodeImageId(params.imageId);

  if (Option.isNone(organizationId) || Option.isNone(imageId)) {
    return HttpServerResponse.empty({ status: 404 });
  }

  const etag = `"${imageId.value}"`;
  const ifNoneMatch = request.headers["if-none-match"];

  if (matchesIfNoneMatch(ifNoneMatch, etag)) {
    return yield* getPublicImage(organizationId.value, imageId.value).pipe(
      Effect.as(
        HttpServerResponse.empty({
          headers: {
            "cache-control": "public, max-age=31536000, immutable",
            "content-security-policy": "default-src 'none'; sandbox",
            etag,
          },
          status: 304,
        })
      ),
      Effect.catchTag("ImageNotFound", () =>
        Effect.succeed(HttpServerResponse.empty({ status: 404 }))
      )
    );
  }

  return yield* serveImage(organizationId.value, imageId.value).pipe(
    Effect.map((image) =>
      HttpServerResponse.uint8Array(image.body, {
        contentType: image.contentType,
        headers: {
          "cache-control": "public, max-age=31536000, immutable",
          "content-disposition": `inline; filename="${image.filename}"`,
          "content-security-policy": "default-src 'none'; sandbox",
          etag,
          "x-content-type-options": "nosniff",
        },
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
 * Public email-embeddable image serving route. Checks both `organizationId`
 * and `imageId` together so Organization B cannot serve Organization A's image
 * under Organization B's path, and always sets `X-Content-Type-Options: nosniff`,
 * `Content-Disposition`, the sniffed `Content-Type`, and a sandboxed CSP.
 */
export const ImageServeRoutes = HttpRouter.add(
  "GET",
  "/images/:organizationId/:imageId",
  serveUploadedImage
);
