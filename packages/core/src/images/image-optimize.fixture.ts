import { crc32, deflateSync } from "node:zlib";

export const PNG_SIG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

export const utf8 = (text: string) => new TextEncoder().encode(text);

export const concatBytes = (parts: readonly Uint8Array[]) => {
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

export const makeRawPngChunk = (type: string, data: Uint8Array) => {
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

export const injectPngChunksBeforeIend = (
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

export const makeIndexedPng = (width: number, height: number) => {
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

export const makeRawPng = (
  width: number,
  height: number,
  bitDepth: number,
  colorType: number,
  interlace: number,
  scanlines: Uint8Array,
  extraChunksAfterIhdr: readonly Uint8Array[] = []
) => {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);

  view.setUint32(0, width, false);
  view.setUint32(4, height, false);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  ihdr[12] = interlace;

  const idat = deflateSync(scanlines, { level: 1 });

  return concatBytes([
    PNG_SIG,
    makeRawPngChunk("IHDR", ihdr),
    ...extraChunksAfterIhdr,
    makeRawPngChunk(
      "IDAT",
      new Uint8Array(idat.buffer, idat.byteOffset, idat.byteLength)
    ),
    makeRawPngChunk("IEND", new Uint8Array(0)),
  ]);
};

export const makeExifApp1Segment = (
  orientation: number,
  gpsNote: string,
  littleEndian = true
) => {
  const noteBytes = utf8(gpsNote);
  const tiffLength = 8 + 2 + 12 + 4 + noteBytes.byteLength;
  const payload = new Uint8Array(6 + tiffLength);
  const view = new DataView(payload.buffer);
  const endianByte = littleEndian ? 0x49 : 0x4d;

  payload.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 0);
  payload[6] = endianByte;
  payload[7] = endianByte;
  view.setUint16(8, 42, littleEndian);
  view.setUint32(10, 8, littleEndian);
  view.setUint16(14, 1, littleEndian);
  view.setUint16(16, 0x01_12, littleEndian);
  view.setUint16(18, 3, littleEndian);
  view.setUint32(20, 1, littleEndian);
  view.setUint16(24, orientation, littleEndian);
  view.setUint32(28, 0, littleEndian);
  payload.set(noteBytes, 32);

  const segment = new Uint8Array(4 + payload.byteLength);
  const segView = new DataView(segment.buffer);

  segment[0] = 0xff;
  segment[1] = 0xe1;
  segView.setUint16(2, payload.byteLength + 2, false);
  segment.set(payload, 4);

  return segment;
};

export const makeCmykJpegWithoutApp14 = (width: number, height: number) => {
  const dqt = new Uint8Array(69);

  dqt.set([0xff, 0xdb, 0x00, 0x43, 0x00], 0);
  dqt.fill(1, 5);

  const sof0 = new Uint8Array(22);
  const sofView = new DataView(sof0.buffer);

  sof0.set([0xff, 0xc0, 0x00, 0x14, 0x08], 0);
  sofView.setUint16(5, height, false);
  sofView.setUint16(7, width, false);
  sof0.set([4, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 4, 0x11, 0], 9);

  const dhtDc = new Uint8Array([
    0xff, 0xc4, 0x00, 0x14, 0x00, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0,
  ]);

  const dhtAc = new Uint8Array([
    0xff, 0xc4, 0x00, 0x14, 0x10, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0,
  ]);

  const sos = new Uint8Array([
    0xff, 0xda, 0x00, 0x0e, 4, 1, 0x00, 2, 0x00, 3, 0x00, 4, 0x00, 0x00, 0x3f,
    0x00,
  ]);

  const mcuCount = Math.ceil(width / 8) * Math.ceil(height / 8);

  return concatBytes([
    new Uint8Array([0xff, 0xd8]),
    dqt,
    sof0,
    dhtDc,
    dhtAc,
    sos,
    new Uint8Array(mcuCount),
    new Uint8Array([0xff, 0xd9]),
  ]);
};

export const makeComSegment = (comment: string) => {
  const data = utf8(comment);
  const segment = new Uint8Array(4 + data.byteLength);
  const view = new DataView(segment.buffer);

  segment[0] = 0xff;
  segment[1] = 0xfe;
  view.setUint16(2, data.byteLength + 2, false);
  segment.set(data, 4);

  return segment;
};

export const injectJpegSegmentsAfterSoi = (
  jpegBytes: Uint8Array,
  segments: readonly Uint8Array[]
) =>
  concatBytes([jpegBytes.subarray(0, 2), ...segments, jpegBytes.subarray(2)]);

export const containsAscii = (bytes: Uint8Array, needle: string) => {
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

export const makeAnimatedGif = () =>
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

export const makeWebpChunk = (type: string, data: Uint8Array) => {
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

export const makeWebpContainer = (chunks: readonly Uint8Array[]) => {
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

export const makeVp8xChunk = (width: number, height: number, flags: number) => {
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

export const makeVp8lChunkWithDimensions = (width: number, height: number) => {
  const data = new Uint8Array(13);
  const packed = width - 1 + (height - 1) * 16_384;

  data[0] = 0x2f;
  new DataView(data.buffer).setUint32(1, packed, true);

  return makeWebpChunk("VP8L", data);
};
