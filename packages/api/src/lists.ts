import { MailquiltApi } from "@repo/contract";
import {
  addToList,
  createList,
  deleteList,
  getList,
  getSignupForm,
  listLists,
  resendListConfirmation,
  updateList,
  updateSignupForm,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";

/** An Organization's Lists, for its members or scoped API keys (ADR 0007). */
export const ListsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "lists",
  (handlers) =>
    handlers
      .handle("list", ({ params }) =>
        listLists.pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "lists:read",
          })
        )
      )
      .handle("create", ({ params, payload }) =>
        createList(payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "lists:write",
          })
        )
      )
      .handle("get", ({ params }) =>
        getList(params.listId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "lists:read",
          })
        )
      )
      .handle("update", ({ params, payload }) =>
        updateList(params.listId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "lists:write",
          })
        )
      )
      .handle("remove", ({ params }) =>
        deleteList(params.listId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "lists:write",
          })
        )
      )
      .handle("addContacts", ({ params, payload }) =>
        addToList(params.listId, payload.contactIds, {
          consentExpiresAt: payload.consentExpiresAt,
          legalBasis: payload.legalBasis,
        }).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "lists:write",
          })
        )
      )
      .handle("resendConfirmation", ({ params }) =>
        resendListConfirmation(params.listId, params.contactId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "lists:write",
          })
        )
      )
      .handle("getSignupForm", ({ params }) =>
        getSignupForm(params.listId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "lists:read",
          })
        )
      )
      .handle("updateSignupForm", ({ params, payload }) =>
        updateSignupForm(params.listId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "lists:write",
          })
        )
      )
);
