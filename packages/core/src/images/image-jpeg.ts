import jpeg from "jpeg-js";

import {
  applyExifOrientation,
  computeTargetDimensions,
  JPEG_ENCODE_QUALITY,
  MAX_IMAGE_HEIGHT,
  MAX_IMAGE_PIXELS,
  MAX_IMAGE_WIDTH,
  resizeRgba,
  validateImageDimensions,
} from "./image-resize.ts";

const MAX_JPEG_MEMORY_MB = 320;

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00] as const;

const ICC_PROFILE_HEADER = [
  0x49, 0x43, 0x43, 0x5f, 0x50, 0x52, 0x4f, 0x46, 0x49, 0x4c, 0x45, 0x00,
] as const;

const SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

const STANDALONE_MARKERS = new Set([
  0x01, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9,
]);

interface ByteRange {
  readonly end: number;
  readonly start: number;
}

const failJpeg = (detail: string) => ({ detail, ok: false }) as const;

const matchesPrefix = (
  bytes: Uint8Array,
  offset: number,
  expected: readonly number[]
) => {
  if (bytes.byteLength < offset + expected.length) {
    return false;
  }

  for (let index = 0; index < expected.length; index += 1) {
    if (bytes[offset + index] !== expected[index]) {
      return false;
    }
  }

  return true;
};

const extractExifOrientation = (payload: Uint8Array) => {
  if (payload.byteLength < 14 || !matchesPrefix(payload, 0, EXIF_HEADER)) {
    return 1;
  }

  const tiffStart = 6;
  const b0 = payload[tiffStart] ?? 0;
  const b1 = payload[tiffStart + 1] ?? 0;
  let littleEndian: boolean;

  if (b0 === 0x49 && b1 === 0x49) {
    littleEndian = true;
  } else if (b0 === 0x4d && b1 === 0x4d) {
    littleEndian = false;
  } else {
    return 1;
  }

  const view = new DataView(
    payload.buffer,
    payload.byteOffset,
    payload.byteLength
  );

  if (view.getUint16(tiffStart + 2, littleEndian) !== 42) {
    return 1;
  }

  const ifdOffset = view.getUint32(tiffStart + 4, littleEndian);
  const ifdStart = tiffStart + ifdOffset;

  if (ifdOffset < 8 || ifdStart + 2 > payload.byteLength) {
    return 1;
  }

  const entryCount = view.getUint16(ifdStart, littleEndian);

  for (let index = 0; index < entryCount; index += 1) {
    const entryOffset = ifdStart + 2 + index * 12;

    if (entryOffset + 12 > payload.byteLength) {
      break;
    }

    const tag = view.getUint16(entryOffset, littleEndian);

    if (tag === 0x01_12) {
      const type = view.getUint16(entryOffset + 2, littleEndian);
      const count = view.getUint32(entryOffset + 4, littleEndian);

      if (type === 3 && count >= 1) {
        const value = view.getUint16(entryOffset + 8, littleEndian);

        return value >= 1 && value <= 8 ? value : 1;
      }

      return 1;
    }
  }

  return 1;
};

const isIccProfileSegment = (marker: number, payload: Uint8Array) =>
  marker === 0xe2 && matchesPrefix(payload, 0, ICC_PROFILE_HEADER);

const shouldStripJpegSegment = (marker: number, payload: Uint8Array) => {
  if (marker === 0xfe) {
    return true;
  }

  if (marker < 0xe0 || marker > 0xef) {
    return false;
  }

  if (marker === 0xe0 || marker === 0xee) {
    return false;
  }

  if (isIccProfileSegment(marker, payload)) {
    return false;
  }

  return true;
};

const skipEntropyCodedScan = (bytes: Uint8Array, startOffset: number) => {
  let offset = startOffset;

  while (offset < bytes.byteLength) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }

    let nextOffset = offset + 1;

    while (nextOffset < bytes.byteLength && bytes[nextOffset] === 0xff) {
      nextOffset += 1;
    }

    if (nextOffset >= bytes.byteLength) {
      return bytes.byteLength;
    }

    const nextByte = bytes[nextOffset] ?? 0;

    if (nextByte === 0x00 || (nextByte >= 0xd0 && nextByte <= 0xd7)) {
      offset = nextOffset + 1;
      continue;
    }

    return offset;
  }

  return bytes.byteLength;
};

