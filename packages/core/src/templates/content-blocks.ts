import type { Row } from "@mailquilt/core";
import type {
  ContentBlock,
  ContentBlockCategory,
  ContentBlockFormat,
  ContentBlockId,
  ContentBlockInputValue,
  ContentBlockKind,
  ContentBlockLimitReached,
  ContentBlockNotFound,
  ContentBlockRowValue,
  InvalidTemplateContent,
  SyncContentBlockInputValue,
  SyncContentBlockResult,
  SyncedBlockUsage,
} from "@repo/domain";
import {
  LockedRegionModificationNotAllowed,
  validateLockedRegions,
} from "@repo/domain";
import { Context, Effect } from "effect";

import { canBypassContentLocks } from "../organizations/current-membership.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";
import { notifySyncedDraftsEdited } from "../proofing/proofing.ts";
import { stampSyncedVisualRow, validateVisualRow } from "./synced-row.ts";

/** Optional filter when listing an Organization's Saved Content Blocks. */
export interface ContentBlockFilter {
  readonly category?: ContentBlockCategory | undefined;
}

/** Validated, normalized Content Block input passed to the persistence port. */
export interface NormalizedContentBlockInput {
  readonly canBypassLocks?: boolean | undefined;
  readonly category: ContentBlockCategory;
  readonly content: string;
  readonly format: ContentBlockFormat;
  readonly kind: ContentBlockKind;
  readonly name: string;
  readonly row: Row | null;
  readonly rowDocumentVersion: number | null;
}

/** Validated synced visual row update passed to the persistence port. */
export interface NormalizedSyncVisualRowInput {
  readonly canBypassLocks?: boolean | undefined;
  readonly name?: string | undefined;
  readonly row: Row;
  readonly rowDocumentVersion: number;
}

/** Port: Organization-scoped Saved Reusable Content Blocks (`blk_…`). */
export class ContentBlocks extends Context.Service<
  ContentBlocks,
  {
    readonly create: (
      input: NormalizedContentBlockInput
    ) => Effect.Effect<
      ContentBlock,
      ContentBlockLimitReached | InvalidTemplateContent,
      CurrentOrganization
    >;
    readonly get: (
      id: ContentBlockId
    ) => Effect.Effect<ContentBlock, ContentBlockNotFound, CurrentOrganization>;
    readonly list: (
      filter?: ContentBlockFilter
    ) => Effect.Effect<readonly ContentBlock[], never, CurrentOrganization>;
    readonly remove: (
      id: ContentBlockId
    ) => Effect.Effect<void, ContentBlockNotFound, CurrentOrganization>;
    readonly syncVisualRow: (
      id: ContentBlockId,
      input: NormalizedSyncVisualRowInput
    ) => Effect.Effect<
      SyncContentBlockResult,
      | ContentBlockNotFound
      | InvalidTemplateContent
      | LockedRegionModificationNotAllowed,
      CurrentOrganization
    >;
    readonly update: (
      id: ContentBlockId,
      input: NormalizedContentBlockInput
    ) => Effect.Effect<
      ContentBlock,
      | ContentBlockNotFound
      | InvalidTemplateContent
      | LockedRegionModificationNotAllowed,
      CurrentOrganization
    >;
    readonly usage: (
      id: ContentBlockId
    ) => Effect.Effect<
      SyncedBlockUsage,
      ContentBlockNotFound | InvalidTemplateContent,
      CurrentOrganization
    >;
  }
>()("@repo/core/ContentBlocks") {}

const normalizeContentBlockInput = (input: ContentBlockInputValue) =>
  Effect.gen(function* normalizeBlock() {
    const kind: ContentBlockKind = input.kind ?? "snippet";

    if (kind === "visual_row") {
      const validated = yield* validateVisualRow(
        input.row,
        input.rowDocumentVersion ?? 7
      );

      return {
        category: input.category,
        content: input.content,
        format: "visual" as const,
        kind: "visual_row" as const,
        name: input.name,
        row: validated.row,
        rowDocumentVersion: validated.rowDocumentVersion,
      } satisfies NormalizedContentBlockInput;
    }

    return {
      category: input.category,
      content: input.content,
      format: input.format,
      kind: "snippet" as const,
      name: input.name,
      row: null,
      rowDocumentVersion: null,
    } satisfies NormalizedContentBlockInput;
  });

