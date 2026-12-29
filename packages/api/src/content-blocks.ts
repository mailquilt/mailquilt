import { MailquiltApi } from "@repo/contract";
import {
  createContentBlock,
  deleteContentBlock,
  getContentBlock,
  getContentBlockUsage,
  listContentBlocks,
  syncVisualContentBlock,
  updateContentBlock,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";

const BLOCK_READ_SCOPE = {
  anyOf: ["templates:read", "campaigns:read"],
} as const;

const BLOCK_WRITE_SCOPE = {
  anyOf: ["templates:write", "campaigns:write"],
} as const;

/**
 * Organization-scoped Saved Reusable Content Blocks (`blk_…`, ADR 0007,
 * ADR 0042) for members or scoped API keys.
 */
export const ContentBlocksHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "contentBlocks",
  (handlers) =>
    handlers
      .handle("list", ({ params, query }) =>
        listContentBlocks(query).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: BLOCK_READ_SCOPE,
          })
        )
      )
      .handle("create", ({ params, payload }) =>
        createContentBlock(payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: BLOCK_WRITE_SCOPE,
          })
        )
      )
      .handle("get", ({ params }) =>
        getContentBlock(params.blockId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: BLOCK_READ_SCOPE,
          })
        )
      )
      .handle("update", ({ params, payload }) =>
        updateContentBlock(params.blockId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: BLOCK_WRITE_SCOPE,
          })
        )
      )
      .handle("usage", ({ params }) =>
        getContentBlockUsage(params.blockId).pipe(
          authorizeOrganization(params.organizationId, {
            extraScopes: ["campaigns:read"],
            role: "member",
            scope: "templates:read",
          })
        )
      )
      .handle("sync", ({ params, payload }) =>
        syncVisualContentBlock(params.blockId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            extraScopes: ["campaigns:write"],
            role: "member",
            scope: "templates:write",
          })
        )
      )
      .handle("remove", ({ params }) =>
        deleteContentBlock(params.blockId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: BLOCK_WRITE_SCOPE,
          })
        )
      )
);
