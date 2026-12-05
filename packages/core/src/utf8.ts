import { Result } from "effect";
import { Base64 } from "effect/encoding";

// WARNING: core's types have neither runtime's globals, so no TextEncoder/TextDecoder; Effect's Base64 reads and writes strings as UTF-8.

/** Encodes a string as UTF-8 bytes without relying on runtime globals. */
export const encodeUtf8 = (text: string) =>
  Result.getOrThrow(Base64.decode(Base64.encode(text)));

/** Decodes UTF-8 bytes into a string without relying on runtime globals. */
export const decodeUtf8 = (bytes: Uint8Array) =>
  Result.getOrThrow(Base64.decodeString(Base64.encode(bytes)));