/** Lists an Organization's Saved Reusable Content Blocks (up to 100), newest first. */
export const listContentBlocks = (filter?: ContentBlockFilter) =>
  Effect.gen(function* listOrgContentBlocks() {
    const blocks = yield* ContentBlocks;

    return yield* blocks.list(filter);
  });

/** Returns one Saved Content Block in the current Organization. */
export const getContentBlock = (id: ContentBlockId) =>
  Effect.gen(function* getOrgContentBlock() {
    const blocks = yield* ContentBlocks;

    return yield* blocks.get(id);
  });

/** Creates a Saved Content Block in the current Organization (up to 100 per Organization). */
export const createContentBlock = (input: ContentBlockInputValue) =>
  Effect.gen(function* createOrgContentBlock() {
    const blocks = yield* ContentBlocks;
    const normalized = yield* normalizeContentBlockInput(input);

    return yield* blocks.create(normalized);
  });

/** Updates an existing Saved Content Block in the current Organization. */
export const updateContentBlock = (
  id: ContentBlockId,
  input: ContentBlockInputValue
) =>
  Effect.gen(function* updateOrgContentBlock() {
    const blocks = yield* ContentBlocks;
    const canBypassLocks = yield* canBypassContentLocks;
    const normalized = yield* normalizeContentBlockInput(input);

    if (!canBypassLocks) {
      const existing = yield* blocks.get(id);

      let incomingRow: ContentBlockRowValue | null = null;

      if (normalized.kind === "visual_row" && normalized.row !== null) {
        const stamped = yield* stampSyncedVisualRow(
          normalized.row,
          id,
          normalized.name
        );

        incomingRow = stamped.row;
      }

      const storedDoc =
        existing.kind === "visual_row" && existing.row !== null
          ? { rows: [existing.row] }
          : { rows: [] };

      const incomingDoc =
        normalized.kind === "visual_row" && incomingRow !== null
          ? { rows: [incomingRow] }
          : null;

      const lockCheck = validateLockedRegions(storedDoc, incomingDoc);

      if (!lockCheck.ok) {
        return yield* new LockedRegionModificationNotAllowed({
          detail: lockCheck.detail,
          lockedRows: [...lockCheck.lockedRows],
        });
      }
    }

    return yield* blocks.update(id, {
      ...normalized,
      canBypassLocks,
    });
  });

/** Deletes a Saved Content Block from the current Organization. */
export const deleteContentBlock = (id: ContentBlockId) =>
  Effect.gen(function* deleteOrgContentBlock() {
    const blocks = yield* ContentBlocks;

    return yield* blocks.remove(id);
  });

/**
 * Previews all draft Campaigns and draft Templates in the current Organization
 * that reference a synced visual block (`kind: "visual_row"`).
 */
export const getContentBlockUsage = (id: ContentBlockId) =>
  Effect.gen(function* getOrgContentBlockUsage() {
    const blocks = yield* ContentBlocks;

    return yield* blocks.usage(id);
  });

/**
 * Validates an updated visual Row, increments the synced block's version, and
 * propagates it across all matching draft Campaigns and draft Templates in the
 * current Organization inside a single transaction.
 */
export const syncVisualContentBlock = (
  id: ContentBlockId,
  input: SyncContentBlockInputValue
) =>
  Effect.gen(function* syncOrgVisualContentBlock() {
    const blocks = yield* ContentBlocks;
    const canBypassLocks = yield* canBypassContentLocks;

    const validated = yield* validateVisualRow(
      input.row,
      input.rowDocumentVersion
    );

    const result = yield* blocks.syncVisualRow(id, {
      canBypassLocks,
      name: input.name,
      row: validated.row,
      rowDocumentVersion: validated.rowDocumentVersion,
    });

    yield* notifySyncedDraftsEdited({
      campaignIds: result.updatedCampaigns.map((entry) => entry.id),
      templateIds: result.updatedTemplates.map((entry) => entry.id),
    });

    return result;
  });
