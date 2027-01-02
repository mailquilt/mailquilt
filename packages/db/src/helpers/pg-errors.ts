import { Cause, Option, Schema } from "effect";

const PgConstraintError = Schema.Struct({
  code: Schema.String,
  constraint: Schema.optionalKey(Schema.String),
  constraint_name: Schema.optionalKey(Schema.String),
});

const WithCause = Schema.Struct({ cause: Schema.Unknown });
const WithReason = Schema.Struct({ reason: Schema.Unknown });

const decodePgConstraintError = Schema.decodeUnknownOption(PgConstraintError);
const decodeWithCause = Schema.decodeUnknownOption(WithCause);
const decodeWithReason = Schema.decodeUnknownOption(WithReason);

const hasPgConstraintCode = (
  error: Error,
  code: string,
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

    const matched = decodePgConstraintError(current);

    if (Option.isSome(matched) && matched.value.code === code) {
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

/**
 * Checks whether an error chain carries a Postgres `23505` unique violation
 * matching `constraintName` (or with no constraint name reported).
 */
export const isUniqueConstraintViolation = (
  error: Error,
  constraintName: string
) => hasPgConstraintCode(error, "23505", constraintName);

/**
 * Checks whether an error chain carries a Postgres `23514` check-constraint
 * violation matching `constraintName` (or with no constraint name reported).
 */
export const isCheckConstraintViolation = (
  error: Error,
  constraintName: string
) => hasPgConstraintCode(error, "23514", constraintName);
