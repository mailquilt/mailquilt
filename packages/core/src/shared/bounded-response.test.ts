import { assert, describe, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { HttpClientRequest } from "effect/http";

import { readBoundedResponseText } from "./bounded-response.ts";
import { fakeHttpResponse } from "./test-http.ts";
import { encodeUtf8 } from "./utf8.ts";

const makeChunkedResponse = (chunks: readonly Uint8Array[]) => {
  const base = fakeHttpResponse(
    HttpClientRequest.get("https://provider.example/test"),
    200
  );

  return {
    ...base,
    stream: Stream.fromIterable(chunks),
  };
};

describe(readBoundedResponseText, () => {
  it.effect(
    "concatenates multi-chunk UTF-8 bodies including code points split across chunk boundaries",
    () =>
      Effect.gen(function* decodesSplitUtf8() {
        const full = "Hello € world 🚀!";
        const bytes = encodeUtf8(full);

        const chunks = [
          bytes.slice(0, 7),
          bytes.slice(7, 16),
          bytes.slice(16, 18),
          bytes.slice(18),
        ];

        const text = yield* readBoundedResponseText(
          makeChunkedResponse(chunks),
          "SES",
          bytes.byteLength
        );

        assert.strictEqual(text, full);
      })
  );

  it.effect(
    "accepts responses at the exact maxBytes boundary and fails mid-stream on overflow without pulling later chunks",
    () =>
      Effect.gen(function* enforcesExactBoundaryAndMidStreamOverflow() {
        const exact = yield* readBoundedResponseText(
          makeChunkedResponse([encodeUtf8("abcd"), encodeUtf8("ef")]),
          "Mailgun",
          6
        );

        assert.strictEqual(exact, "abcdef");

        let pulledChunks = 0;

        const base = fakeHttpResponse(
          HttpClientRequest.get("https://provider.example/overflow"),
          200
        );

        const chunked = {
          ...base,
          stream: Stream.fromIterable([
            encodeUtf8("1234"),
            encodeUtf8("567"),
            encodeUtf8("never-read"),
          ]).pipe(
            Stream.tap(() =>
              Effect.sync(() => {
                pulledChunks += 1;
              })
            )
          ),
        };

        const error = yield* readBoundedResponseText(
          chunked,
          "Postmark",
          6
        ).pipe(Effect.flip);

        assert.strictEqual(
          error.message,
          "Postmark response exceeded maximum allowed size"
        );
        assert.strictEqual(pulledChunks, 2);
      })
  );
});
