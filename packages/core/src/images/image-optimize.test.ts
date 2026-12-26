import { crc32, deflateSync } from "node:zlib";

import { assert, describe, it } from "@effect/vitest";
import { OrganizationIdSchema } from "@repo/domain";
import { DateTime, Effect, Layer, Option, Stream } from "effect";
import jpeg from "jpeg-js";

import { PublicPagesUrl } from "../instance/instance-config.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { inspectJpeg } from "./image-jpeg.ts";
import { optimizeUploadedImage } from "./image-optimize.ts";
import { encodePng, inspectPng } from "./image-png.ts";
import {
  computeTargetDimensions,
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_HEIGHT,
  MAX_IMAGE_PIXELS,
  MAX_IMAGE_WIDTH,
  validateImageDimensions,
} from "./image-resize.ts";
import { Images, uploadImage } from "./images.ts";
import { Storage } from "./storage.ts";
import {
  makeTestJpeg,
  makeTestPng,
  VALID_TINY_GIF,
  VALID_TINY_JPEG,
  VALID_TINY_PNG,
  VALID_TINY_WEBP,
} from "./test-images.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const PNG_SIG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

const utf8 = (text: string) => new TextEncoder().encode(text);

const concatBytes = (parts: readonly Uint8Array[]) => {
  let total = 0;

  for (const part of parts) {
    total += part.byteLength;
  }

  const out = new Uint8Array(total);
  let offset = 0;

  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }

  return out;
};

const makeRawPngChunk = (type: string, data: Uint8Array) => {
  const chunk = new Uint8Array(12 + data.byteLength);
  const view = new DataView(chunk.buffer);

  view.setUint32(0, data.byteLength, false);
  chunk[4] = type.codePointAt(0) ?? 0;
  chunk[5] = type.codePointAt(1) ?? 0;
  chunk[6] = type.codePointAt(2) ?? 0;
  chunk[7] = type.codePointAt(3) ?? 0;
  chunk.set(data, 8);
  view.setUint32(
    8 + data.byteLength,
    crc32(chunk.subarray(4, 8 + data.byteLength)),
    false
  );

  return chunk;
};

const injectPngChunksBeforeIend = (
  png: Uint8Array,
  extraChunks: readonly Uint8Array[]
) => {
  const iendOffset = png.byteLength - 12;

  return concatBytes([
    png.subarray(0, iendOffset),
    ...extraChunks,
    png.subarray(iendOffset),
  ]);
};

const makeIndexedPng = (width: number, height: number) => {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);

  view.setUint32(0, width, false);
  view.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 3;

  const plte = new Uint8Array([255, 0, 0, 0, 255, 0]);
  const trns = new Uint8Array([255, 128]);
  const scanlines = new Uint8Array(height * (1 + width));

  for (let y = 0; y < height; y += 1) {
    const base = y * (1 + width);

    scanlines[base] = 0;

    for (let x = 0; x < width; x += 1) {
      scanlines[base + 1 + x] = (x + y) % 2;
    }
  }

  const idat = deflateSync(scanlines, { level: 9 });

  return concatBytes([
    PNG_SIG,
    makeRawPngChunk("IHDR", ihdr),
    makeRawPngChunk("PLTE", plte),
    makeRawPngChunk("tRNS", trns),
    makeRawPngChunk(
      "IDAT",
      new Uint8Array(idat.buffer, idat.byteOffset, idat.byteLength)
    ),
    makeRawPngChunk("IEND", new Uint8Array(0)),
  ]);
};

const makeExifApp1Segment = (orientation: number, gpsNote: string) => {
  const noteBytes = utf8(gpsNote);
  const tiffLength = 8 + 2 + 12 + 4 + noteBytes.byteLength;
  const payload = new Uint8Array(6 + tiffLength);
  const view = new DataView(payload.buffer);

  payload.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 0);
  payload[6] = 0x49;
  payload[7] = 0x49;
  view.setUint16(8, 42, true);
  view.setUint32(10, 8, true);
  view.setUint16(14, 1, true);
  view.setUint16(16, 0x01_12, true);
  view.setUint16(18, 3, true);
  view.setUint32(20, 1, true);
  view.setUint16(24, orientation, true);
  view.setUint32(28, 0, true);
  payload.set(noteBytes, 32);

  const segment = new Uint8Array(4 + payload.byteLength);
  const segView = new DataView(segment.buffer);

  segment[0] = 0xff;
  segment[1] = 0xe1;
  segView.setUint16(2, payload.byteLength + 2, false);
  segment.set(payload, 4);

  return segment;
};

