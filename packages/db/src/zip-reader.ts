import { crc32, inflateRawSync } from "node:zlib";

import { MAX_CSV_IMPORT_BYTES } from "@repo/domain";

/** Maximum number of entries allowed in an uploaded ZIP archive. */
export const MAX_ZIP_ENTRIES = 64;

const MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;
const MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
const MAX_ZIP_COMPRESSION_RATIO = 100;
const MIN_RATIO_CHECK_UNCOMPRESSED_BYTES = 64 * 1024;

const EOCD_SIGNATURE = 0x06_05_4b_50;
const CD_SIGNATURE = 0x02_01_4b_50;
const LFH_SIGNATURE = 0x04_03_4b_50;
const EOCD_MIN_LENGTH = 22;
const EOCD_MAX_COMMENT_LENGTH = 65_535;
const CD_HEADER_LENGTH = 46;
const LFH_HEADER_LENGTH = 30;
const ZIP64_COUNT_SENTINEL = 0xff_ff;
const ZIP64_OFFSET_SENTINEL = 0xff_ff_ff_ff;

const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

const UNIX_MODE_SHIFT = 65_536;
const UNIX_TYPE_UNIT = 0o1_0000;
const UNIX_SYMLINK_TYPE = 0o12_0000;
const UNIX_DIR_TYPE = 0o04_0000;

const UNIX_FORBIDDEN_TYPES = new Set([
  0o01_0000, 0o02_0000, 0o06_0000, 0o14_0000,
]);

const DRIVE_PREFIX_PATTERN = /^[A-Za-z]:/u;
const NESTED_ARCHIVE_PATTERN = /\.(?:zip|gz|tgz|tar|rar|7z|bz2|xz)$/iu;
const UTF8_NAME_DECODER = new TextDecoder("utf-8", { fatal: true });

interface ExtractedZipEntry {
  readonly data: Uint8Array;
  readonly name: string;
}

/** Result of inspecting and extracting selected files from a ZIP archive. */
export type ZipExtractionResult =
  | {
      readonly entries: readonly ExtractedZipEntry[];
      readonly ok: true;
    }
  | {
      readonly detail: string;
      readonly ok: false;
    };

const failZip = (detail: string) =>
  ({ detail, ok: false }) satisfies ZipExtractionResult;

/** Checks whether the leading bytes match a PKZIP local-file or empty-archive signature. */
export const looksLikeZipArchive = (bytes: Uint8Array) =>
  bytes.byteLength >= 4 &&
  bytes[0] === 0x50 &&
  bytes[1] === 0x4b &&
  ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
    (bytes[2] === 0x05 && bytes[3] === 0x06));

const findEocdOffset = (view: DataView) => {
  const minOffset = Math.max(
    0,
    view.byteLength - EOCD_MIN_LENGTH - EOCD_MAX_COMMENT_LENGTH
  );

  for (
    let offset = view.byteLength - EOCD_MIN_LENGTH;
    offset >= minOffset;
    offset -= 1
  ) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) {
      const commentLength = view.getUint16(offset + 20, true);

      if (offset + EOCD_MIN_LENGTH + commentLength === view.byteLength) {
        return offset;
      }
    }
  }

  return -1;
};

const isMacOsMetadataEntry = (name: string) => {
  const normalized = name.replaceAll("\\", "/");

  return (
    normalized === "__MACOSX" ||
    normalized.startsWith("__MACOSX/") ||
    normalized.endsWith("/.DS_Store") ||
    normalized === ".DS_Store"
  );
};

const validateEntryPath = (name: string) => {
  if (name.length === 0) {
    return "ZIP archive contains an entry with an empty filename.";
  }

  if (name.includes("\0")) {
    return "ZIP archive entry filename contains a NUL character.";
  }

  if (
    name.startsWith("/") ||
    name.startsWith("\\") ||
    DRIVE_PREFIX_PATTERN.test(name)
  ) {
    return "ZIP archive contains an absolute path, which isn't allowed.";
  }

  const segments = name.split(/[\\/]/u);

  for (const segment of segments) {
    if (segment === "..") {
      return "ZIP archive contains a path traversal entry, which isn't allowed.";
    }
  }

  return null;
};

