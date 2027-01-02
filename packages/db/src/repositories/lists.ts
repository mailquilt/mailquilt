import { currentOrganizationId, Lists } from "@repo/core";
import type {
  ListId,
  OrganizationId,
  ProviderConnectionId,
} from "@repo/domain";
import {
  AddedToList,
  ConfirmationEmail,
  ContactIdSchema,
  ContactNotFound,
  Count,
  DEFAULT_CONFIRMATION_BODY,
  DEFAULT_CONFIRMATION_BUTTON_LABEL,
  DEFAULT_CONFIRMATION_SUBJECT,
  ListIdSchema,
  ListInUse,
  ListInUseAutomationSchema,
  ListInUseCampaignSchema,
  ListInUseIncomingWebhookSchema,
  ListInUseSegmentSchema,
  ListName,
  ListNotFound,
  newListId,
  newSubscriptionId,
  OrganizationSuspended,
  ProviderConnectionNotFound,
  PublicTopicDescription,
  SignupFormSlug,
  SubscriptionNotPending,
} from "@repo/domain";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import {
  automations,
  automationVersions,
  campaigns,
  campaignLists,
  contactConsentEvents,
  contacts,
  incomingWebhooks,
  lists,
  organizations,
  providerConnections,
  segments,
  subscriptions,
} from "../schema.ts";

const ACTIVE_CAMPAIGN_STATUSES = [
  "scheduled",
  "preparing",
  "sending",
  "paused",
] as const;

const ACTIVE_AUTOMATION_STATUSES = ["active", "paused"] as const;

const SavedListSchema = Schema.Struct({
  confirmationEmail: ConfirmationEmail,
  createdAt: Schema.DateTimeUtc,
  doubleOptIn: Schema.Boolean,
  id: ListIdSchema,
  lastImportedAt: Schema.NullOr(Schema.DateTimeUtc),
  lastSentAt: Schema.NullOr(Schema.DateTimeUtc),
  name: ListName,
  publicTopicDescription: Schema.NullOr(PublicTopicDescription),
  publicTopicEnabled: Schema.Boolean,
  signupFormEnabled: Schema.Boolean,
  signupFormSlug: Schema.NullOr(SignupFormSlug),
  subscriptions: Schema.Struct({
    pending: Count,
    subscribed: Count,
    unsubscribed: Count,
  }),
});

const decodeSavedList = Schema.decodeUnknownEffect(SavedListSchema);

const decodeSavedLists = Schema.decodeUnknownEffect(
  Schema.Array(SavedListSchema)
);

const decodeListNames = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: ListIdSchema,
      name: ListName,
    })
  )
);

const decodeAddedToList = Schema.decodeUnknownEffect(AddedToList);

const decodeBlockingCampaigns = Schema.decodeUnknownEffect(
  Schema.Array(ListInUseCampaignSchema)
);

const decodeBlockingSegments = Schema.decodeUnknownEffect(
  Schema.Array(ListInUseSegmentSchema)
);

const decodeBlockingAutomations = Schema.decodeUnknownEffect(
  Schema.Array(ListInUseAutomationSchema)
);

const decodeBlockingIncomingWebhooks = Schema.decodeUnknownEffect(
  Schema.Array(ListInUseIncomingWebhookSchema)
);

const countWithStatus = (status: string) =>
  status === "subscribed"
    ? sql<number>`(count(${subscriptions.status}) filter (where ${subscriptions.status} = 'subscribed' and (${subscriptions.consentExpiresAt} is null or ${subscriptions.consentExpiresAt} > now())))::int`
    : sql<number>`(count(${subscriptions.status}) filter (where ${subscriptions.status} = ${status}))::int`;

const listColumns = {
  confirmationBody: lists.confirmationBody,
  confirmationButtonLabel: lists.confirmationButtonLabel,
  confirmationProviderConnectionId: lists.confirmationProviderConnectionId,
  confirmationSubject: lists.confirmationSubject,
  createdAt: lists.createdAt,
  doubleOptIn: lists.doubleOptIn,
  id: lists.id,
  lastImportedAt: lists.lastImportedAt,
  lastSentAt: lists.lastSentAt,
  name: lists.name,
  pending: countWithStatus("pending"),
  publicTopicDescription: lists.publicTopicDescription,
  publicTopicEnabled: lists.publicTopicEnabled,
  signupFormEnabled: lists.signupFormEnabled,
  signupFormSlug: lists.signupFormSlug,
  subscribed: countWithStatus("subscribed"),
  unsubscribed: countWithStatus("unsubscribed"),
};

