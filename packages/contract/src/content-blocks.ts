import {
  ContentBlock,
  ContentBlockCategorySchema,
  ContentBlockIdSchema,
  ContentBlockInput,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  ContentBlockLimitReachedError,
  ContentBlockNotFoundError,
  InsufficientScopeError,
  OrganizationNotFoundError,
  RateLimitedError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const blockParams = { ...organizationParams, blockId: ContentBlockIdSchema };

const ContentBlockQuery = Schema.Struct({
  category: Schema.optionalKey(ContentBlockCategorySchema),
});

/**
 * Organization-scoped Saved Reusable Content Blocks (`blk_…`) insertable into
 * Templates and Campaigns in one click. Bounded to 100 blocks per Organization
 * and 64 KiB per block.
 */
export class ContentBlocksApi extends HttpApiGroup.make("contentBlocks")
  .add(
    HttpApiEndpoint.get("list", "/organizations/:organizationId/blocks", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        InsufficientScopeError,
        RateLimitedError,
      ],
      params: organizationParams,
      query: ContentBlockQuery,
      success: Schema.Array(ContentBlock),
    })
  )
  .add(
    HttpApiEndpoint.post("create", "/organizations/:organizationId/blocks", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        InsufficientScopeError,
        BillingAccountReadOnlyError,
        ContentBlockLimitReachedError,
        RateLimitedError,
      ],
      params: organizationParams,
      payload: ContentBlockInput,
      success: ContentBlock.pipe(HttpApiSchema.status(201)),
    })
  )
  .add(
    HttpApiEndpoint.get(
      "get",
      "/organizations/:organizationId/blocks/:blockId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientScopeError,
          RateLimitedError,
          ContentBlockNotFoundError,
        ],
        params: blockParams,
        success: ContentBlock,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "update",
      "/organizations/:organizationId/blocks/:blockId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ContentBlockNotFoundError,
        ],
        params: blockParams,
        payload: ContentBlockInput,
        success: ContentBlock,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "remove",
      "/organizations/:organizationId/blocks/:blockId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ContentBlockNotFoundError,
        ],
        params: blockParams,
        success: HttpApiSchema.NoContent,
      }
    )
  ) {}
