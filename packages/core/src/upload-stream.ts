import { Duration, Effect, Stream } from "effect";

const UPLOAD_CHUNK_IDLE_TIMEOUT = Duration.seconds(30);

const UPLOAD_TOTAL_TIMEOUT = Duration.minutes(5);

/**
 * Wraps an upload byte stream with a 30-second per-chunk idle timeout (ignoring
 * zero-byte chunks so empty packets cannot keep a stalled upload alive) paired
 * with a 5-minute overall upload ceiling. Uses `Stream.transformPull` to
 * preserve strict downstream backpressure without prefetching the next chunk.
 */
export const withUploadTimeouts = <A, E, R, ETimeout>(
  stream: Stream.Stream<Uint8Array, never, never>,
  onTimeout: () => ETimeout,
  consume: (
    timedStream: Stream.Stream<Uint8Array, ETimeout, never>
  ) => Effect.Effect<A, E, R>
) =>
  consume(
    Stream.transformPull(
      stream.pipe(Stream.filter((chunk) => chunk.byteLength > 0)),
      (pull) =>
        Effect.succeed(
          pull.pipe(
            Effect.timeoutOrElse({
              duration: UPLOAD_CHUNK_IDLE_TIMEOUT,
              orElse: () => Effect.fail(onTimeout()),
            })
          )
        )
    )
  ).pipe(
    Effect.timeoutOrElse({
      duration: UPLOAD_TOTAL_TIMEOUT,
      orElse: () => Effect.fail(onTimeout()),
    })
  );