interface ListRow {
  readonly id: string;
  readonly name: string;
  readonly doubleOptIn: boolean;
  readonly confirmationSubject: string;
  readonly confirmationBody: string;
  readonly confirmationButtonLabel: string;
  readonly confirmationProviderConnectionId: string | null;
  readonly publicTopicDescription: string | null;
  readonly publicTopicEnabled: boolean;
  readonly signupFormEnabled: boolean;
  readonly signupFormSlug: string | null;
  readonly lastImportedAt: Date | null;
  readonly lastSentAt: Date | null;
  readonly createdAt: Date;
  readonly subscribed: number;
  readonly pending: number;
  readonly unsubscribed: number;
}

interface ListUpdateValues {
  confirmationBody?: string;
  confirmationButtonLabel?: string;
  confirmationProviderConnectionId?: string | null;
  confirmationSubject?: string;
  doubleOptIn?: boolean;
  name?: string;
  publicTopicDescription?: string | null;
  publicTopicEnabled?: boolean;
  updatedAt: ReturnType<typeof sql>;
}

const normalizePublicTopicDescription = (value: string | null | undefined) => {
  if (value === null || value === undefined) {
    return null;
  }

  const trimmed = value.trim();

  return trimmed.length === 0 ? null : trimmed;
};

const toSavedList = (row: ListRow) => ({
  confirmationEmail: {
    body: row.confirmationBody,
    buttonLabel: row.confirmationButtonLabel,
    providerConnectionId: row.confirmationProviderConnectionId,
    subject: row.confirmationSubject,
  },
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  doubleOptIn: row.doubleOptIn,
  id: row.id,
  lastImportedAt:
    row.lastImportedAt === null
      ? null
      : DateTime.fromDateUnsafe(row.lastImportedAt),
  lastSentAt:
    row.lastSentAt === null ? null : DateTime.fromDateUnsafe(row.lastSentAt),
  name: row.name,
  publicTopicDescription: row.publicTopicDescription,
  publicTopicEnabled: row.publicTopicEnabled,
  signupFormEnabled: row.signupFormEnabled,
  signupFormSlug: row.signupFormSlug,
  subscriptions: {
    pending: row.pending,
    subscribed: row.subscribed,
    unsubscribed: row.unsubscribed,
  },
});

const requireProviderConnection = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  id: ProviderConnectionId | null | undefined
) =>
  id === null || id === undefined
    ? Effect.void
    : db
        .select({ id: providerConnections.id })
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.organizationId, organization),
            eq(providerConnections.id, id)
          )
        )
        .for("key share")
        .pipe(
          Effect.orDie,
          Effect.flatMap(([row]) =>
            row === undefined
              ? Effect.fail(new ProviderConnectionNotFound())
              : Effect.void
          )
        );

const findBlockingCampaigns = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  listId: ListId
) =>
  db
    .select({
      id: campaigns.id,
      status: campaigns.status,
      subject: campaigns.subject,
    })
    .from(campaignLists)
    .innerJoin(
      campaigns,
      and(
        eq(campaigns.organizationId, campaignLists.organizationId),
        eq(campaigns.id, campaignLists.campaignId)
      )
    )
    .where(
      and(
        eq(campaignLists.organizationId, organization),
        eq(campaignLists.listId, listId),
        inArray(campaigns.status, [...ACTIVE_CAMPAIGN_STATUSES])
      )
    )
    .orderBy(asc(campaigns.createdAt), asc(campaigns.id))
    .for("share")
    .pipe(
      Effect.orDie,
      Effect.flatMap((rows) => decodeBlockingCampaigns(rows).pipe(Effect.orDie))
    );

