import type {
  AddressFlag,
  ConsentEvent,
  ConsentLegalBasis,
  Contact,
  ContactAlreadyExists,
  ContactCsvRow,
  ContactFieldFilterOperator,
  ContactFieldNotFound,
  ContactFieldsPatch,
  ContactFieldValue,
  ContactGdprExport,
  ContactId,
  ContactNotFound,
  ContactPage,
  ContactTimelineCategory,
  ContactTimelinePage,
  EmailFrequency,
  InvalidConsentExpiry,
  InvalidContactFieldValue,
  JsonValue,
  ListId,
  ListNotFound,
  RecipientLocale,
  SubscriptionNotFound,
  SubscriptionNotSubscribed,
  SubscriptionStatus,
  TagId,
  TagNotFound,
} from "@repo/domain";
import {
  formatContactCsvHeader,
  formatContactCsvRows,
  InvalidConsentExpiry as InvalidConsentExpiryError,
  isSubscriptionConsentExpired,
  resolveConsentExpiryInput,
  resolveSegmentIdentifyTarget,
} from "@repo/domain";
import { Context, DateTime, Effect, Option, Stream } from "effect";

import { checkRecentSignIn } from "../account/recent-sign-in.ts";
import { checkContactEmail } from "../address-checks/address-checks.ts";
import { emitAutomationTrigger } from "../automations/automation-triggers.ts";
import {
  newConfirmationClaimId,
  SendConfirmationEmail,
} from "../lists/list-jobs.ts";
import { Lists } from "../lists/lists.ts";
import {
  bucketCount,
  captureTelemetry,
  Telemetry,
} from "../observability/telemetry-port.ts";
import { currentConsentActor } from "../organizations/current-membership.ts";
import type { MembershipActor } from "../organizations/current-membership.ts";
import {
  CurrentOrganization,
  currentOrganizationId,
} from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import {
  notifyOrganizationOwners,
  recordSecurityEvent,
  withSecurityEventTransaction,
} from "../organizations/security-events.ts";
import { enqueueOutboundWebhookEvent } from "../outbound-webhooks/outbound-webhooks.ts";
import { Queue } from "../queue/queue.ts";
import { ContactFields } from "./contact-fields.ts";

/** How many Contacts are read per cursor-paged database batch during CSV export. */
export const CONTACT_EXPORT_BATCH_SIZE = 2000;

/** Which Contacts to list, and from where (ADR 0008). */
export interface ContactFilter {
  readonly after?: ContactId;
  readonly before?: ContactId;
  readonly fieldKey?: string;
  readonly fieldOp?: ContactFieldFilterOperator;
  readonly fieldValue?: string;
  readonly listId?: ListId;
  readonly search?: string;
  readonly status?: SubscriptionStatus;
  readonly tagId?: TagId;
}

/** Which Contacts to include in a CSV export. */
export interface ContactExportFilter {
  readonly fieldKey?: string;
  readonly fieldOp?: ContactFieldFilterOperator;
  readonly fieldValue?: string;
  readonly list?: ListId;
  readonly listId?: ListId;
  readonly search?: string;
  readonly status?: SubscriptionStatus;
  readonly tagId?: TagId;
}

/** One cursor-bounded batch of Contacts for CSV export. */
export interface ContactExportBatch {
  readonly rows: readonly ContactCsvRow[];
  readonly nextCursor: ContactId | null;
}

/** Changes to apply to an existing Contact. Omitted properties stay unchanged. */
export interface ContactChanges {
  readonly addressFlags?: readonly AddressFlag[] | undefined;
  readonly clickProfilingAllowed?: boolean | null | undefined;
  readonly email?: string | undefined;
  readonly emailFrequency?: EmailFrequency | undefined;
  readonly fields?: ContactFieldsPatch | undefined;
  readonly locale?: RecipientLocale | null | undefined;
  readonly openPixelAllowed?: boolean | null | undefined;
  readonly snoozedUntil?: DateTime.Utc | null | undefined;
  readonly source?: MembershipActor | undefined;
}

/** A pending Subscription created with a new Contact, needing a confirmation email. */
export interface PendingSubscription {
  readonly contactId: ContactId;
  readonly listId: ListId;
}

