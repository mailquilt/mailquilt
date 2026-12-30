import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  cloneSegmentToOrganization,
  createSegment,
  getSegment,
  listSegmentContacts,
  listSegments,
  previewSegment,
  removeSegment,
  updateSegment,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";
import { signedIn } from "./auth/signed-in.ts";

/** An Organization's saved Segments, for its members or scoped API keys (ADR 0007). */
export const SegmentsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "segments",
  (handlers) =>
    handlers
      .handle("list", ({ params }) =>
        listSegments.pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "segments:read",
          })
        )
      )
      .handle("create", ({ params, payload }) =>
        createSegment(payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "segments:write",
          })
        )
      )
      .handle("preview", ({ params, payload, query }) =>
        previewSegment(payload.definition, query).pipe(
          authorizeOrganization(params.organizationId, {
            extraScopes: ["contacts:read"],
            role: "member",
            scope: "segments:read",
          })
        )
      )
      .handle("get", ({ params }) =>
        getSegment(params.segmentId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "segments:read",
          })
        )
      )
      .handle("update", ({ params, payload }) =>
        updateSegment(params.segmentId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "segments:write",
          })
        )
      )
      .handle("remove", ({ params }) =>
        removeSegment(params.segmentId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "segments:write",
          })
        )
      )
      .handle("contacts", ({ params, query }) =>
        listSegmentContacts(params.segmentId, query).pipe(
          authorizeOrganization(params.organizationId, {
            extraScopes: ["contacts:read"],
            role: "member",
            scope: "segments:read",
          })
        )
      )
      .handle("clone", ({ params, payload }) =>
        cloneSegmentToOrganization(
          params.segmentId,
          payload.targetOrganizationId
        ).pipe(asMemberOf(params.organizationId, "admin"), signedIn)
      )
);
