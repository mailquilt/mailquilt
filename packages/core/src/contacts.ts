import type {
  Contact,
  ContactAlreadyExists,
  ContactId,
  ContactPage,
  ListId,
  ListNotFound,
  SubscriptionStatus,
} from "@repo/domain";
import { Context, Effect } from "effect";

import { currentOrganizationId } from "./current-organization.ts";
import type { CurrentOrganization } from "./current-organization.ts";
import { Queue } from "./queue.ts";
import { SendConfirmationEmail } from "./send-confirmation-email.ts";

/** Which Contacts to list, and from where (ADR 0008). */
export interface ContactFilter {
  readonly after?: ContactId;
  readonly before?: ContactId;
  readonly list?: ListId;
  readonly status?: SubscriptionStatus;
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
     * requires double opt-in, otherwise `subscribed`. `onPending` runs inside
     * the same transaction with every `pending` Subscription created. Fails,
     * creating nothing, if the Organization already has a Contact whose
     * address differs from `email` at most in case, or doesn't have one of
     * the Lists.
     */
    readonly create: (
      email: string,
      lists: readonly ListId[],
      onPending: (
        pending: readonly PendingSubscription[]
      ) => Effect.Effect<void>
    ) => Effect.Effect<
      Contact,
      ContactAlreadyExists | ListNotFound,
      CurrentOrganization
    >;
    /** One page of the Contacts `filter` matches, newest first. */
    readonly page: (
      filter: ContactFilter
    ) => Effect.Effect<ContactPage, ListNotFound, CurrentOrganization>;
  }
>()("@repo/core/Contacts") {}

/**
 * Creates a Contact in the Organization this request acts in. For any chosen
 * double opt-in List, the Subscription starts `pending` and its confirmation
 * email is queued in the same transaction.
 */
export const createContact = (email: string, lists: readonly ListId[]) =>
  Effect.gen(function* createOrganizationContact() {
    const contacts = yield* Contacts;
    const queue = yield* Queue;
    const organizationId = yield* currentOrganizationId;

    return yield* contacts.create(email, lists, (pending) =>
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

/** One page of the Organization's Contacts, newest first. */
export const listContacts = (filter: ContactFilter) =>
  Effect.gen(function* listOrganizationContacts() {
    const contacts = yield* Contacts;

    return yield* contacts.page(filter);
  });
