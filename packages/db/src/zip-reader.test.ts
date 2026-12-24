import { crc32, deflateRawSync } from "node:zlib";

import { Effect, Predicate } from "effect";
import { describe, expect, it } from "vitest";

import {
  inspectZipArchive,
  looksLikeZipArchive,
  MAX_ZIP_ENTRIES,
  MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES,
  streamZipEntry,
} from "./zip-reader.ts";

const UNIX_VERSION_MADE_BY = 3 * 256 + 20;
const UNIX_REGULAR_FILE_ATTR = 0o10_0644 * 65_536;
const UNIX_SYMLINK_ATTR = 0o12_0777 * 65_536;

interface SyntheticZipEntry {
  readonly compress?: boolean;
  readonly content: Uint8Array | string;
  readonly externalAttributes?: number;
  readonly flags?: number;
  readonly lieUncompressedSize?: number;
  readonly name: string;
  readonly overrideCrc32?: number;
}

const buildSyntheticZip = (entries: readonly SyntheticZipEntry[]) => {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);

    const rawBytes = Predicate.isString(entry.content)
      ? encoder.encode(entry.content)
      : entry.content;

    const method = entry.compress === true ? 8 : 0;

    const payload =
      method === 8 ? new Uint8Array(deflateRawSync(rawBytes)) : rawBytes;

    const checksum = entry.overrideCrc32 ?? crc32(rawBytes);

    const declaredUncompressed =
      entry.lieUncompressedSize ?? rawBytes.byteLength;

    const flags = entry.flags ?? 0;

    const lfh = new Uint8Array(30 + nameBytes.byteLength);
    const lfhView = new DataView(lfh.buffer);
    lfhView.setUint32(0, 0x04_03_4b_50, true);
    lfhView.setUint16(4, 20, true);
    lfhView.setUint16(6, flags, true);
    lfhView.setUint16(8, method, true);
    lfhView.setUint32(14, checksum, true);
    lfhView.setUint32(18, payload.byteLength, true);
    lfhView.setUint32(22, declaredUncompressed, true);
    lfhView.setUint16(26, nameBytes.byteLength, true);
    lfh.set(nameBytes, 30);

    const cdh = new Uint8Array(46 + nameBytes.byteLength);
    const cdhView = new DataView(cdh.buffer);
    cdhView.setUint32(0, 0x02_01_4b_50, true);
    cdhView.setUint16(4, UNIX_VERSION_MADE_BY, true);
    cdhView.setUint16(6, 20, true);
    cdhView.setUint16(8, flags, true);
    cdhView.setUint16(10, method, true);
    cdhView.setUint32(16, checksum, true);
    cdhView.setUint32(20, payload.byteLength, true);
    cdhView.setUint32(24, declaredUncompressed, true);
    cdhView.setUint16(28, nameBytes.byteLength, true);
    cdhView.setUint32(
      38,
      entry.externalAttributes ?? UNIX_REGULAR_FILE_ATTR,
      true
    );
    cdhView.setUint32(42, localOffset, true);
    cdh.set(nameBytes, 46);

    localParts.push(lfh, payload);
    centralParts.push(cdh);
    localOffset += lfh.byteLength + payload.byteLength;
  }

  let cdSize = 0;

  for (const part of centralParts) {
    cdSize += part.byteLength;
  }

  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06_05_4b_50, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, cdSize, true);
  eocdView.setUint32(16, localOffset, true);

  const totalLength = localOffset + cdSize + eocd.byteLength;
  const archive = new Uint8Array(totalLength);
  let cursor = 0;

  for (const part of [...localParts, ...centralParts, eocd]) {
    archive.set(part, cursor);
    cursor += part.byteLength;
  }

  return archive;
};

const extractAllViaStream = (
  archive: Uint8Array,
  shouldExtract: (name: string) => boolean
) =>
  Effect.runPromise(
    Effect.gen(function* streamAll() {
      const inspected = inspectZipArchive(archive, shouldExtract);

      if (!inspected.ok) {
        return inspected;
      }

      const entries: { readonly data: Uint8Array; readonly name: string }[] =
        [];

      let remaining = MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES;

      for (const entry of inspected.entries) {
        const chunks: Uint8Array[] = [];
        let length = 0;

        const streamed = yield* streamZipEntry(entry, remaining, (chunk) =>
          Effect.sync(() => {
            chunks.push(new Uint8Array(chunk));
            length += chunk.byteLength;

            return "continue" as const;
          })
        );

        if (!streamed.ok) {
          return streamed;
        }

        const merged = new Uint8Array(length);
        let offset = 0;

        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }

        remaining -= streamed.bytesRead;
        entries.push({ data: merged, name: entry.name });
      }

      return { entries, ok: true as const };
    })
  );