const exceedsCompressionRatio = (
  compressedSize: number,
  uncompressedSize: number
) =>
  uncompressedSize > MIN_RATIO_CHECK_UNCOMPRESSED_BYTES &&
  (compressedSize === 0 ||
    uncompressedSize / compressedSize > MAX_ZIP_COMPRESSION_RATIO);

interface ParsedCentralEntry {
  readonly compressedSize: number;
  readonly compressionMethod: number;
  readonly crc32: number;
  readonly isDirectory: boolean;
  readonly localHeaderOffset: number;
  readonly name: string;
  readonly uncompressedSize: number;
}

const unixFileTypeOf = (externalAttributes: number) => {
  const unixMode = Math.floor(externalAttributes / UNIX_MODE_SHIFT);

  return Math.floor(unixMode / UNIX_TYPE_UNIT) * UNIX_TYPE_UNIT;
};

const validateNonDirectoryEntry = (
  name: string,
  compressedSize: number,
  uncompressedSize: number,
  nextTotalUncompressed: number
) => {
  if (NESTED_ARCHIVE_PATTERN.test(name)) {
    return "ZIP archive contains a nested archive, which isn't allowed.";
  }

  if (uncompressedSize > MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES) {
    return "A file inside the ZIP archive exceeds the uncompressed size limit.";
  }

  if (nextTotalUncompressed > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES) {
    return "The ZIP archive exceeds the maximum total uncompressed size limit.";
  }

  if (exceedsCompressionRatio(compressedSize, uncompressedSize)) {
    return "The ZIP archive has a suspicious compression ratio and was rejected.";
  }

  return null;
};

const parseOneCentralEntry = (
  archive: Uint8Array,
  view: DataView,
  cursor: number,
  cdEnd: number,
  declaredTotalUncompressed: number
) => {
  if (cursor + CD_HEADER_LENGTH > cdEnd) {
    return {
      detail: "ZIP archive central directory entry is truncated.",
      ok: false as const,
    };
  }

  if (view.getUint32(cursor, true) !== CD_SIGNATURE) {
    return {
      detail: "ZIP archive central directory header is corrupt.",
      ok: false as const,
    };
  }

  const flags = view.getUint16(cursor + 8, true);
  const compressionMethod = view.getUint16(cursor + 10, true);
  const expectedCrc32 = view.getUint32(cursor + 16, true);
  const compressedSize = view.getUint32(cursor + 20, true);
  const uncompressedSize = view.getUint32(cursor + 24, true);
  const nameLength = view.getUint16(cursor + 28, true);
  const extraLength = view.getUint16(cursor + 30, true);
  const commentLength = view.getUint16(cursor + 32, true);
  const externalAttributes = view.getUint32(cursor + 38, true);
  const localHeaderOffset = view.getUint32(cursor + 42, true);

  const nextCursor =
    cursor + CD_HEADER_LENGTH + nameLength + extraLength + commentLength;

  if (nextCursor > cdEnd) {
    return {
      detail: "ZIP archive entry metadata extends past central directory.",
      ok: false as const,
    };
  }

  if (flags % 2 !== 0) {
    return {
      detail: "Password-protected ZIP archives aren't supported.",
      ok: false as const,
    };
  }

  if (
    compressedSize === ZIP64_OFFSET_SENTINEL ||
    uncompressedSize === ZIP64_OFFSET_SENTINEL ||
    localHeaderOffset === ZIP64_OFFSET_SENTINEL
  ) {
    return {
      detail: "ZIP64 entries aren't supported.",
      ok: false as const,
    };
  }

  let name: string;

  try {
    name = UTF8_NAME_DECODER.decode(
      archive.subarray(
        cursor + CD_HEADER_LENGTH,
        cursor + CD_HEADER_LENGTH + nameLength
      )
    );
  } catch {
    return {
      detail: "ZIP archive contains an entry with a non-UTF-8 filename.",
      ok: false as const,
    };
  }

  const pathError = validateEntryPath(name);

  if (pathError !== null) {
    return { detail: pathError, ok: false as const };
  }

  const unixType = unixFileTypeOf(externalAttributes);

  if (unixType === UNIX_SYMLINK_TYPE) {
    return {
      detail: "ZIP archive contains a symbolic link, which isn't allowed.",
      ok: false as const,
    };
  }

  if (UNIX_FORBIDDEN_TYPES.has(unixType)) {
    return {
      detail: "ZIP archive contains a special file type, which isn't allowed.",
      ok: false as const,
    };
  }

  const isDirectory = name.endsWith("/") || unixType === UNIX_DIR_TYPE;
  let nextTotalUncompressed = declaredTotalUncompressed;

  if (!isDirectory && !isMacOsMetadataEntry(name)) {
    nextTotalUncompressed += uncompressedSize;

    const entryError = validateNonDirectoryEntry(
      name,
      compressedSize,
      uncompressedSize,
      nextTotalUncompressed
    );

    if (entryError !== null) {
      return { detail: entryError, ok: false as const };
    }
  }

  return {
    entry: {
      compressedSize,
      compressionMethod,
      crc32: expectedCrc32,
      isDirectory,
      localHeaderOffset,
      name,
      uncompressedSize,
    } satisfies ParsedCentralEntry,
    nextCursor,
    nextTotalUncompressed,
    ok: true as const,
  };
};

