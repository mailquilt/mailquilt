import { assert, describe, it } from "@effect/vitest";
import { Effect, Stream } from "effect";

import { streamPlatformUpload } from "./upload-stream.ts";

const encode = (text: string) => new TextEncoder().encode(text);

const makeSingleByteChunks = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => new Uint8Array([byte]));

describe("streamPlatformUpload prefix sniffing", () => {
  it.effect(
    "detects an extensionless ZIP archive delivered in 1-byte chunks and rejects it for non-Mailchimp platforms",
    () =>
      Effect.gen(function* rejectFragmentedZip() {
        const zipHeader = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]);
        const chunks = makeSingleByteChunks(zipHeader);

        const failure = yield* streamPlatformUpload(
          Stream.fromIterable(chunks),
          {
            filename: "upload-without-extension",
            onBatch: () => Effect.void,
            onHeaders: () => Effect.void,
            sourcePlatform: "csv",
          }
        ).pipe(Effect.flip);

        assert.strictEqual(failure._tag, "InvalidCsvFile");
        assert.include(failure.detail, "Only Mailchimp imports accept ZIP");
      })
  );

  it.effect(
    "detects an extensionless ZIP archive delivered in 2-byte and 3-byte initial chunks",
    () =>
      Effect.gen(function* rejectSplitZip() {
        const part1 = new Uint8Array([0x50, 0x4b]);
        const part2 = new Uint8Array([0x03]);
        const part3 = new Uint8Array([0x04, 0x14, 0x00]);

        const failure = yield* streamPlatformUpload(
          Stream.make(part1, part2, part3),
          {
            filename: null,
            onBatch: () => Effect.void,
            onHeaders: () => Effect.void,
            sourcePlatform: "listmonk",
          }
        ).pipe(Effect.flip);

        assert.strictEqual(failure._tag, "InvalidCsvFile");
        assert.include(failure.detail, "Only Mailchimp imports accept ZIP");
      })
  );

  it.effect(
    "parses an extensionless CSV delivered in 1-byte chunks cleanly",
    () =>
      Effect.gen(function* parseFragmentedCsv() {
        const csvBytes = encode("email,name\nada@example.com,Ada\n");
        const capturedHeaders: string[] = [];
        const capturedEmails: string[] = [];

        const result = yield* streamPlatformUpload(
          Stream.fromIterable(makeSingleByteChunks(csvBytes)),
          {
            filename: "export",
            onBatch: (rows) =>
              Effect.sync(() => {
                for (const row of rows) {
                  capturedEmails.push(row.values[0] ?? "");
                }
              }),
            onHeaders: (headers) =>
              Effect.sync(() => {
                capturedHeaders.push(...headers);
              }),
            sourcePlatform: "csv",
          }
        );

        assert.deepStrictEqual(capturedHeaders, ["email", "name"]);
        assert.deepStrictEqual(capturedEmails, ["ada@example.com"]);
        assert.strictEqual(result.totalRows, 1);
      })
  );

  it.effect(
    "parses a tiny 3-byte CSV stream without losing buffered bytes",
    () =>
      Effect.gen(function* parseTinyCsv() {
        const result = yield* streamPlatformUpload(
          Stream.make(encode("a"), encode(","), encode("b")),
          {
            filename: null,
            onBatch: () => Effect.void,
            onHeaders: () => Effect.void,
            sourcePlatform: "csv",
          }
        );

        assert.deepStrictEqual(result.headers, ["a", "b"]);
        assert.strictEqual(result.totalRows, 0);
      })
  );
});
