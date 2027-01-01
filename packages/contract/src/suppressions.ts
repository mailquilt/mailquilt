import {
  ContactEmail,
  ContactSearch,
  MAX_SUPPRESSIONS_ADDED_AT_ONCE,
  SuppressionIdSchema,
  SuppressionPage,
  SuppressionReasonSchema,
  SuppressionsAdded,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  InsufficientScopeError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  RateLimitedError,
  SignInRequiredError,
  SuppressionNotFoundError,
  SuppressionNotRemovableError,
} from "./errors.ts";
import { organizationParams, singleCursorFilter } from "./params.ts";

const SuppressionQuery = Schema.Struct({
  after: Schema.optionalKey(SuppressionIdSchema),
  before: Schema.optionalKey(SuppressionIdSchema),
  reason: Schema.optionalKey(SuppressionReasonSchema),
  search: Schema.optionalKey(ContactSearch),
}).check(singleCursorFilter);

const SuppressionExportQuery = Schema.Struct({
  reason: Schema.optionalKey(SuppressionReasonSchema),
  search: Schema.optionalKey(ContactSearch),
});

/**
 * An Organization's Suppressions. `add` Suppresses addresses by hand, up to
 * 250 at a time, so a longer CSV file goes in several requests; an address
 * already Suppressed keeps its Suppression as it was. `remove` takes away
 * only one added by hand.
 */
export class SuppressionsApi extends HttpApiGroup.make("suppressions")
  .add(
    HttpApiEndpoint.get("list", "/organizations/:organizationId/suppressions", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        RateLimitedError,
      ],
      params: organizationParams,
      query: SuppressionQuery,
      success: SuppressionPage,
    })
  )
  .add(
    HttpApiEndpoint.get(
      "export",
      "/organizations/:organizationId/suppressions/export",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
        ],
        params: organizationParams,
        query: SuppressionExportQuery,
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
    HttpApiEndpoint.post("add", "/organizations/:organizationId/suppressions", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        BillingAccountReadOnlyError,
        RateLimitedError,
      ],
      params: organizationParams,
      payload: Schema.Struct({
        emails: Schema.NonEmptyArray(ContactEmail).check(
          Schema.isMaxLength(MAX_SUPPRESSIONS_ADDED_AT_ONCE)
        ),
      }),
      success: SuppressionsAdded,
    })
  )
  .add(
    HttpApiEndpoint.delete(
      "remove",
      "/organizations/:organizationId/suppressions/:suppressionId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          SuppressionNotFoundError,
          SuppressionNotRemovableError,
        ],
        params: { ...organizationParams, suppressionId: SuppressionIdSchema },
        success: HttpApiSchema.NoContent,
      }
    )
  ) {}
