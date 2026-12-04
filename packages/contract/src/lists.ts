import {
  AddedToList,
  ConfirmationEmailInput,
  ContactIdSchema,
  List,
  ListIdSchema,
  ListName,
  MAX_CONTACTS_ADDED_AT_ONCE,
  SignupForm,
  SignupFormInput,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  ContactNotFoundError,
  ListNotFoundError,
  OrganizationNotFoundError,
  ProviderConnectionNotFoundError,
  SignInRequiredError,
  SignupFormSlugRequiredError,
  SignupFormSlugTakenError,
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
      error: [SignInRequiredError, OrganizationNotFoundError],
      params: organizationParams,
      success: Schema.Array(List),
    })
  )
  .add(
    HttpApiEndpoint.post("create", "/organizations/:organizationId/lists", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        ProviderConnectionNotFoundError,
      ],
      params: organizationParams,
      payload: Schema.Struct({
        confirmationEmail: Schema.optionalKey(ConfirmationEmailInput),
        doubleOptIn: Schema.optionalKey(Schema.Boolean),
        name: ListName,
      }),
      success: List.pipe(HttpApiSchema.status(201)),
    })
  )
  .add(
    HttpApiEndpoint.get("get", "/organizations/:organizationId/lists/:listId", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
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
          ListNotFoundError,
          ProviderConnectionNotFoundError,
        ],
        params: listParams,
        payload: Schema.Struct({
          confirmationEmail: Schema.optionalKey(ConfirmationEmailInput),
          doubleOptIn: Schema.Boolean,
          name: ListName,
        }),
        success: List,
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
          ListNotFoundError,
          ContactNotFoundError,
        ],
        params: listParams,
        payload: Schema.Struct({
          contactIds: Schema.NonEmptyArray(ContactIdSchema).check(
            Schema.isMaxLength(MAX_CONTACTS_ADDED_AT_ONCE)
          ),
        }),
        success: AddedToList,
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
          ListNotFoundError,
          SignupFormSlugRequiredError,
          SignupFormSlugTakenError,
        ],
        params: listParams,
        payload: SignupFormInput,
        success: SignupForm,
      }
    )
  ) {}
