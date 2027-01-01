import {
  ContactEmail,
  ContactEvent,
  ContactEventPage,
  ContactIdSchema,
  EventIdempotencyKey,
  EventIdSchema,
  EventName,
  EventNameSummary,
  EventProperties,
  SegmentTrackPayload,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  ContactNotFoundError,
  InsufficientScopeError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  RateLimitedError,
  SignInRequiredError,
} from "./errors.ts";
import { cursorPageQuery, organizationParams } from "./params.ts";

const contactEventParams = {
  ...organizationParams,
  contactId: ContactIdSchema,
};

const RecordEventPayload = Schema.Struct({
  contactId: Schema.optionalKey(ContactIdSchema),
  email: Schema.optionalKey(ContactEmail),
  idempotencyKey: Schema.optionalKey(EventIdempotencyKey),
  name: EventName,
  properties: Schema.optionalKey(EventProperties),
})
  .check(
    Schema.makeFilter(
      (input) =>
        (input.contactId !== undefined) !== (input.email !== undefined),
      { message: "Provide either contactId or email, not both." }
    )
  )
  .annotate({ identifier: "RecordEventPayload" });

/** An Organization's Contact Events (`evt_…`). */
export class EventsApi extends HttpApiGroup.make("events")
  .add(
    HttpApiEndpoint.post("create", "/organizations/:organizationId/events", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        BillingAccountReadOnlyError,
        RateLimitedError,
        ContactNotFoundError,
      ],
      params: organizationParams,
      payload: RecordEventPayload,
      success: ContactEvent.pipe(HttpApiSchema.status(201)),
    })
  )
  .add(
    HttpApiEndpoint.post("track", "/organizations/:organizationId/track", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        BillingAccountReadOnlyError,
        RateLimitedError,
        ContactNotFoundError,
      ],
      params: organizationParams,
      payload: SegmentTrackPayload,
      success: ContactEvent.pipe(HttpApiSchema.status(201)),
    })
  )
  .add(
    HttpApiEndpoint.get(
      "listNames",
      "/organizations/:organizationId/events/names",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: Schema.Array(EventNameSummary),
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "listForContact",
      "/organizations/:organizationId/contacts/:contactId/events",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          ContactNotFoundError,
        ],
        params: contactEventParams,
        query: cursorPageQuery(EventIdSchema),
        success: ContactEventPage,
      }
    )
  ) {}