/** Cursor-paged category filter for one Contact's chronological Activity Timeline. */
export interface ContactTimelineFilter {
  readonly cursor?: string | undefined;
  readonly kind?: ContactTimelineCategory | undefined;
  readonly limit?: number | undefined;
}

type IdentifyContactTarget =
  | { readonly email: string; readonly kind: "email" }
  | { readonly contactId: ContactId; readonly kind: "contactId" }
  | { readonly kind: "userId"; readonly userId: string };

/** Optional external Consent Manager reference recorded on initial consent events (DPDPA Rule 4). */
export interface ConsentManagerRef {
  readonly consentManagerId: string;
  readonly externalRef: string;
}

/** Repository input for Segment-compatible Contact upsert (`/identify`). */
export interface IdentifyContactInput {
  readonly addressFlags?: readonly AddressFlag[] | undefined;
  readonly consentExpiresAt?: DateTime.Utc | null | undefined;
  readonly consentManagerRef?: ConsentManagerRef | null | undefined;
  readonly legalBasis?: ConsentLegalBasis | undefined;
  readonly listIds: readonly ListId[];
  readonly onPending: (
    pending: readonly PendingSubscription[]
  ) => Effect.Effect<void>;
  readonly source?: MembershipActor | undefined;
  readonly target: IdentifyContactTarget;
  readonly traits: Readonly<Record<string, JsonValue>>;
  readonly userId?: string | undefined;
}

/** Outcome of `Contacts.identify`, returning the upserted Contact plus newly applied triggers. */
export interface IdentifyContactOutcome {
  readonly changedFields: readonly {
    readonly key: string;
    readonly value: ContactFieldValue | null;
  }[];
  readonly contact: Contact;
  readonly created?: boolean | undefined;
  readonly joinedListIds: readonly ListId[];
}

