import {
  AddedToList,
  ConfirmationEmailInput,
  ConsentLegalBasisSchema,
  ContactIdSchema,
  List,
  ListIdSchema,
  ListName,
  MAX_CONTACTS_ADDED_AT_ONCE,
  PublicTopicDescription,
  SignupForm,
  SignupFormInput,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  ContactNotFoundError,
  InsufficientScopeError,
  InvalidConsentExpiryError,
  ListInUseError,
  ListNotFoundError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  OrganizationSuspendedError,
  ProviderConnectionNotFoundError,
  RateLimitedError,
  SignInRequiredError,
  SignupFormCaptchaRequiredError,
  SignupFormCaptchaUnavailableError,
  SignupFormInvalidAdditionalListError,
  SignupFormInvalidFieldError,
  SignupFormSlugRequiredError,
  SignupFormSlugTakenError,
  SubscriptionNotPendingError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const listParams = { ...organizationParams, listId: ListIdSchema };

/**
 * An Organization's Lists. `addContacts` subscribes Contacts to a List — as
 * `pending` when the List requires double opt-in, otherwise `subscribed`. A
 * Contact already on the List keeps its Subscription as it is, so it never
 * subscribes again someone who unsubscribed, and never skips a pending
 * confirmation. If any Contact doesn't exist, nobody is added.
 */
export class ListsApi extends HttpApiGroup.make("lists")
  .add(
    HttpApiEndpoint.get("list", "/organizations/:organizationId/lists", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        RateLimitedError,
      ],
      params: organizationParams,
      success: Schema.Array(List),
    })
  )
  .add(
    HttpApiEndpoint.post("create", "/organizations/:organizationId/lists", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        BillingAccountReadOnlyError,
        RateLimitedError,
        ProviderConnectionNotFoundError,
      ],
      params: organizationParams,
      payload: Schema.Struct({
        confirmationEmail: Schema.optionalKey(ConfirmationEmailInput),
        doubleOptIn: Schema.optionalKey(Schema.Boolean),
        name: ListName,
        publicTopicDescription: Schema.optionalKey(
          Schema.NullOr(PublicTopicDescription)
        ),
        publicTopicEnabled: Schema.optionalKey(Schema.Boolean),
      }),
      success: List.pipe(HttpApiSchema.status(201)),
    })
  )
  .add(
    HttpApiEndpoint.get("get", "/organizations/:organizationId/lists/:listId", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        RateLimitedError,
        ListNotFoundError,
      ],
      params: listParams,
      success: List,
    })
  )
  .add(
    HttpApiEndpoint.put(
      "update",
      "/organizations/:organizationId/lists/:listId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ListNotFoundError,
          ProviderConnectionNotFoundError,
        ],
        params: listParams,
        payload: Schema.Struct({
          confirmationEmail: Schema.optionalKey(ConfirmationEmailInput),
          doubleOptIn: Schema.optionalKey(Schema.Boolean),
          name: Schema.optionalKey(ListName),
          publicTopicDescription: Schema.optionalKey(
            Schema.NullOr(PublicTopicDescription)
          ),
          publicTopicEnabled: Schema.optionalKey(Schema.Boolean),
        }).check(
          Schema.makeFilter(
            (input) =>
              input.name !== undefined ||
              input.doubleOptIn !== undefined ||
              (input.confirmationEmail !== undefined &&
                (input.confirmationEmail.subject !== undefined ||
                  input.confirmationEmail.body !== undefined ||
                  input.confirmationEmail.buttonLabel !== undefined ||
                  input.confirmationEmail.providerConnectionId !==
                    undefined)) ||
              input.publicTopicEnabled !== undefined ||
              input.publicTopicDescription !== undefined,
            {
              message: "Provide at least one list setting to update.",
            }
          )
        ),
        success: List,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "remove",
      "/organizations/:organizationId/lists/:listId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ListNotFoundError,
          ListInUseError,
        ],
        params: listParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "addContacts",
      "/organizations/:organizationId/lists/:listId/subscriptions",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ListNotFoundError,
          ContactNotFoundError,
          InvalidConsentExpiryError,
        ],
        params: listParams,
        payload: Schema.Struct({
          consentExpiresAt: Schema.optionalKey(
            Schema.NullOr(Schema.DateTimeUtc)
          ),
          contactIds: Schema.NonEmptyArray(ContactIdSchema).check(
            Schema.isMaxLength(MAX_CONTACTS_ADDED_AT_ONCE)
          ),
          legalBasis: Schema.optionalKey(ConsentLegalBasisSchema),
        }),
        success: AddedToList,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "resendConfirmation",
      "/organizations/:organizationId/lists/:listId/subscriptions/:contactId/resend-confirmation",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          OrganizationSuspendedError,
          RateLimitedError,
          ListNotFoundError,
          ContactNotFoundError,
          SubscriptionNotPendingError,
        ],
        params: { ...listParams, contactId: ContactIdSchema },
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "getSignupForm",
      "/organizations/:organizationId/lists/:listId/signup-form",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          ListNotFoundError,
        ],
        params: listParams,
        success: SignupForm,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "updateSignupForm",
      "/organizations/:organizationId/lists/:listId/signup-form",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ListNotFoundError,
          SignupFormSlugRequiredError,
          SignupFormSlugTakenError,
          SignupFormCaptchaRequiredError,
          SignupFormCaptchaUnavailableError,
          SignupFormInvalidFieldError,
          SignupFormInvalidAdditionalListError,
        ],
        params: listParams,
        payload: SignupFormInput,
        success: SignupForm,
      }
    )
  ) {}
