import { crc32, deflateSync, inflateSync } from "node:zlib";

import {
  computeTargetDimensions,
  resizeRgba,
  validateImageDimensions,
} from "./image-resize.ts";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

const RENDERING_CHUNKS = new Set([
  "IHDR",
  "PLTE",
  "tRNS",
  "gAMA",
  "cHRM",
  "sRGB",
  "iCCP",
  "cICP",
  "bKGD",
  "pHYs",
  "sBIT",
  "IDAT",
  "IEND",
]);

const REENCODE_PRESERVED_CHUNKS = new Set([
  "sRGB",
  "gAMA",
  "cHRM",
  "pHYs",
  "cICP",
]);

const MAX_PNG_INFLATED_BYTES = 64 * 1024 * 1024;

const APNG_CHUNKS = new Set(["acTL", "fcTL", "fdAT"]);

const ADAM7_PASSES = [
  { colStart: 0, colStep: 8, rowStart: 0, rowStep: 8 },
  { colStart: 4, colStep: 8, rowStart: 0, rowStep: 8 },
  { colStart: 0, colStep: 4, rowStart: 4, rowStep: 8 },
  { colStart: 2, colStep: 4, rowStart: 0, rowStep: 4 },
  { colStart: 0, colStep: 2, rowStart: 2, rowStep: 4 },
  { colStart: 1, colStep: 2, rowStart: 0, rowStep: 2 },
  { colStart: 0, colStep: 1, rowStart: 1, rowStep: 2 },
] as const;

const VALID_BIT_DEPTHS_BY_COLOR_TYPE = new Map<number, readonly number[]>([
  [0, [1, 2, 4, 8, 16]],
  [2, [8, 16]],
  [3, [1, 2, 4, 8]],
  [4, [8, 16]],
  [6, [8, 16]],
]);

const CHANNELS_BY_COLOR_TYPE = new Map<number, number>([
  [0, 1],
  [2, 3],
  [3, 1],
  [4, 2],
  [6, 4],
]);

interface PngChunk {
  readonly data: Uint8Array;
  readonly end: number;
  readonly start: number;
  readonly type: string;
}

interface PngHeader {
  readonly bitDepth: number;
  readonly colorType: number;
  readonly height: number;
  readonly interlace: number;
  readonly width: number;
}

interface ParsedPng {
  readonly chunks: readonly PngChunk[];
  readonly header: PngHeader;
  readonly idatChunks: readonly Uint8Array[];
  readonly iendEnd: number;
  readonly isAnimated: boolean;
  readonly palette: Uint8Array | null;
  readonly trns: Uint8Array | null;
}

type PixelCallback = (
  x: number,
  r: number,
  g: number,
  b: number,
  a: number
) => void;

type RowCallback = (rowIndex: number, row: Uint8Array) => void;

const failPng = (detail: string) => ({ detail, ok: false }) as const;

const readAscii4 = (bytes: Uint8Array, offset: number) =>
  String.fromCodePoint(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0
  );

const hasPngSignature = (bytes: Uint8Array) => {
  if (bytes.byteLength < PNG_SIGNATURE.length) {
    return false;
  }

  for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
    if (bytes[index] !== PNG_SIGNATURE[index]) {
      return false;
    }
  }

  return true;
};