/** Port: the Contacts of the Organization a request acts in. */
export class Contacts extends Context.Service<
  Contacts,
  {
    /**
     * Creates a Contact subscribed to `lists` — as `pending` on any List that
     * requires double opt-in, otherwise `subscribed` — and with any validated
     * custom `fields`. `onPending` runs inside the same transaction with every
     * `pending` Subscription created. Fails, creating nothing, if the
     * Organization already has a Contact whose address differs from `email` at
     * most in case, doesn't have one of the Lists, or a custom field is unknown
     * or fails type validation.
     */
    readonly create: (
      email: string,
      lists: readonly ListId[],
      fields: ContactFieldsPatch,
      addressFlags: readonly AddressFlag[],
      onPending: (
        pending: readonly PendingSubscription[]
      ) => Effect.Effect<void>,
      source?: MembershipActor,
      locale?: RecipientLocale | null,
      tracking?: {
        readonly clickProfilingAllowed?: boolean | null | undefined;
        readonly consentExpiresAt?: DateTime.Utc | null | undefined;
        readonly legalBasis?: ConsentLegalBasis | undefined;
        readonly openPixelAllowed?: boolean | null | undefined;
      },
      consentManagerRef?: ConsentManagerRef | null
    ) => Effect.Effect<
      Contact,
      ContactAlreadyExists | ListNotFound | InvalidContactFieldValue,
      CurrentOrganization
    >;
    /** Returns one Contact in the Organization. */
    readonly get: (
      id: ContactId
    ) => Effect.Effect<Contact, ContactNotFound, CurrentOrganization>;
    /**
     * Returns one cursor-paged page of a Contact's chronological Activity
     * Timeline across sends, opens, clicks, bounces, complaints, consent
     * changes, and Contact Events, newest first.
     */
    readonly timeline: (
      id: ContactId,
      filter: ContactTimelineFilter
    ) => Effect.Effect<
      ContactTimelinePage,
      ContactNotFound,
      CurrentOrganization
    >;
    /**
     * Upserts a Contact from a Segment-compatible `/identify` payload: creates
     * or updates custom fields matching defined Organization fields, optionally
     * subscribes to Lists without ever lifting Opt-out or re-subscribing
     * unsubscribed Contacts, and enqueues double opt-in confirmations inside
     * the same transaction.
     */
    readonly identify: (
      input: IdentifyContactInput
    ) => Effect.Effect<
      IdentifyContactOutcome,
      ContactNotFound | ListNotFound,
      CurrentOrganization
    >;
    /**
     * Looks up a Contact ID by its Organization's `user_id` text custom field
     * (case-insensitive), or `null` if no `user_id` field or matching Contact
     * exists.
     */
    readonly findIdByUserId: (
      userId: string
    ) => Effect.Effect<ContactId | null, never, CurrentOrganization>;
    /**
     * Looks up a Contact ID by email address (case-insensitive) in the
     * current Organization, or `null` if no matching Contact exists.
     */
    readonly findIdByEmail?: (
      email: string
    ) => Effect.Effect<ContactId | null, never, CurrentOrganization>;
    /**
     * Returns the append-only consent audit log for one Contact, newest first.
     */
    readonly consentEvents: (
      id: ContactId
    ) => Effect.Effect<
      readonly ConsentEvent[],
      ContactNotFound,
      CurrentOrganization
    >;
    /**
     * Returns a complete single-Contact GDPR data export snapshot including
     * profile, custom fields, Tags, Subscriptions, Opt-out and Suppression
     * status, engagement summary, consent history, and retained delivery events.
     */
    readonly exportContact: (
      id: ContactId
    ) => Effect.Effect<ContactGdprExport, ContactNotFound, CurrentOrganization>;
    /**
     * Updates a Contact's email address and/or custom field values. Rejects
     * case-insensitive email collisions within the Organization with
     * `ContactAlreadyExists` without merging Contacts, preserving existing
     * Subscriptions, custom fields, and Opt-out. Keys present in `fields` are
     * set (or cleared when `null`); keys omitted are left unchanged. Fails
     * without writing if any key is unknown or fails type validation.
     */
    readonly update: (
      id: ContactId,
      changes: ContactChanges,
      onFieldsChanged?: (
        changed: readonly {
          readonly key: string;
          readonly value: ContactFieldValue | null;
        }[]
      ) => Effect.Effect<void>
    ) => Effect.Effect<
      Contact,
      ContactNotFound | ContactAlreadyExists | InvalidContactFieldValue,
      CurrentOrganization
    >;
    /**
     * Manually unsubscribes a Contact from one List, transitioning a
     * `subscribed` or `pending` Subscription to `unsubscribed`. Never flips an
     * `unsubscribed` Subscription back to `subscribed` and never lifts an
     * Opt-out.
     */
    readonly unsubscribeFromList: (
      id: ContactId,
      listId: ListId,
      source?: MembershipActor
    ) => Effect.Effect<
      { readonly changed: boolean; readonly contact: Contact },
      ContactNotFound | ListNotFound,
      CurrentOrganization
    >;
    /**
     * Updates a Contact's Subscription legal basis and optional CASL expiry
     * timestamp (for example upgrading an implied Subscription to `express`
     * and clearing `consentExpiresAt`).
     */
    readonly updateSubscriptionConsent?: (
      id: ContactId,
      listId: ListId,
      consent: {
        readonly consentExpiresAt: DateTime.Utc | null;
        readonly legalBasis: ConsentLegalBasis;
      },
      source?: MembershipActor
    ) => Effect.Effect<
      Contact,
      | ContactNotFound
      | ListNotFound
      | SubscriptionNotFound
      | SubscriptionNotSubscribed
      | InvalidConsentExpiry,
      CurrentOrganization
    >;
    /**
     * Permanently deletes a Contact in one transaction: inserts a non-removable
     * `unsubscribed` Suppression if the Contact had an Opt-out or any
     * `unsubscribed` Subscription (unless already Suppressed with a
     * non-removable reason), sets `campaign_recipients.email = NULL` for the
     * Contact, and deletes the Contact row (cascading Subscriptions, custom
     * field values, engagement summary, and confirmation deliveries).
     */
    readonly remove: (
      id: ContactId
    ) => Effect.Effect<void, ContactNotFound, CurrentOrganization>;
    /** One page of the Contacts `filter` matches, newest first. */
    readonly page: (
      filter: ContactFilter
    ) => Effect.Effect<
      ContactPage,
      | ListNotFound
      | TagNotFound
      | ContactFieldNotFound
      | InvalidContactFieldValue,
      CurrentOrganization
    >;
    /**
     * One cursor-bounded batch of the Contacts `filter` matches, newest first,
     * with custom field values, Subscription statuses, and Opt-out timestamps
     * for CSV export.
     */
    readonly exportBatch: (
      filter: ContactExportFilter,
      after: ContactId | undefined,
      limit: number
    ) => Effect.Effect<
      ContactExportBatch,
      | ListNotFound
      | TagNotFound
      | ContactFieldNotFound
      | InvalidContactFieldValue,
      CurrentOrganization
    >;
  }
