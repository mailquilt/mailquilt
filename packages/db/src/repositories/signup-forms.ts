import { currentOrganizationId, SignupForms } from "@repo/core";
import type { PublicSignupForm, SavedSignupForm } from "@repo/core";
import {
  AddressCheckSettingsSchema,
  ContactIdSchema,
  EMPTY_CONSENT_PROOF,
  ListIdSchema,
  ListNotFound,
  newContactId,
  newSubscriptionId,
  OrganizationIdSchema,
  resolveRecipientLocale,
  SignupFormSlugTaken,
} from "@repo/domain";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { isUniqueConstraintViolation } from "../helpers/pg-errors.ts";
import {
  contactConsentEvents,
  contacts,
  integrations,
  lists,
  organizations,
  subscriptions,
  suppressions,
} from "../schema.ts";

interface SignupFormUpdateValues {
  signupFormButtonLabel?: string;
  signupFormDescription?: string | null;
  signupFormEnabled: boolean;
  signupFormHeading?: string | null;
  signupFormSlug: string | null;
  signupFormSuccessMessage?: string | null;
  updatedAt: ReturnType<typeof sql>;
}

const signupFormColumns = {
  buttonLabel: lists.signupFormButtonLabel,
  description: lists.signupFormDescription,
  enabled: lists.signupFormEnabled,
  heading: lists.signupFormHeading,
  listId: lists.id,
  slug: lists.signupFormSlug,
  successMessage: lists.signupFormSuccessMessage,
};

const decodeAddressCheckSettings = Schema.decodeUnknownSync(
  AddressCheckSettingsSchema
);

const toSavedSignupForm = (row: {
  readonly listId: string;
  readonly enabled: boolean;
  readonly slug: string | null;
  readonly heading: string | null;
  readonly description: string | null;
  readonly buttonLabel: string;
  readonly successMessage: string | null;
}) =>
  ({
    buttonLabel: row.buttonLabel,
    description: row.description,
    enabled: row.enabled,
    heading: row.heading,
    listId: ListIdSchema.make(row.listId),
    slug: row.slug,
    successMessage: row.successMessage,
  }) satisfies SavedSignupForm;

/**
 * Signup form settings and public signup submissions in Postgres. Management
 * queries (`get`, `update`) are scoped to `CurrentOrganization`; public
 * lookups and submissions act only on Lists whose signup form a member
 * explicitly enabled.
 */