const makeComSegment = (comment: string) => {
  const data = utf8(comment);
  const segment = new Uint8Array(4 + data.byteLength);
  const view = new DataView(segment.buffer);

  segment[0] = 0xff;
  segment[1] = 0xfe;
  view.setUint16(2, data.byteLength + 2, false);
  segment.set(data, 4);

  return segment;
};

const injectJpegSegmentsAfterSoi = (
  jpegBytes: Uint8Array,
  segments: readonly Uint8Array[]
) =>
  concatBytes([jpegBytes.subarray(0, 2), ...segments, jpegBytes.subarray(2)]);

const containsAscii = (bytes: Uint8Array, needle: string) => {
  const pattern = utf8(needle);

  if (pattern.byteLength === 0 || pattern.byteLength > bytes.byteLength) {
    return false;
  }

  for (
    let start = 0;
    start <= bytes.byteLength - pattern.byteLength;
    start += 1
  ) {
    let matched = true;

    for (let idx = 0; idx < pattern.byteLength; idx += 1) {
      if (bytes[start + idx] !== pattern[idx]) {
        matched = false;
        break;
      }
    }

    if (matched) {
      return true;
    }
  }

  return false;
};

const makeAnimatedGif = () =>
  new Uint8Array([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x02, 0x00, 0x02, 0x00, 0x80, 0x00,
    0x00, 0xff, 0x00, 0x00, 0x00, 0x00, 0xff, 0x21, 0xff, 0x0b, 0x4e, 0x45,
    0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30, 0x03, 0x01, 0x00,
    0x00, 0x00, 0x21, 0xf9, 0x04, 0x04, 0x0a, 0x00, 0x00, 0x00, 0x2c, 0x00,
    0x00, 0x00, 0x00, 0x02, 0x00, 0x02, 0x00, 0x00, 0x02, 0x02, 0x4c, 0x01,
    0x00, 0x21, 0xf9, 0x04, 0x04, 0x0a, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00,
    0x00, 0x00, 0x02, 0x00, 0x02, 0x00, 0x00, 0x02, 0x02, 0x4c, 0x01, 0x00,
    0x3b,
  ]);

const makeWebpChunk = (type: string, data: Uint8Array) => {
  const paddedLength = data.byteLength + (data.byteLength % 2);
  const out = new Uint8Array(8 + paddedLength);
  const view = new DataView(out.buffer);

  out[0] = type.codePointAt(0) ?? 0;
  out[1] = type.codePointAt(1) ?? 0;
  out[2] = type.codePointAt(2) ?? 0;
  out[3] = type.codePointAt(3) ?? 0;
  view.setUint32(4, data.byteLength, true);
  out.set(data, 8);

  return out;
};

const makeWebpContainer = (chunks: readonly Uint8Array[]) => {
  let payloadSize = 4;

  for (const chunk of chunks) {
    payloadSize += chunk.byteLength;
  }

  const header = new Uint8Array(12);
  const view = new DataView(header.buffer);

  header.set(utf8("RIFF"), 0);
  view.setUint32(4, payloadSize, true);
  header.set(utf8("WEBP"), 8);

  return concatBytes([header, ...chunks]);
};

const makeVp8xChunk = (width: number, height: number, flags: number) => {
  const data = new Uint8Array(10);
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;

  data[0] = flags;
  data[4] = wMinus1 % 256;
  data[5] = Math.floor(wMinus1 / 256) % 256;
  data[6] = Math.floor(wMinus1 / 65_536) % 256;
  data[7] = hMinus1 % 256;
  data[8] = Math.floor(hMinus1 / 256) % 256;
  data[9] = Math.floor(hMinus1 / 65_536) % 256;

  return makeWebpChunk("VP8X", data);
};

describe("image dimension limits and aspect-ratio computation", () => {
  it("computes aspect-ratio-preserving downscale targets and never upscales small images", () => {
    assert.deepStrictEqual(computeTargetDimensions(400, 300), {
      height: 300,
      resized: false,
      width: 400,
    });

    assert.deepStrictEqual(computeTargetDimensions(3200, 1600), {
      height: 800,
      resized: true,
      width: MAX_IMAGE_WIDTH,
    });

    assert.deepStrictEqual(computeTargetDimensions(1000, 8000), {
      height: MAX_IMAGE_HEIGHT,
      resized: true,
      width: 500,
    });

    assert.isNull(validateImageDimensions(1600, 1200));
    assert.isNotNull(validateImageDimensions(0, 100));
    assert.isNotNull(validateImageDimensions(MAX_IMAGE_DIMENSION + 1, 10));
    assert.isNotNull(validateImageDimensions(6000, 6000));
    assert.isAbove(6000 * 6000, MAX_IMAGE_PIXELS);
  });
});