describe("safe streaming ZIP archive reader", () => {
  it("streams stored and deflated CSV entries while skipping ignored files and __MACOSX metadata", async () => {
    const zip = buildSyntheticZip([
      {
        compress: true,
        content: "Email Address,First Name\nada@example.com,Ada\n",
        name: "subscribed_members_export_01.csv",
      },
      {
        compress: false,
        content: "Email Address\nbounce@example.com\n",
        name: "cleaned_members_export_01.csv",
      },
      {
        compress: true,
        content: "ignored",
        name: "__MACOSX/._subscribed_members_export_01.csv",
      },
      {
        compress: false,
        content: "notes",
        name: "README.txt",
      },
    ]);

    expect(looksLikeZipArchive(zip)).toBeTruthy();

    const result = await extractAllViaStream(zip, (name) =>
      name.endsWith(".csv")
    );

    const decoder = new TextDecoder();

    expect(result).toStrictEqual({
      entries: [
        {
          data: expect.any(Uint8Array),
          name: "subscribed_members_export_01.csv",
        },
        {
          data: expect.any(Uint8Array),
          name: "cleaned_members_export_01.csv",
        },
      ],
      ok: true,
    });

    const decoded = result.ok
      ? result.entries.map((entry) => decoder.decode(entry.data))
      : [];

    expect(decoded).toStrictEqual([
      "Email Address,First Name\nada@example.com,Ada\n",
      "Email Address\nbounce@example.com\n",
    ]);
  });

  it("blocks path traversal, absolute paths, and Windows drive paths", () => {
    const results = [
      "../subscribed_members.csv",
      "dir/../../etc/passwd",
      "/etc/passwd",
      "\\windows\\system.ini",
      "C:subscribed_members.csv",
    ].map(
      (badName) =>
        inspectZipArchive(
          buildSyntheticZip([
            { content: "Email Address\na@example.com\n", name: badName },
          ]),
          () => true
        ).ok
    );

    expect(results).toStrictEqual([false, false, false, false, false]);
  });

  it("blocks symbolic links even when not selected by the file filter", () => {
    const zip = buildSyntheticZip([
      {
        content: "Email Address\na@example.com\n",
        name: "subscribed_members.csv",
      },
      {
        content: "/etc/passwd",
        externalAttributes: UNIX_SYMLINK_ATTR,
        name: "link_to_secret",
      },
    ]);

    expect(
      inspectZipArchive(zip, (name) => name.endsWith(".csv"))
    ).toStrictEqual({
      detail: expect.stringContaining("symbolic link"),
      ok: false,
    });
  });

  it("blocks nested archives inside the ZIP", () => {
    const zip = buildSyntheticZip([
      {
        content: "Email Address\na@example.com\n",
        name: "subscribed_members.csv",
      },
      { content: "PK\u0003\u0004", name: "nested.zip" },
    ]);

    expect(
      inspectZipArchive(zip, (name) => name.endsWith(".csv"))
    ).toStrictEqual({
      detail: expect.stringContaining("nested archive"),
      ok: false,
    });
  });

  it("blocks archives exceeding the maximum entry count", () => {
    const entries = Array.from({ length: MAX_ZIP_ENTRIES + 1 }, (_, index) => ({
      content: "a",
      name: `file-${index}.txt`,
    }));

    expect(
      inspectZipArchive(buildSyntheticZip(entries), () => true)
    ).toStrictEqual({
      detail: expect.stringContaining(String(MAX_ZIP_ENTRIES)),
      ok: false,
    });
  });

  it("blocks high-ratio zip bombs and aborts lying bombs mid-stream before full inflation", async () => {
    const bombBytes = new Uint8Array(2 * 1024 * 1024);
    bombBytes.fill(0x41);

    const honestBomb = buildSyntheticZip([
      {
        compress: true,
        content: bombBytes,
        name: "subscribed_members.csv",
      },
    ]);

    expect(inspectZipArchive(honestBomb, () => true)).toStrictEqual({
      detail: expect.stringContaining("compression ratio"),
      ok: false,
    });

    const lyingBomb = buildSyntheticZip([
      {
        compress: true,
        content: bombBytes,
        lieUncompressedSize: 1024,
        name: "subscribed_members.csv",
      },
    ]);

    const inspected = inspectZipArchive(lyingBomb, () => true);

    expect(inspected.ok).toBeTruthy();

    let deliveredBytes = 0;
    const [firstEntry] = inspected.ok ? inspected.entries : [];

    const streamed =
      firstEntry === undefined
        ? { ok: false as const }
        : await Effect.runPromise(
            streamZipEntry(
              firstEntry,
              MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES,
              (chunk) =>
                Effect.sync(() => {
                  deliveredBytes += chunk.byteLength;

                  return "continue" as const;
                })
            )
          );

    expect(streamed.ok).toBeFalsy();
    expect(deliveredBytes).toBeLessThan(512 * 1024);
  });

  it("supports early stop for prefix header inspection without inflating the whole entry", async () => {
    const lines = ["Email Address,Name"];

    for (let index = 0; index < 15_000; index += 1) {
      lines.push(`user${index}@example.com,User ${index}`);
    }

    const zip = buildSyntheticZip([
      {
        compress: true,
        content: `${lines.join("\n")}\n`,
        name: "subscribed_members.csv",
      },
    ]);

    const inspected = inspectZipArchive(zip, () => true);

    expect(inspected.ok).toBeTruthy();

    let bytesSeen = 0;
    const [firstEntry] = inspected.ok ? inspected.entries : [];

    const result =
      firstEntry === undefined
        ? { bytesRead: 0, ok: false as const }
        : await Effect.runPromise(
            streamZipEntry(
              firstEntry,
              MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES,
              (chunk) =>
                Effect.sync(() => {
                  bytesSeen += chunk.byteLength;

                  return "stop" as const;
                })
            )
          );

    expect(result.ok).toBeTruthy();
    expect(bytesSeen).toBeGreaterThan(0);
    expect(bytesSeen).toBeLessThan(256 * 1024);
  });

  it("rejects password-protected entries and CRC-32 mismatches", async () => {
    const encrypted = buildSyntheticZip([
      {
        content: "Email Address\na@example.com\n",
        flags: 0x01,
        name: "subscribed_members.csv",
      },
    ]);

    expect(inspectZipArchive(encrypted, () => true).ok).toBeFalsy();

    const badCrc = buildSyntheticZip([
      {
        content: "Email Address\na@example.com\n",
        name: "subscribed_members.csv",
        overrideCrc32: 0xde_ad_be_ef,
      },
    ]);

    await expect(
      extractAllViaStream(badCrc, () => true)
    ).resolves.toStrictEqual({
      detail: expect.stringContaining("CRC-32"),
      ok: false,
    });
  });
});
