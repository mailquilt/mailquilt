import { MailquiltApi } from "@repo/contract";
import {
  createContactField,
  getContactField,
  listContactFields,
  removeContactField,
  updateContactField,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";

/** An Organization's Contact custom field definitions, for its members or scoped API keys (ADR 0007). */
export const ContactFieldsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "contactFields",
  (handlers) =>
    handlers
      .handle("list", ({ params }) =>
        listContactFields.pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:read",
          })
        )
      )
      .handle("create", ({ params, payload }) =>
        createContactField(payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "contacts:write",
          })
        )
      )
      .handle("get", ({ params }) =>
        getContactField(params.contactFieldId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:read",
          })
        )
      )
      .handle("update", ({ params, payload }) =>
        updateContactField(params.contactFieldId, payload.name).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "contacts:write",
          })
        )
      )
      .handle("remove", ({ params }) =>
        removeContactField(params.contactFieldId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "contacts:write",
          })
        )
      )
);