const parseCentralDirectory = (
  archive: Uint8Array,
  view: DataView,
  eocdOffset: number
) => {
  const diskNumber = view.getUint16(eocdOffset + 4, true);
  const cdStartDisk = view.getUint16(eocdOffset + 6, true);
  const entriesOnDisk = view.getUint16(eocdOffset + 8, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (diskNumber !== 0 || cdStartDisk !== 0 || entriesOnDisk !== totalEntries) {
    return {
      detail: "Multi-disk ZIP archives aren't supported.",
      ok: false as const,
    };
  }

  if (
    totalEntries === ZIP64_COUNT_SENTINEL ||
    cdSize === ZIP64_OFFSET_SENTINEL ||
    cdOffset === ZIP64_OFFSET_SENTINEL
  ) {
    return {
      detail:
        "ZIP64 archives aren't supported. Export a standard ZIP up to 10 MB.",
      ok: false as const,
    };
  }

  if (totalEntries > MAX_ZIP_ENTRIES) {
    return {
      detail: `ZIP archive contains more than the maximum of ${MAX_ZIP_ENTRIES} entries.`,
      ok: false as const,
    };
  }

  const cdEnd = cdOffset + cdSize;

  if (cdEnd > eocdOffset) {
    return {
      detail: "ZIP archive central directory is truncated or corrupt.",
      ok: false as const,
    };
  }

  const entries: ParsedCentralEntry[] = [];
  let cursor = cdOffset;
  let declaredTotalUncompressed = 0;

  for (let index = 0; index < totalEntries; index += 1) {
    const parsed = parseOneCentralEntry(
      archive,
      view,
      cursor,
      cdEnd,
      declaredTotalUncompressed
    );

    if (!parsed.ok) {
      return parsed;
    }

    entries.push(parsed.entry);
    cursor = parsed.nextCursor;
    declaredTotalUncompressed = parsed.nextTotalUncompressed;
  }

  return { cdOffset, entries, ok: true as const };
};

const inflateEntry = (
  compressed: Uint8Array,
  entry: ParsedCentralEntry,
  remainingBudget: number
) => {
  if (entry.compressionMethod === METHOD_STORE) {
    if (entry.compressedSize !== entry.uncompressedSize) {
      return {
        detail: "ZIP archive stored entry has mismatched sizes.",
        ok: false as const,
      };
    }

    if (compressed.byteLength > remainingBudget) {
      return {
        detail:
          "The ZIP archive exceeds the maximum total uncompressed size limit.",
        ok: false as const,
      };
    }

    return { data: compressed, ok: true as const };
  }

  if (entry.compressionMethod !== METHOD_DEFLATE) {
    return {
      detail: `Unsupported ZIP compression method (${entry.compressionMethod}).`,
      ok: false as const,
    };
  }

  const maxOutputLength = Math.min(
    MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES,
    remainingBudget
  );

  try {
    const inflated = inflateRawSync(compressed, { maxOutputLength });

    return { data: inflated, ok: true as const };
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "ERR_BUFFER_TOO_LARGE"
    ) {
      return {
        detail: "The ZIP archive exceeds the maximum uncompressed size limit.",
        ok: false as const,
      };
    }

    return {
      detail:
        "Couldn't decompress a file inside the ZIP archive. The archive may be corrupt.",
      ok: false as const,
    };
  }
};

