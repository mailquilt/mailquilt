import { Schema } from "effect";

/**
 * Builds a Postgres `jsonb` codec pair (`encode` / `decode`) backed by
 * `Schema.toCodecJson` so `DateTime.Utc` and other Effect types serialize to
 * canonical JSON wire values and decode cleanly back from `jsonb` columns.
 */
export const makeJsonbCodec = <S extends Schema.Top>(schema: S) => {
  const jsonSchema = Schema.toCodecJson(schema);

  return {
    decode: Schema.decodeUnknownEffect(jsonSchema),
    encode: Schema.encodeEffect(jsonSchema),
    schema: jsonSchema,
  };
};
