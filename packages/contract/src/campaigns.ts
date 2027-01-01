import {
  Campaign,
  CampaignArchiveUpdateInput,
  CampaignDeliveryIssuePage,
  CampaignDeliveryIssueTypeSchema,
  CampaignDraft,
  CampaignIdSchema,
  CampaignLists,
  CampaignOverview,
  CampaignPage,
  CampaignPreflightRequest,
  CampaignPreview,
  CampaignPreviewRequest,
  CampaignReport,
  CampaignTestSendRequest,
  CampaignUpdateDraft,
  ContactIdSchema,
  ContactSearch,
  Count,
  CreatePublicShareLinkInput,
  CreateTeamProofingCommentInput,
  EmailPreflightReport,
  PickAbWinnerInput,
  ProofingCommentIdSchema,
  ProofingCommentItem,
  ProofingStatus,
  PublicShareLinkSummary,
  ResolveProofingCommentInput,
  ScheduleRequest,
  TestEmailSent,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  AbTestAudienceTooSmallError,
  AbTestClickTrackingRequiredError,
  ArchiveSlugTakenError,
  BillingAccountReadOnlyError,
  CampaignAbLocaleConflictError,
  CampaignAbVariantNotFoundError,
  CampaignAbWinnerAlreadySelectedError,
  CampaignAudienceRequiredError,
  CampaignNotAbTestError,
  CampaignNotDraftError,
  CampaignNotFoundError,
  CampaignNotSendingError,
  CampaignRevisionConflictError,
  CampaignSenderRequiredError,
  ContactNotFoundError,
  DnsLookupFailedError,
  InsufficientScopeError,
  InvalidSegmentDefinitionError,
  InvalidTemplateContentError,
  ListNotFoundError,
  LockedRegionModificationNotAllowedError,
  NoSubscribedContactsError,
  PlanVolumeLimitReachedError,
  PostalAddressRequiredError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  OrganizationSuspendedError,
  ProofingCommentNotFoundError,
  ProofingNotAvailableError,
  ProviderConnectionNotFoundError,
  PublicShareLinkNotFoundError,
  RateLimitedError,
  ScheduleInPastError,
  SegmentNotFoundError,
  SendFailedError,
  SendingDomainNotReadyError,
  SendingDomainRequiredError,
  SignInRequiredError,
  TrackingDomainRequiredError,
} from "./errors.ts";
import { organizationParams, singleCursorFilter } from "./params.ts";

const campaignParams = { ...organizationParams, campaignId: CampaignIdSchema };

const campaignCommentParams = {
  ...campaignParams,
  commentId: ProofingCommentIdSchema,
};

const CampaignQuery = Schema.Struct({
  after: Schema.optionalKey(CampaignIdSchema),
  before: Schema.optionalKey(CampaignIdSchema),
  search: Schema.optionalKey(ContactSearch),
}).check(singleCursorFilter);

const CampaignDeliveryIssueQuery = Schema.Struct({
  after: Schema.optionalKey(ContactIdSchema),
  before: Schema.optionalKey(ContactIdSchema),
  type: CampaignDeliveryIssueTypeSchema,
}).check(singleCursorFilter);

const RecipientCount = Schema.Struct({ recipients: Count });

/**
 * An Organization's Campaigns. A Campaign is a draft until `send`, which
 * fixes who it goes to (every Contact with a subscribed Subscription to any
 * of its Lists, once, except anyone on a List it leaves out, with an Opt-out
 * or a Suppressed address) and sends it in the background: small Campaigns
 * (up to 20,000 recipients) snapshot inline and answer `sending`, while large
 * Campaigns (>20,000 recipients) answer `preparing` while background chunks
 * build the snapshot before transitioning to `sending`, which becomes `sent`
 * once every one of them was sent it or the Provider refused it. A draft can
 * be changed; a Campaign that started preparing or sending can't be changed
 * or sent again (`CampaignNotDraft`). A draft can be
 * deleted (`delete`), which removes its audience links; non-draft Campaigns
 * can't be deleted (`CampaignNotDraft`). `send` fails
 * with `NoSubscribedContacts` when there's no one to send it to, and with
 * `ProviderConnectionNotFound` when its Provider Connection was deleted.
 * `countRecipients` counts who a Campaign to some Lists would go to now,
 * the same way `send` fixes them.
 *
 * `schedule` makes a draft `scheduled`, to start sending at a time still to
 * come (`ScheduleInPast`), or moves a scheduled one to another time. It's
 * refused for the same reasons as `send`, checked now, and checked again
 * when it's due: if it can't start then, it becomes a draft, and its
 * `schedule.missed` says why. A scheduled Campaign can't be changed or
 * sent. `cancelSchedule` makes it a draft again, with no schedule, which
 * also clears a draft's missed schedule; one that started preparing or
 * sending can't be unscheduled (`CampaignNotDraft`).
 *
 * `pause` holds a sending Campaign's emails not yet sent: an email already
 * being handed to the Provider still goes, and the rest wait. `resume`
 * sends them, as many as are left. `cancel` stops a preparing, sending, or
 * paused Campaign for good: preparation halts and the emails it hadn't sent
 * never are. Each answers with the Campaign as it is then, also when it was
 * already so, and each is refused for a Campaign that isn't in an allowed
 * state (`CampaignNotSending`): one that hasn't started, was sent, is
 * preparing (for pause or resume), or, to pause or resume, was cancelled.
 */