describe("PNG upload optimization", () => {
  it.effect(
    "downscales oversized PNGs while preserving aspect ratio and alpha transparency",
    () =>
      Effect.gen(function* testOversizedTransparentPng() {
        const width = 2400;
        const height = 1200;
        const rgba = new Uint8Array(width * height * 4);

        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const idx = (y * width + x) * 4;
            const isLeftHalf = x < width / 2;

            rgba[idx] = isLeftHalf ? 220 : 20;
            rgba[idx + 1] = 80;
            rgba[idx + 2] = isLeftHalf ? 30 : 200;
            rgba[idx + 3] = isLeftHalf ? 128 : 255;
          }
        }

        const original = encodePng(rgba, width, height);
        const result = yield* optimizeUploadedImage(original, "image/png");

        assert.strictEqual(result.contentType, "image/png");
        assert.strictEqual(result.width, MAX_IMAGE_WIDTH);
        assert.strictEqual(result.height, 800);
        assert.isTrue(result.optimized);

        const inspected = inspectPng(result.bytes);

        assert.isTrue(inspected.ok);

        if (!inspected.ok) {
          return;
        }

        assert.strictEqual(inspected.value.width, MAX_IMAGE_WIDTH);
        assert.strictEqual(inspected.value.height, 800);

        const leftPixelIdx = (400 * MAX_IMAGE_WIDTH + 100) * 4;
        const rightPixelIdx = (400 * MAX_IMAGE_WIDTH + 1400) * 4;

        assert.strictEqual(inspected.value.rgba[leftPixelIdx + 3], 128);
        assert.strictEqual(inspected.value.rgba[leftPixelIdx], 220);
        assert.strictEqual(inspected.value.rgba[rightPixelIdx + 3], 255);
        assert.strictEqual(inspected.value.rgba[rightPixelIdx + 2], 200);
      })
  );

  it.effect(
    "strips tEXt, iTXt, and eXIf metadata chunks from PNGs without upscaling small images",
    () =>
      Effect.gen(function* testPngMetadataStrip() {
        const base = makeTestPng(120, 80);

        const withMeta = injectPngChunksBeforeIend(base, [
          makeRawPngChunk("tEXt", utf8("Author\0Secret Photographer")),
          makeRawPngChunk("iTXt", utf8("Comment\0\0\0\0\0GPS 37.77,-122.41")),
          makeRawPngChunk("eXIf", utf8("Exif\0\0CAMERA-SERIAL-9999")),
        ]);

        const result = yield* optimizeUploadedImage(withMeta, "image/png");

        assert.strictEqual(result.width, 120);
        assert.strictEqual(result.height, 80);
        assert.isBelow(result.bytes.byteLength, withMeta.byteLength);
        assert.isFalse(containsAscii(result.bytes, "Secret Photographer"));
        assert.isFalse(containsAscii(result.bytes, "GPS 37.77"));
        assert.isFalse(containsAscii(result.bytes, "CAMERA-SERIAL-9999"));

        const inspected = inspectPng(result.bytes);

        assert.isTrue(inspected.ok);

        if (inspected.ok) {
          assert.notInclude(inspected.value.chunkTypes, "tEXt");
          assert.notInclude(inspected.value.chunkTypes, "iTXt");
          assert.notInclude(inspected.value.chunkTypes, "eXIf");
        }
      })
  );

  it.effect(
    "does not inflate an already-compact indexed PNG with no metadata",
    () =>
      Effect.gen(function* testPngNoInflation() {
        const indexed = makeIndexedPng(64, 64);
        const result = yield* optimizeUploadedImage(indexed, "image/png");

        assert.strictEqual(result.width, 64);
        assert.strictEqual(result.height, 64);
        assert.isAtMost(result.bytes.byteLength, indexed.byteLength);
      })
  );

  it.effect(
    "preserves animated PNG (APNG) chunks while stripping ancillary metadata",
    () =>
      Effect.gen(function* testApngPassthrough() {
        const actlData = new Uint8Array(8);

        new DataView(actlData.buffer).setUint32(0, 2, false);

        const apng = injectPngChunksBeforeIend(VALID_TINY_PNG, [
          makeRawPngChunk("acTL", actlData),
          makeRawPngChunk("tEXt", utf8("Author\0Sensitive")),
        ]);

        const result = yield* optimizeUploadedImage(apng, "image/png");
        const inspected = inspectPng(result.bytes);

        assert.isTrue(inspected.ok);

        if (inspected.ok) {
          assert.isTrue(inspected.value.isAnimated);
          assert.include(inspected.value.chunkTypes, "acTL");
          assert.notInclude(inspected.value.chunkTypes, "tEXt");
        }
      })
  );
});

