import type {
  AddedToList,
  ConfirmationEmail,
  ConfirmationEmailInput,
  ConsentLegalBasis,
  ContactId,
  ContactNotFound,
  ListId,
  ListInUse,
  ListNotFound,
  OrganizationSuspended,
  ProviderConnectionNotFound,
  SubscriptionNotPending,
} from "@repo/domain";
import {
  InvalidConsentExpiry,
  List,
  resolveConsentExpiryInput,
} from "@repo/domain";
import { Context, DateTime, Effect, Option } from "effect";

import { emitAutomationTrigger } from "../automations/automation-triggers.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { captureTelemetry } from "../observability/telemetry-port.ts";
import { currentConsentActor } from "../organizations/current-membership.ts";
import type { MembershipActor } from "../organizations/current-membership.ts";
import { currentOrganizationId } from "../organizations/current-organization.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";
import { requireOrganizationNotSuspended } from "../organizations/organizations.ts";
import { currentOrganizationPublicPagesOrigin } from "../organizations/public-pages-domain.ts";
import { Queue } from "../queue/queue.ts";
import { newConfirmationClaimId, SendConfirmationEmail } from "./list-jobs.ts";
import { SignupPageCache } from "./signup-page-cache.ts";

/** What a new List is made from. */
export interface NewList {
  readonly name: string;
  readonly doubleOptIn?: boolean | undefined;
  readonly confirmationEmail?: typeof ConfirmationEmailInput.Type | undefined;
  readonly publicTopicDescription?: string | null | undefined;
  readonly publicTopicEnabled?: boolean | undefined;
}

/** Settings changed on an existing List. Omitted fields keep their saved values. */
export interface ListChanges {
  readonly name?: string | undefined;
  readonly doubleOptIn?: boolean | undefined;
  readonly confirmationEmail?: typeof ConfirmationEmailInput.Type | undefined;
  readonly publicTopicDescription?: string | null | undefined;
  readonly publicTopicEnabled?: boolean | undefined;
}

/** A List as persisted in Postgres before resolving its public signup URL. */
export interface SavedList {
  readonly id: ListId;
  readonly name: string;
  readonly doubleOptIn: boolean;
  readonly confirmationEmail: ConfirmationEmail;
  readonly publicTopicDescription?: string | null | undefined;
  readonly publicTopicEnabled?: boolean | undefined;
  readonly signupFormEnabled: boolean;
  readonly signupFormSlug: string | null;
  readonly lastImportedAt: DateTime.Utc | null;
  readonly lastSentAt: DateTime.Utc | null;
  readonly createdAt: DateTime.Utc;
  readonly subscriptions: {
    readonly subscribed: number;
    readonly pending: number;
    readonly unsubscribed: number;
  };
}

