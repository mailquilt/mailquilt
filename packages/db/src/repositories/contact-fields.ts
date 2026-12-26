import { ContactFields, currentOrganizationId } from "@repo/core";
import {
  ContactField,
  ContactFieldAlreadyExists,
  ContactFieldLimitReached,
  ContactFieldNotFound,
  MAX_CONTACT_FIELDS,
  newContactFieldId,
} from "@repo/domain";
import { and, asc, count, eq, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { contactFields, organizations } from "../schema.ts";

const decodeContactField = Schema.decodeUnknownEffect(ContactField);

const decodeContactFields = Schema.decodeUnknownEffect(
  Schema.Array(ContactField)
);

interface ContactFieldRow {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly type: string;
  readonly createdAt: Date;
}

const contactFieldColumns = {
  createdAt: contactFields.createdAt,
  id: contactFields.id,
  key: contactFields.key,
  name: contactFields.name,
  type: contactFields.type,
};

const toContactField = (row: ContactFieldRow) => ({
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  id: row.id,
  key: row.key,
  name: row.name,
  type: row.type,
});

/**
 * An Organization's Contact custom field definitions in Postgres. Every query
 * is scoped to the request's `CurrentOrganization`. A failed query is a defect.
 */
export const ContactFieldsLive = Layer.effect(
  ContactFields,
  Effect.gen(function* contactFieldsRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    return {
      create: (field) =>
        Effect.gen(function* createContactField() {
          const organization = yield* currentOrganizationId;
          const id = yield* withRandom(newContactFieldId);

          const created = yield* db
            .transaction(() =>
              Effect.gen(function* insertContactField() {
                // WARNING: lock the Organization row so concurrent field creations cannot bypass MAX_CONTACT_FIELDS.
                yield* db
                  .select({ id: organizations.id })
                  .from(organizations)
                  .where(eq(organizations.id, organization))
                  .for("no key update")
                  .pipe(Effect.orDie);

                const [existing] = yield* db
                  .select({ id: contactFields.id })
                  .from(contactFields)
                  .where(
                    and(
                      eq(contactFields.organizationId, organization),
                      eq(contactFields.key, field.key)
                    )
                  )
                  .pipe(Effect.orDie);

                if (existing !== undefined) {
                  return yield* new ContactFieldAlreadyExists();
                }

                const [counted] = yield* db
                  .select({ total: count() })
                  .from(contactFields)
                  .where(eq(contactFields.organizationId, organization))
                  .pipe(Effect.orDie);

                if ((counted?.total ?? 0) >= MAX_CONTACT_FIELDS) {
                  return yield* new ContactFieldLimitReached();
                }

                const [row] = yield* db
                  .insert(contactFields)
                  .values({
                    id,
                    key: field.key,
                    name: field.name,
                    organizationId: organization,
                    type: field.type,
                  })
                  .onConflictDoNothing()
                  .returning(contactFieldColumns)
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* new ContactFieldAlreadyExists();
                }

                return row;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          return yield* decodeContactField(toContactField(created)).pipe(
            Effect.orDie
          );
        }),

      get: (id) =>
        Effect.gen(function* getContactField() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select(contactFieldColumns)
            .from(contactFields)
            .where(
              and(
                eq(contactFields.organizationId, organization),
                eq(contactFields.id, id)
              )
            )
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new ContactFieldNotFound();
          }

          return yield* decodeContactField(toContactField(row)).pipe(
            Effect.orDie
          );
        }),

      list: () =>
        Effect.gen(function* listContactFields() {
          const organization = yield* currentOrganizationId;

          const rows = yield* db
            .select(contactFieldColumns)
            .from(contactFields)
            .where(eq(contactFields.organizationId, organization))
            .orderBy(asc(contactFields.createdAt), asc(contactFields.id))
            .pipe(Effect.orDie);

          return yield* decodeContactFields(rows.map(toContactField)).pipe(
            Effect.orDie
          );
        }),

      remove: (id) =>
        db
          .transaction(() =>
            Effect.gen(function* removeContactField() {
              const organization = yield* currentOrganizationId;

              const [deleted] = yield* db
                .delete(contactFields)
                .where(
                  and(
                    eq(contactFields.organizationId, organization),
                    eq(contactFields.id, id)
                  )
                )
                .returning({ id: contactFields.id, key: contactFields.key })
                .pipe(Effect.orDie);

              if (deleted === undefined) {
                return yield* new ContactFieldNotFound();
              }

              yield* db
                .execute(sql`
                  update lists
                  set signup_form_fields = coalesce(
                    (
                      select jsonb_agg(elem)
                      from jsonb_array_elements(signup_form_fields) as elem
                      where elem->>'fieldKey' <> ${deleted.key}
                    ),
                    '[]'::jsonb
                  ),
                  updated_at = now()
                  where organization_id = ${organization}
                    and exists (
                      select 1
                      from jsonb_array_elements(signup_form_fields) as elem
                      where elem->>'fieldKey' = ${deleted.key}
                    )
                `)
                .pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      update: (id, name) =>
        Effect.gen(function* updateContactField() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .update(contactFields)
            .set({ name, updatedAt: sql`now()` })
            .where(
              and(
                eq(contactFields.organizationId, organization),
                eq(contactFields.id, id)
              )
            )
            .returning(contactFieldColumns)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new ContactFieldNotFound();
          }

          return yield* decodeContactField(toContactField(row)).pipe(
            Effect.orDie
          );
        }),
    };
  })
);
