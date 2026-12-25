import type {
  Contact,
  ContactId,
  ContactNotFound,
  ContactsTagged,
  ContactsUntagged,
  ContactTagLimitReached,
  Tag,
  TagAlreadyExists,
  TagId,
  TagInUse,
  TagLimitReached,
  TagNotFound,
} from "@repo/domain";
import { Context, Effect } from "effect";

import { emitAutomationTrigger } from "../automations/automation-triggers.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";

/** One Contact/Tag pair that actually changed during attach or detach. */
export interface TagAttachmentChange {
  readonly contactId: ContactId;
  readonly tagId: TagId;
}

/** Port: the Tags of the Organization a request acts in. */
export class Tags extends Context.Service<
  Tags,
  {
    /** Every Tag in the Organization, sorted alphabetically, with Contact counts. */
    readonly all: Effect.Effect<readonly Tag[], never, CurrentOrganization>;
    /** Returns one Tag in the Organization with its Contact count. */
    readonly get: (
      id: TagId
    ) => Effect.Effect<Tag, TagNotFound, CurrentOrganization>;
    /**
     * Creates a Tag in the Organization. Fails with `TagAlreadyExists` on
     * case-insensitive duplicate name or `TagLimitReached` at 500 Tags/Org.
     */
    readonly create: (
      name: string
    ) => Effect.Effect<
      Tag,
      TagAlreadyExists | TagLimitReached,
      CurrentOrganization
    >;
    /**
     * Renames a Tag in the Organization. Fails with `TagNotFound` if missing
     * or `TagAlreadyExists` if another Tag has the same case-insensitive name.
     */
    readonly update: (
      id: TagId,
      name: string
    ) => Effect.Effect<
      Tag,
      TagNotFound | TagAlreadyExists,
      CurrentOrganization
    >;
    /** Deletes a Tag in the Organization, refusing with `TagInUse` if referenced by an Incoming Webhook mapping. */
    readonly remove: (
      id: TagId
    ) => Effect.Effect<void, TagNotFound | TagInUse, CurrentOrganization>;
    /**
     * Attaches an existing Tag to one Contact (idempotent if already attached).
     * Enforces the 50 Tags/Contact limit.
     */
    readonly attachToContact: (
      contactId: ContactId,
      tagId: TagId,
      onAttached?: (change: TagAttachmentChange) => Effect.Effect<void>
    ) => Effect.Effect<
      Contact,
      ContactNotFound | TagNotFound | ContactTagLimitReached,
      CurrentOrganization
    >;
    /** Detaches an existing Tag from one Contact (idempotent if not attached). */
    readonly detachFromContact: (
      contactId: ContactId,
      tagId: TagId,
      onDetached?: (change: TagAttachmentChange) => Effect.Effect<void>
    ) => Effect.Effect<
      Contact,
      ContactNotFound | TagNotFound,
      CurrentOrganization
    >;
    /**
     * Set-based bulk attach of existing Tags to up to 50 Contacts. Fails
     * atomically if any Contact or Tag is missing or if any Contact would
     * exceed 50 Tags.
     */
    readonly attachBulk: (
      contactIds: readonly ContactId[],
      tagIds: readonly TagId[],
      onAttached?: (
        changes: readonly TagAttachmentChange[]
      ) => Effect.Effect<void>
    ) => Effect.Effect<
      ContactsTagged,
      ContactNotFound | TagNotFound | ContactTagLimitReached,
      CurrentOrganization
    >;
    /**
     * Set-based bulk detach of existing Tags from up to 50 Contacts. Fails
     * atomically if any Contact or Tag is missing.
     */
    readonly detachBulk: (
      contactIds: readonly ContactId[],
      tagIds: readonly TagId[],
      onDetached?: (
        changes: readonly TagAttachmentChange[]
      ) => Effect.Effect<void>
    ) => Effect.Effect<
      ContactsUntagged,
      ContactNotFound | TagNotFound,
      CurrentOrganization
    >;
  }
>()("@repo/core/Tags") {}

/** Lists all Tags in the Organization, sorted alphabetically, with Contact counts. */
export const listTags = Effect.gen(function* listOrganizationTags() {
  const tags = yield* Tags;

  return yield* tags.all;
});

/** Returns one Tag in the Organization with its Contact count. */
export const getTag = (id: TagId) =>
  Effect.gen(function* getOrganizationTag() {
    const tags = yield* Tags;

    return yield* tags.get(id);
  });

/** Creates a Tag in the Organization. */
export const createTag = (name: string) =>
  Effect.gen(function* createOrganizationTag() {
    const tags = yield* Tags;

    return yield* tags.create(name);
  });

/** Renames a Tag in the Organization. */
export const updateTag = (id: TagId, name: string) =>
  Effect.gen(function* updateOrganizationTag() {
    const tags = yield* Tags;

    return yield* tags.update(id, name);
  });

/** Deletes a Tag in the Organization, detaching it from all Contacts. */
export const removeTag = (id: TagId) =>
  Effect.gen(function* removeOrganizationTag() {
    const tags = yield* Tags;

    yield* tags.remove(id);
  });

/** Attaches an existing Tag to one Contact. */
export const attachTagToContact = (contactId: ContactId, tagId: TagId) =>
  Effect.gen(function* attachTag() {
    const tags = yield* Tags;
    const attached: TagAttachmentChange[] = [];

    const contact = yield* tags.attachToContact(contactId, tagId, (change) =>
      Effect.sync(() => {
        attached.push(change);
      })
    );

    for (const change of attached) {
      yield* emitAutomationTrigger({
        contactId: change.contactId,
        kind: "tag_added",
        tagId: change.tagId,
      });
    }

    return contact;
  });

/** Detaches an existing Tag from one Contact. */
export const detachTagFromContact = (contactId: ContactId, tagId: TagId) =>
  Effect.gen(function* detachTag() {
    const tags = yield* Tags;
    const detached: TagAttachmentChange[] = [];

    const contact = yield* tags.detachFromContact(contactId, tagId, (change) =>
      Effect.sync(() => {
        detached.push(change);
      })
    );

    for (const change of detached) {
      yield* emitAutomationTrigger({
        contactId: change.contactId,
        kind: "tag_removed",
        tagId: change.tagId,
      });
    }

    return contact;
  });

/** Bulk-attaches existing Tags to up to 50 Contacts. */
export const attachTagsBulk = (
  contactIds: readonly ContactId[],
  tagIds: readonly TagId[]
) =>
  Effect.gen(function* bulkAttachTags() {
    const tags = yield* Tags;
    const attached: TagAttachmentChange[] = [];

    const result = yield* tags.attachBulk(contactIds, tagIds, (changes) =>
      Effect.sync(() => {
        attached.push(...changes);
      })
    );

    for (const change of attached) {
      yield* emitAutomationTrigger({
        contactId: change.contactId,
        kind: "tag_added",
        tagId: change.tagId,
      });
    }

    return result;
  });

/** Bulk-detaches existing Tags from up to 50 Contacts. */
export const detachTagsBulk = (
  contactIds: readonly ContactId[],
  tagIds: readonly TagId[]
) =>
  Effect.gen(function* bulkDetachTags() {
    const tags = yield* Tags;
    const detached: TagAttachmentChange[] = [];

    const result = yield* tags.detachBulk(contactIds, tagIds, (changes) =>
      Effect.sync(() => {
        detached.push(...changes);
      })
    );

    for (const change of detached) {
      yield* emitAutomationTrigger({
        contactId: change.contactId,
        kind: "tag_removed",
        tagId: change.tagId,
      });
    }

    return result;
  });