/** Port: the Lists of the Organization a request acts in. */
export class Lists extends Context.Service<
  Lists,
  {
    /** Creates a List. Fails if its chosen Provider Connection doesn't belong to the Organization. */
    readonly create: (
      list: NewList
    ) => Effect.Effect<
      SavedList,
      ProviderConnectionNotFound,
      CurrentOrganization
    >;
    /**
     * Changes a List's name, double opt-in setting, public topic visibility, or
     * confirmation email content. Omitted fields keep their saved values.
     */
    readonly update: (
      id: ListId,
      changes: ListChanges
    ) => Effect.Effect<
      SavedList,
      ListNotFound | ProviderConnectionNotFound,
      CurrentOrganization
    >;
    /**
     * Hard-deletes a List along with its Subscriptions, signup form, and
     * `draft`/`sent`/`cancelled` Campaign links while leaving Contacts intact.
     * Fails with `ListInUse` if any `scheduled`, `sending`, or `paused`
     * Campaign references the List.
     */
    readonly remove: (
      id: ListId
    ) => Effect.Effect<void, ListNotFound | ListInUse, CurrentOrganization>;
    /** Every List, oldest first. */
    readonly all: Effect.Effect<
      readonly SavedList[],
      never,
      CurrentOrganization
    >;
    /** Lightweight `{ id, name }` projection of every List, oldest first, without subscription count aggregation. */
    readonly names: Effect.Effect<
      readonly { readonly id: ListId; readonly name: string }[],
      never,
      CurrentOrganization
    >;
    /** One List. */
    readonly get: (
      id: ListId
    ) => Effect.Effect<SavedList, ListNotFound, CurrentOrganization>;
    /**
     * Subscribes `contacts` to the List — as `pending` when the List requires
     * double opt-in, otherwise `subscribed`. Contacts that already have a
     * Subscription to it keep it unchanged. `onPending` runs inside the same
     * transaction with every Contact that just became `pending`. Fails,
     * adding nobody, if the Organization doesn't have the List or one of the
     * Contacts.
     */
    readonly addContacts: (
      list: ListId,
      contacts: readonly ContactId[],
      onPending: (contactIds: readonly ContactId[]) => Effect.Effect<void>,
      source?: MembershipActor,
      onSubscribed?: (contactIds: readonly ContactId[]) => Effect.Effect<void>,
      consent?: {
        readonly consentExpiresAt?: DateTime.Utc | null | undefined;
        readonly legalBasis?: ConsentLegalBasis | undefined;
      }
    ) => Effect.Effect<
      AddedToList,
      ListNotFound | ContactNotFound,
      CurrentOrganization
    >;
    /**
     * Checks that the List and Contact exist in the Organization and that the
     * Subscription is still `pending`, running `onPending` inside the same
     * transaction when eligible.
     */
    readonly resendConfirmation: (
      listId: ListId,
      contactId: ContactId,
      onPending: () => Effect.Effect<void>
    ) => Effect.Effect<
      void,
      | ListNotFound
      | ContactNotFound
      | OrganizationSuspended
      | SubscriptionNotPending,
      CurrentOrganization
    >;
  }
>()("@repo/core/Lists") {}

const toPublicList = (saved: SavedList, origin: string) =>
  new List({
    confirmationEmail: saved.confirmationEmail,
    createdAt: saved.createdAt,
    doubleOptIn: saved.doubleOptIn,
    id: saved.id,
    lastImportedAt: saved.lastImportedAt,
    lastSentAt: saved.lastSentAt,
    name: saved.name,
    publicTopicDescription: saved.publicTopicDescription ?? null,
    publicTopicEnabled: saved.publicTopicEnabled ?? false,
    signupFormUrl:
      saved.signupFormEnabled && saved.signupFormSlug !== null
        ? `${origin}/subscribe/${encodeURIComponent(saved.signupFormSlug)}`
        : null,
    subscriptions: saved.subscriptions,
  });

/**
 * Creates a List in the Organization this request acts in. When `doubleOptIn`
 * is omitted, hosted installs default it to `true` and self-hosted installs
 * default it to `false`; members can always override or change it later.
 */
export const createList = (list: NewList) =>
  Effect.gen(function* createOrganizationList() {
    const lists = yield* Lists;
    const { hosted } = yield* DeploymentMode;
    const origin = yield* currentOrganizationPublicPagesOrigin;
    const organizationId = yield* currentOrganizationId;

    const created = yield* lists.create({
      ...list,
      doubleOptIn: list.doubleOptIn ?? hosted,
    });

    yield* captureTelemetry({
      event: "list_created",
      organizationId,
      properties: { double_opt_in: created.doubleOptIn },
    });

    return toPublicList(created, origin);
  });

/** Updates a List's name, double opt-in setting and confirmation email content. */
export const updateList = (id: ListId, changes: ListChanges) =>
  Effect.gen(function* updateOrganizationList() {
    const lists = yield* Lists;
    const origin = yield* currentOrganizationPublicPagesOrigin;
    const organizationId = yield* currentOrganizationId;
    const updated = yield* lists.update(id, changes);
    const signupCache = yield* Effect.serviceOption(SignupPageCache);

    if (Option.isSome(signupCache)) {
      signupCache.value.invalidateOrganization(organizationId);
    }

    return toPublicList(updated, origin);
  });