const findBlockingSegments = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  listId: ListId
) =>
  db
    .select({
      id: segments.id,
      name: segments.name,
    })
    .from(segments)
    .where(
      and(
        eq(segments.organizationId, organization),
        sql`jsonb_path_exists(${segments.definition}, '$.** ? (@.kind == "list_subscription" && @.listId == $listId)', jsonb_build_object('listId', ${listId}::text))`
      )
    )
    .orderBy(asc(segments.name), asc(segments.id))
    .for("share")
    .pipe(
      Effect.orDie,
      Effect.flatMap((rows) => decodeBlockingSegments(rows).pipe(Effect.orDie))
    );

const findBlockingAutomations = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  listId: ListId
) =>
  db
    .select({
      id: automations.id,
      name: automations.name,
      status: automations.status,
    })
    .from(automations)
    .innerJoin(
      automationVersions,
      and(
        eq(automationVersions.organizationId, automations.organizationId),
        eq(automationVersions.id, automations.publishedVersionId)
      )
    )
    .where(
      and(
        eq(automations.organizationId, organization),
        inArray(automations.status, [...ACTIVE_AUTOMATION_STATUSES]),
        sql`(
          (${automationVersions.trigger}->>'kind' = 'list_joined' and ${automationVersions.trigger}->>'listId' = ${listId})
          or (${automations.draftDefinition}->'trigger'->>'kind' = 'list_joined' and ${automations.draftDefinition}->'trigger'->>'listId' = ${listId})
          or exists (
            select 1
            from automation_runs ar
            join automation_versions av
              on av.organization_id = ar.organization_id
              and av.id = ar.version_id
            where ar.organization_id = ${automations.organizationId}
              and ar.automation_id = ${automations.id}
              and ar.status in ('running', 'waiting', 'paused')
              and av.trigger->>'kind' = 'list_joined'
              and av.trigger->>'listId' = ${listId}
          )
        )`
      )
    )
    .orderBy(asc(automations.name), asc(automations.id))
    .for("share")
    .pipe(
      Effect.orDie,
      Effect.flatMap((rows) =>
        decodeBlockingAutomations(rows).pipe(Effect.orDie)
      )
    );