const readJpegMarker = (bytes: Uint8Array, startOffset: number) => {
  if (bytes[startOffset] !== 0xff) {
    return failJpeg("Malformed JPEG marker structure.");
  }

  let offset = startOffset;

  while (offset < bytes.byteLength && bytes[offset] === 0xff) {
    offset += 1;
  }

  if (offset >= bytes.byteLength) {
    return failJpeg("Truncated JPEG marker.");
  }

  return {
    ok: true as const,
    value: { marker: bytes[offset] ?? 0, nextOffset: offset + 1 },
  };
};

const parseSofDimensions = (
  bytes: Uint8Array,
  view: DataView,
  payloadStart: number,
  len: number
) => {
  if (len < 6) {
    return failJpeg("JPEG start-of-frame header is truncated.");
  }

  const height = view.getUint16(payloadStart + 1, false);
  const width = view.getUint16(payloadStart + 3, false);
  const componentsCount = bytes[payloadStart + 5] ?? 0;

  if (componentsCount < 1 || len < 6 + componentsCount * 3) {
    return failJpeg("JPEG start-of-frame component table is invalid.");
  }

  const dimError = validateImageDimensions(width, height);

  if (dimError !== null) {
    return failJpeg(dimError);
  }

  return { ok: true as const, value: { componentsCount, height, width } };
};

const collectJpegMetadataSegment = (
  marker: number,
  payload: Uint8Array,
  bytes: Uint8Array,
  markerStart: number,
  segmentEnd: number,
  orientation: number,
  iccProfileSegments: Uint8Array[]
) => {
  if (marker === 0xe1 && orientation === 1) {
    return extractExifOrientation(payload);
  }

  if (isIccProfileSegment(marker, payload)) {
    iccProfileSegments.push(bytes.subarray(markerStart, segmentEnd));
  }

  return orientation;
};