>()("@repo/core/Contacts") {}

const isFilteredExport = (filter: ContactExportFilter) =>
  filter.listId !== undefined ||
  filter.list !== undefined ||
  filter.tagId !== undefined ||
  filter.search !== undefined ||
  filter.fieldKey !== undefined;

const exportEventSummary = (count: number, filter: ContactExportFilter) => {
  const noun = count === 1 ? "contact" : "contacts";
  const scope = isFilteredExport(filter) ? " (filtered)" : "";

  return `Exported ${count} ${noun} to CSV${scope}.`;
};

/**
 * Creates a Contact in the Organization this request acts in. For any chosen
 * double opt-in List, the Subscription starts `pending` and its confirmation
 * email is queued in the same transaction.
 */
export const createContact = (
  email: string,
  lists: readonly ListId[],
  fields: ContactFieldsPatch = {},
  options?: {
    readonly clickProfilingAllowed?: boolean | null | undefined;
    readonly consentExpiresAt?: DateTime.Utc | null | undefined;
    readonly consentManagerRef?: ConsentManagerRef | null | undefined;
    readonly legalBasis?: ConsentLegalBasis | undefined;
    readonly locale?: RecipientLocale | null | undefined;
    readonly openPixelAllowed?: boolean | null | undefined;
    readonly testContact?: boolean | undefined;
  }
) =>
  Effect.gen(function* createOrganizationContact() {
    const contacts = yield* Contacts;
    const organizations = yield* Organizations;
    const queue = yield* Queue;
    const organizationId = yield* currentOrganizationId;
    const source = yield* currentConsentActor;
    const now = yield* DateTime.now;

    const resolvedConsent = resolveConsentExpiryInput(
      options?.legalBasis ?? "express",
      options?.consentExpiresAt,
      now
    );

    if (!resolvedConsent.ok) {
      return yield* new InvalidConsentExpiryError({
        detail: resolvedConsent.detail,
      });
    }

    const settings = yield* organizations.addressCheckSettings;
    const addressFlags = yield* checkContactEmail(email, settings, "api");

    const created = yield* contacts.create(
      email,
      lists,
      fields,
      addressFlags,
      (pending) =>
        Effect.gen(function* enqueueContactConfirmations() {
          if (pending.length === 0) {
            return;
          }

          const jobs: SendConfirmationEmail[] = [];

          for (const { contactId, listId } of pending) {
            const claimId = yield* newConfirmationClaimId;

            jobs.push(
              new SendConfirmationEmail({
                claimId,
                contactId,
                listId,
                organizationId,
              })
            );
          }

          yield* queue.enqueue(jobs);
        }),
      source,
      options?.locale ?? null,
      {
        clickProfilingAllowed: options?.clickProfilingAllowed,
        consentExpiresAt: resolvedConsent.consentExpiresAt,
        legalBasis: resolvedConsent.legalBasis,
        openPixelAllowed: options?.openPixelAllowed,
      },
      options?.consentManagerRef ?? null
    );

    for (const subscription of created.subscriptions) {
      if (
        subscription.status === "subscribed" &&
        !isSubscriptionConsentExpired(subscription, now)
      ) {
        yield* emitAutomationTrigger({
          contactId: created.id,
          kind: "list_joined",
          listId: subscription.listId,
        });
      }
    }

    yield* enqueueOutboundWebhookEvent("contact.created", {
      contactId: created.id,
      email: created.email,
      listIds: created.subscriptions.map((sub) => sub.listId),
    });

    for (const [fieldKey, value] of Object.entries(fields)) {
      if (value !== null && value !== undefined) {
        yield* emitAutomationTrigger({
          contactId: created.id,
          fieldKey,
          kind: "field_changed",
          value: created.fields[fieldKey] ?? null,
        });
      }
    }

    if (options?.testContact === true) {
      yield* captureTelemetry({
        event: "test_contact_added",
        organizationId,
        properties: {},
      });
    }

    return created;
  });

