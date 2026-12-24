import { crc32, createInflateRaw } from "node:zlib";
import type { InflateRaw } from "node:zlib";

import { MAX_CSV_IMPORT_BYTES } from "@repo/domain";
import { Effect, Function as Fn } from "effect";

/** Maximum number of entries allowed in an uploaded ZIP archive. */
export const MAX_ZIP_ENTRIES = 64;

/** Maximum combined uncompressed bytes allowed across all selected ZIP entries. */
export const MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;

const MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;
const MAX_ZIP_COMPRESSION_RATIO = 100;
const MIN_RATIO_CHECK_UNCOMPRESSED_BYTES = 64 * 1024;
const ZIP_STREAM_CHUNK_BYTES = 64 * 1024;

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

/** A validated, unselected-or-ready ZIP entry pointing at its zero-copy compressed slice. */
export interface PreparedZipEntry {
  readonly compressed: Uint8Array;
  readonly compressedSize: number;
  readonly compressionMethod: number;
  readonly crc32: number;
  readonly name: string;
  readonly uncompressedSize: number;
}

/** Result of inspecting a ZIP archive's directory and local headers without decompressing entries. */
export type ZipInspectionResult =
  | {
      readonly entries: readonly PreparedZipEntry[];
      readonly ok: true;
    }
  | {
      readonly detail: string;
      readonly ok: false;
    };

type ZipStreamResult =
  | {
      readonly bytesRead: number;
      readonly ok: true;
    }
  | {
      readonly detail: string;
      readonly ok: false;
    };

const failInspection = (detail: string) =>
  ({ detail, ok: false }) satisfies ZipInspectionResult;

const failStream = (detail: string) =>
  ({ detail, ok: false }) satisfies ZipStreamResult;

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

/**
 * Safely inspects every entry in a ZIP archive for security abuse (path
 * traversal, absolute paths, symlinks, nested archives, entry-count floods,
 * encrypted files, and declared decompression bombs) without decompressing any
 * payload into memory, returning zero-copy references for entries selected by
 * `shouldExtract`.
 */
export const inspectZipArchive = (
  archive: Uint8Array,
  shouldExtract: (fileName: string) => boolean
) => {
  if (archive.byteLength > MAX_CSV_IMPORT_BYTES) {
    return failInspection("ZIP archive exceeds the 10 MB upload size limit.");
  }

  if (archive.byteLength < EOCD_MIN_LENGTH) {
    return failInspection("The uploaded file isn't a valid ZIP archive.");
  }

  const view = new DataView(
    archive.buffer,
    archive.byteOffset,
    archive.byteLength
  );

  const eocdOffset = findEocdOffset(view);

  if (eocdOffset < 0) {
    return failInspection("The uploaded file isn't a valid ZIP archive.");
  }

  const parsed = parseCentralDirectory(archive, view, eocdOffset);

  if (!parsed.ok) {
    return failInspection(parsed.detail);
  }

  const selected: PreparedZipEntry[] = [];

  for (const entry of parsed.entries) {
    if (
      entry.isDirectory ||
      isMacOsMetadataEntry(entry.name) ||
      !shouldExtract(entry.name)
    ) {
      continue;
    }

    if (entry.localHeaderOffset + LFH_HEADER_LENGTH > parsed.cdOffset) {
      return failInspection("ZIP archive local file header is out of bounds.");
    }

    if (view.getUint32(entry.localHeaderOffset, true) !== LFH_SIGNATURE) {
      return failInspection("ZIP archive local file header is corrupt.");
    }

    if (
      entry.compressionMethod !== METHOD_STORE &&
      entry.compressionMethod !== METHOD_DEFLATE
    ) {
      return failInspection(
        `Unsupported ZIP compression method (${entry.compressionMethod}).`
      );
    }

    if (
      entry.compressionMethod === METHOD_STORE &&
      entry.compressedSize !== entry.uncompressedSize
    ) {
      return failInspection("ZIP archive stored entry has mismatched sizes.");
    }

    const lfhNameLen = view.getUint16(entry.localHeaderOffset + 26, true);
    const lfhExtraLen = view.getUint16(entry.localHeaderOffset + 28, true);

    const dataStart =
      entry.localHeaderOffset + LFH_HEADER_LENGTH + lfhNameLen + lfhExtraLen;

    const dataEnd = dataStart + entry.compressedSize;

    if (dataEnd > parsed.cdOffset) {
      return failInspection(
        "ZIP archive entry data extends past the central directory."
      );
    }

    selected.push({
      compressed: archive.subarray(dataStart, dataEnd),
      compressedSize: entry.compressedSize,
      compressionMethod: entry.compressionMethod,
      crc32: entry.crc32,
      name: entry.name,
      uncompressedSize: entry.uncompressedSize,
    });
  }

  return { entries: selected, ok: true } satisfies ZipInspectionResult;
};

const startInflateFeed = (inflate: InflateRaw, compressed: Uint8Array) => {
  let offset = 0;

  const feed = () => {
    while (offset < compressed.byteLength && !inflate.destroyed) {
      const end = Math.min(
        offset + ZIP_STREAM_CHUNK_BYTES,
        compressed.byteLength
      );

      const canContinue = inflate.write(compressed.subarray(offset, end));
      offset = end;

      if (!canContinue) {
        inflate.once("drain", feed);

        return;
      }
    }

    if (!inflate.destroyed) {
      inflate.end();
    }
  };

  feed();
};

