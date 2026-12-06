import { Cause, Option, Schema } from "effect";

const PgUniqueError = Schema.Struct({
  code: Schema.Literal("23505"),
  constraint: Schema.optionalKey(Schema.String),
  constraint_name: Schema.optionalKey(Schema.String),
});

const WithCause = Schema.Struct({ cause: Schema.Unknown });
const WithReason = Schema.Struct({ reason: Schema.Unknown });

const decodePgUniqueError = Schema.decodeUnknownOption(PgUniqueError);
const decodeWithCause = Schema.decodeUnknownOption(WithCause);
const decodeWithReason = Schema.decodeUnknownOption(WithReason);

/**
 * Checks whether an error chain carries a Postgres `23505` unique violation
 * matching `constraintName` (or with no constraint name reported).
 */
export const isUniqueConstraintViolation = (
  error: Error,
  constraintName: string
) => {
  const queue: unknown[] = [error];
  const seen = new Set<unknown>();

  while (queue.length > 0) {
    const current = queue.shift();

    if (current === undefined || current === null || seen.has(current)) {
      continue;
    }

    seen.add(current);

    const matched = decodePgUniqueError(current);

    if (Option.isSome(matched)) {
      const constraint =
        matched.value.constraint_name ?? matched.value.constraint;

      return constraint === undefined || constraint === constraintName;
    }

    if (Cause.isCause(current)) {
      queue.push(Cause.squash(current));
    }

    const withCause = decodeWithCause(current);

    if (Option.isSome(withCause)) {
      queue.push(withCause.value.cause);
    }

    const withReason = decodeWithReason(current);

    if (Option.isSome(withReason)) {
      queue.push(withReason.value.reason);
    }
  }

  return false;
};
