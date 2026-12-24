import { Effect } from "effect";

/**
 * Parses an optional boolean environment variable (`"true"`, `"false"`, `"1"`,
 * `"0"`, or unset/blank). Dies on unrecognized values so typos fail startup
 * instead of silently defaulting to `false`.
 */
export const parseOptionalBooleanFlag = (
  name: string,
  raw: string | undefined
) => {
  const normalized = raw?.trim().toLowerCase() ?? "";

  if (normalized === "" || normalized === "false" || normalized === "0") {
    return Effect.succeed(false);
  }

  if (normalized === "true" || normalized === "1") {
    return Effect.succeed(true);
  }

  return Effect.die(new Error(`${name} must be "true", "false", "1", or "0".`));
};
