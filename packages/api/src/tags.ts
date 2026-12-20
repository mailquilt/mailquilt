import { MailquiltApi } from "@repo/contract";
import { createTag, getTag, listTags, removeTag, updateTag } from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";

/** An Organization's Tags, for its members or scoped API keys (ADR 0007). */
export const TagsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "tags",
  (handlers) =>
    handlers
      .handle("list", ({ params }) =>
        listTags.pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "tags:read",
          })
        )
      )
      .handle("create", ({ params, payload }) =>
        createTag(payload.name).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "tags:write",
          })
        )
      )
      .handle("get", ({ params }) =>
        getTag(params.tagId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "tags:read",
          })
        )
      )
      .handle("update", ({ params, payload }) =>
        updateTag(params.tagId, payload.name).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "tags:write",
          })
        )
      )
      .handle("remove", ({ params }) =>
        removeTag(params.tagId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "tags:write",
          })
        )
      )
);
