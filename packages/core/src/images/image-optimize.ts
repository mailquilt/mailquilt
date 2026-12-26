import type { ImageContentType } from "@repo/domain";
import { InvalidImageFile } from "@repo/domain";
import { Effect } from "effect";

import { optimizeJpeg } from "./image-jpeg.ts";
import { optimizePng } from "./image-png.ts";
import { validateImageDimensions } from "./image-resize.ts";

const failFormat = (detail: string) => ({ detail, ok: false }) as const;

const readAscii4 = (bytes: Uint8Array, offset: number) =>
  String.fromCodePoint(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0
  );

const skipGifSubBlocks = (bytes: Uint8Array, startOffset: number) => {
  let offset = startOffset;

  while (offset < bytes.byteLength) {
    const blockSize = bytes[offset] ?? 0;

    offset += 1;

    if (blockSize === 0) {
      return offset;
    }

    if (offset + blockSize > bytes.byteLength) {
      return -1;
    }

    offset += blockSize;
  }

  return -1;
};

const colorTableBytes = (packed: number) =>
  packed >= 128 ? 3 * 2 ** ((packed % 8) + 1) : 0;

const parseGifImageBlock = (
  bytes: Uint8Array,
  view: DataView,
  offset: number
) => {
  if (offset + 9 > bytes.byteLength) {
    return failFormat("GIF image descriptor is truncated.");
  }

  const left = view.getUint16(offset, true);
  const top = view.getUint16(offset + 2, true);
  const frameWidth = view.getUint16(offset + 4, true);
  const frameHeight = view.getUint16(offset + 6, true);

  const frameDimError = validateImageDimensions(frameWidth, frameHeight);

  if (frameDimError !== null) {
    return failFormat(frameDimError);
  }

  const boundsDimError = validateImageDimensions(
    left + frameWidth,
    top + frameHeight
  );

  if (boundsDimError !== null) {
    return failFormat(boundsDimError);
  }

  const lctSize = colorTableBytes(bytes[offset + 8] ?? 0);
  const dataStart = offset + 9 + lctSize;

  if (dataStart >= bytes.byteLength) {
    return failFormat("GIF image data is truncated.");
  }

  const lzwMinCodeSize = bytes[dataStart] ?? 0;

  if (lzwMinCodeSize < 2 || lzwMinCodeSize > 12) {
    return failFormat("GIF image LZW minimum code size is invalid.");
  }

  const nextOffset = skipGifSubBlocks(bytes, dataStart + 1);

  if (nextOffset < 0) {
    return failFormat("GIF image sub-blocks are truncated.");
  }

  return { nextOffset, ok: true as const };
};

const parseGifBlocks = (
  bytes: Uint8Array,
  view: DataView,
  startOffset: number
) => {
  let offset = startOffset;
  let frameCount = 0;
  let foundTrailer = false;

  while (offset < bytes.byteLength) {
    const introducer = bytes[offset] ?? 0;

    offset += 1;

    if (introducer === 0x3b) {
      foundTrailer = true;
      break;
    }

    if (introducer === 0x00) {
      continue;
    }

    if (introducer === 0x2c) {
      const imageBlock = parseGifImageBlock(bytes, view, offset);

      if (!imageBlock.ok) {
        return imageBlock;
      }

      offset = imageBlock.nextOffset;
      frameCount += 1;
      continue;
    }

    if (introducer === 0x21) {
      if (offset >= bytes.byteLength) {
        return failFormat("GIF extension block is truncated.");
      }

      const nextOffset = skipGifSubBlocks(bytes, offset + 1);

      if (nextOffset < 0) {
        return failFormat("GIF extension sub-blocks are truncated.");
      }

      offset = nextOffset;
      continue;
    }

    return failFormat("GIF contains an invalid block introducer.");
  }

  if (frameCount === 0 || !foundTrailer) {
    return failFormat("GIF is missing frame data or trailer.");
  }

  return { ok: true as const };
};

