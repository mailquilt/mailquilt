import { Cause, Effect } from "effect";

/**
 * Catches non-interrupt causes while re-failing fiber interrupts unchanged, so
 * graceful shutdown and timeouts are never swallowed by best-effort fallbacks.
 */
export const catchNonInterruptCause =
  <E, A2, E2, R2>(
    onCause: (cause: Cause.Cause<E>) => Effect.Effect<A2, E2, R2>
  ) =>
  <A, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) {
          // SAFETY: `Cause.hasInterruptsOnly` guarantees no typed `Fail` reasons remain in `cause`.
          return Effect.failCause(cause as Cause.Cause<never>);
        }

        return onCause(cause);
      })
    );
