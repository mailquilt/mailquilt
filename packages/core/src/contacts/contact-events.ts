import {
  ContactNotFound,
  normalizeSegmentEventName,
  resolveSegmentTrackTarget,
  sanitizeSegmentTrackProperties,
} from "@repo/domain";
import type {
  ContactEvent,
  ContactEventPage,
  ContactEventSource,
  ContactId,
  EventId,
  EventNameSummary,
  EventPropertiesRecord,
  JsonValue,
} from "@repo/domain";
import { Context, DateTime, Effect } from "effect";

import { emitAutomationTrigger } from "../automations/automation-triggers.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";
import { Contacts } from "./contacts.ts";

/** Identifies the Contact a new Event belongs to: by ID or by email (auto-creating if unknown). */
export type RecordContactEventTarget =
  | { readonly contactId: ContactId }
  | { readonly email: string };

/** Input for recording a Contact Event inside the current Organization. */
export interface RecordContactEventInput {
  readonly idempotencyKey?: string | undefined;
  readonly name: string;
  readonly properties?: EventPropertiesRecord | undefined;
  readonly source: ContactEventSource;
  readonly target: RecordContactEventTarget;
}

/** Result of recording an Event, flagging whether an existing event was replayed via idempotencyKey. */
export interface RecordedContactEvent {
  readonly deduplicated: boolean;
  readonly event: ContactEvent;
}

/** Cursor pagination options for listing a Contact's Events (ADR 0008). */
export interface ContactEventFilter {
  readonly after?: EventId | undefined;
  readonly before?: EventId | undefined;
}

/** Port: Contact Events in the current Organization, plus cross-tenant idempotency pruning. */
export class ContactEvents extends Context.Service<
  ContactEvents,
  {
    /**
     * Atomically records a Contact Event in the current Organization.
     * When `target` names an `email` with no matching Contact, auto-creates
     * the Contact with zero List Subscriptions in the same transaction.
     * When `idempotencyKey` matches an unexpired key for this Organization,
     * returns the original Event with `deduplicated: true` without creating a
     * duplicate row or Contact.
     */
    readonly record: (
      input: RecordContactEventInput
    ) => Effect.Effect<
      RecordedContactEvent,
      ContactNotFound,
      CurrentOrganization
    >;
    /** Returns one cursor-paged page of retained Events for one Contact, newest first. */
    readonly pageForContact: (
      contactId: ContactId,
      filter: ContactEventFilter
    ) => Effect.Effect<ContactEventPage, ContactNotFound, CurrentOrganization>;
    /** Returns distinct Event names and property keys from `contact_events` and `incoming_webhooks`. */
    readonly listNames: () => Effect.Effect<
      readonly EventNameSummary[],
      never,
      CurrentOrganization
    >;
    /** Prunes expired 24-hour idempotency keys across all Organizations, returning how many were deleted. */
    readonly pruneExpiredIdempotencyKeys: (
      now: DateTime.Utc
    ) => Effect.Effect<number>;
  }
>()("@repo/core/ContactEvents") {}

/** Records a Contact Event in the Organization this request acts in. */
export const recordContactEvent = (input: RecordContactEventInput) =>
  Effect.gen(function* recordOrganizationContactEvent() {
    const events = yield* ContactEvents;
    const { deduplicated, event } = yield* events.record(input);

    if (!deduplicated) {
      yield* emitAutomationTrigger({
        contactId: event.contactId,
        eventId: event.id,
        eventName: event.name,
        eventProperties: event.properties,
        kind: "event_recorded",
      });
    }

    return event;
  });

/**
 * Segment-compatible `/track` ingestion alias: normalizes the Segment event
 * name, sanitizes shallow primitive properties, resolves the Contact by
 * `contactId`, `email`, `properties.email`, or `userId` (including `user_id`
 * custom field lookup), and delegates to `recordContactEvent` with 24-hour
 * `messageId` deduplication and Automation trigger emission.
 */
export const trackSegmentEvent = (input: {
  readonly contactId?: ContactId | undefined;
  readonly email?: string | undefined;
  readonly event: string;
  readonly messageId?: string | undefined;
  readonly properties?: Readonly<Record<string, JsonValue>> | undefined;
  readonly userId?: string | undefined;
}) =>
  Effect.gen(function* trackOrganizationSegmentEvent() {
    const eventName = normalizeSegmentEventName(input.event);
    const resolvedTarget = resolveSegmentTrackTarget(input);

    if (eventName === null || resolvedTarget === null) {
      return yield* Effect.die(
        new Error("Expected validated Segment track payload")
      );
    }

    let target: RecordContactEventTarget;

    if (resolvedTarget.kind === "contactId") {
      target = { contactId: resolvedTarget.contactId };
    } else if (resolvedTarget.kind === "email") {
      target = { email: resolvedTarget.email };
    } else {
      const contacts = yield* Contacts;
      const contactId = yield* contacts.findIdByUserId(resolvedTarget.userId);

      if (contactId === null) {
        return yield* new ContactNotFound();
      }

      target = { contactId };
    }

    return yield* recordContactEvent({
      idempotencyKey: input.messageId,
      name: eventName,
      properties: sanitizeSegmentTrackProperties(input.properties),
      source: "api",
      target,
    });
  });

/** Lists one cursor-paged page of retained Events for a Contact, newest first. */
export const listContactEvents = (
  contactId: ContactId,
  filter: ContactEventFilter
) =>
  Effect.gen(function* listOrganizationContactEvents() {
    const events = yield* ContactEvents;

    return yield* events.pageForContact(contactId, filter);
  });

/** Lists distinct Event names and property keys observed or mapped in this Organization. */
export const listEventNames = Effect.gen(function* listOrgEventNames() {
  const events = yield* ContactEvents;

  return yield* events.listNames();
});

/**
 * Daily maintenance: prunes expired 24-hour replay deduplication rows from
 * `contact_event_idempotency`.
 */
export const pruneExpiredContactEventIdempotencyKeys = Effect.gen(
  function* pruneExpiredIdempotencyKeys() {
    const events = yield* ContactEvents;
    const now = yield* DateTime.now;
    const pruned = yield* events.pruneExpiredIdempotencyKeys(now);

    if (pruned > 0) {
      yield* Effect.logInfo(
        `Pruned ${pruned} expired contact event idempotency key${pruned === 1 ? "" : "s"}`
      );
    }

    return pruned;
  }
);
