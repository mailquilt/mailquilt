import {
  ContactField,
  ContactFieldIdSchema,
  ContactFieldName,
  ContactFieldTypeSchema,
  NewContactFieldKey,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  ContactFieldAlreadyExistsError,
  ContactFieldLimitReachedError,
  ContactFieldNotFoundError,
  InsufficientScopeError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  RateLimitedError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const contactFieldParams = {
  ...organizationParams,
  contactFieldId: ContactFieldIdSchema,
};

/**
 * An Organization's typed Contact custom field definitions. A field's `key`
 * and `type` are fixed once created; `update` renames its display `name`, and
 * `remove` deletes the definition and all stored values for it.
 */
export class ContactFieldsApi extends HttpApiGroup.make("contactFields")
  .add(
    HttpApiEndpoint.get(
      "list",
      "/organizations/:organizationId/contact-fields",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: Schema.Array(ContactField),
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "create",
      "/organizations/:organizationId/contact-fields",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ContactFieldAlreadyExistsError,
          ContactFieldLimitReachedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({
          key: NewContactFieldKey,
          name: ContactFieldName,
          type: ContactFieldTypeSchema,
        }),
        success: ContactField.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "get",
      "/organizations/:organizationId/contact-fields/:contactFieldId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          ContactFieldNotFoundError,
        ],
        params: contactFieldParams,
        success: ContactField,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "update",
      "/organizations/:organizationId/contact-fields/:contactFieldId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ContactFieldNotFoundError,
        ],
        params: contactFieldParams,
        payload: Schema.Struct({
          name: ContactFieldName,
        }),
        success: ContactField,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "remove",
      "/organizations/:organizationId/contact-fields/:contactFieldId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ContactFieldNotFoundError,
        ],
        params: contactFieldParams,
        success: HttpApiSchema.NoContent,
      }
    )
  ) {}
