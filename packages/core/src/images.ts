import type {
  ImageContentType,
  ImageId,
  OrganizationId,
  UserId,
} from "@repo/domain";
import {
  Image,
  ImageNotFound,
  ImagePage,
  imagePublicPath,
  imageStorageKey,
  InvalidImageFile,
  MAX_IMAGE_BYTES,
  newImageId,
  sanitizeImageFilename,
  sniffImageContentType,
  StorageUnavailable,
} from "@repo/domain";
import { Context, Effect, Option, Stream } from "effect";
import type { DateTime } from "effect";
import { SecureRandom } from "effect/crypto";

import {
  CurrentOrganization,
  currentOrganizationId,
} from "./current-organization.ts";
import { CurrentUser } from "./current-user.ts";
import { scrubLogText } from "./log-scrub.ts";
import { PublicPagesUrl } from "./public-pages-url.ts";
import type { StorageError } from "./storage-error.ts";
import { Storage } from "./storage.ts";
import { bucketImageBytes, captureTelemetry } from "./telemetry-port.ts";
import { withUploadTimeouts } from "./upload-stream.ts";

/** Persisted metadata for an uploaded image. */
export interface ImageRecord {
  readonly id: ImageId;
  readonly organizationId: OrganizationId;
  readonly storageKey: string;
  readonly contentType: ImageContentType;
  readonly byteSize: number;
  readonly filename: string;
  readonly uploadedByUserId: UserId | null;
  readonly createdAt: DateTime.Utc;
}

/** One page of persisted image records, newest first (ADR 0008). */
export interface ImageRecordPage {
  readonly items: readonly ImageRecord[];
  readonly next: ImageId | null;
  readonly previous: ImageId | null;
  readonly start: number;
  readonly total: number;
}

/** Cursor pagination filter for listing an Organization's images. */
export interface ImageFilter {
  readonly after?: ImageId | undefined;
  readonly before?: ImageId | undefined;
}

/** Input to persist a validated image's metadata. */
export interface NewImageRecord {
  readonly id: ImageId;
  readonly storageKey: string;
  readonly contentType: ImageContentType;
  readonly byteSize: number;
  readonly filename: string;
  readonly uploadedByUserId: UserId | null;
}

interface ServedImage {
  readonly body: Uint8Array;
  readonly contentType: ImageContentType;
  readonly filename: string;
}

/** Port: uploaded image metadata for the current Organization. */
export class Images extends Context.Service<
  Images,
  {
    /** Persists metadata for a newly uploaded image in the current Organization. */
    readonly create: (
      input: NewImageRecord
    ) => Effect.Effect<ImageRecord, never, CurrentOrganization>;
    /** One page of the current Organization's images, newest first. */
    readonly page: (
      filter: ImageFilter
    ) => Effect.Effect<ImageRecordPage, never, CurrentOrganization>;
    /** Returns one image in the current Organization. */
    readonly get: (
      id: ImageId
    ) => Effect.Effect<ImageRecord, ImageNotFound, CurrentOrganization>;
    /** Deletes one image in the current Organization and returns its record. */
    readonly remove: (
      id: ImageId
    ) => Effect.Effect<ImageRecord, ImageNotFound, CurrentOrganization>;
  }
>()("@repo/core/Images") {}

const trimTrailingSlashes = (value: string) => {
  let end = value.length;

  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }

  return value.slice(0, end);
};

const toImage = (origin: string, record: ImageRecord) =>
  new Image({
    byteSize: record.byteSize,
    contentType: record.contentType,
    createdAt: record.createdAt,
    filename: record.filename,
    id: record.id,
    url: `${trimTrailingSlashes(origin)}${imagePublicPath(record.organizationId, record.id)}`,
  });

const STORAGE_UNAVAILABLE_DETAIL = "Image storage is temporarily unavailable.";

const STORAGE_UNCONFIGURED_DETAIL = "Object storage is not configured.";

const URL_PATTERN = /\bhttps?:\/\/[^\s)]+/giu;

const sanitizeStorageDetail = (detail: string) =>
  scrubLogText(detail.replaceAll(URL_PATTERN, "[redacted-url]"));

const handleStorageError =
  (operation: "upload" | "delete" | "read") => (error: StorageError) =>
    Effect.logWarning(`Image storage ${operation} failed`, {
      detail: sanitizeStorageDetail(error.detail),
      reason: error.reason,
    }).pipe(
      Effect.andThen(
        Effect.fail(
          new StorageUnavailable({
            detail:
              error.reason === "unconfigured"
                ? STORAGE_UNCONFIGURED_DETAIL
                : STORAGE_UNAVAILABLE_DETAIL,
          })
        )
      )
    );

const imageUploadTimeoutError = () =>
  new InvalidImageFile({
    detail: "Image upload timed out before completing.",
  });

