import {
  Campaign,
  CampaignFromTemplateDraft,
  Template,
  TemplateDraft,
  TemplateIdSchema,
  TemplatePage,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  InsufficientScopeError,
  InvalidTemplateContentError,
  ListNotFoundError,
  OrganizationNotFoundError,
  ProviderConnectionNotFoundError,
  RateLimitedError,
  SignInRequiredError,
  TemplateNotFoundError,
  TrackingDomainRequiredError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const templateParams = { ...organizationParams, templateId: TemplateIdSchema };

/** Which page of Templates to list: the `next` or `previous` cursor of another page (ADR 0008). */
export const TemplateQuery = Schema.Struct({
  after: Schema.optionalKey(TemplateIdSchema),
  before: Schema.optionalKey(TemplateIdSchema),
}).check(
  Schema.makeFilter(
    (query) => query.after === undefined || query.before === undefined,
    { message: "Ask for the page after one cursor or before it, not both." }
  )
);

/**
 * An Organization's reusable email Templates (`tpl_…`). Each Template is
 * authored in the visual Mailquilt editor (`visual`), raw HTML (`html`), or
 * MJML (`mjml`), and stores its editor document or MJML source alongside its
 * rendered HTML and generated plain text. Creating a Campaign from a Template
 * copies the rendered HTML into the new Campaign so editing or deleting the
 * Template later never changes the Campaign.
 */
export class TemplatesApi extends HttpApiGroup.make("templates")
  .add(
    HttpApiEndpoint.get("list", "/organizations/:organizationId/templates", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        InsufficientScopeError,
        RateLimitedError,
      ],
      params: organizationParams,
      query: TemplateQuery,
      success: TemplatePage,
    })
  )
  .add(
    HttpApiEndpoint.post("create", "/organizations/:organizationId/templates", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        InsufficientScopeError,
        RateLimitedError,
        InvalidTemplateContentError,
      ],
      params: organizationParams,
      payload: TemplateDraft,
      success: Template.pipe(HttpApiSchema.status(201)),
    })
  )
  .add(
    HttpApiEndpoint.get(
      "get",
      "/organizations/:organizationId/templates/:templateId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientScopeError,
          RateLimitedError,
          TemplateNotFoundError,
        ],
        params: templateParams,
        success: Template,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "update",
      "/organizations/:organizationId/templates/:templateId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientScopeError,
          RateLimitedError,
          TemplateNotFoundError,
          InvalidTemplateContentError,
        ],
        params: templateParams,
        payload: TemplateDraft,
        success: Template,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "remove",
      "/organizations/:organizationId/templates/:templateId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientScopeError,
          RateLimitedError,
          TemplateNotFoundError,
        ],
        params: templateParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "createCampaign",
      "/organizations/:organizationId/templates/:templateId/campaigns",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientScopeError,
          RateLimitedError,
          TemplateNotFoundError,
          InvalidTemplateContentError,
          ListNotFoundError,
          ProviderConnectionNotFoundError,
          TrackingDomainRequiredError,
        ],
        params: templateParams,
        payload: CampaignFromTemplateDraft,
        success: Campaign.pipe(HttpApiSchema.status(201)),
      }
    )
  ) {}
