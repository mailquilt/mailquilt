import { Effect, Stream } from "effect";
import type { HttpClientResponse } from "effect/http";

import { decodeUtf8 } from "./utf8.ts";

const DEFAULT_MAX_RESPONSE_BYTES = 512 * 1024;

const emptyBodyAccumulator = () => {
  const chunks: Uint8Array[] = [];

  return { chunks, totalBytes: 0 };
};

const concatChunks = (chunks: readonly Uint8Array[], totalBytes: number) => {
  const combined = new Uint8Array(totalBytes);
  let offset = 0;

  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.length;
  }

  return combined;
};

/**
 * Reads an HTTP response body into UTF-8 text in O(N) time by buffering chunks
 * and concatenating once, failing as soon as the byte count exceeds `maxBytes`
 * (defaults to 512 KiB).
 */
export const readBoundedResponseText = (
  response: HttpClientResponse.HttpClientResponse,
  label: string,
  maxBytes = DEFAULT_MAX_RESPONSE_BYTES
) =>
  response.stream.pipe(
    Stream.runFoldEffect(emptyBodyAccumulator, (state, chunk) => {
      const nextTotal = state.totalBytes + chunk.length;

      if (nextTotal > maxBytes) {
        return Effect.fail(
          new Error(`${label} response exceeded maximum allowed size`)
        );
      }

      state.chunks.push(chunk);

      return Effect.succeed({
        chunks: state.chunks,
        totalBytes: nextTotal,
      });
    }),
    Effect.map(({ chunks, totalBytes }) =>
      decodeUtf8(concatChunks(chunks, totalBytes))
    )
  );