const findBlockingIncomingWebhooks = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  listId: ListId
) =>
  db
    .select({
      id: incomingWebhooks.id,
      name: incomingWebhooks.name,
    })
    .from(incomingWebhooks)
    .where(
      and(
        eq(incomingWebhooks.organizationId, organization),
        sql`${incomingWebhooks.mapping}->>'listId' = ${listId}`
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

const assertListNotInUse = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  listId: ListId
) =>
  Effect.gen(function* checkListBlockers() {
    const blockingCampaigns = yield* findBlockingCampaigns(
      db,
      organization,
      listId
    );

    const blockingSegments = yield* findBlockingSegments(
      db,
      organization,
      listId
    );

    const blockingAutomations = yield* findBlockingAutomations(
      db,
      organization,
      listId
    );

    const blockingIncomingWebhooks = yield* findBlockingIncomingWebhooks(
      db,
      organization,
      listId
    );

    if (
      blockingCampaigns.length > 0 ||
      blockingSegments.length > 0 ||
      blockingAutomations.length > 0 ||
      blockingIncomingWebhooks.length > 0
    ) {
      return yield* new ListInUse({
        automations: blockingAutomations,
        campaigns: blockingCampaigns,
        incomingWebhooks: blockingIncomingWebhooks,
        segments: blockingSegments,
      });
    }
  });

/**
 * An Organization's Lists in Postgres, each with its double opt-in settings,
 * signup form publication state, and how many of its Subscriptions have each
 * status. Every query is scoped to the request's `CurrentOrganization`. A
 * failed query is a defect.
 */
export const ListsLive = Layer.effect(
  Lists,
  Effect.gen(function* listsRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    const listsWithCounts = (organization: OrganizationId, id?: ListId) =>
      db
        .select(listColumns)
        .from(lists)
        .leftJoin(
          subscriptions,
          and(
            eq(subscriptions.organizationId, lists.organizationId),
            eq(subscriptions.listId, lists.id)
          )
        )
        .where(
          and(
            eq(lists.organizationId, organization),
            id === undefined ? undefined : eq(lists.id, id)
          )
        )
        .groupBy(lists.id)
        .orderBy(asc(lists.createdAt), asc(lists.id))
        .pipe(Effect.orDie);

    return {
      addContacts: (
        listId,
        contactIds,
        onPending,
        rawSource,
        onSubscribed,
        consent
      ) =>
        db
          .transaction(() =>
            Effect.gen(function* addContacts() {
              const source = rawSource ?? "member";
              const organization = yield* currentOrganizationId;
              const unique = [...new Set(contactIds)].toSorted();

              const [list] = yield* db
                .select({ doubleOptIn: lists.doubleOptIn, id: lists.id })
                .from(lists)
                .where(
                  and(
                    eq(lists.organizationId, organization),
                    eq(lists.id, listId)
                  )
                )
                .for("key share")
                .pipe(Effect.orDie);

              if (list === undefined) {
                return yield* new ListNotFound();
              }

              const found = yield* db
                .select({ id: contacts.id })
                .from(contacts)
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    inArray(contacts.id, unique)
                  )
                )
                .orderBy(asc(contacts.id))
                .for("key share")
                .pipe(Effect.orDie);

              if (found.length !== unique.length) {
                return yield* new ContactNotFound();
              }

              const existing = yield* db
                .select({
                  contactId: subscriptions.contactId,
                  status: subscriptions.status,
                })
                .from(subscriptions)
                .where(
                  and(
                    eq(subscriptions.organizationId, organization),
                    eq(subscriptions.listId, listId),
                    inArray(subscriptions.contactId, unique)
                  )
                )
                .pipe(Effect.orDie);

              const onList = new Set(existing.map((row) => row.contactId));
              const toAdd = unique.filter((id) => !onList.has(id));

              const ids = yield* Effect.all(
                toAdd.map(() => withRandom(newSubscriptionId))
              );

              const added =
                toAdd.length === 0
                  ? []
                  : yield* db
                      .insert(subscriptions)
                      .values(
                        toAdd.map((contactId, index) => {
                          const legalBasis = list.doubleOptIn
                            ? "express"
                            : (consent?.legalBasis ?? "express");

                          const consentExpiresAt =
                            list.doubleOptIn ||
                            consent?.consentExpiresAt === undefined ||
                            consent.consentExpiresAt === null
                              ? null
                              : DateTime.toDateUtc(consent.consentExpiresAt);

                          return {
                            consentExpiresAt,
                            consentSource: list.doubleOptIn ? null : source,
                            consentedAt: list.doubleOptIn ? null : sql`now()`,
                            contactId,
                            id: ids[index] ?? "",
                            legalBasis,
                            listId,
                            organizationId: organization,
                            status: list.doubleOptIn ? "pending" : "subscribed",
                          };
                        })
                      )
                      .onConflictDoNothing({
                        target: [subscriptions.listId, subscriptions.contactId],
                      })
                      .returning({
                        contactId: subscriptions.contactId,
                        isActive: sql<boolean>`(${subscriptions.consentExpiresAt} is null or ${subscriptions.consentExpiresAt} > now())`,
                      })
                      .pipe(Effect.orDie);

              if (added.length > 0) {
                yield* db
                  .insert(contactConsentEvents)
                  .values(
                    added.map((row) => ({
                      action: "subscribed",
                      contactId: row.contactId,
                      ipAddress: null,
                      listId,
                      organizationId: organization,
                      source,
                      userAgent: null,
                    }))
                  )
                  .pipe(Effect.orDie);
              }

              if (list.doubleOptIn && added.length > 0) {
                yield* onPending(
                  added.map((row) => ContactIdSchema.make(row.contactId))
                );
              } else if (
                !list.doubleOptIn &&
                added.length > 0 &&
                onSubscribed !== undefined
              ) {
                const activeAdded = added
                  .filter((row) => row.isActive)
                  .map((row) => ContactIdSchema.make(row.contactId));

                if (activeAdded.length > 0) {
                  yield* onSubscribed(activeAdded);
                }
              }

              const withStatus = (status: string) =>
                existing.filter((row) => row.status === status).length;

              const raced = toAdd.length - added.length;

              return yield* decodeAddedToList({
                added: added.length,
                alreadySubscribed:
                  withStatus("subscribed") + (list.doubleOptIn ? 0 : raced),
                leftPending:
                  withStatus("pending") + (list.doubleOptIn ? raced : 0),
                leftUnsubscribed: withStatus("unsubscribed"),
              }).pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      all: Effect.gen(function* allLists() {
        const organization = yield* currentOrganizationId;
        const rows = yield* listsWithCounts(organization);

        return yield* decodeSavedLists(rows.map(toSavedList));
      }).pipe(Effect.orDie),

      names: Effect.gen(function* listNamesOnly() {
        const organization = yield* currentOrganizationId;

        const rows = yield* db
          .select({ id: lists.id, name: lists.name })
          .from(lists)
          .where(eq(lists.organizationId, organization))
          .orderBy(asc(lists.createdAt), asc(lists.id));

        return yield* decodeListNames(rows);
      }).pipe(Effect.orDie),

      create: (input) =>
        db
          .transaction(() =>
            Effect.gen(function* createList() {
              const organization = yield* currentOrganizationId;
              const confirmation = input.confirmationEmail;

              yield* requireProviderConnection(
                db,
                organization,
                confirmation?.providerConnectionId
              );

              const id = yield* withRandom(newListId);
              const doubleOptIn = input.doubleOptIn ?? false;

              const confirmationSubject =
                confirmation?.subject ?? DEFAULT_CONFIRMATION_SUBJECT;

              const confirmationBody =
                confirmation?.body ?? DEFAULT_CONFIRMATION_BODY;

              const confirmationButtonLabel =
                confirmation?.buttonLabel ?? DEFAULT_CONFIRMATION_BUTTON_LABEL;

              const confirmationProviderConnectionId =
                confirmation?.providerConnectionId ?? null;

              const publicTopicEnabled = input.publicTopicEnabled ?? false;

              const publicTopicDescription = normalizePublicTopicDescription(
                input.publicTopicDescription
              );

              const [created] = yield* db
                .insert(lists)
                .values({
                  confirmationBody,
                  confirmationButtonLabel,
                  confirmationProviderConnectionId,
                  confirmationSubject,
                  doubleOptIn,
                  id,
                  lastImportedAt: null,
                  lastSentAt: null,
                  name: input.name,
                  organizationId: organization,
                  publicTopicDescription,
                  publicTopicEnabled,
                })
                .returning({ createdAt: lists.createdAt })
                .pipe(Effect.orDie);

              return yield* decodeSavedList(
                toSavedList({
                  confirmationBody,
                  confirmationButtonLabel,
                  confirmationProviderConnectionId,
                  confirmationSubject,
                  createdAt: created?.createdAt ?? new Date(Number.NaN),
                  doubleOptIn,
                  id,
                  lastImportedAt: null,
                  lastSentAt: null,
                  name: input.name,
                  pending: 0,
                  publicTopicDescription,
                  publicTopicEnabled,
                  signupFormEnabled: false,
                  signupFormSlug: null,
                  subscribed: 0,
                  unsubscribed: 0,
                })
              ).pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      get: (id) =>
        Effect.gen(function* getList() {
          const organization = yield* currentOrganizationId;
          const [row] = yield* listsWithCounts(organization, id);

          if (row === undefined) {
            return yield* new ListNotFound();
          }

          return yield* decodeSavedList(toSavedList(row)).pipe(Effect.orDie);
        }),

      resendConfirmation: (listId, contactId, onPending) =>
        db
          .transaction(() =>
            Effect.gen(function* resendListConfirmation() {
              const organization = yield* currentOrganizationId;

              const [org] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(eq(organizations.id, organization))
                .for("share")
                .pipe(Effect.orDie);

              if (org !== undefined && org.suspendedAt !== null) {
                return yield* new OrganizationSuspended();
              }

              const [list] = yield* db
                .select({ id: lists.id })
                .from(lists)
                .where(
                  and(
                    eq(lists.organizationId, organization),
                    eq(lists.id, listId)
                  )
                )
                .for("key share")
                .pipe(Effect.orDie);

              if (list === undefined) {
                return yield* new ListNotFound();
              }

              const [contact] = yield* db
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

              if (contact === undefined) {
                return yield* new ContactNotFound();
              }

              const [subscription] = yield* db
                .select({ status: subscriptions.status })
                .from(subscriptions)
                .where(
                  and(
                    eq(subscriptions.organizationId, organization),
                    eq(subscriptions.listId, listId),
                    eq(subscriptions.contactId, contactId)
                  )
                )
                .for("key share")
                .pipe(Effect.orDie);

              if (subscription?.status !== "pending") {
                return yield* new SubscriptionNotPending();
              }

              yield* onPending();
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      remove: (id) =>
        db
          .transaction(() =>
            Effect.gen(function* removeList() {
              const organization = yield* currentOrganizationId;

              // WARNING: lock the target List and all sibling Lists referencing it in signup_form_additional_list_ids in ascending id order FOR UPDATE before checking blockers or mutating lists so concurrent mutual List deletions and Campaign create/update/send/schedule serialize cleanly without AB-BA deadlocks.
              const lockedLists = yield* db
                .select({ id: lists.id })
                .from(lists)
                .where(
                  and(
                    eq(lists.organizationId, organization),
                    or(
                      eq(lists.id, id),
                      sql`${lists.signupFormAdditionalListIds} @> jsonb_build_array(${id}::text)`
                    )
                  )
                )
                .orderBy(asc(lists.id))
                .for("update")
                .pipe(Effect.orDie);

              if (!lockedLists.some((row) => row.id === id)) {
                return yield* new ListNotFound();
              }

              yield* assertListNotInUse(db, organization, id);

              yield* db
                .execute(sql`
                update lists
                set signup_form_additional_list_ids = coalesce(
                  (
                    select jsonb_agg(elem)
                    from jsonb_array_elements(signup_form_additional_list_ids) as elem
                    where elem <> to_jsonb(${id}::text)
                  ),
                  '[]'::jsonb
                ),
                updated_at = now()
                where organization_id = ${organization}
                  and signup_form_additional_list_ids @> jsonb_build_array(${id}::text)
              `)
                .pipe(Effect.orDie);

              yield* db
                .execute(sql`
                update sunset_policies
                set excluded_list_ids = coalesce(
                  (
                    select jsonb_agg(elem)
                    from jsonb_array_elements(excluded_list_ids) as elem
                    where elem <> to_jsonb(${id}::text)
                  ),
                  '[]'::jsonb
                ),
                updated_at = now()
                where organization_id = ${organization}
                  and excluded_list_ids @> jsonb_build_array(${id}::text)
              `)
                .pipe(Effect.orDie);

              yield* db
                .delete(lists)
                .where(
                  and(eq(lists.organizationId, organization), eq(lists.id, id))
                )
                .pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      update: (id, changes) =>
        db
          .transaction(() =>
            Effect.gen(function* updateList() {
              const organization = yield* currentOrganizationId;
              const confirmation = changes.confirmationEmail;

              yield* requireProviderConnection(
                db,
                organization,
                confirmation?.providerConnectionId
              );

              const values: ListUpdateValues = {
                updatedAt: sql`now()`,
              };

              if (changes.doubleOptIn !== undefined) {
                values.doubleOptIn = changes.doubleOptIn;
              }

              if (changes.name !== undefined) {
                values.name = changes.name;
              }

              if (confirmation?.subject !== undefined) {
                values.confirmationSubject = confirmation.subject;
              }

              if (confirmation?.body !== undefined) {
                values.confirmationBody = confirmation.body;
              }

              if (confirmation?.buttonLabel !== undefined) {
                values.confirmationButtonLabel = confirmation.buttonLabel;
              }

              if (confirmation?.providerConnectionId !== undefined) {
                values.confirmationProviderConnectionId =
                  confirmation.providerConnectionId;
              }

              if (changes.publicTopicEnabled !== undefined) {
                values.publicTopicEnabled = changes.publicTopicEnabled;
              }

              if (changes.publicTopicDescription !== undefined) {
                values.publicTopicDescription = normalizePublicTopicDescription(
                  changes.publicTopicDescription
                );
              }

              const [updated] = yield* db
                .update(lists)
                .set(values)
                .where(
                  and(eq(lists.organizationId, organization), eq(lists.id, id))
                )
                .returning({ id: lists.id })
                .pipe(Effect.orDie);

              if (updated === undefined) {
                return yield* new ListNotFound();
              }

              const [row] = yield* listsWithCounts(organization, id);

              if (row === undefined) {
                return yield* new ListNotFound();
              }

              return yield* decodeSavedList(toSavedList(row)).pipe(
                Effect.orDie
              );
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),
    };
  })
);