const collectBoundedBytes = (
  stream: Stream.Stream<Uint8Array, never, never>,
  maxBytes: number
) =>
  withUploadTimeouts(stream, imageUploadTimeoutError, (timedStream) =>
    Effect.gen(function* readBoundedImageBytes() {
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;

      yield* Stream.runForEach(timedStream, (chunk) => {
        totalBytes += chunk.byteLength;

        if (totalBytes > maxBytes) {
          return Effect.fail(
            new InvalidImageFile({
              detail: `Image exceeds the maximum size of ${maxBytes} bytes.`,
            })
          );
        }

        chunks.push(chunk);

        return Effect.void;
      });

      const result = new Uint8Array(totalBytes);
      let offset = 0;

      for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
      }

      return result;
    })
  );

/**
 * Validates an uploaded image from its magic bytes (accepting only PNG, JPEG,
 * GIF, and WebP up to `MAX_IMAGE_BYTES`), stores it in `Storage` under an
 * Organization-namespaced key, and records its metadata in Postgres.
 */
export const uploadImage = (
  filename: string | null,
  stream: Stream.Stream<Uint8Array, never, never>
) =>
  Effect.gen(function* uploadOrganizationImage() {
    const bytes = yield* collectBoundedBytes(stream, MAX_IMAGE_BYTES);

    if (bytes.byteLength === 0) {
      return yield* new InvalidImageFile({
        detail: "The uploaded file is empty.",
      });
    }

    const contentType = sniffImageContentType(bytes);

    if (contentType === null) {
      return yield* new InvalidImageFile({
        detail:
          "Unsupported file type. Only PNG, JPEG, GIF, and WebP images are allowed.",
      });
    }

    const organizationId = yield* currentOrganizationId;
    const user = yield* Effect.serviceOption(CurrentUser);

    const id = yield* newImageId.pipe(
      Effect.provide(SecureRandom.layerWebCrypto)
    );

    const storageKey = imageStorageKey(organizationId, id);
    const safeFilename = sanitizeImageFilename(filename, contentType);

    const storage = yield* Storage;
    const images = yield* Images;
    const { origin } = yield* PublicPagesUrl;

    yield* storage
      .put(storageKey, bytes, contentType)
      .pipe(Effect.catchTag("StorageError", handleStorageError("upload")));

    const record = yield* images
      .create({
        byteSize: bytes.byteLength,
        contentType,
        filename: safeFilename,
        id,
        storageKey,
        uploadedByUserId: Option.match(user, {
          onNone: () => null,
          onSome: (current) => current.id,
        }),
      })
      .pipe(
        Effect.onError(() => storage.delete(storageKey).pipe(Effect.ignore))
      );

    yield* captureTelemetry({
      event: "image_uploaded",
      organizationId,
      properties: {
        mime_type: record.contentType,
        size_bucket: bucketImageBytes(record.byteSize),
      },
    });

    return toImage(origin, record);
  });

/** Lists one page of the current Organization's uploaded images, newest first. */
export const listImages = (filter: ImageFilter) =>
  Effect.gen(function* listOrganizationImages() {
    const images = yield* Images;
    const { origin } = yield* PublicPagesUrl;
    const page = yield* images.page(filter);

    return new ImagePage({
      items: page.items.map((record) => toImage(origin, record)),
      next: page.next,
      previous: page.previous,
      start: page.start,
      total: page.total,
    });
  });

/** Deletes an uploaded image belonging to the current Organization. */
export const deleteImage = (id: ImageId) =>
  Effect.gen(function* deleteOrganizationImage() {
    const images = yield* Images;
    const storage = yield* Storage;

    const record = yield* images.get(id);

    yield* storage
      .delete(record.storageKey)
      .pipe(Effect.catchTag("StorageError", handleStorageError("delete")));

    yield* images.remove(id);
  });

/**
 * Loads an uploaded image's metadata for public email-embeddable serving.
 * Scopes the lookup to `organizationId` so an image belonging to Organization A
 * cannot be matched under Organization B's path. Used to validate `If-None-Match`
 * before fetching the image body from object storage.
 */
export const getPublicImage = (
  organizationId: OrganizationId,
  imageId: ImageId
) =>
  Effect.gen(function* findPublicImage() {
    const images = yield* Images;

    return yield* images
      .get(imageId)
      .pipe(Effect.provideService(CurrentOrganization, { id: organizationId }));
  });

/**
 * Loads an uploaded image for public email-embeddable serving. Scopes the
 * database lookup to `organizationId` so an image belonging to Organization A
 * cannot be served under Organization B's path.
 */
export const serveImage = (organizationId: OrganizationId, imageId: ImageId) =>
  Effect.gen(function* serveOrganizationImage() {
    const storage = yield* Storage;
    const record = yield* getPublicImage(organizationId, imageId);

    const stored = yield* storage
      .get(record.storageKey)
      .pipe(Effect.catchTag("StorageError", handleStorageError("read")));

    if (Option.isNone(stored)) {
      return yield* new ImageNotFound({ id: imageId });
    }

    return {
      body: stored.value.body,
      contentType: record.contentType,
      filename: record.filename,
    } satisfies ServedImage;
  });