describe("JPEG upload optimization", () => {
  it.effect(
    "downscales oversized JPEGs, strips EXIF/GPS/COM markers, and shrinks payload size",
    () =>
      Effect.gen(function* testOversizedJpeg() {
        const rawJpeg = makeTestJpeg(2400, 1200, 96);

        const withExif = injectJpegSegmentsAfterSoi(rawJpeg, [
          makeExifApp1Segment(1, "GPS:37.7749,-122.4194;iPhone16Pro"),
          makeComSegment("Confidential camera note"),
        ]);

        const result = yield* optimizeUploadedImage(withExif, "image/jpeg");

        assert.strictEqual(result.contentType, "image/jpeg");
        assert.strictEqual(result.width, MAX_IMAGE_WIDTH);
        assert.strictEqual(result.height, 800);
        assert.isBelow(result.bytes.byteLength, withExif.byteLength);
        assert.isFalse(containsAscii(result.bytes, "37.7749"));
        assert.isFalse(containsAscii(result.bytes, "iPhone16Pro"));
        assert.isFalse(containsAscii(result.bytes, "Confidential camera note"));

        const inspected = inspectJpeg(result.bytes);

        assert.isTrue(inspected.ok);

        if (inspected.ok) {
          assert.strictEqual(inspected.value.width, MAX_IMAGE_WIDTH);
          assert.strictEqual(inspected.value.height, 800);
          assert.isFalse(inspected.value.hasStrippableMetadata);
        }
      })
  );

  it.effect(
    "applies EXIF Orientation 6 before stripping EXIF so portrait phone photos stay upright",
    () =>
      Effect.gen(function* testJpegExifOrientation() {
        const rawLandscape = makeTestJpeg(160, 80, 90);

        const portraitExif = injectJpegSegmentsAfterSoi(rawLandscape, [
          makeExifApp1Segment(6, "GPS:51.5074,-0.1278"),
        ]);

        const result = yield* optimizeUploadedImage(portraitExif, "image/jpeg");

        assert.strictEqual(result.width, 80);
        assert.strictEqual(result.height, 160);
        assert.isFalse(containsAscii(result.bytes, "51.5074"));

        const inspected = inspectJpeg(result.bytes);

        assert.isTrue(inspected.ok);

        if (inspected.ok) {
          assert.strictEqual(inspected.value.width, 80);
          assert.strictEqual(inspected.value.height, 160);
          assert.strictEqual(inspected.value.orientation, 1);
          assert.isFalse(inspected.value.hasStrippableMetadata);
        }
      })
  );

  it.effect(
    "never inflates an already heavily compressed small JPEG while still stripping EXIF when present",
    () =>
      Effect.gen(function* testJpegNoInflation() {
        const lowQuality = makeTestJpeg(320, 200, 35);

        const cleanResult = yield* optimizeUploadedImage(
          lowQuality,
          "image/jpeg"
        );

        assert.strictEqual(cleanResult.width, 320);
        assert.strictEqual(cleanResult.height, 200);
        assert.isAtMost(cleanResult.bytes.byteLength, lowQuality.byteLength);

        const lowQualityWithExif = injectJpegSegmentsAfterSoi(lowQuality, [
          makeExifApp1Segment(1, "GPS:48.8566,2.3522"),
        ]);

        const strippedResult = yield* optimizeUploadedImage(
          lowQualityWithExif,
          "image/jpeg"
        );

        assert.isFalse(containsAscii(strippedResult.bytes, "48.8566"));
        assert.isAtMost(strippedResult.bytes.byteLength, lowQuality.byteLength);
      })
  );
});