const validateGif = (bytes: Uint8Array) => {
  if (bytes.byteLength < 14) {
    return failFormat("GIF image header is truncated.");
  }

  const header = readAscii4(bytes, 0);
  const version = String.fromCodePoint(bytes[4] ?? 0, bytes[5] ?? 0);

  if (header !== "GIF8" || (version !== "7a" && version !== "9a")) {
    return failFormat("Invalid GIF signature.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  const dimError = validateImageDimensions(width, height);

  if (dimError !== null) {
    return failFormat(dimError);
  }

  const bodyStart = 13 + colorTableBytes(bytes[10] ?? 0);

  if (bodyStart > bytes.byteLength) {
    return failFormat("GIF global color table is truncated.");
  }

  const blocks = parseGifBlocks(bytes, view, bodyStart);

  if (!blocks.ok) {
    return blocks;
  }

  return {
    ok: true as const,
    value: {
      bytes,
      contentType: "image/gif" as const,
      height,
      optimized: false,
      width,
    },
  };
};

interface WebpChunk {
  readonly dataEnd: number;
  readonly dataStart: number;
  readonly paddedEnd: number;
  readonly size: number;
  readonly start: number;
  readonly type: string;
}

const parseVp8LossyDimensions = (
  bytes: Uint8Array,
  dataStart: number,
  size: number
) => {
  if (size < 10) {
    return null;
  }

  const frameTag0 = bytes[dataStart] ?? 1;

  if (frameTag0 % 2 !== 0) {
    return null;
  }

  if (
    bytes[dataStart + 3] !== 0x9d ||
    bytes[dataStart + 4] !== 0x01 ||
    bytes[dataStart + 5] !== 0x2a
  ) {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  return {
    height: view.getUint16(dataStart + 8, true) % 16_384,
    width: view.getUint16(dataStart + 6, true) % 16_384,
  };
};

const parseVp8LosslessDimensions = (
  bytes: Uint8Array,
  dataStart: number,
  size: number
) => {
  if (size < 5 || bytes[dataStart] !== 0x2f) {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const packed = view.getUint32(dataStart + 1, true);

  return {
    height: (Math.floor(packed / 16_384) % 16_384) + 1,
    width: (packed % 16_384) + 1,
  };
};

const readUint24Le = (bytes: Uint8Array, offset: number) =>
  (bytes[offset] ?? 0) +
  (bytes[offset + 1] ?? 0) * 256 +
  (bytes[offset + 2] ?? 0) * 65_536;

const parseVp8xHeader = (
  bytes: Uint8Array,
  dataStart: number,
  size: number
) => {
  if (size !== 10) {
    return null;
  }

  const flags = bytes[dataStart] ?? 0;
  const width = readUint24Le(bytes, dataStart + 4) + 1;
  const height = readUint24Le(bytes, dataStart + 7) + 1;

  return { flags, height, width };
};

const parseWebpChunksInRange = (
  bytes: Uint8Array,
  view: DataView,
  rangeStart: number,
  rangeEnd: number
) => {
  const chunks: WebpChunk[] = [];
  let offset = rangeStart;

  while (offset < rangeEnd) {
    if (offset + 8 > rangeEnd) {
      return failFormat("WebP chunk header is truncated.");
    }

    const type = readAscii4(bytes, offset);
    const size = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = dataStart + size;
    const paddedEnd = dataEnd + (size % 2);

    if (dataEnd > rangeEnd) {
      return failFormat("WebP chunk length exceeds RIFF bounds.");
    }

    const actualPaddedEnd = paddedEnd <= rangeEnd ? paddedEnd : dataEnd;

    chunks.push({
      dataEnd,
      dataStart,
      paddedEnd: actualPaddedEnd,
      size,
      start: offset,
      type,
    });

    offset = actualPaddedEnd;
  }

  return { ok: true as const, value: chunks };
};

const validateWebpBitstreamChunk = (bytes: Uint8Array, chunk: WebpChunk) => {
  if (chunk.type === "VP8 ") {
    const dims = parseVp8LossyDimensions(bytes, chunk.dataStart, chunk.size);

    if (dims === null) {
      return failFormat("Invalid WebP VP8 bitstream header.");
    }

    const dimError = validateImageDimensions(dims.width, dims.height);

    return dimError === null
      ? { ok: true as const, value: dims }
      : failFormat(dimError);
  }

  const dims = parseVp8LosslessDimensions(bytes, chunk.dataStart, chunk.size);

  if (dims === null) {
    return failFormat("Invalid WebP VP8L bitstream header.");
  }

  const dimError = validateImageDimensions(dims.width, dims.height);

  return dimError === null
    ? { ok: true as const, value: dims }
    : failFormat(dimError);
};

const validateWebpAnmfChunk = (
  bytes: Uint8Array,
  view: DataView,
  chunk: WebpChunk
) => {
  if (chunk.size < 16) {
    return failFormat("WebP ANMF chunk is truncated.");
  }

  const frameX = readUint24Le(bytes, chunk.dataStart) * 2;
  const frameY = readUint24Le(bytes, chunk.dataStart + 3) * 2;
  const frameWidth = readUint24Le(bytes, chunk.dataStart + 6) + 1;
  const frameHeight = readUint24Le(bytes, chunk.dataStart + 9) + 1;

  const frameDimError = validateImageDimensions(frameWidth, frameHeight);

  if (frameDimError !== null) {
    return failFormat(frameDimError);
  }

  const boundsDimError = validateImageDimensions(
    frameX + frameWidth,
    frameY + frameHeight
  );

  if (boundsDimError !== null) {
    return failFormat(boundsDimError);
  }

  const subChunkStart = chunk.dataStart + 16;

  if (subChunkStart < chunk.dataEnd) {
    const subChunks = parseWebpChunksInRange(
      bytes,
      view,
      subChunkStart,
      chunk.dataEnd
    );

    if (!subChunks.ok) {
      return subChunks;
    }

    for (const subChunk of subChunks.value) {
      if (subChunk.type === "VP8 " || subChunk.type === "VP8L") {
        const checked = validateWebpBitstreamChunk(bytes, subChunk);

        if (!checked.ok) {
          return checked;
        }
      } else if (subChunk.type === "EXIF" || subChunk.type === "XMP ") {
        return failFormat(
          "WebP ANMF frame must not contain embedded EXIF or XMP chunks."
        );
      }
    }
  }

  return { ok: true as const };
};

interface PrimaryWebpInfo {
  readonly height: number;
  readonly vp8xFlags: number | null;
  readonly width: number;
}

const inspectWebpChunks = (
  bytes: Uint8Array,
  view: DataView,
  chunks: readonly WebpChunk[]
) => {
  const [firstChunk] = chunks;

  if (firstChunk === undefined) {
    return failFormat("WebP contains no image chunks.");
  }

  let primary: PrimaryWebpInfo;

  if (firstChunk.type === "VP8 " || firstChunk.type === "VP8L") {
    const checked = validateWebpBitstreamChunk(bytes, firstChunk);

    if (!checked.ok) {
      return checked;
    }

    primary = {
      height: checked.value.height,
      vp8xFlags: null,
      width: checked.value.width,
    };
  } else if (firstChunk.type === "VP8X") {
    const header = parseVp8xHeader(
      bytes,
      firstChunk.dataStart,
      firstChunk.size
    );

    if (header === null) {
      return failFormat("Invalid WebP VP8X header.");
    }

    const dimError = validateImageDimensions(header.width, header.height);

    if (dimError !== null) {
      return failFormat(dimError);
    }

    const hasImageChunk = chunks.some(
      (chunk) =>
        chunk.type === "VP8 " || chunk.type === "VP8L" || chunk.type === "ANMF"
    );

    if (!hasImageChunk) {
      return failFormat("Extended WebP is missing image frame chunks.");
    }

    primary = {
      height: header.height,
      vp8xFlags: header.flags,
      width: header.width,
    };
  } else {
    return failFormat("WebP has an unsupported primary chunk type.");
  }

  for (let index = 1; index < chunks.length; index += 1) {
    const chunk = chunks[index];

    if (chunk === undefined) {
      continue;
    }

    if (chunk.type === "VP8 " || chunk.type === "VP8L") {
      const checked = validateWebpBitstreamChunk(bytes, chunk);

      if (!checked.ok) {
        return checked;
      }
    } else if (chunk.type === "ANMF") {
      const checked = validateWebpAnmfChunk(bytes, view, chunk);

      if (!checked.ok) {
        return checked;
      }
    }
  }

  return { ok: true as const, value: primary };
};

const stripWebpMetadata = (
  bytes: Uint8Array,
  chunks: readonly WebpChunk[],
  vp8xFlags: number | null
) => {
  let payloadBytes = 4;

  for (const chunk of chunks) {
    if (chunk.type === "EXIF" || chunk.type === "XMP ") {
      continue;
    }

    payloadBytes += chunk.paddedEnd - chunk.start;
  }

  const output = new Uint8Array(8 + payloadBytes);
  const view = new DataView(output.buffer);

  output.set(bytes.subarray(0, 12), 0);
  view.setUint32(4, payloadBytes, true);

  const cleanedFlags =
    vp8xFlags === null
      ? null
      : vp8xFlags -
        (Math.floor(vp8xFlags / 8) % 2 === 1 ? 8 : 0) -
        (Math.floor(vp8xFlags / 4) % 2 === 1 ? 4 : 0);

  let cursor = 12;

  for (const chunk of chunks) {
    if (chunk.type === "EXIF" || chunk.type === "XMP ") {
      continue;
    }

    const slice = bytes.subarray(chunk.start, chunk.paddedEnd);

    output.set(slice, cursor);

    if (chunk.type === "VP8X" && cleanedFlags !== null) {
      output[cursor + 8] = cleanedFlags;
    }

    cursor += slice.byteLength;
  }

  return output;
};

const optimizeWebp = (bytes: Uint8Array) => {
  if (
    bytes.byteLength < 20 ||
    readAscii4(bytes, 0) !== "RIFF" ||
    readAscii4(bytes, 8) !== "WEBP"
  ) {
    return failFormat("Invalid WebP header.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffSize = view.getUint32(4, true);
  const riffEnd = 8 + riffSize;

  if (riffSize < 12 || riffEnd > bytes.byteLength) {
    return failFormat("WebP RIFF container length is invalid or truncated.");
  }

  const parsedChunks = parseWebpChunksInRange(bytes, view, 12, riffEnd);

  if (!parsedChunks.ok) {
    return parsedChunks;
  }

  const primary = inspectWebpChunks(bytes, view, parsedChunks.value);

  if (!primary.ok) {
    return primary;
  }

  const { height, vp8xFlags, width } = primary.value;

  const hasMetadataChunks = parsedChunks.value.some(
    (chunk) => chunk.type === "EXIF" || chunk.type === "XMP "
  );

  const hasMetadataFlags =
    vp8xFlags !== null &&
    (Math.floor(vp8xFlags / 8) % 2 === 1 ||
      Math.floor(vp8xFlags / 4) % 2 === 1);

  const hasTrailingBytes = riffEnd < bytes.byteLength;

  if (hasMetadataChunks || hasMetadataFlags) {
    const stripped = stripWebpMetadata(bytes, parsedChunks.value, vp8xFlags);

    return {
      ok: true as const,
      value: {
        bytes: stripped,
        contentType: "image/webp" as const,
        height,
        optimized: true,
        width,
      },
    };
  }

  if (hasTrailingBytes) {
    return {
      ok: true as const,
      value: {
        bytes: bytes.slice(0, riffEnd),
        contentType: "image/webp" as const,
        height,
        optimized: true,
        width,
      },
    };
  }

  return {
    ok: true as const,
    value: {
      bytes,
      contentType: "image/webp" as const,
      height,
      optimized: false,
      width,
    },
  };
};

interface OptimizedImage {
  readonly bytes: Uint8Array;
  readonly contentType: ImageContentType;
  readonly height: number;
  readonly optimized: boolean;
  readonly width: number;
}

const optimizeByFormat = (bytes: Uint8Array, contentType: ImageContentType) => {
  if (contentType === "image/png") {
    const result = optimizePng(bytes);

    return result.ok
      ? {
          ok: true as const,
          value: { ...result.value, contentType } satisfies OptimizedImage,
        }
      : result;
  }

  if (contentType === "image/jpeg") {
    const result = optimizeJpeg(bytes);

    return result.ok
      ? {
          ok: true as const,
          value: { ...result.value, contentType } satisfies OptimizedImage,
        }
      : result;
  }

  if (contentType === "image/gif") {
    const result = validateGif(bytes);

    return result.ok
      ? { ok: true as const, value: result.value satisfies OptimizedImage }
      : result;
  }

  const result = optimizeWebp(bytes);

  return result.ok
    ? { ok: true as const, value: result.value satisfies OptimizedImage }
    : result;
};

/**
 * Validates, guards against pixel-flood/decompression bombs, strips sensitive
 * metadata, and compresses/resizes oversized uploaded PNG, JPEG, GIF, and WebP
 * images before persistence.
 */
export const optimizeUploadedImage = (
  bytes: Uint8Array,
  contentType: ImageContentType
) =>
  Effect.suspend(() => {
    const result = optimizeByFormat(bytes, contentType);

    return result.ok
      ? Effect.succeed(result.value)
      : Effect.fail(new InvalidImageFile({ detail: result.detail }));
  });