const parseIhdr = (data: Uint8Array) => {
  if (data.byteLength !== 13) {
    return failPng("PNG IHDR chunk has an invalid length.");
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const width = view.getUint32(0, false);
  const height = view.getUint32(4, false);
  const bitDepth = data[8] ?? 0;
  const colorType = data[9] ?? 0;
  const compression = data[10] ?? 0;
  const filter = data[11] ?? 0;
  const interlace = data[12] ?? 0;

  const dimError = validateImageDimensions(width, height);

  if (dimError !== null) {
    return failPng(dimError);
  }

  const validDepths = VALID_BIT_DEPTHS_BY_COLOR_TYPE.get(colorType);

  if (validDepths === undefined || !validDepths.includes(bitDepth)) {
    return failPng("PNG has an unsupported color type or bit depth.");
  }

  if (
    compression !== 0 ||
    filter !== 0 ||
    (interlace !== 0 && interlace !== 1)
  ) {
    return failPng(
      "PNG uses an unsupported compression, filter, or interlace method."
    );
  }

  return {
    ok: true as const,
    value: {
      bitDepth,
      colorType,
      height,
      interlace,
      width,
    } satisfies PngHeader,
  };
};

const readNextPngChunk = (
  bytes: Uint8Array,
  view: DataView,
  offset: number
) => {
  if (offset + 12 > bytes.byteLength) {
    return failPng("PNG chunk header is truncated.");
  }

  const length = view.getUint32(offset, false);
  const dataStart = offset + 8;
  const dataEnd = dataStart + length;
  const chunkEnd = dataEnd + 4;

  if (length > 0x7f_ff_ff_ff || chunkEnd > bytes.byteLength) {
    return failPng("PNG chunk length exceeds file bounds.");
  }

  const type = readAscii4(bytes, offset + 4);
  const expectedCrc = view.getUint32(dataEnd, false);
  const actualCrc = crc32(bytes.subarray(offset + 4, dataEnd));

  if (actualCrc !== expectedCrc) {
    return failPng(`PNG ${type} chunk failed CRC validation.`);
  }

  return {
    ok: true as const,
    value: {
      data: bytes.subarray(dataStart, dataEnd),
      end: chunkEnd,
      start: offset,
      type,
    } satisfies PngChunk,
  };
};

const isAnimatedActl = (data: Uint8Array) => {
  if (data.byteLength < 8) {
    return false;
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  return view.getUint32(0, false) > 1;
};

const isValidPlteLength = (len: number) =>
  len > 0 && len % 3 === 0 && len <= 768;

const parseFirstPngChunk = (chunk: PngChunk) => {
  if (chunk.type !== "IHDR") {
    return failPng("PNG must begin with an IHDR chunk.");
  }

  return parseIhdr(chunk.data);
};

const parsePngChunks = (bytes: Uint8Array) => {
  if (!hasPngSignature(bytes)) {
    return failPng("Invalid PNG signature.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: PngChunk[] = [];
  const idatChunks: Uint8Array[] = [];
  let header: PngHeader | null = null;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  let isAnimated = false;
  let foundIend = false;
  let iendEnd = 0;
  let offset: number = PNG_SIGNATURE.length;

  while (offset < bytes.byteLength) {
    const nextChunk = readNextPngChunk(bytes, view, offset);

    if (!nextChunk.ok) {
      return nextChunk;
    }

    const chunk = nextChunk.value;

    chunks.push(chunk);
    offset = chunk.end;

    if (chunks.length === 1) {
      const parsedHeader = parseFirstPngChunk(chunk);

      if (!parsedHeader.ok) {
        return parsedHeader;
      }

      header = parsedHeader.value;
      continue;
    }

    if (chunk.type === "PLTE") {
      if (!isValidPlteLength(chunk.data.byteLength)) {
        return failPng("PNG PLTE chunk has an invalid length.");
      }

      palette = chunk.data;
    } else if (chunk.type === "tRNS") {
      trns = chunk.data;
    } else if (chunk.type === "IDAT") {
      idatChunks.push(chunk.data);
    } else if (chunk.type === "acTL" && isAnimatedActl(chunk.data)) {
      isAnimated = true;
    } else if (chunk.type === "IEND") {
      if (chunk.data.byteLength !== 0) {
        return failPng("PNG IEND chunk must be empty.");
      }

      foundIend = true;
      iendEnd = chunk.end;
      break;
    }
  }

  if (header === null || !foundIend || idatChunks.length === 0) {
    return failPng("PNG is incomplete or missing required chunks.");
  }

  if (header.colorType === 3 && palette === null) {
    return failPng("Indexed PNG is missing a PLTE chunk.");
  }

  return {
    ok: true as const,
    value: {
      chunks,
      header,
      idatChunks,
      iendEnd,
      isAnimated,
      palette,
      trns,
    } satisfies ParsedPng,
  };
};

const scanlineByteLength = (
  width: number,
  channels: number,
  bitDepth: number
) => Math.ceil((width * channels * bitDepth) / 8);

const expectedInflatedLength = (header: PngHeader) => {
  const channels = CHANNELS_BY_COLOR_TYPE.get(header.colorType) ?? 4;

  if (header.interlace === 0) {
    return (
      header.height *
      (1 + scanlineByteLength(header.width, channels, header.bitDepth))
    );
  }

  let total = 0;

  for (const pass of ADAM7_PASSES) {
    const passWidth = Math.ceil((header.width - pass.colStart) / pass.colStep);

    const passHeight = Math.ceil(
      (header.height - pass.rowStart) / pass.rowStep
    );

    if (passWidth > 0 && passHeight > 0) {
      total +=
        passHeight *
        (1 + scanlineByteLength(passWidth, channels, header.bitDepth));
    }
  }

  return total;
};

const paethPredictor = (a: number, b: number, c: number) => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);

  if (pa <= pb && pa <= pc) {
    return a;
  }

  if (pb <= pc) {
    return b;
  }

  return c;
};

const reconstructFilterByte = (
  filterType: number,
  value: number,
  left: number,
  up: number,
  upLeft: number
) => {
  if (filterType === 0) {
    return value;
  }

  if (filterType === 1) {
    return (value + left) % 256;
  }

  if (filterType === 2) {
    return (value + up) % 256;
  }

  if (filterType === 3) {
    return (value + Math.floor((left + up) / 2)) % 256;
  }

  if (filterType === 4) {
    return (value + paethPredictor(left, up, upLeft)) % 256;
  }

  return -1;
};

const unfilterRows = (
  inflated: Uint8Array,
  startOffset: number,
  width: number,
  height: number,
  channels: number,
  bitDepth: number,
  onRow: RowCallback
) => {
  const stride = scanlineByteLength(width, channels, bitDepth);
  const bpp = Math.max(1, Math.floor((channels * bitDepth) / 8));
  let prevRow = new Uint8Array(stride);
  let currRow = new Uint8Array(stride);
  let srcOffset = startOffset;

  for (let row = 0; row < height; row += 1) {
    const filterType = inflated[srcOffset] ?? -1;

    srcOffset += 1;

    for (let col = 0; col < stride; col += 1) {
      const value = inflated[srcOffset + col] ?? 0;
      const left = col >= bpp ? (currRow[col - bpp] ?? 0) : 0;
      const up = row > 0 ? (prevRow[col] ?? 0) : 0;
      const upLeft = row > 0 && col >= bpp ? (prevRow[col - bpp] ?? 0) : 0;

      const reconstructed = reconstructFilterByte(
        filterType,
        value,
        left,
        up,
        upLeft
      );

      if (reconstructed < 0) {
        return failPng("PNG scanline uses an invalid filter type.");
      }

      currRow[col] = reconstructed;
    }

    onRow(row, currRow);

    const swap = prevRow;

    prevRow = currRow;
    currRow = swap;
    srcOffset += stride;
  }

  return { nextOffset: srcOffset, ok: true as const };
};

const readPackedSample = (
  row: Uint8Array,
  pixelIndex: number,
  bitDepth: number
) => {
  const samplesPerByte = 8 / bitDepth;
  const byteIndex = Math.floor(pixelIndex / samplesPerByte);
  const slot = pixelIndex % samplesPerByte;
  const shiftDivisor = 2 ** ((samplesPerByte - 1 - slot) * bitDepth);
  const modulus = 2 ** bitDepth;

  return Math.floor((row[byteIndex] ?? 0) / shiftDivisor) % modulus;
};

const scaleGraySample = (sample: number, bitDepth: number) => {
  if (bitDepth === 1) {
    return sample * 255;
  }

  if (bitDepth === 2) {
    return sample * 85;
  }

  if (bitDepth === 4) {
    return sample * 17;
  }

  return sample;
};

const readTrnsGray = (trns: Uint8Array | null) => {
  if (trns === null || trns.byteLength < 2) {
    return null;
  }

  return (trns[0] ?? 0) * 256 + (trns[1] ?? 0);
};

const readTrnsRgb = (trns: Uint8Array | null) => {
  if (trns === null || trns.byteLength < 6) {
    return null;
  }

  return {
    b: (trns[4] ?? 0) * 256 + (trns[5] ?? 0),
    g: (trns[2] ?? 0) * 256 + (trns[3] ?? 0),
    r: (trns[0] ?? 0) * 256 + (trns[1] ?? 0),
  };
};

const writeRgbaPixel = (
  dst: Uint8Array,
  dstIndex: number,
  r: number,
  g: number,
  b: number,
  a: number
) => {
  dst[dstIndex] = r;
  dst[dstIndex + 1] = g;
  dst[dstIndex + 2] = b;
  dst[dstIndex + 3] = a;
};

const expandRgbaRow = (
  row: Uint8Array,
  width: number,
  bitDepth: number,
  onPixel: PixelCallback
) => {
  const step = bitDepth === 16 ? 8 : 4;
  const stride = bitDepth === 16 ? 2 : 1;

  for (let x = 0; x < width; x += 1) {
    const base = x * step;

    onPixel(
      x,
      row[base] ?? 0,
      row[base + stride] ?? 0,
      row[base + stride * 2] ?? 0,
      row[base + stride * 3] ?? 255
    );
  }
};

const expandRgbRow = (
  row: Uint8Array,
  width: number,
  bitDepth: number,
  trns: Uint8Array | null,
  onPixel: PixelCallback
) => {
  const trnsRgb = readTrnsRgb(trns);
  const step = bitDepth === 16 ? 6 : 3;

  for (let x = 0; x < width; x += 1) {
    const base = x * step;

    const r = row[base] ?? 0;
    const g = bitDepth === 16 ? (row[base + 2] ?? 0) : (row[base + 1] ?? 0);
    const b = bitDepth === 16 ? (row[base + 4] ?? 0) : (row[base + 2] ?? 0);

    const matchR = bitDepth === 16 ? r * 256 + (row[base + 1] ?? 0) : r;
    const matchG = bitDepth === 16 ? g * 256 + (row[base + 3] ?? 0) : g;
    const matchB = bitDepth === 16 ? b * 256 + (row[base + 5] ?? 0) : b;

    const transparent =
      trnsRgb !== null &&
      matchR === trnsRgb.r &&
      matchG === trnsRgb.g &&
      matchB === trnsRgb.b;

    onPixel(x, r, g, b, transparent ? 0 : 255);
  }
};

const expandPaletteRow = (
  row: Uint8Array,
  width: number,
  bitDepth: number,
  palette: Uint8Array,
  trns: Uint8Array | null,
  onPixel: PixelCallback
) => {
  for (let x = 0; x < width; x += 1) {
    const index =
      bitDepth === 8 ? (row[x] ?? 0) : readPackedSample(row, x, bitDepth);

    const pBase = index * 3;

    const alpha =
      trns !== null && index < trns.byteLength ? (trns[index] ?? 255) : 255;

    onPixel(
      x,
      palette[pBase] ?? 0,
      palette[pBase + 1] ?? 0,
      palette[pBase + 2] ?? 0,
      alpha
    );
  }
};

const expandGrayAlphaRow = (
  row: Uint8Array,
  width: number,
  bitDepth: number,
  onPixel: PixelCallback
) => {
  const step = bitDepth === 16 ? 4 : 2;
  const stride = bitDepth === 16 ? 2 : 1;

  for (let x = 0; x < width; x += 1) {
    const base = x * step;
    const gray = row[base] ?? 0;
    const alpha = row[base + stride] ?? 255;

    onPixel(x, gray, gray, gray, alpha);
  }
};

const expandGrayRow = (
  row: Uint8Array,
  width: number,
  bitDepth: number,
  trns: Uint8Array | null,
  onPixel: PixelCallback
) => {
  const trnsGray = readTrnsGray(trns);

  for (let x = 0; x < width; x += 1) {
    let gray: number;
    let rawSample: number;

    if (bitDepth === 16) {
      const base = x * 2;

      gray = row[base] ?? 0;
      rawSample = gray * 256 + (row[base + 1] ?? 0);
    } else {
      rawSample =
        bitDepth === 8 ? (row[x] ?? 0) : readPackedSample(row, x, bitDepth);
      gray = scaleGraySample(rawSample, bitDepth);
    }

    const alpha = trnsGray !== null && rawSample === trnsGray ? 0 : 255;

    onPixel(x, gray, gray, gray, alpha);
  }
};

const expandRowToRgba = (
  row: Uint8Array,
  width: number,
  header: PngHeader,
  palette: Uint8Array | null,
  trns: Uint8Array | null,
  onPixel: PixelCallback
) => {
  if (header.colorType === 6) {
    expandRgbaRow(row, width, header.bitDepth, onPixel);

    return;
  }

  if (header.colorType === 2) {
    expandRgbRow(row, width, header.bitDepth, trns, onPixel);

    return;
  }

  if (header.colorType === 3 && palette !== null) {
    expandPaletteRow(row, width, header.bitDepth, palette, trns, onPixel);

    return;
  }

  if (header.colorType === 4) {
    expandGrayAlphaRow(row, width, header.bitDepth, onPixel);

    return;
  }

  expandGrayRow(row, width, header.bitDepth, trns, onPixel);
};

const concatUint8Arrays = (arrays: readonly Uint8Array[]) => {
  let total = 0;

  for (const array of arrays) {
    total += array.byteLength;
  }

  const merged = new Uint8Array(total);
  let offset = 0;

  for (const array of arrays) {
    merged.set(array, offset);
    offset += array.byteLength;
  }

  return merged;
};

const decodePngPixels = (parsed: ParsedPng) => {
  const { header, idatChunks, palette, trns } = parsed;
  const expectedLength = expectedInflatedLength(header);

  if (expectedLength > MAX_PNG_INFLATED_BYTES) {
    return failPng(
      `PNG uncompressed pixel data (${expectedLength} bytes) exceeds the maximum of ${MAX_PNG_INFLATED_BYTES} bytes.`
    );
  }

  const compressed = concatUint8Arrays(idatChunks);
  let inflated: Uint8Array;

  try {
    const buffer = inflateSync(compressed, { maxOutputLength: expectedLength });

    inflated = new Uint8Array(
      buffer.buffer,
      buffer.byteOffset,
      buffer.byteLength
    );
  } catch {
    return failPng(
      "PNG image data is corrupt or exceeds safe decompression bounds."
    );
  }

  if (inflated.byteLength !== expectedLength) {
    return failPng("PNG image data length does not match IHDR dimensions.");
  }

  const channels = CHANNELS_BY_COLOR_TYPE.get(header.colorType) ?? 4;
  const rgba = new Uint8Array(header.width * header.height * 4);

  if (header.interlace === 0) {
    const unfiltered = unfilterRows(
      inflated,
      0,
      header.width,
      header.height,
      channels,
      header.bitDepth,
      (y, row) => {
        const rowDstBase = y * header.width * 4;

        expandRowToRgba(
          row,
          header.width,
          header,
          palette,
          trns,
          (x, r, g, b, a) => {
            writeRgbaPixel(rgba, rowDstBase + x * 4, r, g, b, a);
          }
        );
      }
    );

    if (!unfiltered.ok) {
      return unfiltered;
    }

    return { ok: true as const, value: rgba };
  }

  let passOffset = 0;

  for (const pass of ADAM7_PASSES) {
    const passWidth = Math.ceil((header.width - pass.colStart) / pass.colStep);

    const passHeight = Math.ceil(
      (header.height - pass.rowStart) / pass.rowStep
    );

    if (passWidth <= 0 || passHeight <= 0) {
      continue;
    }

    const unfiltered = unfilterRows(
      inflated,
      passOffset,
      passWidth,
      passHeight,
      channels,
      header.bitDepth,
      (py, row) => {
        const dstY = pass.rowStart + py * pass.rowStep;

        expandRowToRgba(
          row,
          passWidth,
          header,
          palette,
          trns,
          (px, r, g, b, a) => {
            const dstX = pass.colStart + px * pass.colStep;

            writeRgbaPixel(rgba, (dstY * header.width + dstX) * 4, r, g, b, a);
          }
        );
      }
    );

    if (!unfiltered.ok) {
      return unfiltered;
    }

    passOffset = unfiltered.nextOffset;
  }

  return { ok: true as const, value: rgba };
};

const hasTransparency = (rgba: Uint8Array) => {
  for (let idx = 3; idx < rgba.byteLength; idx += 4) {
    if ((rgba[idx] ?? 255) < 255) {
      return true;
    }
  }

  return false;
};

const scoreFilterByte = (byte: number) => (byte < 128 ? byte : 256 - byte);

const applyRowFilter = (
  filterType: number,
  rawRow: Uint8Array,
  prevRow: Uint8Array | null,
  bpp: number,
  out: Uint8Array
) => {
  let score = 0;

  for (let col = 0; col < rawRow.byteLength; col += 1) {
    const value = rawRow[col] ?? 0;
    const left = col >= bpp ? (rawRow[col - bpp] ?? 0) : 0;
    const up = prevRow === null ? 0 : (prevRow[col] ?? 0);

    const upLeft =
      prevRow !== null && col >= bpp ? (prevRow[col - bpp] ?? 0) : 0;

    let filtered: number;

    if (filterType === 0) {
      filtered = value;
    } else if (filterType === 1) {
      filtered = (value - left + 256) % 256;
    } else if (filterType === 2) {
      filtered = (value - up + 256) % 256;
    } else if (filterType === 3) {
      filtered = (value - Math.floor((left + up) / 2) + 256) % 256;
    } else {
      filtered = (value - paethPredictor(left, up, upLeft) + 256) % 256;
    }

    out[col] = filtered;
    score += scoreFilterByte(filtered);
  }

  return score;
};

const makePngChunk = (type: string, data: Uint8Array) => {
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

/** Encodes an 8-bit RGBA pixel buffer into a clean metadata-free PNG using adaptive row filters and zlib. */
export const encodePng = (
  rgba: Uint8Array,
  width: number,
  height: number,
  preservedChunks: readonly Uint8Array[] = []
) => {
  const transparent = hasTransparency(rgba);
  const channels = transparent ? 4 : 3;
  const colorType = transparent ? 6 : 2;
  const stride = width * channels;
  const scanlines = new Uint8Array(height * (1 + stride));
  const rawRow = new Uint8Array(stride);
  let prevRow: Uint8Array | null = null;
  const candidate = new Uint8Array(stride);
  const bestRow = new Uint8Array(stride);

  for (let y = 0; y < height; y += 1) {
    const srcRowBase = y * width * 4;

    if (transparent) {
      rawRow.set(rgba.subarray(srcRowBase, srcRowBase + stride));
    } else {
      for (let x = 0; x < width; x += 1) {
        const srcIdx = srcRowBase + x * 4;
        const dstIdx = x * 3;

        rawRow[dstIdx] = rgba[srcIdx] ?? 0;
        rawRow[dstIdx + 1] = rgba[srcIdx + 1] ?? 0;
        rawRow[dstIdx + 2] = rgba[srcIdx + 2] ?? 0;
      }
    }

    let bestFilter = 0;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let filterType = 0; filterType <= 4; filterType += 1) {
      const score = applyRowFilter(
        filterType,
        rawRow,
        prevRow,
        channels,
        candidate
      );

      if (score < bestScore) {
        bestScore = score;
        bestFilter = filterType;
        bestRow.set(candidate);
      }
    }

    const dstRowOffset = y * (1 + stride);

    scanlines[dstRowOffset] = bestFilter;
    scanlines.set(bestRow, dstRowOffset + 1);

    if (prevRow === null) {
      prevRow = new Uint8Array(stride);
    }

    prevRow.set(rawRow);
  }

  const ihdrData = new Uint8Array(13);
  const ihdrView = new DataView(ihdrData.buffer);

  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdrData[8] = 8;
  ihdrData[9] = colorType;
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;

  const deflated = deflateSync(scanlines, { level: 9 });

  const idatBytes = new Uint8Array(
    deflated.buffer,
    deflated.byteOffset,
    deflated.byteLength
  );

  return concatUint8Arrays([
    new Uint8Array(PNG_SIGNATURE),
    makePngChunk("IHDR", ihdrData),
    ...preservedChunks,
    makePngChunk("IDAT", idatBytes),
    makePngChunk("IEND", new Uint8Array(0)),
  ]);
};

const collectReencodeRenderingChunks = (
  bytes: Uint8Array,
  parsed: ParsedPng
) => {
  const isGrayscale =
    parsed.header.colorType === 0 || parsed.header.colorType === 4;

  const preserved: Uint8Array[] = [];
  const seen = new Set<string>();

  for (const chunk of parsed.chunks) {
    if (seen.has(chunk.type)) {
      continue;
    }

    const keep =
      REENCODE_PRESERVED_CHUNKS.has(chunk.type) ||
      (chunk.type === "iCCP" && !isGrayscale);

    if (keep) {
      seen.add(chunk.type);
      preserved.push(bytes.subarray(chunk.start, chunk.end));
    }
  }

  return preserved;
};

const stripPngMetadataChunks = (bytes: Uint8Array, parsed: ParsedPng) => {
  const keptSlices: Uint8Array[] = [new Uint8Array(PNG_SIGNATURE)];
  let strippedAny = false;

  for (const chunk of parsed.chunks) {
    const keep =
      RENDERING_CHUNKS.has(chunk.type) ||
      (parsed.isAnimated && APNG_CHUNKS.has(chunk.type));

    if (keep) {
      keptSlices.push(bytes.subarray(chunk.start, chunk.end));
    } else {
      strippedAny = true;
    }
  }

  const modified = strippedAny || parsed.iendEnd < bytes.byteLength;

  return {
    bytes: modified ? concatUint8Arrays(keptSlices) : bytes,
    strippedAny: modified,
  };
};

/** Inspects a PNG's dimensions, chunks, and pixel data for validation and tests. */
export const inspectPng = (bytes: Uint8Array) => {
  const parsed = parsePngChunks(bytes);

  if (!parsed.ok) {
    return parsed;
  }

  const pixels = decodePngPixels(parsed.value);

  if (!pixels.ok) {
    return pixels;
  }

  return {
    ok: true as const,
    value: {
      chunkTypes: parsed.value.chunks.map((chunk) => chunk.type),
      height: parsed.value.header.height,
      isAnimated: parsed.value.isAnimated,
      rgba: pixels.value,
      width: parsed.value.header.width,
    },
  };
};

/**
 * Validates, strips metadata chunks (`eXIf`, `tEXt`, `iTXt`, `zTXt`, `tIME`),
 * downscales oversized static PNGs while preserving alpha transparency, and
 * avoids inflating already-optimized assets.
 */
export const optimizePng = (bytes: Uint8Array) => {
  const parsed = parsePngChunks(bytes);

  if (!parsed.ok) {
    return parsed;
  }

  const pixels = decodePngPixels(parsed.value);

  if (!pixels.ok) {
    return pixels;
  }

  const { header, isAnimated } = parsed.value;
  const stripped = stripPngMetadataChunks(bytes, parsed.value);

  if (isAnimated) {
    return {
      ok: true as const,
      value: {
        bytes: stripped.bytes,
        height: header.height,
        optimized: stripped.strippedAny,
        width: header.width,
      },
    };
  }

  const preservedChunks = collectReencodeRenderingChunks(bytes, parsed.value);
  const target = computeTargetDimensions(header.width, header.height);

  if (target.resized) {
    const resizedRgba = resizeRgba(
      pixels.value,
      header.width,
      header.height,
      target.width,
      target.height
    );

    const encoded = encodePng(
      resizedRgba,
      target.width,
      target.height,
      preservedChunks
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

  const reencoded = encodePng(
    pixels.value,
    header.width,
    header.height,
    preservedChunks
  );

  if (reencoded.byteLength < stripped.bytes.byteLength) {
    return {
      ok: true as const,
      value: {
        bytes: reencoded,
        height: header.height,
        optimized: true,
        width: header.width,
      },
    };
  }

  return {
    ok: true as const,
    value: {
      bytes: stripped.bytes,
      height: header.height,
      optimized: stripped.strippedAny,
      width: header.width,
    },
  };
};
