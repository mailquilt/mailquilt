import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  getContactImport,
  listContactImports,
  listContactImportSkippedRows,
  startContactImport,
  uploadContactImport,
} from "@repo/core";
import { Stream } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { signedIn } from "./auth/signed-in.ts";

/** An Organization's Contact CSV imports, for its members (ADR 0007). */
export const ContactImportsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "contactImports",
  (handlers) =>
    handlers
      .handle("list", ({ params, query }) =>
        listContactImports(query).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("upload", ({ params, payload, query }) =>
        uploadContactImport(query.filename ?? null, Stream.orDie(payload)).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("get", ({ params }) =>
        getContactImport(params.importId).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("start", ({ params, payload }) =>
        startContactImport(
          params.importId,
          payload.listIds ?? [],
          payload.mapping
        ).pipe(asMemberOf(params.organizationId, "member"), signedIn)
      )
      .handle("skippedRows", ({ params, query }) =>
        listContactImportSkippedRows(params.importId, query).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
);
