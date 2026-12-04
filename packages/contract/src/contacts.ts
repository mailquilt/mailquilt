import {
  Contact,
  ContactEmail,
  ContactFieldFilterOperatorSchema,
  ContactFieldFilterValue,
  ContactFieldKey,
  ContactFieldsInput,
  ContactIdSchema,
  ContactPage,
  ContactSearch,
  ListIdSchema,
  SubscriptionStatusSchema,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  ContactAlreadyExistsError,
  ContactFieldNotFoundError,
  ContactNotFoundError,
  InsufficientScopeError,
  InvalidContactFieldValueError,
  ListNotFoundError,
  OrganizationNotFoundError,
  RateLimitedError,
  RecentSignInRequiredError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const MAX_LISTS_FOR_NEW_CONTACT = 100;

const contactParams = { ...organizationParams, contactId: ContactIdSchema };

/**
 * Which Contacts to list. `after` and `before` are the `next` and `previous`
 * cursors of another page (ADR 0008). `listId` keeps the Contacts with a
 * Subscription to that List, and `status` only those whose Subscription to it
 * has that status, so it needs `listId`. `search` matches email addresses
 * case-insensitively. `fieldKey`, `fieldOp` (default `eq`) and `fieldValue`
 * filter by a custom field.
 */
export const ContactQuery = Schema.Struct({
  after: Schema.optionalKey(ContactIdSchema),
  before: Schema.optionalKey(ContactIdSchema),
  fieldKey: Schema.optionalKey(ContactFieldKey),
  fieldOp: Schema.optionalKey(ContactFieldFilterOperatorSchema),
  fieldValue: Schema.optionalKey(ContactFieldFilterValue),
  listId: Schema.optionalKey(ListIdSchema),
  search: Schema.optionalKey(ContactSearch),
  status: Schema.optionalKey(SubscriptionStatusSchema),
}).check(
  Schema.makeFilter(
    (query) => query.status === undefined || query.listId !== undefined,
    { message: "Choose a list to filter by status." }
  ),
  Schema.makeFilter(
    (query) => query.after === undefined || query.before === undefined,
    { message: "Ask for the page after one cursor or before it, not both." }
  ),
  Schema.makeFilter(
    (query) =>
      (query.fieldValue === undefined && query.fieldOp === undefined) ||
      query.fieldKey !== undefined,
    { message: "Choose a custom field key to filter by field." }
  ),
  Schema.makeFilter(
    (query) =>
      query.fieldKey === undefined ||
      query.fieldOp === "exists" ||
      query.fieldValue !== undefined,
    { message: "Provide a value to filter this custom field." }
  ),
  Schema.makeFilter(
    (query) => query.fieldOp !== "exists" || query.fieldValue === undefined,
    { message: "The exists filter does not take a value." }
  )
);

/**
 * Which Contacts to export as CSV. Supports the same List, Subscription
 * status, email search, and custom field filters as listing Contacts.
 */
export const ContactExportQuery = Schema.Struct({
  fieldKey: Schema.optionalKey(ContactFieldKey),
  fieldOp: Schema.optionalKey(ContactFieldFilterOperatorSchema),
  fieldValue: Schema.optionalKey(ContactFieldFilterValue),
  list: Schema.optionalKey(ListIdSchema),
  search: Schema.optionalKey(ContactSearch),
  status: Schema.optionalKey(SubscriptionStatusSchema),
}).check(
  Schema.makeFilter(
    (query) => query.status === undefined || query.list !== undefined,
    { message: "Choose a list to filter by status." }
  ),
  Schema.makeFilter(
    (query) =>
      (query.fieldValue === undefined && query.fieldOp === undefined) ||
      query.fieldKey !== undefined,
    { message: "Choose a custom field key to filter by field." }
  ),
  Schema.makeFilter(
    (query) =>
      query.fieldKey === undefined ||
      query.fieldOp === "exists" ||
      query.fieldValue !== undefined,
    { message: "Provide a value to filter this custom field." }
  ),
  Schema.makeFilter(
    (query) => query.fieldOp !== "exists" || query.fieldValue === undefined,
    { message: "The exists filter does not take a value." }
  )
);

/** An Organization's Contacts. */
export class ContactsApi extends HttpApiGroup.make("contacts")
  .add(
    HttpApiEndpoint.get("list", "/organizations/:organizationId/contacts", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        InsufficientScopeError,
        RateLimitedError,
        ListNotFoundError,
        ContactFieldNotFoundError,
        InvalidContactFieldValueError,
      ],
      params: organizationParams,
      query: ContactQuery,
      success: ContactPage,
    })
  )
  .add(
    HttpApiEndpoint.get(
      "export",
      "/organizations/:organizationId/contacts/export",
      {
        error: [
          SignInRequiredError,
          RecentSignInRequiredError,
          OrganizationNotFoundError,
          ListNotFoundError,
          ContactFieldNotFoundError,
          InvalidContactFieldValueError,
          RateLimitedError,
        ],
        params: organizationParams,
        query: ContactExportQuery,
        success: HttpApiSchema.WithHeaders(
          HttpApiSchema.StreamUint8Array({
            contentType: "text/csv; charset=utf-8",
          }),
          {
            "cache-control": Schema.String,
            "content-disposition": Schema.String,
          }
        ),
      }
    )
  )
  .add(
    HttpApiEndpoint.post("create", "/organizations/:organizationId/contacts", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        InsufficientScopeError,
        RateLimitedError,
        ContactAlreadyExistsError,
        ListNotFoundError,
        InvalidContactFieldValueError,
      ],
      params: organizationParams,
      payload: Schema.Struct({
        email: ContactEmail,
        fields: Schema.optionalKey(ContactFieldsInput),
        listIds: Schema.optionalKey(
          Schema.Array(ListIdSchema).check(
            Schema.isMaxLength(MAX_LISTS_FOR_NEW_CONTACT)
          )
        ),
      }),
      success: Contact.pipe(HttpApiSchema.status(201)),
    })
  )
  .add(
    HttpApiEndpoint.get(
      "get",
      "/organizations/:organizationId/contacts/:contactId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientScopeError,
          RateLimitedError,
          ContactNotFoundError,
        ],
        params: contactParams,
        success: Contact,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "update",
      "/organizations/:organizationId/contacts/:contactId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientScopeError,
          RateLimitedError,
          ContactNotFoundError,
          InvalidContactFieldValueError,
        ],
        params: contactParams,
        payload: Schema.Struct({
          fields: ContactFieldsInput,
        }),
        success: Contact,
      }
    )
  ) {}