/** Returns one Contact in the Organization this request acts in. */
export const getContact = (id: ContactId) =>
  Effect.gen(function* getOrganizationContact() {
    const contacts = yield* Contacts;

    return yield* contacts.get(id);
  });

/** Returns the append-only consent history for one Contact, newest first. */
export const listContactConsentEvents = (id: ContactId) =>
  Effect.gen(function* listOrganizationContactConsentEvents() {
    const contacts = yield* Contacts;

    return yield* contacts.consentEvents(id);
  });

/**
 * Returns one cursor-paged page of a Contact's chronological Activity Timeline
 * in the Organization this request acts in.
 */
export const getContactTimeline = (
  id: ContactId,
  filter: ContactTimelineFilter = {}
) =>
  Effect.gen(function* readContactTimeline() {
    const contacts = yield* Contacts;

    return yield* contacts.timeline(id, filter);
  });

/**
 * Segment-compatible `/identify` upsert: creates or updates a Contact in the
 * current Organization, maps matching `traits` (and optional `userId` when a
 * `user_id` custom field is defined) onto Organization custom fields, and
 * optionally subscribes the Contact to `listIds` without ever lifting an
 * Opt-out or re-subscribing an unsubscribed Contact.
 */
export const identifyContact = (input: {
  readonly consentExpiresAt?: DateTime.Utc | null | undefined;
  readonly consentManagerRef?: ConsentManagerRef | null | undefined;
  readonly email?: string | undefined;
  readonly legalBasis?: ConsentLegalBasis | undefined;
  readonly listIds?: readonly ListId[] | undefined;
  readonly traits?: Readonly<Record<string, JsonValue>> | undefined;
  readonly userId?: string | undefined;
}) =>
  Effect.gen(function* identifyOrganizationContact() {
    const target = resolveSegmentIdentifyTarget(input);

    if (target === null) {
      return yield* Effect.die(
        new Error("Expected validated Segment identify target")
      );
    }

    const contacts = yield* Contacts;
    const organizations = yield* Organizations;
    const queue = yield* Queue;
    const organizationId = yield* currentOrganizationId;
    const source = yield* currentConsentActor;
    const now = yield* DateTime.now;

    const resolvedConsent = resolveConsentExpiryInput(
      input.legalBasis ?? "express",
      input.consentExpiresAt,
      now
    );

    if (!resolvedConsent.ok) {
      return yield* new InvalidConsentExpiryError({
        detail: resolvedConsent.detail,
      });
    }

    let addressFlags: readonly AddressFlag[] | undefined;

    if (target.kind === "email") {
      const existingId =
        contacts.findIdByEmail === undefined
          ? null
          : yield* contacts.findIdByEmail(target.email);

      if (existingId === null) {
        const settings = yield* organizations.addressCheckSettings;
        addressFlags = yield* checkContactEmail(target.email, settings, "api");
      }
    }

    const outcome = yield* contacts.identify({
      addressFlags,
      consentExpiresAt: resolvedConsent.consentExpiresAt,
      consentManagerRef: input.consentManagerRef ?? null,
      legalBasis: resolvedConsent.legalBasis,
      listIds: input.listIds ?? [],
      onPending: (pending) =>
        Effect.gen(function* enqueueIdentifyConfirmations() {
          if (pending.length === 0) {
            return;
          }

          const jobs: SendConfirmationEmail[] = [];

          for (const { contactId, listId } of pending) {
            const claimId = yield* newConfirmationClaimId;

            jobs.push(
              new SendConfirmationEmail({
                claimId,
                contactId,
                listId,
                organizationId,
              })
            );
          }

          yield* queue.enqueue(jobs);
        }),
      source,
      target,
      traits: input.traits ?? {},
      userId: input.userId,
    });

    if (outcome.created === true) {
      yield* enqueueOutboundWebhookEvent("contact.created", {
        contactId: outcome.contact.id,
        email: outcome.contact.email,
        listIds: outcome.contact.subscriptions.map((sub) => sub.listId),
      });
    }

    for (const listId of outcome.joinedListIds) {
      yield* emitAutomationTrigger({
        contactId: outcome.contact.id,
        kind: "list_joined",
        listId,
      });
    }

    for (const field of outcome.changedFields) {
      yield* emitAutomationTrigger({
        contactId: outcome.contact.id,
        fieldKey: field.key,
        kind: "field_changed",
        value: field.value,
      });
    }

    return outcome.contact;
  });

