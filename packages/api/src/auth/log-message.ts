import { scrubLogText } from "@repo/core";
import { Function as Fn, Option, Schema } from "effect";

const VALUE_SEPARATOR = ": ";

const BetterAuthLogInput = Schema.Union([
  Schema.String,
  Schema.instanceOf(Error),
]);

const decodeLogInput = Schema.decodeUnknownOption(BetterAuthLogInput);

const decodeString = Schema.decodeUnknownOption(Schema.String);

const scrubSegment = (text: string) =>
  scrubLogText(text.split(VALUE_SEPARATOR, 1)[0] ?? text);

const formatLogInput = (input: typeof BetterAuthLogInput.Type) => {
  if (input instanceof Error) {
    const name = decodeString(input.name);

    if (Option.isSome(name)) {
      const trimmed = scrubSegment(name.value).trim();

      if (trimmed.length > 0) {
        return trimmed;
      }
    }

    return "Error";
  }

  return scrubSegment(input);
};

/**
 * A scrubbed Better Auth log message without the value it quotes. Better Auth
 * puts request values after a colon, such as `Invalid callbackURL: <url>`, and
 * can also pass raw database errors or non-string error objects (for example in
 * `/list-sessions`), which our logs must never hold unscrubbed (#149).
 */
export const logMessage = Fn.flow(
  decodeLogInput,
  Option.match({
    onNone: () => "Error",
    onSome: formatLogInput,
  })
);
