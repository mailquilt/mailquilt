import { CredentialCipher, currentOrganizationId, Tags } from "@repo/core";
import type { OrganizationId, TagId } from "@repo/domain";
import {
  ContactIdSchema,
  ContactNotFound,
  ContactsTagged,
  ContactsUntagged,
  ContactTagLimitReached,
  ListInUseIncomingWebhookSchema,
  MAX_TAGS_PER_CONTACT,
  MAX_TAGS_PER_ORGANIZATION,
  newTagId,
  Tag,
  TagAlreadyExists,
  TagIdSchema,
  TagInUse,
  TagLimitReached,
  TagNotFound,
} from "@repo/domain";
import { and, asc, count, eq, inArray, ne, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { isUniqueConstraintViolation } from "../helpers/pg-errors.ts";
import {
  contacts,
  contactTags,
  incomingWebhooks,
  organizations,
  sunsetPolicies,
  tags,
} from "../schema.ts";
import { loadContactById } from "./contacts.ts";

const decodeTag = Schema.decodeUnknownEffect(Tag);

const decodeTags = Schema.decodeUnknownEffect(Schema.Array(Tag));

const decodeContactsTagged = Schema.decodeUnknownEffect(ContactsTagged);

const decodeContactsUntagged = Schema.decodeUnknownEffect(ContactsUntagged);

const decodeBlockingIncomingWebhooks = Schema.decodeUnknownEffect(
  Schema.Array(ListInUseIncomingWebhookSchema)
);

interface TagRow {
  readonly contactCount: number;
  readonly createdAt: Date;
  readonly id: string;
  readonly name: string;
}

const tagColumns = {
  contactCount: sql<number>`count(${contactTags.contactId})::int`,
  createdAt: tags.createdAt,
  id: tags.id,
  name: tags.name,
};

const toTag = (row: TagRow) => ({
  contactCount: row.contactCount,
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  id: row.id,
  name: row.name,
});

/**
 * An Organization's Tags and Contact-Tag attachments in Postgres. Every query
 * is scoped to `CurrentOrganization`. Bulk operations run as set-based SQL.
 */
export const TagsLive = Layer.effect(
  Tags,
  Effect.gen(function* tagsRepository() {
    const db = yield* Database;

    const cipher = Option.getOrUndefined(
      yield* Effect.serviceOption(CredentialCipher)
    );

    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    const tagsWithCounts = (organization: OrganizationId, id?: TagId) =>
      db
        .select(tagColumns)
        .from(tags)
        .leftJoin(
          contactTags,
          and(
            eq(contactTags.organizationId, tags.organizationId),
            eq(contactTags.tagId, tags.id)
          )
        )
        .where(
          and(
            eq(tags.organizationId, organization),
            id === undefined ? undefined : eq(tags.id, id)
          )
        )
        .groupBy(tags.id)
        .orderBy(asc(sql`lower(${tags.name})`), asc(tags.id))
        .pipe(Effect.orDie);

    return {
      all: Effect.gen(function* allTags() {
        const organization = yield* currentOrganizationId;
        const rows = yield* tagsWithCounts(organization);

        return yield* decodeTags(rows.map(toTag));
      }).pipe(Effect.orDie),

      attachBulk: (contactIds, tagIds, onAttached) =>
        db
          .transaction(() =>
            Effect.gen(function* bulkAttach() {
              const organization = yield* currentOrganizationId;
              const uniqueContacts = [...new Set(contactIds)].toSorted();
              const uniqueTags = [...new Set(tagIds)].toSorted();

              // WARNING: lock target Contact rows in deterministic order so concurrent attachments cannot bypass MAX_TAGS_PER_CONTACT or deadlock.
              const foundContacts = yield* db
                .select({ id: contacts.id })
                .from(contacts)
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    inArray(contacts.id, uniqueContacts)
                  )
                )
                .orderBy(asc(contacts.id))
                .for("no key update")
                .pipe(Effect.orDie);

              if (foundContacts.length !== uniqueContacts.length) {
                return yield* new ContactNotFound();
              }

              const foundTags = yield* db
                .select({ id: tags.id })
                .from(tags)
                .where(
                  and(
                    eq(tags.organizationId, organization),
                    inArray(tags.id, uniqueTags)
                  )
                )
                .orderBy(asc(tags.id))
                .for("key share")
                .pipe(Effect.orDie);

              if (foundTags.length !== uniqueTags.length) {
                return yield* new TagNotFound();
              }

              const counts = yield* db
                .select({
                  alreadyAttached: sql<number>`(count(${contactTags.tagId}) filter (where ${inArray(contactTags.tagId, uniqueTags)}))::int`,
                  contactId: contacts.id,
                  existingCount: sql<number>`count(${contactTags.tagId})::int`,
                })
                .from(contacts)
                .leftJoin(
                  contactTags,
                  and(
                    eq(contactTags.organizationId, contacts.organizationId),
                    eq(contactTags.contactId, contacts.id)
                  )
                )
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    inArray(contacts.id, uniqueContacts)
                  )
                )
                .groupBy(contacts.id)
                .pipe(Effect.orDie);

              for (const row of counts) {
                const netAdded = uniqueTags.length - row.alreadyAttached;

                if (row.existingCount + netAdded > MAX_TAGS_PER_CONTACT) {
                  return yield* new ContactTagLimitReached();
                }
              }

              const pairs = uniqueContacts.flatMap((contactId) =>
                uniqueTags.map((tagId) => ({
                  contactId,
                  organizationId: organization,
                  tagId,
                }))
              );

              const inserted = yield* db
                .insert(contactTags)
                .values(pairs)
                .onConflictDoNothing({
                  target: [contactTags.contactId, contactTags.tagId],
                })
                .returning({
                  contactId: contactTags.contactId,
                  tagId: contactTags.tagId,
                })
                .pipe(Effect.orDie);

              if (inserted.length > 0 && onAttached !== undefined) {
                yield* onAttached(
                  inserted.map((row) => ({
                    contactId: ContactIdSchema.make(row.contactId),
                    tagId: TagIdSchema.make(row.tagId),
                  }))
                );
              }

              return yield* decodeContactsTagged({
                alreadyAttached: pairs.length - inserted.length,
                attached: inserted.length,
              }).pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      attachToContact: (contactId, tagId, onAttached) =>
        db
          .transaction(() =>
            Effect.gen(function* attachSingle() {
              const organization = yield* currentOrganizationId;

              // WARNING: lock the Contact row so concurrent single/bulk tag attachments cannot bypass MAX_TAGS_PER_CONTACT.
              const [foundContact] = yield* db
                .select({ id: contacts.id })
                .from(contacts)
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    eq(contacts.id, contactId)
                  )
                )
                .for("no key update")
                .pipe(Effect.orDie);

              if (foundContact === undefined) {
                return yield* new ContactNotFound();
              }

              const [foundTag] = yield* db
                .select({ id: tags.id })
                .from(tags)
                .where(
                  and(eq(tags.organizationId, organization), eq(tags.id, tagId))
                )
                .for("key share")
                .pipe(Effect.orDie);

              if (foundTag === undefined) {
                return yield* new TagNotFound();
              }

              const [existingLink] = yield* db
                .select({ tagId: contactTags.tagId })
                .from(contactTags)
                .where(
                  and(
                    eq(contactTags.organizationId, organization),
                    eq(contactTags.contactId, contactId),
                    eq(contactTags.tagId, tagId)
                  )
                )
                .pipe(Effect.orDie);

              if (existingLink === undefined) {
                const [counted] = yield* db
                  .select({ total: count() })
                  .from(contactTags)
                  .where(
                    and(
                      eq(contactTags.organizationId, organization),
                      eq(contactTags.contactId, contactId)
                    )
                  )
                  .pipe(Effect.orDie);

                if ((counted?.total ?? 0) >= MAX_TAGS_PER_CONTACT) {
                  return yield* new ContactTagLimitReached();
                }

                const inserted = yield* db
                  .insert(contactTags)
                  .values({
                    contactId,
                    organizationId: organization,
                    tagId,
                  })
                  .onConflictDoNothing({
                    target: [contactTags.contactId, contactTags.tagId],
                  })
                  .returning({ contactId: contactTags.contactId })
                  .pipe(Effect.orDie);

                if (inserted.length > 0 && onAttached !== undefined) {
                  yield* onAttached({ contactId, tagId });
                }
              }

              return yield* loadContactById(
                db,
                organization,
                contactId,
                cipher
              );
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      create: (name) =>
        Effect.gen(function* createTag() {
          const organization = yield* currentOrganizationId;
          const id = yield* withRandom(newTagId);

          const created = yield* db
            .transaction(() =>
              Effect.gen(function* insertTag() {
                // WARNING: lock the Organization row so concurrent tag creations cannot bypass MAX_TAGS_PER_ORGANIZATION.
                yield* db
                  .select({ id: organizations.id })
                  .from(organizations)
                  .where(eq(organizations.id, organization))
                  .for("no key update")
                  .pipe(Effect.orDie);

                const [existing] = yield* db
                  .select({ id: tags.id })
                  .from(tags)
                  .where(
                    and(
                      eq(tags.organizationId, organization),
                      sql`lower(${tags.name}) = lower(${name})`
                    )
                  )
                  .pipe(Effect.orDie);

                if (existing !== undefined) {
                  return yield* new TagAlreadyExists();
                }

                const [counted] = yield* db
                  .select({ total: count() })
                  .from(tags)
                  .where(eq(tags.organizationId, organization))
                  .pipe(Effect.orDie);

                if ((counted?.total ?? 0) >= MAX_TAGS_PER_ORGANIZATION) {
                  return yield* new TagLimitReached();
                }

                const [row] = yield* db
                  .insert(tags)
                  .values({
                    id,
                    name,
                    organizationId: organization,
                  })
                  .onConflictDoNothing()
                  .returning({
                    createdAt: tags.createdAt,
                    id: tags.id,
                    name: tags.name,
                  })
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* new TagAlreadyExists();
                }

                return { ...row, contactCount: 0 } satisfies TagRow;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          return yield* decodeTag(toTag(created)).pipe(Effect.orDie);
        }),

      detachBulk: (contactIds, tagIds, onDetached) =>
        db
          .transaction(() =>
            Effect.gen(function* bulkDetach() {
              const organization = yield* currentOrganizationId;
              const uniqueContacts = [...new Set(contactIds)].toSorted();
              const uniqueTags = [...new Set(tagIds)].toSorted();

              const foundContacts = yield* db
                .select({ id: contacts.id })
                .from(contacts)
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    inArray(contacts.id, uniqueContacts)
                  )
                )
                .orderBy(asc(contacts.id))
                .for("key share")
                .pipe(Effect.orDie);

              if (foundContacts.length !== uniqueContacts.length) {
                return yield* new ContactNotFound();
              }

              const foundTags = yield* db
                .select({ id: tags.id })
                .from(tags)
                .where(
                  and(
                    eq(tags.organizationId, organization),
                    inArray(tags.id, uniqueTags)
                  )
                )
                .orderBy(asc(tags.id))
                .for("key share")
                .pipe(Effect.orDie);

              if (foundTags.length !== uniqueTags.length) {
                return yield* new TagNotFound();
              }

              const deleted = yield* db
                .delete(contactTags)
                .where(
                  and(
                    eq(contactTags.organizationId, organization),
                    inArray(contactTags.contactId, uniqueContacts),
                    inArray(contactTags.tagId, uniqueTags)
                  )
                )
                .returning({
                  contactId: contactTags.contactId,
                  tagId: contactTags.tagId,
                })
                .pipe(Effect.orDie);

              if (deleted.length > 0 && onDetached !== undefined) {
                yield* onDetached(
                  deleted.map((row) => ({
                    contactId: ContactIdSchema.make(row.contactId),
                    tagId: TagIdSchema.make(row.tagId),
                  }))
                );
              }

              const totalPairs = uniqueContacts.length * uniqueTags.length;

              return yield* decodeContactsUntagged({
                detached: deleted.length,
                notAttached: totalPairs - deleted.length,
              }).pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      detachFromContact: (contactId, tagId, onDetached) =>
        db
          .transaction(() =>
            Effect.gen(function* detachSingle() {
              const organization = yield* currentOrganizationId;

              const [foundContact] = yield* db
                .select({ id: contacts.id })
                .from(contacts)
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    eq(contacts.id, contactId)
                  )
                )
                .for("key share")
                .pipe(Effect.orDie);

              if (foundContact === undefined) {
                return yield* new ContactNotFound();
              }

              const [foundTag] = yield* db
                .select({ id: tags.id })
                .from(tags)
                .where(
                  and(eq(tags.organizationId, organization), eq(tags.id, tagId))
                )
                .for("key share")
                .pipe(Effect.orDie);

              if (foundTag === undefined) {
                return yield* new TagNotFound();
              }

              const deleted = yield* db
                .delete(contactTags)
                .where(
                  and(
                    eq(contactTags.organizationId, organization),
                    eq(contactTags.contactId, contactId),
                    eq(contactTags.tagId, tagId)
                  )
                )
                .returning({ contactId: contactTags.contactId })
                .pipe(Effect.orDie);

              if (deleted.length > 0 && onDetached !== undefined) {
                yield* onDetached({ contactId, tagId });
              }

              return yield* loadContactById(
                db,
                organization,
                contactId,
                cipher
              );
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      get: (id) =>
        Effect.gen(function* getTag() {
          const organization = yield* currentOrganizationId;
          const [row] = yield* tagsWithCounts(organization, id);

          if (row === undefined) {
            return yield* new TagNotFound();
          }

          return yield* decodeTag(toTag(row)).pipe(Effect.orDie);
        }),

      remove: (id) =>
        db
          .transaction(() =>
            Effect.gen(function* removeTag() {
              const organization = yield* currentOrganizationId;

              // WARNING: lock the Tag FOR UPDATE before checking Incoming Webhooks so concurrent webhook create/update (which lock Tags FOR KEY SHARE first) serialize without deadlocks.
              const [existing] = yield* db
                .select({ id: tags.id })
                .from(tags)
                .where(
                  and(eq(tags.organizationId, organization), eq(tags.id, id))
                )
                .for("update")
                .pipe(Effect.orDie);

              if (existing === undefined) {
                return yield* new TagNotFound();
              }

              const blockingWebhooks = yield* db
                .select({
                  id: incomingWebhooks.id,
                  name: incomingWebhooks.name,
                })
                .from(incomingWebhooks)
                .where(
                  and(
                    eq(incomingWebhooks.organizationId, organization),
                    sql`${incomingWebhooks.mapping}->'tagIds' ? ${id}`
                  )
                )
                .orderBy(asc(incomingWebhooks.name), asc(incomingWebhooks.id))
                .for("share")
                .pipe(
                  Effect.orDie,
                  Effect.flatMap((rows) =>
                    decodeBlockingIncomingWebhooks(rows).pipe(Effect.orDie)
                  )
                );

              const [blockingSunsetPolicy] = yield* db
                .select({ id: sunsetPolicies.id })
                .from(sunsetPolicies)
                .where(
                  and(
                    eq(sunsetPolicies.organizationId, organization),
                    eq(sunsetPolicies.tagId, id),
                    eq(sunsetPolicies.action, "tag_only"),
                    eq(sunsetPolicies.enabled, true)
                  )
                )
                .for("share")
                .pipe(Effect.orDie);

              if (blockingSunsetPolicy !== undefined) {
                return yield* new TagInUse({
                  incomingWebhooks: blockingWebhooks,
                  sunsetPolicy: true,
                });
              }

              if (blockingWebhooks.length > 0) {
                return yield* new TagInUse({
                  incomingWebhooks: blockingWebhooks,
                });
              }

              yield* db
                .delete(tags)
                .where(
                  and(eq(tags.organizationId, organization), eq(tags.id, id))
                )
                .pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      update: (id, name) =>
        db
          .transaction(() =>
            Effect.gen(function* updateTag() {
              const organization = yield* currentOrganizationId;

              const [locked] = yield* db
                .select({ id: tags.id })
                .from(tags)
                .where(
                  and(eq(tags.organizationId, organization), eq(tags.id, id))
                )
                .for("no key update")
                .pipe(Effect.orDie);

              if (locked === undefined) {
                return yield* new TagNotFound();
              }

              const [conflict] = yield* db
                .select({ id: tags.id })
                .from(tags)
                .where(
                  and(
                    eq(tags.organizationId, organization),
                    ne(tags.id, id),
                    sql`lower(${tags.name}) = lower(${name})`
                  )
                )
                .pipe(Effect.orDie);

              if (conflict !== undefined) {
                return yield* new TagAlreadyExists();
              }

              yield* db
                .update(tags)
                .set({ name, updatedAt: sql`now()` })
                .where(
                  and(eq(tags.organizationId, organization), eq(tags.id, id))
                )
                .pipe(
                  Effect.catchIf(
                    (error) =>
                      error instanceof Error &&
                      isUniqueConstraintViolation(
                        error,
                        "tags_organization_id_name_key"
                      ),
                    () => Effect.fail(new TagAlreadyExists())
                  ),
                  Effect.catchTag("EffectDrizzleQueryError", Effect.die)
                );

              const [row] = yield* tagsWithCounts(organization, id);

              if (row === undefined) {
                return yield* new TagNotFound();
              }

              return yield* decodeTag(toTag(row)).pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),
    };
  })
);