describe("GIF and WebP upload handling", () => {
  it.effect(
    "passes animated GIFs through byte-for-byte untouched without breaking animation frames",
    () =>
      Effect.gen(function* testAnimatedGifPassthrough() {
        const animatedGif = makeAnimatedGif();
        const result = yield* optimizeUploadedImage(animatedGif, "image/gif");

        assert.strictEqual(result.contentType, "image/gif");
        assert.strictEqual(result.width, 2);
        assert.strictEqual(result.height, 2);
        assert.deepStrictEqual([...result.bytes], [...animatedGif]);
      })
  );

  it.effect(
    "passes animated WebP untouched and strips EXIF/XMP metadata from static extended WebP",
    () =>
      Effect.gen(function* testWebpHandling() {
        const vp8lChunk = VALID_TINY_WEBP.subarray(12);

        const staticWithExif = makeWebpContainer([
          makeVp8xChunk(1, 1, 0x0c),
          vp8lChunk,
          makeWebpChunk("EXIF", utf8("Exif\0\0GPS-SECRET-WEBP")),
          makeWebpChunk("XMP ", utf8("<x:xmpmeta>PRIVATE</x:xmpmeta>")),
        ]);

        const stripped = yield* optimizeUploadedImage(
          staticWithExif,
          "image/webp"
        );

        assert.strictEqual(stripped.contentType, "image/webp");
        assert.isTrue(stripped.optimized);
        assert.isBelow(stripped.bytes.byteLength, staticWithExif.byteLength);
        assert.isFalse(containsAscii(stripped.bytes, "GPS-SECRET-WEBP"));
        assert.isFalse(containsAscii(stripped.bytes, "PRIVATE"));

        const animatedWebp = makeWebpContainer([
          makeVp8xChunk(1, 1, 0x02),
          makeWebpChunk("ANIM", new Uint8Array(6)),
          makeWebpChunk("ANMF", new Uint8Array(16)),
        ]);

        const animResult = yield* optimizeUploadedImage(
          animatedWebp,
          "image/webp"
        );

        assert.isFalse(animResult.optimized);
        assert.deepStrictEqual([...animResult.bytes], [...animatedWebp]);
      })
  );
});

describe("decompression bomb and corrupt image rejection", () => {
  it.effect(
    "rejects huge-dimension PNG, JPEG, GIF, and WebP headers before full decoding",
    () =>
      Effect.gen(function* testPixelBombRejection() {
        const ihdrBomb = new Uint8Array(13);
        const ihdrView = new DataView(ihdrBomb.buffer);

        ihdrView.setUint32(0, 20_000, false);
        ihdrView.setUint32(4, 20_000, false);
        ihdrBomb[8] = 8;
        ihdrBomb[9] = 6;

        const pngBomb = concatBytes([
          PNG_SIG,
          makeRawPngChunk("IHDR", ihdrBomb),
          makeRawPngChunk("IDAT", new Uint8Array([0x78, 0x9c, 0x03, 0x00])),
          makeRawPngChunk("IEND", new Uint8Array(0)),
        ]);

        const pngErr = yield* Effect.flip(
          optimizeUploadedImage(pngBomb, "image/png")
        );

        assert.strictEqual(pngErr._tag, "InvalidImageFile");

        const jpegBomb = new Uint8Array([
          0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x17, 0x70, 0x17, 0x70,
          0x01, 0x01, 0x11, 0x00, 0xff, 0xda, 0x00, 0x02, 0xff, 0xd9,
        ]);

        const jpegErr = yield* Effect.flip(
          optimizeUploadedImage(jpegBomb, "image/jpeg")
        );

        assert.strictEqual(jpegErr._tag, "InvalidImageFile");

        const gifBomb = new Uint8Array(VALID_TINY_GIF);
        const gifView = new DataView(gifBomb.buffer);

        gifView.setUint16(6, 12_000, true);
        gifView.setUint16(8, 12_000, true);

        const gifErr = yield* Effect.flip(
          optimizeUploadedImage(gifBomb, "image/gif")
        );

        assert.strictEqual(gifErr._tag, "InvalidImageFile");

        const webpBomb = makeWebpContainer([
          makeVp8xChunk(12_000, 12_000, 0),
          VALID_TINY_WEBP.subarray(12),
        ]);

        const webpErr = yield* Effect.flip(
          optimizeUploadedImage(webpBomb, "image/webp")
        );

        assert.strictEqual(webpErr._tag, "InvalidImageFile");
      })
  );

  it.effect(
    "rejects PNG zlib decompression bombs whose IDAT inflates past IHDR bounds",
    () =>
      Effect.gen(function* testPngZlibBomb() {
        const ihdr = new Uint8Array(13);
        const view = new DataView(ihdr.buffer);

        view.setUint32(0, 1, false);
        view.setUint32(4, 1, false);
        ihdr[8] = 8;
        ihdr[9] = 2;

        const bombPayload = deflateSync(new Uint8Array(64 * 1024), {
          level: 9,
        });

        const bombPng = concatBytes([
          PNG_SIG,
          makeRawPngChunk("IHDR", ihdr),
          makeRawPngChunk(
            "IDAT",
            new Uint8Array(
              bombPayload.buffer,
              bombPayload.byteOffset,
              bombPayload.byteLength
            )
          ),
          makeRawPngChunk("IEND", new Uint8Array(0)),
        ]);

        const err = yield* Effect.flip(
          optimizeUploadedImage(bombPng, "image/png")
        );

        assert.strictEqual(err._tag, "InvalidImageFile");
      })
  );

  it.effect(
    "rejects corrupt or truncated PNG, JPEG, GIF, and WebP payloads with InvalidImageFile",
    () =>
      Effect.gen(function* testCorruptPayloads() {
        const badCrcPng = new Uint8Array(VALID_TINY_PNG);

        badCrcPng[badCrcPng.byteLength - 1] =
          ((badCrcPng[badCrcPng.byteLength - 1] ?? 0) + 1) % 256;

        const cases = [
          [
            "truncated PNG",
            new Uint8Array([
              0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00,
              0x0d,
            ]),
            "image/png",
          ],
          ["corrupt PNG CRC", badCrcPng, "image/png"],
          [
            "truncated JPEG",
            new Uint8Array([
              0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46,
            ]),
            "image/jpeg",
          ],
          [
            "corrupt JPEG scan",
            VALID_TINY_JPEG.subarray(0, VALID_TINY_JPEG.byteLength - 20),
            "image/jpeg",
          ],
          [
            "truncated GIF",
            new Uint8Array([
              0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00,
            ]),
            "image/gif",
          ],
          [
            "truncated WebP",
            new Uint8Array([
              0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42,
              0x50, 0x56, 0x50, 0x38, 0x20,
            ]),
            "image/webp",
          ],
        ] as const;

        for (const [label, payload, contentType] of cases) {
          const error = yield* Effect.flip(
            optimizeUploadedImage(payload, contentType)
          );

          assert.strictEqual(error._tag, "InvalidImageFile", label);
        }
      })
  );
});