const validateFinalStreamState = (
  entry: PreparedZipEntry,
  totalOut: number,
  runningCrc: number
) => {
  if (totalOut !== entry.uncompressedSize) {
    return failStream(
      "ZIP archive entry size doesn't match its header. The archive may be corrupt or tampered with."
    );
  }

  if (runningCrc !== entry.crc32) {
    return failStream("ZIP archive entry failed CRC-32 checksum verification.");
  }

  return { bytesRead: totalOut, ok: true } satisfies ZipStreamResult;
};

type ZipChunkAction = "continue" | "stop";

const streamStoredEntry = <E, R>(
  entry: PreparedZipEntry,
  remainingBudget: number,
  onChunk: (chunk: Uint8Array) => Effect.Effect<ZipChunkAction, E, R>
) =>
  Effect.gen(function* readStoredEntry() {
    if (entry.compressed.byteLength > remainingBudget) {
      return failStream(
        "The ZIP archive exceeds the maximum total uncompressed size limit."
      );
    }

    let runningCrc = 0;
    let totalOut = 0;

    for (
      let offset = 0;
      offset < entry.compressed.byteLength;
      offset += ZIP_STREAM_CHUNK_BYTES
    ) {
      const slice = entry.compressed.subarray(
        offset,
        Math.min(entry.compressed.byteLength, offset + ZIP_STREAM_CHUNK_BYTES)
      );

      totalOut += slice.byteLength;
      runningCrc = crc32(slice, runningCrc);

      const decision = yield* onChunk(slice);

      if (decision === "stop") {
        return { bytesRead: totalOut, ok: true } satisfies ZipStreamResult;
      }

      yield* Effect.yieldNow;
    }

    return validateFinalStreamState(entry, totalOut, runningCrc);
  });

const DECOMPRESS_ERROR_DETAIL =
  "Couldn't decompress a file inside the ZIP archive. The archive may be corrupt.";

const readNextInflateChunk = (iterator: AsyncIterator<unknown>) =>
  Effect.tryPromise({
    catch: () => DECOMPRESS_ERROR_DETAIL,
    try: () => iterator.next(),
  });

const streamDeflatedEntry = <E, R>(
  entry: PreparedZipEntry,
  remainingBudget: number,
  onChunk: (chunk: Uint8Array) => Effect.Effect<ZipChunkAction, E, R>
) =>
  Effect.scoped(
    Effect.gen(function* readDeflatedEntry() {
      const maxOutputLength = Math.min(
        MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES,
        remainingBudget
      );

      const { iterator } = yield* Effect.acquireRelease(
        Effect.sync(() => {
          const stream = createInflateRaw({
            chunkSize: ZIP_STREAM_CHUNK_BYTES,
          });

          const iter = stream[Symbol.asyncIterator]();

          // WARNING: attach a no-op error listener so destroying the inflate stream early (e.g. on a zip-bomb abort or prefix stop) never triggers an unhandled Node stream error event; stream errors still reject `iter.next()`.
          stream.on("error", Fn.constVoid);
          startInflateFeed(stream, entry.compressed);

          return { iterator: iter, stream };
        }),
        ({ stream }) =>
          Effect.sync(() => {
            if (!stream.destroyed) {
              stream.destroy();
            }
          })
      );

      let totalOut = 0;
      let runningCrc = 0;

      for (;;) {
        const nextResult = yield* Effect.result(readNextInflateChunk(iterator));

        if (nextResult._tag === "Failure") {
          return failStream(nextResult.failure);
        }

        const step = nextResult.success;

        if (step.done === true) {
          break;
        }

        const raw = step.value;
        const chunk = raw instanceof Uint8Array ? raw : new Uint8Array(0);

        totalOut += chunk.byteLength;

        if (totalOut > maxOutputLength) {
          return failStream(
            "The ZIP archive exceeds the maximum uncompressed size limit."
          );
        }

        if (totalOut > entry.uncompressedSize) {
          return failStream(
            "The ZIP archive entry size does not match its header."
          );
        }

        if (exceedsCompressionRatio(entry.compressedSize, totalOut)) {
          return failStream(
            "The ZIP archive has a suspicious compression ratio and was rejected."
          );
        }

        runningCrc = crc32(chunk, runningCrc);

        const decision = yield* onChunk(chunk);

        if (decision === "stop") {
          return { bytesRead: totalOut, ok: true } satisfies ZipStreamResult;
        }
      }

      return validateFinalStreamState(entry, totalOut, runningCrc);
    })
  );

/**
 * Streams one validated ZIP entry in bounded 64 KiB chunks through async
 * inflation with live byte-limit, compression-ratio, and incremental CRC-32
 * enforcement. Returning `"stop"` from `onChunk` immediately destroys the
 * inflate stream (used for header-row peeks) without verifying EOF CRC/size.
 */
export const streamZipEntry = <E, R>(
  entry: PreparedZipEntry,
  remainingBudget: number,
  onChunk: (chunk: Uint8Array) => Effect.Effect<ZipChunkAction, E, R>
) =>
  entry.compressionMethod === METHOD_STORE
    ? streamStoredEntry(entry, remainingBudget, onChunk)
    : streamDeflatedEntry(entry, remainingBudget, onChunk);
