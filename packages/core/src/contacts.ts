import type {
  Contact,
  ContactAlreadyExists,
  ContactCsvRow,
  ContactFieldFilterOperator,
  ContactFieldNotFound,
  ContactFieldsPatch,
  ContactId,
  ContactNotFound,
  ContactPage,
  InvalidContactFieldValue,
  ListId,
  ListNotFound,
  SubscriptionStatus,
} from "@repo/domain";
import { formatContactCsvHeader, formatContactCsvRows } from "@repo/domain";
import { Context, Effect, Stream } from "effect";

import { ContactFields } from "./contact-fields.ts";
import { currentOrganizationId } from "./current-organization.ts";
import type { CurrentOrganization } from "./current-organization.ts";
import { Lists } from "./lists.ts";
import { Queue } from "./queue.ts";
import { checkRecentSignIn } from "./recent-sign-in.ts";
import {
  notifyOrganizationOwners,
  recordSecurityEvent,
  withSecurityEventTransaction,
} from "./security-events.ts";
import { SendConfirmationEmail } from "./send-confirmation-email.ts";

/** How many Contacts are read per cursor-paged database batch during CSV export. */
export const CONTACT_EXPORT_BATCH_SIZE = 500;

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
}

/** Which Contacts to include in a CSV export. */
export interface ContactExportFilter {
  readonly fieldKey?: string;
  readonly fieldOp?: ContactFieldFilterOperator;
  readonly fieldValue?: string;
  readonly list?: ListId;
  readonly search?: string;
  readonly status?: SubscriptionStatus;
}

/** One cursor-bounded batch of Contacts for CSV export. */
export interface ContactExportBatch {
  readonly rows: readonly ContactCsvRow[];
  readonly nextCursor: ContactId | null;
}

/** A pending Subscription created with a new Contact, needing a confirmation email. */
export interface PendingSubscription {
  readonly contactId: ContactId;
  readonly listId: ListId;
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
      onPending: (
        pending: readonly PendingSubscription[]
      ) => Effect.Effect<void>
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
     * Updates a Contact's custom field values. Keys present in `fields` are set
     * (or cleared when `null`); keys omitted are left unchanged. Fails without
     * writing if any key is unknown or fails type validation.
     */
    readonly update: (
      id: ContactId,
      fields: ContactFieldsPatch
    ) => Effect.Effect<
      Contact,
      ContactNotFound | InvalidContactFieldValue,
      CurrentOrganization
    >;
    /** One page of the Contacts `filter` matches, newest first. */
    readonly page: (
      filter: ContactFilter
    ) => Effect.Effect<
      ContactPage,
      ListNotFound | ContactFieldNotFound | InvalidContactFieldValue,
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
      ListNotFound | ContactFieldNotFound | InvalidContactFieldValue,
      CurrentOrganization
    >;
  }
>()("@repo/core/Contacts") {}

const isFilteredExport = (filter: ContactExportFilter) =>
  filter.list !== undefined ||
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
  fields: ContactFieldsPatch = {}
) =>
  Effect.gen(function* createOrganizationContact() {
    const contacts = yield* Contacts;
    const queue = yield* Queue;
    const organizationId = yield* currentOrganizationId;

    return yield* contacts.create(email, lists, fields, (pending) =>
      pending.length === 0
        ? Effect.void
        : queue.enqueue(
            pending.map(
              ({ contactId, listId }) =>
                new SendConfirmationEmail({
                  contactId,
                  listId,
                  organizationId,
                })
            )
          )
    );
  });

/** Returns one Contact in the Organization this request acts in. */
export const getContact = (id: ContactId) =>
  Effect.gen(function* getOrganizationContact() {
    const contacts = yield* Contacts;

    return yield* contacts.get(id);
  });

/** Updates a Contact's custom field values in the Organization this request acts in. */
export const updateContact = (id: ContactId, fields: ContactFieldsPatch) =>
  Effect.gen(function* updateOrganizationContact() {
    const contacts = yield* Contacts;

    return yield* contacts.update(id, fields);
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
 * security event, and alerts all Organization owners. Reads Postgres in bounded
 * cursor batches so no long-lived query or transaction is held open and all DB
 * work completes before the byte stream is returned (compatible with per-request
 * Hyperdrive connections on Cloudflare Workers).
 */
export const exportContacts = (filter: ContactExportFilter) =>
  Effect.gen(function* exportOrganizationContacts() {
    yield* checkRecentSignIn;

    const contacts = yield* Contacts;
    const contactFields = yield* ContactFields;
    const lists = yield* Lists;

    const [fieldDefinitions, allLists] = yield* Effect.all([
      contactFields.list(),
      lists.all,
    ]);

    const fieldColumns = fieldDefinitions.map((field) => ({ key: field.key }));

    const listColumns = allLists.map((list) => ({
      id: list.id,
      name: list.name,
    }));

    let batch = yield* contacts.exportBatch(
      filter,
      undefined,
      CONTACT_EXPORT_BATCH_SIZE
    );

    const chunks: string[] = [
      formatContactCsvHeader(fieldColumns, listColumns),
    ];

    let exportedCount = 0;

    while (batch.rows.length > 0) {
      chunks.push(formatContactCsvRows(batch.rows, fieldColumns, listColumns));
      exportedCount += batch.rows.length;

      if (batch.nextCursor === null) {
        break;
      }

      batch = yield* contacts.exportBatch(
        filter,
        batch.nextCursor,
        CONTACT_EXPORT_BATCH_SIZE
      );
    }

    const summary = exportEventSummary(exportedCount, filter);

    yield* withSecurityEventTransaction(
      recordSecurityEvent("contacts_exported", summary)
    );

    yield* notifyOrganizationOwners({
      action: "Contacts exported",
      detail: summary,
    });

    return Stream.fromIterable(chunks).pipe(Stream.encodeText);
  });
