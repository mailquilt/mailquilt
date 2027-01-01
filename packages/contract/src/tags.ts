import { Tag, TagIdSchema, TagName } from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  InsufficientScopeError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  RateLimitedError,
  SignInRequiredError,
  TagAlreadyExistsError,
  TagInUseError,
  TagLimitReachedError,
  TagNotFoundError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const tagParams = { ...organizationParams, tagId: TagIdSchema };

/**
 * An Organization's flat Tags (`tag_…`), recording something known about a
 * Contact with no consent meaning. Names are 1–64 trimmed characters and
 * unique case-insensitively per Organization (up to 500 Tags per Organization).
 */
export class TagsApi extends HttpApiGroup.make("tags")
  .add(
    HttpApiEndpoint.get("list", "/organizations/:organizationId/tags", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        RateLimitedError,
      ],
      params: organizationParams,
      success: Schema.Array(Tag),
    })
  )
  .add(
    HttpApiEndpoint.post("create", "/organizations/:organizationId/tags", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        BillingAccountReadOnlyError,
        RateLimitedError,
        TagAlreadyExistsError,
        TagLimitReachedError,
      ],
      params: organizationParams,
      payload: Schema.Struct({
        name: TagName,
      }),
      success: Tag.pipe(HttpApiSchema.status(201)),
    })
  )
  .add(
    HttpApiEndpoint.get("get", "/organizations/:organizationId/tags/:tagId", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        RateLimitedError,
        TagNotFoundError,
      ],
      params: tagParams,
      success: Tag,
    })
  )
  .add(
    HttpApiEndpoint.put(
      "update",
      "/organizations/:organizationId/tags/:tagId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          TagNotFoundError,
          TagAlreadyExistsError,
        ],
        params: tagParams,
        payload: Schema.Struct({
          name: TagName,
        }),
        success: Tag,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "remove",
      "/organizations/:organizationId/tags/:tagId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          TagNotFoundError,
          TagInUseError,
        ],
        params: tagParams,
        success: HttpApiSchema.NoContent,
      }
    )
  ) {}
