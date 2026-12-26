import type {
  ContentBlock,
  ContentBlockCategory,
  ContentBlockId,
  ContentBlockInputValue,
  ContentBlockLimitReached,
  ContentBlockNotFound,
} from "@repo/domain";
import { Context, Effect } from "effect";

import type { CurrentOrganization } from "../organizations/current-organization.ts";

/** Optional filter when listing an Organization's Saved Content Blocks. */
export interface ContentBlockFilter {
  readonly category?: ContentBlockCategory | undefined;
}

/** Port: Organization-scoped Saved Reusable Content Blocks (`blk_…`). */
export class ContentBlocks extends Context.Service<
  ContentBlocks,
  {
    readonly create: (
      input: ContentBlockInputValue
    ) => Effect.Effect<
      ContentBlock,
      ContentBlockLimitReached,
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
    readonly update: (
      id: ContentBlockId,
      input: ContentBlockInputValue
    ) => Effect.Effect<ContentBlock, ContentBlockNotFound, CurrentOrganization>;
  }
>()("@repo/core/ContentBlocks") {}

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

    return yield* blocks.create(input);
  });

/** Updates an existing Saved Content Block in the current Organization. */
export const updateContentBlock = (
  id: ContentBlockId,
  input: ContentBlockInputValue
) =>
  Effect.gen(function* updateOrgContentBlock() {
    const blocks = yield* ContentBlocks;

    return yield* blocks.update(id, input);
  });

/** Deletes a Saved Content Block from the current Organization. */
export const deleteContentBlock = (id: ContentBlockId) =>
  Effect.gen(function* deleteOrgContentBlock() {
    const blocks = yield* ContentBlocks;

    return yield* blocks.remove(id);
  });