/**
 * Exports all stored data for one Contact in the Organization as a GDPR JSON
 * snapshot. Does not require 10-minute re-confirmation because a single
 * Contact's data is already visible to the acting member.
 */
export const exportContactData = (id: ContactId) =>
  Effect.gen(function* exportOrganizationContact() {
    const contacts = yield* Contacts;

    return yield* contacts.exportContact(id);
  });

/** Updates a Contact's email address and/or custom field values in the Organization this request acts in. */
export const updateContact = (id: ContactId, changes: ContactChanges) =>
  Effect.gen(function* updateOrganizationContact() {
    const contacts = yield* Contacts;
    const source = yield* currentConsentActor;

    const changesWithSource: ContactChanges = {
      ...changes,
      source: changes.source ?? source,
    };

    let updated: Contact;

    let changedFields: {
      readonly key: string;
      readonly value: ContactFieldValue | null;
    }[] = [];

    const recordChangedFields = (
      changed: readonly {
        readonly key: string;
        readonly value: ContactFieldValue | null;
      }[]
    ) =>
      Effect.sync(() => {
        changedFields = [...changed];
      });

    if (changesWithSource.email === undefined) {
      updated = yield* contacts.update(
        id,
        changesWithSource,
        recordChangedFields
      );
    } else {
      const existing = yield* contacts.get(id);

      if (
        existing.email.toLowerCase() === changesWithSource.email.toLowerCase()
      ) {
        updated = yield* contacts.update(
          id,
          changesWithSource,
          recordChangedFields
        );
      } else {
        const organizations = yield* Organizations;
        const settings = yield* organizations.addressCheckSettings;

        const addressFlags = yield* checkContactEmail(
          changesWithSource.email,
          settings,
          "api"
        );

        updated = yield* contacts.update(
          id,
          {
            ...changesWithSource,
            addressFlags,
          },
          recordChangedFields
        );
      }
    }

    for (const field of changedFields) {
      yield* emitAutomationTrigger({
        contactId: updated.id,
        fieldKey: field.key,
        kind: "field_changed",
        value: field.value,
      });
    }

    return updated;
  });

/** Updates a Subscription's legal basis and optional CASL expiry timestamp. */
export const updateSubscriptionConsent = (
  contactId: ContactId,
  listId: ListId,
  input: {
    readonly consentExpiresAt?: DateTime.Utc | null | undefined;
    readonly legalBasis: ConsentLegalBasis;
  }
) =>
  Effect.gen(function* updateOrganizationSubscriptionConsent() {
    const contacts = yield* Contacts;
    const source = yield* currentConsentActor;
    const now = yield* DateTime.now;

    const resolved = resolveConsentExpiryInput(
      input.legalBasis,
      input.consentExpiresAt,
      now
    );

    if (!resolved.ok) {
      return yield* new InvalidConsentExpiryError({ detail: resolved.detail });
    }

    if (contacts.updateSubscriptionConsent === undefined) {
      return yield* Effect.die(
        new Error("Contacts.updateSubscriptionConsent is not implemented")
      );
    }

    return yield* contacts.updateSubscriptionConsent(
      contactId,
      listId,
      {
        consentExpiresAt: resolved.consentExpiresAt,
        legalBasis: resolved.legalBasis,
      },
      source
    );
  });

/** Manually unsubscribes a Contact from a List in the Organization this request acts in. */
export const unsubscribeContactFromList = (id: ContactId, listId: ListId) =>
  Effect.gen(function* unsubscribeOrganizationContact() {
    const contacts = yield* Contacts;
    const source = yield* currentConsentActor;

    const { changed, contact: updated } = yield* contacts.unsubscribeFromList(
      id,
      listId,
      source
    );

    if (changed) {
      yield* enqueueOutboundWebhookEvent("contact.unsubscribed", {
        contactId: updated.id,
        email: updated.email,
        listId,
      });
    }

    return updated;
  });

/** Permanently deletes a Contact in the Organization this request acts in. */
export const removeContact = (id: ContactId) =>
  Effect.gen(function* removeOrganizationContact() {
    const contacts = yield* Contacts;

    return yield* contacts.remove(id);
  });

