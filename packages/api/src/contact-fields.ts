import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  createContactField,
  getContactField,
  listContactFields,
  removeContactField,
  updateContactField,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import { signedIn } from "./auth/signed-in.ts";

/** An Organization's Contact custom field definitions, for its members (ADR 0007). */
export const ContactFieldsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "contactFields",
  (handlers) =>
    handlers
      .handle("list", ({ params }) =>
        listContactFields.pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("create", ({ params, payload }) =>
        createContactField(payload).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("get", ({ params }) =>
        getContactField(params.contactFieldId).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("update", ({ params, payload }) =>
        updateContactField(params.contactFieldId, payload.name).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("remove", ({ params }) =>
        removeContactField(params.contactFieldId).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
);
