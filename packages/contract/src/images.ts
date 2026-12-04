import {
  Image,
  ImageFilename,
  ImageIdSchema,
  ImagePage,
  MAX_IMAGE_BYTES,
} from "@repo/domain";
import { ByteSize, Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  ImageNotFoundError,
  InsufficientScopeError,
  InvalidImageFileError,
  OrganizationNotFoundError,
  RateLimitedError,
  SignInRequiredError,
  StorageUnavailableError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const imageParams = {
  ...organizationParams,
  imageId: ImageIdSchema,
};

/** Which page of uploaded images to list (ADR 0008). */
export const ImageQuery = Schema.Struct({
  after: Schema.optionalKey(ImageIdSchema),
  before: Schema.optionalKey(ImageIdSchema),
}).check(
  Schema.makeFilter(
    (query) => query.after === undefined || query.before === undefined,
    { message: "Ask for the page after one cursor or before it, not both." }
  )
);

/**
 * Uploaded images for an Organization (PNG, JPEG, GIF, and WebP up to 5 MiB).
 * File types are sniffed from magic bytes on upload; SVG and non-image files
 * are rejected.
 */
export class ImagesApi extends HttpApiGroup.make("images")
  .add(
    HttpApiEndpoint.get("list", "/organizations/:organizationId/images", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        InsufficientScopeError,
        RateLimitedError,
      ],
      params: organizationParams,
      query: ImageQuery,
      success: ImagePage,
    })
  )
  .add(
    HttpApiEndpoint.post("upload", "/organizations/:organizationId/images", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        InsufficientScopeError,
        RateLimitedError,
        InvalidImageFileError,
        StorageUnavailableError,
      ],
      params: organizationParams,
      payload: HttpApiSchema.StreamUint8Array({
        contentType: [
          "image/png",
          "image/jpeg",
          "image/gif",
          "image/webp",
          "application/octet-stream",
        ],
        maxBytes: ByteSize.bytes(MAX_IMAGE_BYTES),
      }),
      query: Schema.Struct({
        filename: Schema.optionalKey(ImageFilename),
      }),
      success: Image.pipe(HttpApiSchema.status(201)),
    })
  )
  .add(
    HttpApiEndpoint.delete(
      "remove",
      "/organizations/:organizationId/images/:imageId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientScopeError,
          RateLimitedError,
          ImageNotFoundError,
          StorageUnavailableError,
        ],
        params: imageParams,
        success: HttpApiSchema.NoContent,
      }
    )
  ) {}