/**
 * Deletes a List in the Organization. Refuses with `ListInUse` when any
 * `scheduled`, `sending`, or `paused` Campaign still references it.
 */
export const deleteList = (id: ListId) =>
  Effect.gen(function* deleteOrganizationList() {
    const lists = yield* Lists;
    const organizationId = yield* currentOrganizationId;

    yield* lists.remove(id);

    const signupCache = yield* Effect.serviceOption(SignupPageCache);

    if (Option.isSome(signupCache)) {
      signupCache.value.invalidateOrganization(organizationId);
    }
  });

/** Every List in the Organization, oldest first. */
export const listLists = Effect.gen(function* listOrganizationLists() {
  const lists = yield* Lists;
  const origin = yield* currentOrganizationPublicPagesOrigin;
  const saved = yield* lists.all;

  return saved.map((item) => toPublicList(item, origin));
});

/** One List in the Organization. */
export const getList = (id: ListId) =>
  Effect.gen(function* getOrganizationList() {
    const lists = yield* Lists;
    const origin = yield* currentOrganizationPublicPagesOrigin;
    const saved = yield* lists.get(id);

    return toPublicList(saved, origin);
  });

/**
 * Subscribes Contacts to a List, keeping any Subscription they already have
 * to it. On a double opt-in List, new Subscriptions start `pending` and their
 * confirmation emails are queued in the same transaction.
 */
export const addToList = (
  list: ListId,
  contacts: readonly ContactId[],
  consent?: {
    readonly consentExpiresAt?: DateTime.Utc | null | undefined;
    readonly legalBasis?: ConsentLegalBasis | undefined;
  }
) =>
  Effect.gen(function* addContactsToList() {
    const lists = yield* Lists;
    const queue = yield* Queue;
    const organizationId = yield* currentOrganizationId;
    const source = yield* currentConsentActor;
    const now = yield* DateTime.now;

    const resolvedConsent = resolveConsentExpiryInput(
      consent?.legalBasis ?? "express",
      consent?.consentExpiresAt,
      now
    );

    if (!resolvedConsent.ok) {
      return yield* new InvalidConsentExpiry({
        detail: resolvedConsent.detail,
      });
    }

    const subscribedContactIds: ContactId[] = [];

    const result = yield* lists.addContacts(
      list,
      contacts,
      (pendingContactIds) =>
        Effect.gen(function* enqueueListConfirmations() {
          if (pendingContactIds.length === 0) {
            return;
          }

          const jobs: SendConfirmationEmail[] = [];

          for (const contactId of pendingContactIds) {
            const claimId = yield* newConfirmationClaimId;

            jobs.push(
              new SendConfirmationEmail({
                claimId,
                contactId,
                listId: list,
                organizationId,
              })
            );
          }

          yield* queue.enqueue(jobs);
        }),
      source,
      (addedIds) =>
        Effect.sync(() => {
          subscribedContactIds.push(...addedIds);
        }),
      {
        consentExpiresAt: resolvedConsent.consentExpiresAt,
        legalBasis: resolvedConsent.legalBasis,
      }
    );

    for (const contactId of subscribedContactIds) {
      yield* emitAutomationTrigger({
        contactId,
        kind: "list_joined",
        listId: list,
      });
    }

    return result;
  });

/**
 * Re-queues a double opt-in confirmation email for a Contact whose
 * Subscription to the List is still `pending`.
 */
export const resendListConfirmation = (listId: ListId, contactId: ContactId) =>
  Effect.gen(function* resendConfirmation() {
    yield* requireOrganizationNotSuspended;

    const lists = yield* Lists;
    const queue = yield* Queue;
    const organizationId = yield* currentOrganizationId;

    yield* lists.resendConfirmation(listId, contactId, () =>
      Effect.gen(function* enqueueResentConfirmation() {
        const claimId = yield* newConfirmationClaimId;

        yield* queue.enqueue([
          new SendConfirmationEmail({
            claimId,
            contactId,
            listId,
            organizationId,
          }),
        ]);
      })
    );
  });
