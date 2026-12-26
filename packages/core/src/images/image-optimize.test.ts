import { deflateSync } from "node:zlib";

import { assert, describe, it } from "@effect/vitest";
import { OrganizationIdSchema } from "@repo/domain";
import { DateTime, Effect, Layer, Option, Stream } from "effect";
import jpeg from "jpeg-js";

import { PublicPagesUrl } from "../instance/instance-config.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { inspectJpeg } from "./image-jpeg.ts";
import {
  concatBytes,
  containsAscii,
  injectJpegSegmentsAfterSoi,
  injectPngChunksBeforeIend,
  makeAnimatedGif,
  makeCmykJpegWithoutApp14,
  makeComSegment,
  makeExifApp1Segment,
  makeIndexedPng,
  makeRawPng,
  makeRawPngChunk,
  makeVp8lChunkWithDimensions,
  makeVp8xChunk,
  makeWebpChunk,
  makeWebpContainer,
  PNG_SIG,
  utf8,
} from "./image-optimize.fixture.ts";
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
      }),
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- pure-JS 2400x1200 RGBA PNG encode, decode, downscale, and re-encode can exceed Vitest's 5,000ms default on 2-vCPU CI runners.
    15_000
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
      }),
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- pure-JS 2400x1200 JPEG encode, decode, downscale, and re-encode can exceed Vitest's 5,000ms default on 2-vCPU CI runners.
    15_000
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
    "preserves APP2 ICC_PROFILE segments when a JPEG is EXIF-rotated or re-encoded",
    () =>
      Effect.gen(function* testJpegIccPreservedOnReencode() {
        const rawLandscape = makeTestJpeg(160, 80, 90);
        const iccPayload = utf8("ICC_PROFILE\0\u0001\u0001DisplayP3Sample");

        const iccSegment = new Uint8Array(4 + iccPayload.byteLength);

        iccSegment[0] = 0xff;
        iccSegment[1] = 0xe2;
        new DataView(iccSegment.buffer).setUint16(
          2,
          iccPayload.byteLength + 2,
          false
        );
        iccSegment.set(iccPayload, 4);

        const withExifAndIcc = injectJpegSegmentsAfterSoi(rawLandscape, [
          makeExifApp1Segment(6, "GPS:51.5074,-0.1278"),
          iccSegment,
        ]);

        const result = yield* optimizeUploadedImage(
          withExifAndIcc,
          "image/jpeg"
        );

        assert.strictEqual(result.width, 80);
        assert.strictEqual(result.height, 160);
        assert.isFalse(containsAscii(result.bytes, "51.5074"));
        assert.isTrue(containsAscii(result.bytes, "ICC_PROFILE"));
        assert.isTrue(containsAscii(result.bytes, "DisplayP3Sample"));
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
      }),
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- pure-JS 2000x1000 JPEG encode, uploadImage downscale, re-encode, and decode can exceed Vitest's 5,000ms default on 2-vCPU CI runners.
    15_000
  );
});