/**
 * Safely inspects every entry in a ZIP archive for security abuse (path
 * traversal, absolute paths, symlinks, nested archives, entry-count floods,
 * encrypted files, and decompression bombs) and extracts only non-directory
 * entries selected by `shouldExtract`.
 */
export const extractZipEntries = (
  archive: Uint8Array,
  shouldExtract: (fileName: string) => boolean
) => {
  if (archive.byteLength > MAX_CSV_IMPORT_BYTES) {
    return failZip("ZIP archive exceeds the 10 MB upload size limit.");
  }

  if (archive.byteLength < EOCD_MIN_LENGTH) {
    return failZip("The uploaded file isn't a valid ZIP archive.");
  }

  const view = new DataView(
    archive.buffer,
    archive.byteOffset,
    archive.byteLength
  );

  const eocdOffset = findEocdOffset(view);

  if (eocdOffset < 0) {
    return failZip("The uploaded file isn't a valid ZIP archive.");
  }

  const parsed = parseCentralDirectory(archive, view, eocdOffset);

  if (!parsed.ok) {
    return failZip(parsed.detail);
  }

  const extracted: ExtractedZipEntry[] = [];
  let remainingBudget = MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES;

  for (const entry of parsed.entries) {
    if (
      entry.isDirectory ||
      isMacOsMetadataEntry(entry.name) ||
      !shouldExtract(entry.name)
    ) {
      continue;
    }

    if (entry.localHeaderOffset + LFH_HEADER_LENGTH > parsed.cdOffset) {
      return failZip("ZIP archive local file header is out of bounds.");
    }

    if (view.getUint32(entry.localHeaderOffset, true) !== LFH_SIGNATURE) {
      return failZip("ZIP archive local file header is corrupt.");
    }

    const lfhNameLen = view.getUint16(entry.localHeaderOffset + 26, true);
    const lfhExtraLen = view.getUint16(entry.localHeaderOffset + 28, true);

    const dataStart =
      entry.localHeaderOffset + LFH_HEADER_LENGTH + lfhNameLen + lfhExtraLen;

    const dataEnd = dataStart + entry.compressedSize;

    if (dataEnd > parsed.cdOffset) {
      return failZip(
        "ZIP archive entry data extends past the central directory."
      );
    }

    const compressed = archive.subarray(dataStart, dataEnd);
    const decompressed = inflateEntry(compressed, entry, remainingBudget);

    if (!decompressed.ok) {
      return failZip(decompressed.detail);
    }

    const { data } = decompressed;

    if (data.byteLength !== entry.uncompressedSize) {
      return failZip(
        "ZIP archive entry size doesn't match its header. The archive may be corrupt or tampered with."
      );
    }

    if (exceedsCompressionRatio(entry.compressedSize, data.byteLength)) {
      return failZip(
        "The ZIP archive has a suspicious compression ratio and was rejected."
      );
    }

    if (crc32(data) !== entry.crc32) {
      return failZip("ZIP archive entry failed CRC-32 checksum verification.");
    }

    remainingBudget -= data.byteLength;
    extracted.push({ data, name: entry.name });
  }

  return { entries: extracted, ok: true } satisfies ZipExtractionResult;
};