export class CampaignsApi extends HttpApiGroup.make("campaigns")
  .add(
    HttpApiEndpoint.get("list", "/organizations/:organizationId/campaigns", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        RateLimitedError,
      ],
      params: organizationParams,
      query: CampaignQuery,
      success: CampaignPage,
    })
  )
  .add(
    HttpApiEndpoint.post("create", "/organizations/:organizationId/campaigns", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        BillingAccountReadOnlyError,
        RateLimitedError,
        CampaignAbLocaleConflictError,
        InvalidTemplateContentError,
        ListNotFoundError,
        SegmentNotFoundError,
        ProviderConnectionNotFoundError,
        TrackingDomainRequiredError,
      ],
      params: organizationParams,
      payload: CampaignDraft,
      success: Campaign.pipe(HttpApiSchema.status(201)),
    })
  )
  .add(
    HttpApiEndpoint.get(
      "overview",
      "/organizations/:organizationId/campaigns/overview",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: CampaignOverview,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "countRecipients",
      "/organizations/:organizationId/campaigns/recipient-count",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          ListNotFoundError,
          SegmentNotFoundError,
        ],
        params: organizationParams,
        query: CampaignLists,
        success: RecipientCount,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "get",
      "/organizations/:organizationId/campaigns/:campaignId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          CampaignNotFoundError,
        ],
        params: campaignParams,
        success: Campaign,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "report",
      "/organizations/:organizationId/campaigns/:campaignId/report",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          CampaignNotFoundError,
        ],
        params: campaignParams,
        success: CampaignReport,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "issues",
      "/organizations/:organizationId/campaigns/:campaignId/issues",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          CampaignNotFoundError,
        ],
        params: campaignParams,
        query: CampaignDeliveryIssueQuery,
        success: CampaignDeliveryIssuePage,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "update",
      "/organizations/:organizationId/campaigns/:campaignId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          CampaignNotFoundError,
          CampaignNotDraftError,
          CampaignRevisionConflictError,
          CampaignAbLocaleConflictError,
          InvalidTemplateContentError,
          LockedRegionModificationNotAllowedError,
          ListNotFoundError,
          SegmentNotFoundError,
          ProviderConnectionNotFoundError,
          TrackingDomainRequiredError,
        ],
        params: campaignParams,
        payload: CampaignUpdateDraft,
        success: Campaign,
      }
    )
  )
  .add(
    HttpApiEndpoint.patch(
      "updateArchive",
      "/organizations/:organizationId/campaigns/:campaignId/archive",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          CampaignNotFoundError,
          ArchiveSlugTakenError,
        ],
        params: campaignParams,
        payload: CampaignArchiveUpdateInput,
        success: Campaign,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "delete",
      "/organizations/:organizationId/campaigns/:campaignId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          CampaignNotFoundError,
          CampaignNotDraftError,
        ],
        params: campaignParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "duplicate",
      "/organizations/:organizationId/campaigns/:campaignId/duplicate",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          CampaignNotFoundError,
        ],
        params: campaignParams,
        success: Campaign.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "send",
      "/organizations/:organizationId/campaigns/:campaignId/send",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          PlanVolumeLimitReachedError,
          RateLimitedError,
          CampaignNotFoundError,
          CampaignNotDraftError,
          CampaignSenderRequiredError,
          CampaignAudienceRequiredError,
          InvalidSegmentDefinitionError,
          AbTestAudienceTooSmallError,
          AbTestClickTrackingRequiredError,
          CampaignAbLocaleConflictError,
          ProviderConnectionNotFoundError,
          NoSubscribedContactsError,
          PostalAddressRequiredError,
          SendingDomainRequiredError,
          SendingDomainNotReadyError,
          DnsLookupFailedError,
          TrackingDomainRequiredError,
        ],
        params: campaignParams,
        success: Campaign,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "schedule",
      "/organizations/:organizationId/campaigns/:campaignId/schedule",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          PlanVolumeLimitReachedError,
          RateLimitedError,
          CampaignNotFoundError,
          CampaignNotDraftError,
          CampaignSenderRequiredError,
          CampaignAudienceRequiredError,
          InvalidSegmentDefinitionError,
          AbTestAudienceTooSmallError,
          AbTestClickTrackingRequiredError,
          CampaignAbLocaleConflictError,
          ProviderConnectionNotFoundError,
          NoSubscribedContactsError,
          PostalAddressRequiredError,
          SendingDomainRequiredError,
          SendingDomainNotReadyError,
          DnsLookupFailedError,
          TrackingDomainRequiredError,
          ScheduleInPastError,
        ],
        params: campaignParams,
        payload: ScheduleRequest,
        success: Campaign,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "cancelSchedule",
      "/organizations/:organizationId/campaigns/:campaignId/schedule",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          CampaignNotFoundError,
          CampaignNotDraftError,
        ],
        params: campaignParams,
        success: Campaign,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "pause",
      "/organizations/:organizationId/campaigns/:campaignId/pause",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          CampaignNotFoundError,
          CampaignNotSendingError,
        ],
        params: campaignParams,
        success: Campaign,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "resume",
      "/organizations/:organizationId/campaigns/:campaignId/resume",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          PlanVolumeLimitReachedError,
          RateLimitedError,
          CampaignNotFoundError,
          CampaignNotSendingError,
          SendingDomainRequiredError,
          SendingDomainNotReadyError,
          DnsLookupFailedError,
          TrackingDomainRequiredError,
        ],
        params: campaignParams,
        success: Campaign,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "cancel",
      "/organizations/:organizationId/campaigns/:campaignId/cancel",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          CampaignNotFoundError,
          CampaignNotSendingError,
        ],
        params: campaignParams,
        success: Campaign,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "pickAbWinner",
      "/organizations/:organizationId/campaigns/:campaignId/ab-winner",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          PlanVolumeLimitReachedError,
          RateLimitedError,
          CampaignNotFoundError,
          CampaignNotSendingError,
          CampaignNotAbTestError,
          CampaignAbWinnerAlreadySelectedError,
          CampaignAbVariantNotFoundError,
        ],
        params: campaignParams,
        payload: PickAbWinnerInput,
        success: Campaign,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "preview",
      "/organizations/:organizationId/campaigns/:campaignId/preview",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          CampaignNotFoundError,
          ContactNotFoundError,
          InvalidTemplateContentError,
        ],
        params: campaignParams,
        payload: CampaignPreviewRequest,
        success: CampaignPreview,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "preflight",
      "/organizations/:organizationId/campaigns/:campaignId/preflight",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          CampaignNotFoundError,
          InvalidTemplateContentError,
        ],
        params: campaignParams,
        payload: CampaignPreflightRequest,
        success: EmailPreflightReport,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "testSend",
      "/organizations/:organizationId/campaigns/:campaignId/test-send",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          CampaignNotFoundError,
          CampaignSenderRequiredError,
          ContactNotFoundError,
          ProviderConnectionNotFoundError,
          SendingDomainRequiredError,
          SendingDomainNotReadyError,
          DnsLookupFailedError,
          InvalidTemplateContentError,
          SendFailedError,
        ],
        params: campaignParams,
        payload: CampaignTestSendRequest,
        success: TestEmailSent,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "getProofing",
      "/organizations/:organizationId/campaigns/:campaignId/proofing",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          CampaignNotFoundError,
        ],
        params: campaignParams,
        success: ProofingStatus,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "createProofingLink",
      "/organizations/:organizationId/campaigns/:campaignId/proofing/link",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          CampaignNotFoundError,
          ProofingNotAvailableError,
        ],
        params: campaignParams,
        payload: CreatePublicShareLinkInput,
        success: PublicShareLinkSummary.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "revokeProofingLink",
      "/organizations/:organizationId/campaigns/:campaignId/proofing/link",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          CampaignNotFoundError,
          PublicShareLinkNotFoundError,
        ],
        params: campaignParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "createLiveReportLink",
      "/organizations/:organizationId/campaigns/:campaignId/report/link",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          CampaignNotFoundError,
          ProofingNotAvailableError,
        ],
        params: campaignParams,
        payload: CreatePublicShareLinkInput,
        success: PublicShareLinkSummary.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "revokeLiveReportLink",
      "/organizations/:organizationId/campaigns/:campaignId/report/link",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          CampaignNotFoundError,
          PublicShareLinkNotFoundError,
        ],
        params: campaignParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "createProofingComment",
      "/organizations/:organizationId/campaigns/:campaignId/proofing/comments",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          CampaignNotFoundError,
          ProofingCommentNotFoundError,
        ],
        params: campaignParams,
        payload: CreateTeamProofingCommentInput,
        success: ProofingCommentItem.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.patch(
      "resolveProofingComment",
      "/organizations/:organizationId/campaigns/:campaignId/proofing/comments/:commentId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          CampaignNotFoundError,
          ProofingCommentNotFoundError,
        ],
        params: campaignCommentParams,
        payload: ResolveProofingCommentInput,
        success: ProofingCommentItem,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "deleteProofingComment",
      "/organizations/:organizationId/campaigns/:campaignId/proofing/comments/:commentId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          CampaignNotFoundError,
          ProofingCommentNotFoundError,
        ],
        params: campaignCommentParams,
        success: HttpApiSchema.NoContent,
      }
    )
  ) {}
