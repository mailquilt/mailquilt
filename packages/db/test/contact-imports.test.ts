import { assert, describe, it } from "@effect/vitest";
import { Effect, Stream } from "effect";

import { parseCsvUploadStream } from "../src/contact-imports.ts";

describe(parseCsvUploadStream, () => {
  it.effect(
    "rejects non-UTF-8 CSV bytes with InvalidCsvFile instead of replacing invalid bytes",
    () =>
      Effect.gen(function* rejectLatin1Csv() {
        const prefix = new TextEncoder().encode(
          "email,name\njose@example.com,Jos"
        );

        const latin1 = new Uint8Array([...prefix, 0xe9, 0x0a]);

        const error = yield* parseCsvUploadStream(Stream.make(latin1)).pipe(
          Effect.flip
        );

        assert.strictEqual(error._tag, "InvalidCsvFile");
        assert.include(error.detail, "valid UTF-8");
      })
  );

  it.effect(
    "rejects a truncated multibyte UTF-8 sequence at end of stream",
    () =>
      Effect.gen(function* rejectTruncatedUtf8() {
        const prefix = new TextEncoder().encode(
          "email,name\njose@example.com,Jos"
        );

        const truncated = new Uint8Array([...prefix, 0xc3]);

        const error = yield* parseCsvUploadStream(Stream.make(truncated)).pipe(
          Effect.flip
        );

        assert.strictEqual(error._tag, "InvalidCsvFile");
        assert.include(error.detail, "valid UTF-8");
      })
  );

  it.effect(
    "decodes valid multibyte UTF-8 characters split across stream chunk boundaries",
    () =>
      Effect.gen(function* decodeSplitUtf8() {
        const fullBytes = new TextEncoder().encode(
          "email,name,note\njose@example.com,José,Café 🎉\n"
        );

        const eAccentIndex = fullBytes.indexOf(0xc3);
        const emojiIndex = fullBytes.indexOf(0xf0);
        assert.isAbove(eAccentIndex, 0);
        assert.isAbove(emojiIndex, eAccentIndex);

        const chunk1 = fullBytes.subarray(0, eAccentIndex + 1);
        const chunk2 = fullBytes.subarray(eAccentIndex + 1, emojiIndex + 2);
        const chunk3 = fullBytes.subarray(emojiIndex + 2);

        const parsed = yield* parseCsvUploadStream(
          Stream.make(chunk1, chunk2, chunk3)
        );

        assert.deepStrictEqual(parsed.headers, ["email", "name", "note"]);
        assert.deepStrictEqual(parsed.stagedRows, [
          {
            rowNumber: 1,
            values: ["jose@example.com", "José", "Café 🎉"],
          },
        ]);
      })
  );
});
