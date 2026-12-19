import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  createContact,
  exportContacts,
  getContact,
  listContacts,
  removeContact,
  unsubscribeContactFromList,
  updateContact,
} from "@repo/core";
import { Effect } from "effect";
import { HttpApiBuilder, HttpApiSchema } from "effect/http-api";

import { authorizeOrganization, requireListScopes } from "./auth/authorize.ts";
import { signedIn } from "./auth/signed-in.ts";

/** An Organization's Contacts, for its members or scoped API keys (ADR 0007). */
export const ContactsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "contacts",
  (handlers) =>
    handlers
      .handle("list", ({ params, query }) =>
        listContacts(query).pipe(
          authorizeOrganization(params.organizationId, {
            extraScopes: requireListScopes("read", query),
            role: "member",
            scope: "contacts:read",
          })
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
        ).pipe(
          authorizeOrganization(params.organizationId, {
            extraScopes: requireListScopes("write", payload),
            role: "member",
            scope: "contacts:write",
          })
        )
      )
      .handle("get", ({ params }) =>
        getContact(params.contactId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:read",
          })
        )
      )
      .handle("update", ({ params, payload }) =>
        updateContact(params.contactId, {
          email: payload.email,
          fields: payload.fields,
        }).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:write",
          })
        )
      )
      .handle("unsubscribe", ({ params }) =>
        unsubscribeContactFromList(params.contactId, params.listId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:write",
          })
        )
      )
      .handle("remove", ({ params }) =>
        removeContact(params.contactId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:write",
          })
        )
      )
);
