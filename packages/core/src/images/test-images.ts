import jpeg from "jpeg-js";

import { encodePng } from "./image-png.ts";

/** Valid minimal 1x1 RGB PNG fixture for upload tests. */
export const VALID_TINY_PNG = encodePng(new Uint8Array([255, 0, 0, 255]), 1, 1);

const encodedTinyJpeg = jpeg.encode(
  { data: new Uint8Array([255, 0, 0, 255]), height: 1, width: 1 },
  82
).data;

/** Valid minimal 1x1 baseline JPEG fixture for upload tests. */
export const VALID_TINY_JPEG = new Uint8Array(
  encodedTinyJpeg.buffer,
  encodedTinyJpeg.byteOffset,
  encodedTinyJpeg.byteLength
);

/** Valid minimal 1x1 GIF89a fixture for upload tests. */
export const VALID_TINY_GIF = new Uint8Array([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00,
  0xff, 0x00, 0x00, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00,
  0x01, 0x00, 0x00, 0x02, 0x02, 0x4c, 0x01, 0x00, 0x3b,
]);

/** Valid minimal 1x1 lossless WebP (VP8L) fixture for upload tests. */
export const VALID_TINY_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56,
  0x50, 0x38, 0x4c, 0x0d, 0x00, 0x00, 0x00, 0x2f, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x07, 0x10, 0xfe, 0x8f, 0xfe, 0x07, 0x00, 0x00,
]);

/** Encodes a deterministic photo-like RGBA PNG of the requested dimensions for tests. */
export const makeTestPng = (width: number, height: number, alpha = 255) => {
  const rgba = new Uint8Array(width * height * 4);
  let state = 0x12_34_56_78;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
      const noise = Math.floor(state / 16_777_216) % 24;
      const idx = (y * width + x) * 4;

      rgba[idx] = (Math.floor((x * 255) / Math.max(1, width)) + noise) % 256;
      rgba[idx + 1] =
        (Math.floor((y * 255) / Math.max(1, height)) + noise) % 256;
      rgba[idx + 2] =
        (Math.floor(((x + y) * 127) / Math.max(1, width + height)) + noise) %
        256;
      rgba[idx + 3] = alpha;
    }
  }

  return encodePng(rgba, width, height);
};

/** Encodes a deterministic gradient JPEG of the requested dimensions and quality for tests. */
export const makeTestJpeg = (width: number, height: number, quality = 95) => {
  const rgba = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;

      rgba[idx] = (x * 3 + y * 5) % 256;
      rgba[idx + 1] = (x * 7 + y * 2) % 256;
      rgba[idx + 2] = (x * 2 + y * 11) % 256;
      rgba[idx + 3] = 255;
    }
  }

  const encoded = jpeg.encode({ data: rgba, height, width }, quality).data;

  return new Uint8Array(encoded.buffer, encoded.byteOffset, encoded.byteLength);
};
