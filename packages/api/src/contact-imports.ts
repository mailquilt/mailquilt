import { MailquiltApi } from "@repo/contract";
import {
  discardContactImport,
  estimateContactImportVerification,
  getContactImport,
  listContactImports,
  listContactImportSkippedRows,
  startContactImport,
  uploadContactImport,
} from "@repo/core";
import { Stream } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
  requireListScopes,
} from "./auth/authorize.ts";

/** An Organization's Contact CSV imports, for its members or scoped API keys (ADR 0007). */
export const ContactImportsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "contactImports",
  (handlers) =>
    handlers
      .handle("list", ({ params, query }) =>
        listContactImports(query).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:read",
          })
        )
      )
      .handle("upload", ({ params, payload, query }) =>
        uploadContactImport(
          query.filename ?? null,
          Stream.orDie(payload),
          query.sourcePlatform ?? "csv"
        ).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "contacts:write",
          })
        )
      )
      .handle("get", ({ params }) =>
        getContactImport(params.importId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:read",
          })
        )
      )
      .handle("discard", ({ params }) =>
        discardContactImport(params.importId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "contacts:write",
          })
        )
      )
      .handle("verificationEstimate", ({ params, query }) =>
        estimateContactImportVerification(
          params.importId,
          query.emailColumn
        ).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:read",
          })
        )
      )
      .handle("start", ({ params, payload }) =>
        startContactImport(
          params.importId,
          payload.listIds ?? [],
          payload.mapping,
          payload.optOutUnsubscribed ?? false,
          payload.skipAddressVerification ?? false
        ).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            extraScopes: requireListScopes("write", payload),
            role: "member",
            scope: "contacts:write",
          })
        )
      )
      .handle("skippedRows", ({ params, query }) =>
        listContactImportSkippedRows(params.importId, query).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:read",
          })
        )
      )
);
