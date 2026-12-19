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
import { organizationParams, singleCursorFilter } from "./params.ts";

const MAX_LISTS_FOR_NEW_CONTACT = 100;

const contactParams = { ...organizationParams, contactId: ContactIdSchema };

const contactSubscriptionParams = { ...contactParams, listId: ListIdSchema };

const contactFilterFields = {
  fieldKey: Schema.optionalKey(ContactFieldKey),
  fieldOp: Schema.optionalKey(ContactFieldFilterOperatorSchema),
  fieldValue: Schema.optionalKey(ContactFieldFilterValue),
  search: Schema.optionalKey(ContactSearch),
  status: Schema.optionalKey(SubscriptionStatusSchema),
};

interface CustomFieldFilterQuery {
  readonly fieldKey?: string | undefined;
  readonly fieldOp?: string | undefined;
  readonly fieldValue?: string | undefined;
}

const requireFieldKeyFilter = Schema.makeFilter(
  (query: CustomFieldFilterQuery) =>
    (query.fieldValue === undefined && query.fieldOp === undefined) ||
    query.fieldKey !== undefined,
  { message: "Choose a custom field key to filter by field." }
);

const requireFieldValueFilter = Schema.makeFilter(
  (query: CustomFieldFilterQuery) =>
    query.fieldKey === undefined ||
    query.fieldOp === "exists" ||
    query.fieldValue !== undefined,
  { message: "Provide a value to filter this custom field." }
);

const forbidExistsValueFilter = Schema.makeFilter(
  (query: CustomFieldFilterQuery) =>
    query.fieldOp !== "exists" || query.fieldValue === undefined,
  { message: "The exists filter does not take a value." }
);

const ContactQuery = Schema.Struct({
  after: Schema.optionalKey(ContactIdSchema),
  before: Schema.optionalKey(ContactIdSchema),
  ...contactFilterFields,
  listId: Schema.optionalKey(ListIdSchema),
}).check(
  Schema.makeFilter(
    (query) => query.status === undefined || query.listId !== undefined,
    { message: "Choose a list to filter by status." }
  ),
  singleCursorFilter,
  requireFieldKeyFilter,
  requireFieldValueFilter,
  forbidExistsValueFilter
);

/**
 * Which Contacts to export as CSV. Supports the same List, Subscription
 * status, email search, and custom field filters as listing Contacts.
 * Accepts `listId` as the canonical parameter and `list` as a
 * backwards-compatible alias.
 */
export const ContactExportQuery = Schema.Struct({
  ...contactFilterFields,
  list: Schema.optionalKey(ListIdSchema),
  listId: Schema.optionalKey(ListIdSchema),
}).check(
  Schema.makeFilter(
    (query) =>
      query.status === undefined ||
      query.listId !== undefined ||
      query.list !== undefined,
    { message: "Choose a list to filter by status." }
  ),
  Schema.makeFilter(
    (query) =>
      query.listId === undefined ||
      query.list === undefined ||
      query.listId === query.list,
    { message: "Use either listId or list, or give them the same value." }
  ),
  requireFieldKeyFilter,
  requireFieldValueFilter,
  forbidExistsValueFilter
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
          ContactAlreadyExistsError,
          InvalidContactFieldValueError,
        ],
        params: contactParams,
        payload: Schema.Struct({
          email: Schema.optionalKey(ContactEmail),
          fields: Schema.optionalKey(ContactFieldsInput),
        }),
        success: Contact,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "unsubscribe",
      "/organizations/:organizationId/contacts/:contactId/subscriptions/:listId/unsubscribe",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientScopeError,
          RateLimitedError,
          ContactNotFoundError,
          ListNotFoundError,
        ],
        params: contactSubscriptionParams,
        success: Contact,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "remove",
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
        success: HttpApiSchema.NoContent,
      }
    )
  ) {}
