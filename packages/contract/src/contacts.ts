import {
  ConsentEvent,
  ConsentExternalRef,
  ConsentLegalBasisSchema,
  ConsentManagerId,
  Contact,
  ContactEmail,
  ContactFieldFilterOperatorSchema,
  ContactFieldFilterValue,
  ContactFieldKey,
  ContactFieldsInput,
  ContactGdprExport,
  ContactIdSchema,
  ContactPage,
  ContactSearch,
  ContactsTagged,
  ContactsUntagged,
  ContactTimelineCategorySchema,
  ContactTimelineCursor,
  ContactTimelineLimit,
  ContactTimelinePage,
  EmailFrequencySchema,
  ListIdSchema,
  MAX_CONTACTS_TAGGED_AT_ONCE,
  MAX_TAGS_PER_CONTACT,
  RecipientLocaleSchema,
  SegmentIdentifyPayload,
  SubscriptionStatusSchema,
  TagIdSchema,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  AddressBlockedError,
  BillingAccountReadOnlyError,
  ContactAlreadyExistsError,
  ContactFieldNotFoundError,
  ContactNotFoundError,
  ContactTagLimitReachedError,
  InsufficientScopeError,
  InvalidConsentExpiryError,
  InvalidContactFieldValueError,
  ListNotFoundError,
  OrganizationNotFoundError,
  OrganizationSuspendedError,
  OrganizationTwoFactorRequiredError,
  PlanVolumeLimitReachedError,
  RateLimitedError,
  RecentSignInRequiredError,
  SendFailedError,
  SignInRequiredError,
  SubscriptionNotFoundError,
  SubscriptionNotSubscribedError,
  TagNotFoundError,
} from "./errors.ts";
import { organizationParams, singleCursorFilter } from "./params.ts";

const MAX_LISTS_FOR_NEW_CONTACT = 100;

const contactParams = { ...organizationParams, contactId: ContactIdSchema };

const contactSubscriptionParams = { ...contactParams, listId: ListIdSchema };

const contactTagParams = { ...contactParams, tagId: TagIdSchema };

const TimelineLimitFromString = Schema.FiniteFromString.pipe(
  Schema.decodeTo(ContactTimelineLimit)
);

const ContactTimelineQuery = Schema.Struct({
  cursor: Schema.optionalKey(ContactTimelineCursor),
  kind: Schema.optionalKey(ContactTimelineCategorySchema),
  limit: Schema.optionalKey(TimelineLimitFromString),
});

const BulkContactTagsPayload = Schema.Struct({
  contactIds: Schema.NonEmptyArray(ContactIdSchema).check(
    Schema.isMaxLength(MAX_CONTACTS_TAGGED_AT_ONCE)
  ),
  tagIds: Schema.NonEmptyArray(TagIdSchema).check(
    Schema.isMaxLength(MAX_TAGS_PER_CONTACT)
  ),
});