describe("security and codec regression coverage", () => {
  it.effect(
    "accepts an exact MAX_IMAGE_PIXELS (12 MP) 4:4:4 JPEG and rejects 16-bit PNGs exceeding 64 MiB inflated bytes",
    () =>
      Effect.gen(function* testTwelveMpLimits() {
        const w = 4000;
        const h = 3000;

        assert.strictEqual(w * h, MAX_IMAGE_PIXELS);

        const rgba = new Uint8Array(w * h * 4);

        for (let i = 0; i < rgba.byteLength; i += 4) {
          rgba[i] = 100;
          rgba[i + 1] = 150;
          rgba[i + 2] = 200;
          rgba[i + 3] = 255;
        }

        const encoded = jpeg.encode(
          { data: rgba, height: h, width: w },
          70
        ).data;

        const twelveMpJpeg = new Uint8Array(
          encoded.buffer,
          encoded.byteOffset,
          encoded.byteLength
        );

        const result = yield* optimizeUploadedImage(twelveMpJpeg, "image/jpeg");

        assert.strictEqual(result.width, MAX_IMAGE_WIDTH);
        assert.strictEqual(result.height, 1200);
        assert.isTrue(result.optimized);

        const ihdr16Bit = new Uint8Array(13);
        const ihdrView = new DataView(ihdr16Bit.buffer);

        ihdrView.setUint32(0, w, false);
        ihdrView.setUint32(4, h, false);
        ihdr16Bit[8] = 16;
        ihdr16Bit[9] = 6;

        const png16BitBomb = concatBytes([
          PNG_SIG,
          makeRawPngChunk("IHDR", ihdr16Bit),
          makeRawPngChunk("IDAT", new Uint8Array([0x78, 0x9c, 0x03, 0x00])),
          makeRawPngChunk("IEND", new Uint8Array(0)),
        ]);

        const pngErr = yield* Effect.flip(
          optimizeUploadedImage(png16BitBomb, "image/png")
        );

        assert.strictEqual(pngErr._tag, "InvalidImageFile");
      }),
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- pure-JS 4000x3000 (12 MP) JPEG encode, decode, downscale, and re-encode can exceed Vitest's 5,000ms default on 2-vCPU CI runners.
    15_000
  );

  it.effect(
    "rejects WebP VP8X hiding oversized inner VP8L/ANMF chunks and GIF 1x1 hiding oversized 0x2C frames or bad LZW",
    () =>
      Effect.gen(function* testNestedContainerBombs() {
        const vp8xBadSize = makeWebpContainer([
          makeWebpChunk("VP8X", new Uint8Array(12)),
          VALID_TINY_WEBP.subarray(12),
        ]);

        const vp8xWithHugeVp8l = makeWebpContainer([
          makeVp8xChunk(1, 1, 0),
          makeVp8lChunkWithDimensions(16_383, 16_383),
        ]);

        const anmfHeader = new Uint8Array(16);

        anmfHeader[6] = 0xff;
        anmfHeader[7] = 0x3f;
        anmfHeader[9] = 0xff;
        anmfHeader[10] = 0x3f;

        const vp8xWithHugeAnmf = makeWebpContainer([
          makeVp8xChunk(1, 1, 0x02),
          makeWebpChunk("ANIM", new Uint8Array(6)),
          makeWebpChunk("ANMF", anmfHeader),
        ]);

        const anmfInnerBomb = makeWebpContainer([
          makeVp8xChunk(1, 1, 0x02),
          makeWebpChunk("ANIM", new Uint8Array(6)),
          makeWebpChunk(
            "ANMF",
            concatBytes([
              new Uint8Array(16),
              makeVp8lChunkWithDimensions(16_383, 16_383),
            ])
          ),
        ]);

        for (const payload of [
          vp8xBadSize,
          vp8xWithHugeVp8l,
          vp8xWithHugeAnmf,
          anmfInnerBomb,
        ]) {
          const err = yield* Effect.flip(
            optimizeUploadedImage(payload, "image/webp")
          );

          assert.strictEqual(err._tag, "InvalidImageFile");
        }

        const gifFrameBomb = new Uint8Array(VALID_TINY_GIF);
        const gifView = new DataView(gifFrameBomb.buffer);

        gifView.setUint16(24, 65_535, true);
        gifView.setUint16(26, 65_535, true);

        const gifFrameErr = yield* Effect.flip(
          optimizeUploadedImage(gifFrameBomb, "image/gif")
        );

        assert.strictEqual(gifFrameErr._tag, "InvalidImageFile");

        const gifBadLzw = new Uint8Array(VALID_TINY_GIF);

        gifBadLzw[29] = 13;

        const gifLzwErr = yield* Effect.flip(
          optimizeUploadedImage(gifBadLzw, "image/gif")
        );

        assert.strictEqual(gifLzwErr._tag, "InvalidImageFile");
      })
  );

  it.effect(
    "strips EXIF/XMP from animated WebP and truncates trailing bytes across WebP, JPEG, and PNG",
    () =>
      Effect.gen(function* testMetadataAndTrailingPolyglots() {
        const animWithMeta = concatBytes([
          makeWebpContainer([
            makeVp8xChunk(1, 1, 0x0e),
            makeWebpChunk("ANIM", new Uint8Array(6)),
            makeWebpChunk(
              "ANMF",
              concatBytes([new Uint8Array(16), VALID_TINY_WEBP.subarray(12)])
            ),
            makeWebpChunk("EXIF", utf8("Exif\0\0ANIM-GPS-SECRET")),
            makeWebpChunk("XMP ", utf8("<x:xmpmeta>ANIM-XMP</x:xmpmeta>")),
          ]),
          utf8("TRAILING-WEBP-SECRET"),
        ]);

        const webpRes = yield* optimizeUploadedImage(
          animWithMeta,
          "image/webp"
        );

        assert.isTrue(webpRes.optimized);
        assert.isFalse(containsAscii(webpRes.bytes, "ANIM-GPS-SECRET"));
        assert.isFalse(containsAscii(webpRes.bytes, "ANIM-XMP"));
        assert.isFalse(containsAscii(webpRes.bytes, "TRAILING-WEBP-SECRET"));
        assert.isTrue(containsAscii(webpRes.bytes, "ANIM"));
        assert.isTrue(containsAscii(webpRes.bytes, "ANMF"));
        assert.strictEqual(webpRes.bytes[20], 0x02);

        const simpleWebpWithExifAndTrailer = concatBytes([
          makeWebpContainer([
            VALID_TINY_WEBP.subarray(12),
            makeWebpChunk("EXIF", utf8("SIMPLE-WEBP-EXIF")),
          ]),
          utf8("SIMPLE-WEBP-TRAILER"),
        ]);

        const simpleWebpRes = yield* optimizeUploadedImage(
          simpleWebpWithExifAndTrailer,
          "image/webp"
        );

        assert.isTrue(simpleWebpRes.optimized);
        assert.strictEqual(
          simpleWebpRes.bytes.byteLength,
          VALID_TINY_WEBP.byteLength
        );
        assert.isFalse(containsAscii(simpleWebpRes.bytes, "SIMPLE-WEBP-EXIF"));
        assert.isFalse(
          containsAscii(simpleWebpRes.bytes, "SIMPLE-WEBP-TRAILER")
        );

        const jpegWithTrailer = concatBytes([
          makeTestJpeg(120, 80, 35),
          utf8("MOTION-PHOTO-SECRET"),
        ]);

        const jpegRes = yield* optimizeUploadedImage(
          jpegWithTrailer,
          "image/jpeg"
        );

        assert.isTrue(jpegRes.optimized);
        assert.isFalse(containsAscii(jpegRes.bytes, "MOTION-PHOTO-SECRET"));

        const pngWithTrailer = concatBytes([
          VALID_TINY_PNG,
          utf8("PNG-TRAILING-POLYGLOT"),
        ]);

        const pngRes = yield* optimizeUploadedImage(
          pngWithTrailer,
          "image/png"
        );

        assert.isTrue(pngRes.optimized);
        assert.strictEqual(pngRes.bytes.byteLength, VALID_TINY_PNG.byteLength);
        assert.isFalse(containsAscii(pngRes.bytes, "PNG-TRAILING-POLYGLOT"));
      })
  );

  it.effect(
    "preserves iCCP/cICP on RGB PNG re-encode and drops iCCP on grayscale-to-RGB re-encode",
    () =>
      Effect.gen(function* testPngColorChunkPreservation() {
        const iccpChunk = makeRawPngChunk(
          "iCCP",
          concatBytes([utf8("DisplayP3\0"), new Uint8Array([0, 0x78, 0x9c])])
        );

        const cicpChunk = makeRawPngChunk(
          "cICP",
          new Uint8Array([12, 13, 0, 1])
        );

        const physChunk = makeRawPngChunk(
          "pHYs",
          new Uint8Array([0, 0, 0x0b, 0x13, 0, 0, 0x0b, 0x13, 1])
        );

        const rgbScanlines = new Uint8Array(4 * (1 + 1700 * 3));

        const rgbPng = makeRawPng(1700, 4, 8, 2, 0, rgbScanlines, [
          iccpChunk,
          cicpChunk,
          physChunk,
        ]);

        const rgbOut = yield* optimizeUploadedImage(rgbPng, "image/png");
        const rgbInspected = inspectPng(rgbOut.bytes);

        assert.isTrue(rgbInspected.ok);

        if (rgbInspected.ok) {
          assert.strictEqual(rgbInspected.value.width, MAX_IMAGE_WIDTH);
          assert.include(rgbInspected.value.chunkTypes, "iCCP");
          assert.include(rgbInspected.value.chunkTypes, "cICP");
          assert.include(rgbInspected.value.chunkTypes, "pHYs");
        }

        const grayScanlines = new Uint8Array(4 * (1 + 1700));

        const grayPng = makeRawPng(1700, 4, 8, 0, 0, grayScanlines, [
          iccpChunk,
          cicpChunk,
        ]);

        const grayOut = yield* optimizeUploadedImage(grayPng, "image/png");
        const grayInspected = inspectPng(grayOut.bytes);

        assert.isTrue(grayInspected.ok);

        if (grayInspected.ok) {
          assert.strictEqual(grayInspected.value.width, MAX_IMAGE_WIDTH);
          assert.notInclude(grayInspected.value.chunkTypes, "iCCP");
          assert.include(grayInspected.value.chunkTypes, "cICP");
        }
      })
  );

  it.effect(
    "decodes Adam7 interlaced, 16-bit, and grayscale+alpha PNGs accurately",
    () =>
      Effect.gen(function* testPngVariants() {
        const w = 9;
        const h = 9;

        const passes = [
          { cs: 0, ct: 8, rs: 0, rt: 8 },
          { cs: 4, ct: 8, rs: 0, rt: 8 },
          { cs: 0, ct: 4, rs: 4, rt: 8 },
          { cs: 2, ct: 4, rs: 0, rt: 4 },
          { cs: 0, ct: 2, rs: 2, rt: 4 },
          { cs: 1, ct: 2, rs: 0, rt: 2 },
          { cs: 0, ct: 1, rs: 1, rt: 2 },
        ];

        const adamParts: Uint8Array[] = [];

        for (const p of passes) {
          const pw = Math.ceil((w - p.cs) / p.ct);
          const ph = Math.ceil((h - p.rs) / p.rt);
          const buf = new Uint8Array(ph * (1 + pw * 3));

          for (let py = 0; py < ph; py += 1) {
            const rowBase = py * (1 + pw * 3);

            buf[rowBase] = 0;

            for (let px = 0; px < pw; px += 1) {
              const x = p.cs + px * p.ct;
              const y = p.rs + py * p.rt;

              buf[rowBase + 1 + px * 3] = x * 20;
              buf[rowBase + 2 + px * 3] = y * 25;
              buf[rowBase + 3 + px * 3] = 100;
            }
          }

          adamParts.push(buf);
        }

        const adamPng = makeRawPng(w, h, 8, 2, 1, concatBytes(adamParts));
        const adamRes = yield* optimizeUploadedImage(adamPng, "image/png");
        const adamInspected = inspectPng(adamRes.bytes);

        assert.isTrue(adamInspected.ok);

        if (adamInspected.ok) {
          const idx = (7 * w + 5) * 4;

          assert.strictEqual(adamInspected.value.rgba[idx], 100);
          assert.strictEqual(adamInspected.value.rgba[idx + 1], 175);
          assert.strictEqual(adamInspected.value.rgba[idx + 2], 100);
        }

        const rgb16 = new Uint8Array(2 * (1 + 2 * 6));

        rgb16.set(
          [0, 0x12, 0x00, 0x34, 0x00, 0x56, 0x00, 0xab, 0, 0xcd, 0, 0xef, 0],
          0
        );
        rgb16.set(
          [0, 0x99, 0x00, 0x88, 0x00, 0x77, 0x00, 0x11, 0, 0x22, 0, 0x33, 0],
          13
        );

        const png16 = makeRawPng(2, 2, 16, 2, 0, rgb16);
        const png16Res = yield* optimizeUploadedImage(png16, "image/png");
        const png16Inspected = inspectPng(png16Res.bytes);

        assert.isTrue(png16Inspected.ok);

        if (png16Inspected.ok) {
          assert.deepStrictEqual(
            [...png16Inspected.value.rgba.subarray(0, 4)],
            [0x12, 0x34, 0x56, 255]
          );
        }

        const grayAlpha = new Uint8Array([0, 200, 128, 50, 0]);
        const gaPng = makeRawPng(2, 1, 8, 4, 0, grayAlpha);
        const gaRes = yield* optimizeUploadedImage(gaPng, "image/png");
        const gaInspected = inspectPng(gaRes.bytes);

        assert.isTrue(gaInspected.ok);

        if (gaInspected.ok) {
          assert.deepStrictEqual(
            [...gaInspected.value.rgba],
            [200, 200, 200, 128, 50, 50, 50, 0]
          );
        }
      })
  );

  it.effect(
    "handles big-endian MM EXIF orientation and falls back cleanly for non-oversized 4-component CMYK JPEGs",
    () =>
      Effect.gen(function* testBigEndianExifAndCmykFallback() {
        const mmOriented = injectJpegSegmentsAfterSoi(
          makeTestJpeg(160, 80, 90),
          [makeExifApp1Segment(6, "GPS:35.6762,139.6503", false)]
        );

        const mmRes = yield* optimizeUploadedImage(mmOriented, "image/jpeg");

        assert.strictEqual(mmRes.width, 80);
        assert.strictEqual(mmRes.height, 160);
        assert.isFalse(containsAscii(mmRes.bytes, "35.6762"));

        const cmykWithMeta = concatBytes([
          injectJpegSegmentsAfterSoi(makeCmykJpegWithoutApp14(16, 16), [
            makeExifApp1Segment(1, "CMYK-SECRET-EXIF"),
          ]),
          utf8("CMYK-TRAILING-BYTES"),
        ]);

        const cmykRes = yield* optimizeUploadedImage(
          cmykWithMeta,
          "image/jpeg"
        );

        assert.strictEqual(cmykRes.width, 16);
        assert.strictEqual(cmykRes.height, 16);
        assert.isTrue(cmykRes.optimized);
        assert.isFalse(containsAscii(cmykRes.bytes, "CMYK-SECRET-EXIF"));
        assert.isFalse(containsAscii(cmykRes.bytes, "CMYK-TRAILING-BYTES"));

        const oversizedCmykErr = yield* Effect.flip(
          optimizeUploadedImage(
            makeCmykJpegWithoutApp14(MAX_IMAGE_WIDTH + 16, 16),
            "image/jpeg"
          )
        );

        assert.strictEqual(oversizedCmykErr._tag, "InvalidImageFile");
      })
  );
});
