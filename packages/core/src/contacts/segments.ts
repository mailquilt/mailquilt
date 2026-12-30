import type {
  CampaignNotFound,
  ContactId,
  InvalidSegmentDefinition,
  ListNotFound,
  Segment,
  SegmentContactPage,
  SegmentDefinition,
  SegmentDraft,
  SegmentId,
  SegmentInUse,
  SegmentNotFound,
  TagNotFound,
} from "@repo/domain";
import { Context, Effect } from "effect";

import type { CurrentOrganization } from "../organizations/current-organization.ts";

/** Cursor pagination for browsing Contacts that match a Segment (ADR 0008). */
export interface SegmentContactsFilter {
  readonly after?: ContactId | undefined;
  readonly before?: ContactId | undefined;
}

/** Port: the Segments of the Organization a request acts in. */
export class Segments extends Context.Service<
  Segments,
  {
    /** Every Segment in the Organization, most recently updated first. */
    readonly all: Effect.Effect<readonly Segment[], never, CurrentOrganization>;
    /** One Segment in the Organization. */
    readonly get: (
      id: SegmentId
    ) => Effect.Effect<Segment, SegmentNotFound, CurrentOrganization>;
    /**
     * Creates a Segment after verifying referenced Campaigns, Lists, Tags, and
     * custom field keys/types belong to the Organization.
     */
    readonly create: (
      draft: typeof SegmentDraft.Type,
      options?: { readonly allowUnresolved?: boolean | undefined }
    ) => Effect.Effect<
      Segment,
      CampaignNotFound | InvalidSegmentDefinition | ListNotFound | TagNotFound,
      CurrentOrganization
    >;
    /**
     * Replaces a Segment's name and rule definition after verifying all
     * referenced Campaigns, Lists, Tags, and custom field keys/types.
     */
    readonly update: (
      id: SegmentId,
      draft: typeof SegmentDraft.Type
    ) => Effect.Effect<
      Segment,
      | CampaignNotFound
      | SegmentNotFound
      | InvalidSegmentDefinition
      | ListNotFound
      | TagNotFound,
      CurrentOrganization
    >;
    /**
     * Hard-deletes a Segment, cascading draft/sent/cancelled Campaign links.
     * Refuses with `SegmentInUse` when any `scheduled`, `sending`, or `paused`
     * Campaign targets or excludes it.
     */
    readonly remove: (
      id: SegmentId
    ) => Effect.Effect<
      void,
      SegmentNotFound | SegmentInUse,
      CurrentOrganization
    >;
    /**
     * Evaluates a saved Segment live in one parameterized SQL query and returns
     * one cursor page of matching Contacts plus total and emailable counts.
     */
    readonly contacts: (
      id: SegmentId,
      filter: SegmentContactsFilter
    ) => Effect.Effect<
      SegmentContactPage,
      SegmentNotFound,
      CurrentOrganization
    >;
    /**
     * Evaluates an unsaved Segment definition live after validating its
     * referenced Campaigns, Lists, Tags, and custom fields, returning matching
     * Contacts plus total and emailable counts.
     */
    readonly preview: (
      definition: SegmentDefinition,
      filter: SegmentContactsFilter
    ) => Effect.Effect<
      SegmentContactPage,
      CampaignNotFound | InvalidSegmentDefinition | ListNotFound | TagNotFound,
      CurrentOrganization
    >;
  }
>()("@repo/core/Segments") {}

/** Lists every Segment in the Organization, most recently updated first. */
export const listSegments = Effect.gen(function* listOrganizationSegments() {
  const segments = yield* Segments;

  return yield* segments.all;
});

/** Returns one Segment in the Organization. */
export const getSegment = (id: SegmentId) =>
  Effect.gen(function* getOrganizationSegment() {
    const segments = yield* Segments;

    return yield* segments.get(id);
  });

/** Creates a Segment in the Organization. */
export const createSegment = (draft: typeof SegmentDraft.Type) =>
  Effect.gen(function* createOrganizationSegment() {
    const segments = yield* Segments;

    return yield* segments.create(draft);
  });

/** Updates a Segment's name and rule definition in the Organization. */
export const updateSegment = (id: SegmentId, draft: typeof SegmentDraft.Type) =>
  Effect.gen(function* updateOrganizationSegment() {
    const segments = yield* Segments;

    return yield* segments.update(id, draft);
  });

/**
 * Deletes a Segment in the Organization. Refuses with `SegmentInUse` when
 * referenced by any `scheduled`, `sending`, or `paused` Campaign.
 */
export const removeSegment = (id: SegmentId) =>
  Effect.gen(function* removeOrganizationSegment() {
    const segments = yield* Segments;

    return yield* segments.remove(id);
  });

/** Evaluates a saved Segment live and returns one page of matching Contacts. */
export const listSegmentContacts = (
  id: SegmentId,
  filter: SegmentContactsFilter
) =>
  Effect.gen(function* listMatchingSegmentContacts() {
    const segments = yield* Segments;

    return yield* segments.contacts(id, filter);
  });

/** Evaluates an unsaved Segment definition live and returns matching Contacts. */
export const previewSegment = (
  definition: SegmentDefinition,
  filter: SegmentContactsFilter
) =>
  Effect.gen(function* previewSegmentContacts() {
    const segments = yield* Segments;

    return yield* segments.preview(definition, filter);
  });