/** One page of the Organization's Contacts, newest first. */
export const listContacts = (filter: ContactFilter) =>
  Effect.gen(function* listOrganizationContacts() {
    const contacts = yield* Contacts;

    return yield* contacts.page(filter);
  });

/**
 * Exports matching Contacts with custom fields and Subscription statuses as an
 * RFC 4180 CSV byte stream with spreadsheet formula-injection escaping.
 *
 * Requires a sign-in within the last 10 minutes, records a `contacts_exported`
 * security event, and alerts all Organization owners. Validates filters on the
 * first cursor batch before returning the stream, then lazily streams remaining
 * pages via `Stream.paginate` so peak memory stays O(page size).
 */
export const exportContacts = (filter: ContactExportFilter) =>
  Effect.gen(function* exportOrganizationContacts() {
    yield* checkRecentSignIn;

    const resolvedListId = filter.listId ?? filter.list;

    const normalizedFilter: ContactExportFilter =
      resolvedListId === undefined
        ? filter
        : { ...filter, list: resolvedListId, listId: resolvedListId };

    const contacts = yield* Contacts;
    const contactFields = yield* ContactFields;
    const lists = yield* Lists;
    const organization = yield* CurrentOrganization;

    const [fieldDefinitions, allLists] = yield* Effect.all([
      contactFields.list(),
      lists.names,
    ]);

    const fieldColumns = fieldDefinitions.map((field) => ({ key: field.key }));

    const listColumns = allLists.map((list) => ({
      id: list.id,
      name: list.name,
    }));

    const firstBatch = yield* contacts.exportBatch(
      normalizedFilter,
      undefined,
      CONTACT_EXPORT_BATCH_SIZE
    );

    const telemetry = yield* Effect.serviceOption(Telemetry);

    const recordExportAudit = (exportedCount: number) => {
      const summary = exportEventSummary(exportedCount, normalizedFilter);

      return withSecurityEventTransaction(
        recordSecurityEvent("contacts_exported", summary)
      ).pipe(
        Effect.andThen(
          notifyOrganizationOwners({
            action: "Contacts exported",
            detail: summary,
          })
        ),
        Effect.andThen(
          Option.match(telemetry, {
            onNone: () => Effect.void,
            onSome: (port) =>
              port.capture({
                event: "contacts_exported",
                organizationId: organization.id,
                properties: { count_bucket: bucketCount(exportedCount) },
              }),
          })
        )
      );
    };

    const auditContext =
      yield* Effect.context<
        Effect.Services<ReturnType<typeof recordExportAudit>>
      >();

    return Stream.suspend(() => {
      let exportedCount = firstBatch.rows.length;

      const initialChunks: string[] = [
        formatContactCsvHeader(fieldColumns, listColumns),
      ];

      if (firstBatch.rows.length > 0) {
        initialChunks.push(
          formatContactCsvRows(firstBatch.rows, fieldColumns, listColumns)
        );
      }

      const tailPages =
        firstBatch.rows.length === 0 || firstBatch.nextCursor === null
          ? Stream.empty
          : Stream.paginate(firstBatch.nextCursor, (cursor) =>
              contacts
                .exportBatch(
                  normalizedFilter,
                  cursor,
                  CONTACT_EXPORT_BATCH_SIZE
                )
                .pipe(
                  Effect.provideService(CurrentOrganization, organization),
                  Effect.orDie,
                  Effect.map((batch) => {
                    if (batch.rows.length === 0) {
                      return [[], Option.none<ContactId>()] as const;
                    }

                    exportedCount += batch.rows.length;

                    return [
                      [
                        formatContactCsvRows(
                          batch.rows,
                          fieldColumns,
                          listColumns
                        ),
                      ],
                      batch.nextCursor === null
                        ? Option.none<ContactId>()
                        : Option.some(batch.nextCursor),
                    ] as const;
                  })
                )
            );

      return Stream.fromIterable(initialChunks).pipe(
        Stream.concat(tailPages),
        Stream.ensuring(
          Effect.suspend(() =>
            recordExportAudit(exportedCount).pipe(
              Effect.provideContext(auditContext)
            )
          )
        ),
        Stream.encodeText
      );
    });
  });