describe("uploadImage integration with optimization", () => {
  it.effect(
    "stores optimized bytes and records matching byteSize and contentType in Images port",
    () =>
      Effect.gen(function* testUploadImagePersistsOptimized() {
        const stored: {
          readonly body: Uint8Array;
          readonly contentType: string;
        }[] = [];

        const ports = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(PublicPagesUrl, {
            origin: "https://pages.mailquilt.test",
            separateDomain: true,
          }),
          Layer.mock(Images, {
            create: (input) =>
              Effect.succeed({
                byteSize: input.byteSize,
                contentType: input.contentType,
                createdAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
                filename: input.filename,
                id: input.id,
                organizationId: ORG_ID,
                storageKey: input.storageKey,
                uploadedByUserId: input.uploadedByUserId,
              }),
          }),
          Layer.succeed(Storage, {
            configured: true,
            delete: () => Effect.void,
            get: () => Effect.succeed(Option.none()),
            put: (_key, body, contentType) =>
              Effect.sync(() => {
                stored.push({ body, contentType });
              }),
          })
        );

        const hugeJpeg = injectJpegSegmentsAfterSoi(
          makeTestJpeg(2000, 1000, 96),
          [makeExifApp1Segment(1, "GPS:37.7749,-122.4194")]
        );

        const uploaded = yield* uploadImage(
          "hero.jpeg",
          Stream.make(hugeJpeg)
        ).pipe(Effect.provide(ports));

        assert.strictEqual(uploaded.contentType, "image/jpeg");
        assert.strictEqual(uploaded.filename, "hero.jpg");
        assert.strictEqual(stored.length, 1);

        const [saved] = stored;

        assert.isDefined(saved);

        if (saved === undefined) {
          return;
        }

        assert.strictEqual(uploaded.byteSize, saved.body.byteLength);
        assert.strictEqual(saved.contentType, "image/jpeg");
        assert.isBelow(saved.body.byteLength, hugeJpeg.byteLength);
        assert.isFalse(containsAscii(saved.body, "37.7749"));

        const decoded = jpeg.decode(saved.body, {
          formatAsRGBA: true,
          useTArray: true,
        });

        assert.strictEqual(decoded.width, MAX_IMAGE_WIDTH);
        assert.strictEqual(decoded.height, 800);
      })
  );
});