export const SignupFormsLive = Layer.effect(
  SignupForms,
  Effect.gen(function* signupFormsRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    return {
      findPublishedBySlug: (slug) =>
        Effect.gen(function* findPublished() {
          const [row] = yield* db
            .select({
              addressCheckSettings: organizations.addressCheckSettings,
              buttonLabel: lists.signupFormButtonLabel,
              description: lists.signupFormDescription,
              doubleOptIn: lists.doubleOptIn,
              heading: lists.signupFormHeading,
              listId: lists.id,
              listName: lists.name,
              organizationId: lists.organizationId,
              organizationName: organizations.name,
              recipientLocale: organizations.recipientLocale,
              slug: lists.signupFormSlug,
              successMessage: lists.signupFormSuccessMessage,
            })
            .from(lists)
            .innerJoin(
              organizations,
              eq(organizations.id, lists.organizationId)
            )
            .where(
              and(
                eq(lists.signupFormEnabled, true),
                isNull(organizations.suspendedAt),
                sql`lower(${lists.signupFormSlug}) = lower(${slug})`
              )
            )
            .pipe(Effect.orDie);

          if (row === undefined || row.slug === null) {
            return Option.none<PublicSignupForm>();
          }

          return Option.some<PublicSignupForm>({
            addressCheckSettings: decodeAddressCheckSettings(
              row.addressCheckSettings
            ),
            buttonLabel: row.buttonLabel,
            description: row.description,
            doubleOptIn: row.doubleOptIn,
            heading: row.heading,
            listId: ListIdSchema.make(row.listId),
            listName: row.listName,
            organizationId: OrganizationIdSchema.make(row.organizationId),
            organizationName: row.organizationName,
            recipientLocale: resolveRecipientLocale(row.recipientLocale),
            slug: row.slug,
            successMessage: row.successMessage,
          });
        }),

      get: (listId) =>
        Effect.gen(function* getListSignupForm() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select(signupFormColumns)
            .from(lists)
            .where(
              and(eq(lists.organizationId, organization), eq(lists.id, listId))
            )
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new ListNotFound();
          }

          return toSavedSignupForm(row);
        }),

      subscribe: (
        slug,
        email,
        addressFlags,
        onPending,
        proof,
        onVerifyAddress,
        onSubscribed
      ) =>
        db
          .transaction(() =>
            Effect.gen(function* recordPublicSignup() {
              const resolvedProof = proof ?? EMPTY_CONSENT_PROOF;

              const [list] = yield* db
                .select({
                  doubleOptIn: lists.doubleOptIn,
                  id: lists.id,
                  organizationId: lists.organizationId,
                  slug: lists.signupFormSlug,
                })
                .from(lists)
                .innerJoin(
                  organizations,
                  eq(organizations.id, lists.organizationId)
                )
                .where(
                  and(
                    eq(lists.signupFormEnabled, true),
                    isNull(organizations.suspendedAt),
                    sql`lower(${lists.signupFormSlug}) = lower(${slug})`
                  )
                )
                .for("key share")
                .pipe(Effect.orDie);

              if (list === undefined || list.slug === null) {
                return Option.none();
              }

              const organizationId = OrganizationIdSchema.make(
                list.organizationId
              );

              const listId = ListIdSchema.make(list.id);

              const [suppressed] = yield* db
                .select({ id: suppressions.id })
                .from(suppressions)
                .where(
                  and(
                    eq(suppressions.organizationId, organizationId),
                    sql`lower(${suppressions.email}) = lower(${email})`
                  )
                )
                .pipe(Effect.orDie);

              if (suppressed !== undefined) {
                return Option.some({
                  doubleOptIn: list.doubleOptIn,
                  slug: list.slug,
                });
              }

              const candidateContactId = yield* withRandom(newContactId);

              yield* db
                .insert(contacts)
                .values({
                  addressFlags: [...addressFlags],
                  email,
                  id: candidateContactId,
                  organizationId,
                })
                .onConflictDoNothing()
                .pipe(Effect.orDie);

              const [contact] = yield* db
                .select({
                  id: contacts.id,
                  optedOutAt: contacts.optedOutAt,
                })
                .from(contacts)
                .where(
                  and(
                    eq(contacts.organizationId, organizationId),
                    sql`lower(${contacts.email}) = lower(${email})`
                  )
                )
                .for("no key update")
                .pipe(Effect.orDie);

              if (contact === undefined || contact.optedOutAt !== null) {
                return Option.some({
                  doubleOptIn: list.doubleOptIn,
                  slug: list.slug,
                });
              }

              const subscriptionId = yield* withRandom(newSubscriptionId);

              const [inserted] = yield* db
                .insert(subscriptions)
                .values({
                  consentSource: list.doubleOptIn ? null : "signup-form",
                  consentedAt: list.doubleOptIn ? null : sql`now()`,
                  contactId: contact.id,
                  id: subscriptionId,
                  listId,
                  organizationId,
                  status: list.doubleOptIn ? "pending" : "subscribed",
                })
                .onConflictDoNothing({
                  target: [subscriptions.listId, subscriptions.contactId],
                })
                .returning({ contactId: subscriptions.contactId })
                .pipe(Effect.orDie);

              if (inserted !== undefined) {
                yield* db
                  .insert(contactConsentEvents)
                  .values({
                    action: "subscribed",
                    contactId: inserted.contactId,
                    ipAddress: resolvedProof.ipAddress,
                    listId,
                    organizationId,
                    source: "signup-form",
                    userAgent: resolvedProof.userAgent,
                  })
                  .pipe(Effect.orDie);

                if (list.doubleOptIn) {
                  yield* onPending({
                    contactId: ContactIdSchema.make(inserted.contactId),
                    listId,
                    organizationId,
                  });
                } else if (onSubscribed !== undefined) {
                  yield* onSubscribed({
                    contactId: ContactIdSchema.make(inserted.contactId),
                    listId,
                    organizationId,
                  });
                }

                if (onVerifyAddress !== undefined) {
                  const [activeVerifier] = yield* db
                    .select({ id: integrations.id })
                    .from(integrations)
                    .where(
                      and(
                        eq(integrations.organizationId, organizationId),
                        eq(integrations.kind, "address-verification"),
                        eq(integrations.enabled, true),
                        sql`(${integrations.settings}->>'runOnSignups')::boolean = true`
                      )
                    )
                    .pipe(Effect.orDie);

                  if (activeVerifier !== undefined) {
                    yield* onVerifyAddress({
                      contactId: ContactIdSchema.make(inserted.contactId),
                      organizationId,
                    });
                  }
                }
              }

              return Option.some({
                doubleOptIn: list.doubleOptIn,
                slug: list.slug,
              });
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      update: (listId, changes) =>
        db
          .transaction(() =>
            Effect.gen(function* updateListSignupForm() {
              const organization = yield* currentOrganizationId;

              const [existing] = yield* db
                .select({ id: lists.id })
                .from(lists)
                .where(
                  and(
                    eq(lists.organizationId, organization),
                    eq(lists.id, listId)
                  )
                )
                .pipe(Effect.orDie);

              if (existing === undefined) {
                return yield* new ListNotFound();
              }

              if (changes.enabled && changes.slug !== null) {
                const [conflict] = yield* db
                  .select({ id: lists.id })
                  .from(lists)
                  .where(
                    and(
                      ne(lists.id, listId),
                      eq(lists.signupFormEnabled, true),
                      sql`lower(${lists.signupFormSlug}) = lower(${changes.slug})`
                    )
                  )
                  .pipe(Effect.orDie);

                if (conflict !== undefined) {
                  return yield* new SignupFormSlugTaken();
                }
              }

              const values: SignupFormUpdateValues = {
                signupFormEnabled: changes.enabled,
                signupFormSlug: changes.slug,
                updatedAt: sql`now()`,
              };

              if (changes.heading !== undefined) {
                values.signupFormHeading = changes.heading;
              }

              if (changes.description !== undefined) {
                values.signupFormDescription = changes.description;
              }

              if (changes.buttonLabel !== undefined) {
                values.signupFormButtonLabel = changes.buttonLabel;
              }

              if (changes.successMessage !== undefined) {
                values.signupFormSuccessMessage = changes.successMessage;
              }

              const [updated] = yield* db
                .update(lists)
                .set(values)
                .where(
                  and(
                    eq(lists.organizationId, organization),
                    eq(lists.id, listId)
                  )
                )
                .returning(signupFormColumns)
                .pipe(
                  Effect.catch((error) =>
                    isUniqueConstraintViolation(
                      error,
                      "lists_signup_form_slug_key"
                    )
                      ? Effect.fail(new SignupFormSlugTaken())
                      : Effect.die(error)
                  )
                );

              if (updated === undefined) {
                return yield* new ListNotFound();
              }

              return toSavedSignupForm(updated);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),
    };
  })
);