const contactFilterFields = {
  fieldKey: Schema.optionalKey(ContactFieldKey),
  fieldOp: Schema.optionalKey(ContactFieldFilterOperatorSchema),
  fieldValue: Schema.optionalKey(ContactFieldFilterValue),
  search: Schema.optionalKey(ContactSearch),
  status: Schema.optionalKey(SubscriptionStatusSchema),
  tagId: Schema.optionalKey(TagIdSchema),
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
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        RateLimitedError,
        ListNotFoundError,
        TagNotFoundError,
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
          OrganizationTwoFactorRequiredError,
          ListNotFoundError,
          TagNotFoundError,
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
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        BillingAccountReadOnlyError,
        RateLimitedError,
        AddressBlockedError,
        ContactAlreadyExistsError,
        ListNotFoundError,
        InvalidConsentExpiryError,
        InvalidContactFieldValueError,
      ],
      params: organizationParams,
      payload: Schema.Struct({
        clickProfilingAllowed: Schema.optionalKey(
          Schema.NullOr(Schema.Boolean)
        ),
        consentExpiresAt: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtc)),
        consentManagerId: Schema.optionalKey(ConsentManagerId),
        email: ContactEmail,
        externalRef: Schema.optionalKey(ConsentExternalRef),
        fields: Schema.optionalKey(ContactFieldsInput),
        legalBasis: Schema.optionalKey(ConsentLegalBasisSchema),
        listIds: Schema.optionalKey(
          Schema.Array(ListIdSchema).check(
            Schema.isMaxLength(MAX_LISTS_FOR_NEW_CONTACT)
          )
        ),
        locale: Schema.optionalKey(Schema.NullOr(RecipientLocaleSchema)),
        openPixelAllowed: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
        testContact: Schema.optionalKey(Schema.Boolean),
      }).check(
        Schema.makeFilter(
          (payload) =>
            (payload.consentManagerId === undefined) ===
            (payload.externalRef === undefined),
          {
            message: "Provide both consentManagerId and externalRef together.",
          }
        )
      ),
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
          OrganizationTwoFactorRequiredError,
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
    HttpApiEndpoint.get(
      "consentEvents",
      "/organizations/:organizationId/contacts/:contactId/consent-events",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          ContactNotFoundError,
        ],
        params: contactParams,
        success: Schema.Array(ConsentEvent),
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "timeline",
      "/organizations/:organizationId/contacts/:contactId/timeline",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          ContactNotFoundError,
        ],
        params: contactParams,
        query: ContactTimelineQuery,
        success: ContactTimelinePage,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "identify",
      "/organizations/:organizationId/identify",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          AddressBlockedError,
          ContactNotFoundError,
          ListNotFoundError,
          InvalidConsentExpiryError,
        ],
        params: organizationParams,
        payload: SegmentIdentifyPayload,
        success: Contact,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "exportContact",
      "/organizations/:organizationId/contacts/:contactId/export",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          ContactNotFoundError,
        ],
        params: contactParams,
        success: HttpApiSchema.WithHeaders(ContactGdprExport, {
          "cache-control": Schema.String,
          "content-disposition": Schema.String,
        }),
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
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          AddressBlockedError,
          ContactNotFoundError,
          ContactAlreadyExistsError,
          InvalidContactFieldValueError,
        ],
        params: contactParams,
        payload: Schema.Struct({
          clickProfilingAllowed: Schema.optionalKey(
            Schema.NullOr(Schema.Boolean)
          ),
          email: Schema.optionalKey(ContactEmail),
          emailFrequency: Schema.optionalKey(EmailFrequencySchema),
          fields: Schema.optionalKey(ContactFieldsInput),
          locale: Schema.optionalKey(Schema.NullOr(RecipientLocaleSchema)),
          openPixelAllowed: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
          snoozedUntil: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtc)),
        }),
        success: Contact,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "updateSubscriptionConsent",
      "/organizations/:organizationId/contacts/:contactId/subscriptions/:listId/consent",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ContactNotFoundError,
          ListNotFoundError,
          SubscriptionNotFoundError,
          SubscriptionNotSubscribedError,
          InvalidConsentExpiryError,
        ],
        params: contactSubscriptionParams,
        payload: Schema.Struct({
          consentExpiresAt: Schema.optionalKey(
            Schema.NullOr(Schema.DateTimeUtc)
          ),
          legalBasis: ConsentLegalBasisSchema,
        }),
        success: Contact,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "sendReconfirmation",
      "/organizations/:organizationId/contacts/:contactId/lists/:listId/reconfirm",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          OrganizationSuspendedError,
          PlanVolumeLimitReachedError,
          RateLimitedError,
          SubscriptionNotFoundError,
          SubscriptionNotSubscribedError,
          SendFailedError,
        ],
        params: contactSubscriptionParams,
        success: HttpApiSchema.NoContent,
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
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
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
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ContactNotFoundError,
        ],
        params: contactParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "addTag",
      "/organizations/:organizationId/contacts/:contactId/tags/:tagId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ContactNotFoundError,
          TagNotFoundError,
          ContactTagLimitReachedError,
        ],
        params: contactTagParams,
        success: Contact,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "removeTag",
      "/organizations/:organizationId/contacts/:contactId/tags/:tagId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ContactNotFoundError,
          TagNotFoundError,
        ],
        params: contactTagParams,
        success: Contact,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "attachTags",
      "/organizations/:organizationId/contacts/tags/attach",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ContactNotFoundError,
          TagNotFoundError,
          ContactTagLimitReachedError,
        ],
        params: organizationParams,
        payload: BulkContactTagsPayload,
        success: ContactsTagged,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "detachTags",
      "/organizations/:organizationId/contacts/tags/detach",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ContactNotFoundError,
          TagNotFoundError,
        ],
        params: organizationParams,
        payload: BulkContactTagsPayload,
        success: ContactsUntagged,
      }
    )
  ) {}
