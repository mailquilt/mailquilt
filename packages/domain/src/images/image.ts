import { Schema } from "effect";

import { ImageIdSchema } from "../ids.ts";
import type { ImageId, OrganizationId } from "../ids.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** Maximum uploaded image size: 5 MiB (`docs/security.md`). */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Maximum raw filename length accepted on upload. */
export const MAX_IMAGE_FILENAME_LENGTH = 255;

const MAX_SANITIZED_BASENAME_LENGTH = 100;

const IMAGE_CONTENT_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;

export const ImageContentTypeSchema = Schema.Literals(IMAGE_CONTENT_TYPES);

export type ImageContentType = typeof ImageContentTypeSchema.Type;

/** Optional filename provided when uploading an image. */
export const ImageFilename = Schema.Trim.pipe(
  Schema.check(
    Schema.isNonEmpty({ message: "Enter a filename." }),
    Schema.isMaxLength(MAX_IMAGE_FILENAME_LENGTH, {
      message: `A filename is at most ${MAX_IMAGE_FILENAME_LENGTH} characters.`,
    }),
    noNulCharacters
  )
);

const EXTENSION_BY_CONTENT_TYPE: Readonly<Record<ImageContentType, string>> = {
  "image/gif": "gif",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

const GIF87A_MAGIC = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61] as const;

const GIF89A_MAGIC = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61] as const;

const RIFF_MAGIC = [0x52, 0x49, 0x46, 0x46] as const;

const WEBP_MAGIC = [0x57, 0x45, 0x42, 0x50] as const;

const matchesBytesAt = (
  bytes: Uint8Array,
  offset: number,
  expected: readonly number[]
) => {
  if (bytes.length < offset + expected.length) {
    return false;
  }

  for (let index = 0; index < expected.length; index += 1) {
    if (bytes[offset + index] !== expected[index]) {
      return false;
    }
  }

  return true;
};

/**
 * Sniffs the true image MIME type from magic bytes only, never trusting
 * client-supplied headers or file extensions. Accepts PNG, JPEG, GIF, and WebP
 * and rejects SVG, XML, HTML, scripts, and all other payloads.
 */
export const sniffImageContentType = (bytes: Uint8Array) => {
  if (bytes.length === 0) {
    return null;
  }

  if (matchesBytesAt(bytes, 0, PNG_MAGIC)) {
    return "image/png" as const;
  }

  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg" as const;
  }

  if (
    matchesBytesAt(bytes, 0, GIF87A_MAGIC) ||
    matchesBytesAt(bytes, 0, GIF89A_MAGIC)
  ) {
    return "image/gif" as const;
  }

  if (
    bytes.length >= 12 &&
    matchesBytesAt(bytes, 0, RIFF_MAGIC) &&
    matchesBytesAt(bytes, 8, WEBP_MAGIC)
  ) {
    return "image/webp" as const;
  }

  return null;
};

const PATH_SEPARATOR = /[/\\]/u;
const UNSAFE_FILENAME_CHARS = /[^A-Za-z0-9._-]+/gu;
const TRAILING_EXTENSION = /\.[A-Za-z0-9]+$/u;

const isEdgeFilenameChar = (char: string) =>
  char === "." || char === "_" || char === "-";

const trimEdgeDotsAndDashes = (value: string) => {
  let start = 0;
  let end = value.length;

  while (start < end && isEdgeFilenameChar(value[start] ?? "")) {
    start += 1;
  }

  while (end > start && isEdgeFilenameChar(value[end - 1] ?? "")) {
    end -= 1;
  }

  return value.slice(start, end);
};

/**
 * Sanitizes an uploaded filename to a safe ASCII basename with the extension
 * matching the sniffed content type, so it can safely appear in
 * `Content-Disposition: inline; filename="..."`.
 */
export const sanitizeImageFilename = (
  raw: string | null | undefined,
  contentType: ImageContentType
) => {
  const ext = EXTENSION_BY_CONTENT_TYPE[contentType];
  const leaf = (raw ?? "").trim().split(PATH_SEPARATOR).at(-1) ?? "";
  const withoutExtension = leaf.replace(TRAILING_EXTENSION, "");

  const cleaned = trimEdgeDotsAndDashes(
    withoutExtension.replaceAll(UNSAFE_FILENAME_CHARS, "-")
  ).slice(0, MAX_SANITIZED_BASENAME_LENGTH);

  return cleaned === "" ? `image.${ext}` : `${cleaned}.${ext}`;
};

/** Object storage key namespaced under the owning Organization. */
export const imageStorageKey = (
  organizationId: OrganizationId,
  imageId: ImageId
) => `organizations/${organizationId}/images/${imageId}`;

/** Public path at which an uploaded image is served. */
export const imagePublicPath = (
  organizationId: OrganizationId,
  imageId: ImageId
) => `/images/${organizationId}/${imageId}`;

/** One uploaded image belonging to an Organization. */
export class Image extends Schema.Class<Image>("Image")({
  byteSize: Schema.Int,
  contentType: ImageContentTypeSchema,
  createdAt: Schema.DateTimeUtc,
  filename: ImageFilename,
  id: ImageIdSchema,
  url: Schema.NonEmptyString,
}) {}

/** One page of an Organization's uploaded images, newest first (ADR 0008). */
export class ImagePage extends Schema.Class<ImagePage>("ImagePage")({
  items: Schema.Array(Image),
  next: Schema.NullOr(ImageIdSchema),
  previous: Schema.NullOr(ImageIdSchema),
  start: Schema.Int,
  total: Schema.Int,
  totalCapped: Schema.optionalKey(Schema.Boolean),
}) {}
