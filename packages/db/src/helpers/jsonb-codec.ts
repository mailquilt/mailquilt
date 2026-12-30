import { RecipientLocaleSchema } from "@repo/domain";
import { Predicate, Schema, SchemaTransformation } from "effect";

const isKnownRecipientLocale = Schema.is(RecipientLocaleSchema);

const keepKnownLocaleEntries = (entries: readonly Schema.Json[]) =>
  entries.filter((entry) => {
    if (!Predicate.isObject(entry) || !Predicate.isString(entry.locale)) {
      return true;
    }

    return isKnownRecipientLocale(entry.locale);
  });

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

/**
 * Builds a rolling-downgrade-tolerant Postgres `jsonb` array codec whose
 * decoders skip entries carrying unrecognized future BCP-47 `locale` keys
 * instead of failing with a `ParseError`.
 */
export const makeKnownLocaleJsonbArrayCodec = <
  S extends Schema.Top & { readonly DecodingServices: never },
>(
  entrySchema: S
) => {
  const arrayCodec = makeJsonbCodec(Schema.Array(entrySchema));

  const tolerantSchema = Schema.Array(Schema.Json).pipe(
    Schema.decodeTo(
      arrayCodec.schema,
      SchemaTransformation.transform<Schema.Json, readonly Schema.Json[]>({
        decode: (entries) => keepKnownLocaleEntries(entries),
        encode: (json) => (Array.isArray(json) ? json : []),
      })
    )
  );

  return {
    decode: Schema.decodeUnknownEffect(tolerantSchema),
    decodeSync: Schema.decodeUnknownSync(tolerantSchema),
    encode: arrayCodec.encode,
  };
};
