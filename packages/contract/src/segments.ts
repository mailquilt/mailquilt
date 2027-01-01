import {
  ClonedSegmentResult,
  CloneToOrganizationRequest,
  ContactIdSchema,
  Segment,
  SegmentContactPage,
  SegmentDraft,
  SegmentIdSchema,
  SegmentPreviewRequest,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  CampaignNotFoundError,
  CrossOrganizationCloneNotAllowedError,
  InsufficientRoleError,
  InsufficientScopeError,
  InvalidSegmentDefinitionError,
  ListNotFoundError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  OrganizationSuspendedError,
  RateLimitedError,
  SegmentInUseError,
  SegmentNotFoundError,
  SignInRequiredError,
  TagNotFoundError,
} from "./errors.ts";
import { cursorPageQuery, organizationParams } from "./params.ts";

const segmentParams = { ...organizationParams, segmentId: SegmentIdSchema };

const SegmentContactsQuery = cursorPageQuery(ContactIdSchema);

/**
 * An Organization's saved Segments (`seg_…`), each defined by a two-level rule
 * tree evaluated live in one parameterized SQL query whenever browsed or
 * targeted by a Campaign.
 */
export class SegmentsApi extends HttpApiGroup.make("segments")
  .add(
    HttpApiEndpoint.get("list", "/organizations/:organizationId/segments", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        RateLimitedError,
      ],
      params: organizationParams,
      success: Schema.Array(Segment),
    })
  )
  .add(
    HttpApiEndpoint.post("create", "/organizations/:organizationId/segments", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        BillingAccountReadOnlyError,
        RateLimitedError,
        InvalidSegmentDefinitionError,
        CampaignNotFoundError,
        ListNotFoundError,
        TagNotFoundError,
      ],
      params: organizationParams,
      payload: SegmentDraft,
      success: Segment.pipe(HttpApiSchema.status(201)),
    })
  )
  .add(
    HttpApiEndpoint.post(
      "preview",
      "/organizations/:organizationId/segments/preview",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          InvalidSegmentDefinitionError,
          CampaignNotFoundError,
          ListNotFoundError,
          TagNotFoundError,
        ],
        params: organizationParams,
        payload: SegmentPreviewRequest,
        query: SegmentContactsQuery,
        success: SegmentContactPage,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "get",
      "/organizations/:organizationId/segments/:segmentId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          SegmentNotFoundError,
        ],
        params: segmentParams,
        success: Segment,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "update",
      "/organizations/:organizationId/segments/:segmentId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          SegmentNotFoundError,
          InvalidSegmentDefinitionError,
          CampaignNotFoundError,
          ListNotFoundError,
          TagNotFoundError,
        ],
        params: segmentParams,
        payload: SegmentDraft,
        success: Segment,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "remove",
      "/organizations/:organizationId/segments/:segmentId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          SegmentNotFoundError,
          SegmentInUseError,
        ],
        params: segmentParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "contacts",
      "/organizations/:organizationId/segments/:segmentId/contacts",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          SegmentNotFoundError,
        ],
        params: segmentParams,
        query: SegmentContactsQuery,
        success: SegmentContactPage,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "clone",
      "/organizations/:organizationId/segments/:segmentId/clone",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          CrossOrganizationCloneNotAllowedError,
          RateLimitedError,
          SegmentNotFoundError,
          InvalidSegmentDefinitionError,
          CampaignNotFoundError,
          ListNotFoundError,
          TagNotFoundError,
        ],
        params: segmentParams,
        payload: CloneToOrganizationRequest,
        success: ClonedSegmentResult.pipe(HttpApiSchema.status(201)),
      }
    )
  ) {}