const parseJpegStructure = (bytes: Uint8Array) => {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return failJpeg("Invalid JPEG signature.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const stripRanges: ByteRange[] = [];
  const iccProfileSegments: Uint8Array[] = [];
  let offset = 2;
  let width = 0;
  let height = 0;
  let componentsCount = 0;
  let sofMarker = 0;
  let foundSof = false;
  let foundSos = false;
  let foundEoi = false;
  let eoiEnd = 0;
  let orientation = 1;

  while (offset < bytes.byteLength) {
    const markerStart = offset;
    const read = readJpegMarker(bytes, offset);

    if (!read.ok) {
      return read;
    }

    const { marker, nextOffset } = read.value;

    offset = nextOffset;

    if (marker === 0xd9) {
      foundEoi = true;
      eoiEnd = offset;
      break;
    }

    if (STANDALONE_MARKERS.has(marker)) {
      continue;
    }

    if (offset + 2 > bytes.byteLength) {
      return failJpeg("Truncated JPEG segment length.");
    }

    const segmentLength = view.getUint16(offset, false);

    if (segmentLength < 2 || offset + segmentLength > bytes.byteLength) {
      return failJpeg("JPEG segment length exceeds file bounds.");
    }

    const payloadStart = offset + 2;
    const segmentEnd = offset + segmentLength;
    const payload = bytes.subarray(payloadStart, segmentEnd);

    if (SOF_MARKERS.has(marker)) {
      const dims = parseSofDimensions(
        bytes,
        view,
        payloadStart,
        payload.byteLength
      );

      if (!dims.ok) {
        return dims;
      }

      ({ componentsCount, height, width } = dims.value);
      sofMarker = marker;
      foundSof = true;
    } else {
      orientation = collectJpegMetadataSegment(
        marker,
        payload,
        bytes,
        markerStart,
        segmentEnd,
        orientation,
        iccProfileSegments
      );
    }

    if (shouldStripJpegSegment(marker, payload)) {
      stripRanges.push({ end: segmentEnd, start: markerStart });
    }

    if (marker === 0xda) {
      foundSos = true;
      offset = skipEntropyCodedScan(bytes, segmentEnd);
      continue;
    }

    offset = segmentEnd;
  }

  if (!foundSof || !foundSos || !foundEoi) {
    return failJpeg(
      "JPEG is missing required frame, scan, or end-of-image data."
    );
  }

  const preservedIccProfileSegments =
    componentsCount === 3 ? iccProfileSegments : [];

  return {
    ok: true as const,
    value: {
      componentsCount,
      eoiEnd,
      hasStrippableMetadata: stripRanges.length > 0,
      hasTrailingBytes: eoiEnd < bytes.byteLength,
      height,
      iccProfileSegments: preservedIccProfileSegments,
      orientation,
      sofMarker,
      stripRanges,
      width,
    },
  };
};

const stripJpegMetadata = (
  bytes: Uint8Array,
  stripRanges: readonly ByteRange[],
  eoiEnd: number
) => {
  const hasTrailingBytes = eoiEnd < bytes.byteLength;

  if (stripRanges.length === 0) {
    return hasTrailingBytes ? bytes.slice(0, eoiEnd) : bytes;
  }

  const bounded = hasTrailingBytes ? bytes.subarray(0, eoiEnd) : bytes;
  let removedBytes = 0;

  for (const range of stripRanges) {
    removedBytes += range.end - range.start;
  }

  const output = new Uint8Array(bounded.byteLength - removedBytes);
  let srcCursor = 0;
  let dstCursor = 0;

  for (const range of stripRanges) {
    if (range.start > srcCursor) {
      const slice = bounded.subarray(srcCursor, range.start);

      output.set(slice, dstCursor);
      dstCursor += slice.byteLength;
    }

    srcCursor = range.end;
  }

  if (srcCursor < bounded.byteLength) {
    output.set(bounded.subarray(srcCursor), dstCursor);
  }

  return output;
};

const isUnsupportedJpegDecodeMessage = (message: string, sofMarker: number) => {
  if (message.startsWith("Unsupported color mode")) {
    return true;
  }

  const isUnsupportedSof =
    sofMarker !== 0xc0 && sofMarker !== 0xc1 && sofMarker !== 0xc2;

  return (
    isUnsupportedSof &&
    message === `unknown JPEG marker ff${sofMarker.toString(16)}`
  );
};

const injectIccProfileSegments = (
  encoded: Uint8Array,
  iccProfileSegments: readonly Uint8Array[]
) => {
  if (
    iccProfileSegments.length === 0 ||
    encoded.byteLength < 2 ||
    encoded[0] !== 0xff ||
    encoded[1] !== 0xd8
  ) {
    return encoded;
  }

  let insertOffset = 2;

  if (encoded.byteLength >= 6 && encoded[2] === 0xff && encoded[3] === 0xe0) {
    const view = new DataView(
      encoded.buffer,
      encoded.byteOffset,
      encoded.byteLength
    );

    const app0Length = view.getUint16(4, false);

    if (app0Length >= 2 && 4 + app0Length <= encoded.byteLength) {
      insertOffset = 4 + app0Length;
    }
  }

  let iccTotalBytes = 0;

  for (const segment of iccProfileSegments) {
    iccTotalBytes += segment.byteLength;
  }

  const output = new Uint8Array(encoded.byteLength + iccTotalBytes);

  output.set(encoded.subarray(0, insertOffset), 0);
  let cursor = insertOffset;

  for (const segment of iccProfileSegments) {
    output.set(segment, cursor);
    cursor += segment.byteLength;
  }

  output.set(encoded.subarray(insertOffset), cursor);

  return output;
};

const encodeJpegRgba = (
  rgba: Uint8Array,
  width: number,
  height: number,
  iccProfileSegments: readonly Uint8Array[]
) => {
  const encoded = jpeg.encode(
    { data: rgba, height, width },
    JPEG_ENCODE_QUALITY
  );

  const raw = new Uint8Array(
    encoded.data.buffer,
    encoded.data.byteOffset,
    encoded.data.byteLength
  );

  return injectIccProfileSegments(raw, iccProfileSegments);
};

/** Inspects a JPEG's parsed headers and metadata markers for validation and tests. */
export const inspectJpeg = (bytes: Uint8Array) => parseJpegStructure(bytes);

/**
 * Validates JPEG structure and pixel-bomb bounds before full decoding, strips
 * EXIF/APP/COM metadata (auto-orienting pixels when EXIF Orientation is set),
 * downscales oversized images, and avoids inflating already-optimized assets.
 */
export const optimizeJpeg = (bytes: Uint8Array) => {
  const parsed = parseJpegStructure(bytes);

  if (!parsed.ok) {
    return parsed;
  }

  let decoded: {
    readonly data: Uint8Array;
    readonly height: number;
    readonly width: number;
  };

  const boundedBytes = parsed.value.hasTrailingBytes
    ? bytes.subarray(0, parsed.value.eoiEnd)
    : bytes;

  try {
    decoded = jpeg.decode(boundedBytes, {
      formatAsRGBA: true,
      maxMemoryUsageInMB: MAX_JPEG_MEMORY_MB,
      maxResolutionInMP: Math.floor(MAX_IMAGE_PIXELS / 1_000_000),
      tolerantDecoding: false,
      useTArray: true,
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "";

    const canFallbackToStripped =
      isUnsupportedJpegDecodeMessage(errorMessage, parsed.value.sofMarker) &&
      parsed.value.width <= MAX_IMAGE_WIDTH &&
      parsed.value.height <= MAX_IMAGE_HEIGHT &&
      parsed.value.orientation === 1;

    if (canFallbackToStripped) {
      const stripped = stripJpegMetadata(
        bytes,
        parsed.value.stripRanges,
        parsed.value.eoiEnd
      );

      return {
        ok: true as const,
        value: {
          bytes: stripped,
          height: parsed.value.height,
          optimized:
            parsed.value.hasStrippableMetadata || parsed.value.hasTrailingBytes,
          width: parsed.value.width,
        },
      };
    }

    return failJpeg("JPEG image data is corrupt or could not be decoded.");
  }

  if (
    decoded.width !== parsed.value.width ||
    decoded.height !== parsed.value.height
  ) {
    return failJpeg("JPEG decoded dimensions do not match frame header.");
  }

  const oriented = applyExifOrientation(
    { data: decoded.data, height: decoded.height, width: decoded.width },
    parsed.value.orientation
  );

  const target = computeTargetDimensions(oriented.width, oriented.height);

  if (target.resized || parsed.value.orientation !== 1) {
    const pixelData = target.resized
      ? resizeRgba(
          oriented.data,
          oriented.width,
          oriented.height,
          target.width,
          target.height
        )
      : oriented.data;

    const encoded = encodeJpegRgba(
      pixelData,
      target.width,
      target.height,
      parsed.value.iccProfileSegments
    );

    return {
      ok: true as const,
      value: {
        bytes: encoded,
        height: target.height,
        optimized: true,
        width: target.width,
      },
    };
  }

  const strippedCandidate = stripJpegMetadata(
    bytes,
    parsed.value.stripRanges,
    parsed.value.eoiEnd
  );

  const reencoded = encodeJpegRgba(
    oriented.data,
    oriented.width,
    oriented.height,
    parsed.value.iccProfileSegments
  );

  if (reencoded.byteLength < strippedCandidate.byteLength) {
    return {
      ok: true as const,
      value: {
        bytes: reencoded,
        height: oriented.height,
        optimized: true,
        width: oriented.width,
      },
    };
  }

  return {
    ok: true as const,
    value: {
      bytes: strippedCandidate,
      height: oriented.height,
      optimized:
        parsed.value.hasStrippableMetadata || parsed.value.hasTrailingBytes,
      width: oriented.width,
    },
  };
};
