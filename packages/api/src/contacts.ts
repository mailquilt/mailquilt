import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  createContact,
  exportContacts,
  getContact,
  listContacts,
  updateContact,
} from "@repo/core";
import { Effect } from "effect";
import { HttpApiBuilder, HttpApiSchema } from "effect/http-api";

import { signedIn } from "./auth/signed-in.ts";

/** An Organization's Contacts, for its members (ADR 0007). */
export const ContactsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "contacts",
  (handlers) =>
    handlers
      .handle("list", ({ params, query }) =>
        listContacts(query).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("export", ({ params, query }) =>
        exportContacts(query).pipe(
          Effect.map((body) =>
            HttpApiSchema.withHeaders({
              body,
              headers: {
                "cache-control": "no-store",
                "content-disposition": 'attachment; filename="contacts.csv"',
              },
            })
          ),
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("create", ({ params, payload }) =>
        createContact(
          payload.email,
          payload.listIds ?? [],
          payload.fields ?? {}
        ).pipe(asMemberOf(params.organizationId, "member"), signedIn)
      )
      .handle("get", ({ params }) =>
        getContact(params.contactId).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("update", ({ params, payload }) =>
        updateContact(params.contactId, payload.fields).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
);
