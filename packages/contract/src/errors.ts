import {
  AbTestAudienceTooSmall,
  AbTestClickTrackingRequired,
  AccountAlreadyExists,
  AddressBlocked,
  AddressVerificationUnavailable,
  AiWritingNotConfigured,
  AiWritingUnavailable,
  AiWritingUrlBlocked,
  ApiKeyNotFound,
  ArchiveSlugRequired,
  ArchiveSlugTaken,
  AutomationArchived,
  AutomationInvalidDefinition,
  AutomationNotActive,
  AutomationNotDraft,
  AutomationNotFound,
  AutomationNotPaused,
  AutomationNotPublishable,
  AutomationRunNotFound,
  AutomationVersionNotFound,
  BillingAccountNotFound,
  BillingAccountReadOnly,
  BillingNotConfigured,
  BillingPlanChangeNotAllowed,
  BillingProviderUnavailable,
  CampaignAbLocaleConflict,
  CampaignAbVariantNotFound,
  CampaignAbWinnerAlreadySelected,
  CampaignAudienceRequired,
  CampaignNotAbTest,
  CampaignNotDraft,
  CampaignNotFound,
  CampaignNotSending,
  CampaignRevisionConflict,
  CampaignSenderRequired,
  CaptchaFailed,
  ContactAlreadyExists,
  ContactFieldAlreadyExists,
  ContactFieldLimitReached,
  ContactFieldNotFound,
  ContactImportNotFound,
  ContactImportNotStartable,
  ContactNotFound,
  ContactTagLimitReached,
  ContentBlockLimitReached,
  ContentBlockNotFound,
  CredentialsRequired,
  CrossOrganizationCloneNotAllowed,
  DatabaseUnreachable,
  DnsLookupFailed,
  DomainConnectStateInvalid,
  DomainConnectUnavailable,
  FailedJobNotRetryable,
  HighVolumeVerificationRequired,
  ImageNotFound,
  IncomingWebhookMappingRequired,
  IncomingWebhookNotFound,
  InstanceAdminRequired,
  InsufficientRole,
  InsufficientScope,
  IntegrationNotFound,
  InvalidConsentExpiry,
  InvalidContactFieldValue,
  InvalidContactImportMapping,
  InvalidCsvFile,
  InvalidGrowthAnalyticsRange,
  InvalidImageFile,
  InvalidIntegrationApiKey,
  InvalidPassword,
  InvalidSegmentDefinition,
  InvalidTemplateContent,
  InvitationAlreadyExists,
  InvitationEmailMismatch,
  InvitationNotFound,
  LastOwnerRequired,
  ListInUse,
  ListNotFound,
  LiveImportFailed,
  LockedRegionModificationNotAllowed,
  McpApprovalAlreadyDecided,
  McpApprovalExpired,
  McpApprovalNotFound,
  McpApprovalTargetModified,
  McpGrantNotFound,
  McpHumanApprovalRequired,
  McpOAuthInvalidClient,
  McpOAuthInvalidRequest,
  McpOAuthInvalidScope,
  MemberAlreadyExists,
  MemberNotFound,
  ProofingCommentNotFound,
  ProofingNotAvailable,
  PublicShareLinkNotFound,
  NoSubscribedContacts,
  OrganizationLimitReached,
  OrganizationNotFound,
  OrganizationSuspended,
  OrganizationTwoFactorRequired,
  OrganizationTransferAlreadyPending,
  OrganizationTransferNotEligible,
  OrganizationTransferNotFound,
  OrganizationTransferTargetUnavailable,
  OutboundWebhookDeliveryNotFound,
  OutboundWebhookDeliveryNotRetryable,
  OutboundWebhookLimitReached,
  OutboundWebhookNotFound,
  OutboundWebhookUrlBlocked,
  PasswordCompromised,
  PasswordNotSet,
  PlanVolumeLimitReached,
  PostalAddressRequired,
  ProviderConnectionNotFound,
  ProviderWebhookDeliveryNotFound,
  RateLimited,
  RecentSignInRequired,
  RecipientSuppressed,
  ScheduleInPast,
  SegmentInUse,
  SegmentNotFound,
  SendFailed,
  SendingDomainAlreadyExists,
  SendingDomainNameTooLong,
  SendingDomainNotFound,
  SendingDomainNotReady,
  SendingDomainRequired,
  SesSetupSessionExpired,
  SesSetupSessionNotFound,
  SetupClosed,
  SignInRequired,
  SignupFormCaptchaRequired,
  SignupFormCaptchaUnavailable,
  SignupFormInvalidAdditionalList,
  SignupFormInvalidField,
  SignupFormSlugRequired,
  SignupFormSlugTaken,
  StorageUnavailable,
  SubscriptionNotFound,
  SubscriptionNotPending,
  SubscriptionNotSubscribed,
  SunsetBlastRadiusConfirmationRequired,
  SunsetTagRequired,
  SuppressionNotFound,
  SuppressionNotRemovable,
  SystemMailerFromEnvironment,
  TagAlreadyExists,
  TagInUse,
  TagLimitReached,
  TagNotFound,
  TelemetryDisabledByEnvironment,
  TemplateNotFound,
  TemplateRevisionConflict,
  TemplateVariablesInvalid,
  TemplateVersionNotFound,
  PublicPagesDomainMatchesTrackingDomain,
  PublicPagesDomainRequired,
  PublicPagesDomainUnavailable,
  TrackingDomainRequired,
  TrackingDomainUnavailable,
  TransactionalBodyRedacted,
  TransactionalMessageNotFailed,
  TransactionalMessageNotFound,
  TransactionalMessageNotScheduled,
  TransactionalScheduleTooFar,
  TrialExtensionNotEligible,
  TwoFactorEnrollmentRequired,
  TwoFactorSignInRequired,
} from "@repo/domain";
import { HttpApiSchema } from "effect/http-api";

/** No valid session, or a write from another site's page. */
export const SignInRequiredError = SignInRequired.pipe(
  HttpApiSchema.status(401)
);

/** The Organization doesn't exist, or the person asking isn't a member. */
export const OrganizationNotFoundError = OrganizationNotFound.pipe(
  HttpApiSchema.status(404)
);

/** The Organization has been suspended by an instance admin and cannot send email. */
export const OrganizationSuspendedError = OrganizationSuspended.pipe(
  HttpApiSchema.status(403)
);

/** The Organization requires enrolled 2FA for browser sessions and MCP OAuth grants. */
export const OrganizationTwoFactorRequiredError =
  OrganizationTwoFactorRequired.pipe(HttpApiSchema.status(403));

/** Enabling Organization-required 2FA requires the caller to enroll 2FA on their own account first. */
export const TwoFactorEnrollmentRequiredError =
  TwoFactorEnrollmentRequired.pipe(HttpApiSchema.status(409));

export const InstanceAdminRequiredError = InstanceAdminRequired.pipe(
  HttpApiSchema.status(403)
);

/** The member's role in the Organization is too low for this action. */
export const InsufficientRoleError = InsufficientRole.pipe(
  HttpApiSchema.status(403)
);

/** The API key does not grant the scope required by this endpoint. */
export const InsufficientScopeError = InsufficientScope.pipe(
  HttpApiSchema.status(403)
);

/** No active API key with this ID exists in the Organization. */
export const ApiKeyNotFoundError = ApiKeyNotFound.pipe(
  HttpApiSchema.status(404)
);

/** This sensitive action requires a sign-in within the last 10 minutes. */
export const RecentSignInRequiredError = RecentSignInRequired.pipe(
  HttpApiSchema.status(403)
);

/** The password submitted for step-up re-authentication did not match. */
export const InvalidPasswordError = InvalidPassword.pipe(
  HttpApiSchema.status(403)
);

/** Password step-up cannot be used because this account has no password set. */
export const PasswordNotSetError = PasswordNotSet.pipe(
  HttpApiSchema.status(400)
);

/** Password-only step-up is refused when two-factor authentication is enabled on the account. */
export const TwoFactorSignInRequiredError = TwoFactorSignInRequired.pipe(
  HttpApiSchema.status(403)
);

export const MemberNotFoundError = MemberNotFound.pipe(
  HttpApiSchema.status(404)
);

export const MemberAlreadyExistsError = MemberAlreadyExists.pipe(
  HttpApiSchema.status(409)
);

/** An Organization must always keep at least one owner. */
export const LastOwnerRequiredError = LastOwnerRequired.pipe(
  HttpApiSchema.status(409)
);

export const InvitationNotFoundError = InvitationNotFound.pipe(
  HttpApiSchema.status(404)
);

export const InvitationAlreadyExistsError = InvitationAlreadyExists.pipe(
  HttpApiSchema.status(409)
);

/** An account already exists for the invited email address; the person should sign in to accept. */
export const AccountAlreadyExistsError = AccountAlreadyExists.pipe(
  HttpApiSchema.status(409)
);

/** The submission failed its Turnstile or honeypot verification check. */
export const CaptchaFailedError = CaptchaFailed.pipe(HttpApiSchema.status(403));

/** The signed-in user's email address doesn't match the invitation's recipient. */
export const InvitationEmailMismatchError = InvitationEmailMismatch.pipe(
  HttpApiSchema.status(403)
);

export const SetupClosedError = SetupClosed.pipe(HttpApiSchema.status(409));

/** The chosen password appears in the Have I Been Pwned breach corpus. */
export const PasswordCompromisedError = PasswordCompromised.pipe(
  HttpApiSchema.status(400)
);

export const SystemMailerFromEnvironmentError =
  SystemMailerFromEnvironment.pipe(HttpApiSchema.status(409));

export const TelemetryDisabledByEnvironmentError =
  TelemetryDisabledByEnvironment.pipe(HttpApiSchema.status(409));

export const CredentialsRequiredError = CredentialsRequired.pipe(
  HttpApiSchema.status(422)
);

export const ContactNotFoundError = ContactNotFound.pipe(
  HttpApiSchema.status(404)
);

export const ContactAlreadyExistsError = ContactAlreadyExists.pipe(
  HttpApiSchema.status(409)
);

export const ContactFieldNotFoundError = ContactFieldNotFound.pipe(
  HttpApiSchema.status(404)
);

export const ContactFieldAlreadyExistsError = ContactFieldAlreadyExists.pipe(
  HttpApiSchema.status(409)
);

export const ContactFieldLimitReachedError = ContactFieldLimitReached.pipe(
  HttpApiSchema.status(409)
);

/** A Contact email address was rejected by the Organization's built-in address check policy. */
export const AddressBlockedError = AddressBlocked.pipe(
  HttpApiSchema.status(422)
);

/** A Contact custom field value or filter is unknown or doesn't match its field's type. */
export const InvalidContactFieldValueError = InvalidContactFieldValue.pipe(
  HttpApiSchema.status(422)
);

/** Consent expiry cannot be set on express or legitimate_interest legal bases. */
export const InvalidConsentExpiryError = InvalidConsentExpiry.pipe(
  HttpApiSchema.status(422)
);

/** No Subscription exists for this Contact and List. */
export const SubscriptionNotFoundError = SubscriptionNotFound.pipe(
  HttpApiSchema.status(404)
);

/** The Subscription is not eligible for an implied-consent re-confirmation email. */
export const SubscriptionNotSubscribedError = SubscriptionNotSubscribed.pipe(
  HttpApiSchema.status(409)
);

export const ContactImportNotFoundError = ContactImportNotFound.pipe(
  HttpApiSchema.status(404)
);

/** The Contact CSV import has already started or finished and cannot be started again. */
export const ContactImportNotStartableError = ContactImportNotStartable.pipe(
  HttpApiSchema.status(409)
);

/** The uploaded CSV file is empty, malformed, or exceeds structural limits. */
export const InvalidCsvFileError = InvalidCsvFile.pipe(
  HttpApiSchema.status(422)
);

/** The live-API contact import request to Mailchimp, Kit, or listmonk failed. */
export const LiveImportFailedError = LiveImportFailed.pipe(
  HttpApiSchema.status(502)
);

/** The column-to-field mapping references an out-of-range column or an unknown custom field. */
export const InvalidContactImportMappingError =
  InvalidContactImportMapping.pipe(HttpApiSchema.status(422));

export const ListNotFoundError = ListNotFound.pipe(HttpApiSchema.status(404));

/** The List is still referenced by active Campaigns (`scheduled`, `preparing`, `sending`, or `paused`) or saved Segments and cannot be deleted yet. */
export const ListInUseError = ListInUse.pipe(HttpApiSchema.status(409));

/** Enabling an Organization's public web archive requires a URL slug. */
export const ArchiveSlugRequiredError = ArchiveSlugRequired.pipe(
  HttpApiSchema.status(422)
);

/** Another Organization or Campaign already uses the requested archive slug. */
export const ArchiveSlugTakenError = ArchiveSlugTaken.pipe(
  HttpApiSchema.status(409)
);

/** Publishing a signup page requires a URL slug. */
export const SignupFormSlugRequiredError = SignupFormSlugRequired.pipe(
  HttpApiSchema.status(422)
);

/** Another List already uses this signup page slug. */
export const SignupFormSlugTakenError = SignupFormSlugTaken.pipe(
  HttpApiSchema.status(409)
);

/** A signup form references an unknown Contact custom field key. */
export const SignupFormInvalidFieldError = SignupFormInvalidField.pipe(
  HttpApiSchema.status(422)
);

/** A signup form selected a captcha provider that is not configured on this instance. */
export const SignupFormCaptchaUnavailableError =
  SignupFormCaptchaUnavailable.pipe(HttpApiSchema.status(422));

export const SignupFormCaptchaRequiredError = SignupFormCaptchaRequired.pipe(
  HttpApiSchema.status(422)
);

/** A signup form references a missing, foreign, or self additional List. */
export const SignupFormInvalidAdditionalListError =
  SignupFormInvalidAdditionalList.pipe(HttpApiSchema.status(422));

export const ProviderConnectionNotFoundError = ProviderConnectionNotFound.pipe(
  HttpApiSchema.status(404)
);

/** No guided SES setup session with this ID exists in the Organization. */
export const SesSetupSessionNotFoundError = SesSetupSessionNotFound.pipe(
  HttpApiSchema.status(404)
);

/** The guided SES setup session expired or was already used to save a connection. */
export const SesSetupSessionExpiredError = SesSetupSessionExpired.pipe(
  HttpApiSchema.status(409)
);

export const SendFailedError = SendFailed.pipe(HttpApiSchema.status(502));

export const RateLimitedError = RateLimited.pipe(HttpApiSchema.status(429));

export const CampaignNotFoundError = CampaignNotFound.pipe(
  HttpApiSchema.status(404)
);

export const CampaignNotDraftError = CampaignNotDraft.pipe(
  HttpApiSchema.status(409)
);

/** The Campaign draft's revision changed since the caller last read it. */
export const CampaignRevisionConflictError = CampaignRevisionConflict.pipe(
  HttpApiSchema.status(409)
);

/** Sending or scheduling a Campaign requires a configured `from` email address. */
export const CampaignSenderRequiredError = CampaignSenderRequired.pipe(
  HttpApiSchema.status(409)
);

/** Sending or scheduling a Campaign requires at least one targeted List or Segment. */
export const CampaignAudienceRequiredError = CampaignAudienceRequired.pipe(
  HttpApiSchema.status(409)
);

/** The Campaign isn't in an active state that allows this action (`pause` and `resume` require `sending`/`paused`; `cancel` requires `preparing`/`sending`/`paused`). */
export const CampaignNotSendingError = CampaignNotSending.pipe(
  HttpApiSchema.status(409)
);

/** Every Campaign ends with the Organization's postal address, and it has none yet. */
export const PostalAddressRequiredError = PostalAddressRequired.pipe(
  HttpApiSchema.status(409)
);

export const NoSubscribedContactsError = NoSubscribedContacts.pipe(
  HttpApiSchema.status(409)
);

/** A Campaign can only be scheduled for a time still to come. */
export const ScheduleInPastError = ScheduleInPast.pipe(
  HttpApiSchema.status(422)
);

export const DatabaseUnreachableError = DatabaseUnreachable.pipe(
  HttpApiSchema.status(503)
);

/** The Contact does not have a pending double opt-in Subscription to this List. */
export const SubscriptionNotPendingError = SubscriptionNotPending.pipe(
  HttpApiSchema.status(409)
);

export const SuppressionNotFoundError = SuppressionNotFound.pipe(
  HttpApiSchema.status(404)
);

/** Only a non-erased Suppression a member added (`manual`) can be removed, not one from a bounce, complaint, deleted unsubscribed Contact, or GDPR-erased keyed-hash record. */
export const SuppressionNotRemovableError = SuppressionNotRemovable.pipe(
  HttpApiSchema.status(409)
);

export const SendingDomainNotFoundError = SendingDomainNotFound.pipe(
  HttpApiSchema.status(404)
);

export const SendingDomainAlreadyExistsError = SendingDomainAlreadyExists.pipe(
  HttpApiSchema.status(409)
);

/** The domain and its DKIM selectors exceed DNS's 253-character name limit. */
export const SendingDomainNameTooLongError = SendingDomainNameTooLong.pipe(
  HttpApiSchema.status(400)
);

/** A Campaign is sent only from a domain the Organization added as a Sending Domain. */
export const SendingDomainRequiredError = SendingDomainRequired.pipe(
  HttpApiSchema.status(409)
);

/** The Campaign's Sending Domain failed DKIM or DMARC when checked just now. */
export const SendingDomainNotReadyError = SendingDomainNotReady.pipe(
  HttpApiSchema.status(409)
);

/** A DNS lookup failed, so a Sending Domain couldn't be checked; trying again may work. */
export const DnsLookupFailedError = DnsLookupFailed.pipe(
  HttpApiSchema.status(502)
);

/** Domain Connect is not configured on this install or not supported by the domain's DNS host. */
export const DomainConnectUnavailableError = DomainConnectUnavailable.pipe(
  HttpApiSchema.status(409)
);

/** The Domain Connect callback state token is invalid, expired, or bound to a different user, Organization, or domain. */
export const DomainConnectStateInvalidError = DomainConnectStateInvalid.pipe(
  HttpApiSchema.status(400)
);

/** No uploaded image with this ID exists in the Organization. */
export const ImageNotFoundError = ImageNotFound.pipe(HttpApiSchema.status(404));

/** The uploaded image is empty, too large, or not a supported PNG, JPEG, GIF, or WebP image. */
export const InvalidImageFileError = InvalidImageFile.pipe(
  HttpApiSchema.status(422)
);

/** Object storage is not configured or could not be reached. */
export const StorageUnavailableError = StorageUnavailable.pipe(
  HttpApiSchema.status(503)
);

/** On hosted installs, enabling open or click tracking requires the Organization to configure a tracking domain first. */
export const TrackingDomainRequiredError = TrackingDomainRequired.pipe(
  HttpApiSchema.status(409)
);

/** The requested tracking domain is reserved by this install or already assigned to another Organization. */
export const TrackingDomainUnavailableError = TrackingDomainUnavailable.pipe(
  HttpApiSchema.status(409)
);

/** Verifying or publishing DNS for a public pages domain requires configuring one first. */
export const PublicPagesDomainRequiredError = PublicPagesDomainRequired.pipe(
  HttpApiSchema.status(409)
);

/** The requested public pages domain is reserved by this install or already assigned to another Organization. */
export const PublicPagesDomainUnavailableError =
  PublicPagesDomainUnavailable.pipe(HttpApiSchema.status(409));

/** The requested public pages domain matches this Organization's own tracking domain. */
export const PublicPagesDomainMatchesTrackingDomainError =
  PublicPagesDomainMatchesTrackingDomain.pipe(HttpApiSchema.status(409));

/** No Tag with this ID exists in the Organization. */
export const TagNotFoundError = TagNotFound.pipe(HttpApiSchema.status(404));

/** The Organization already has a Tag with this name (case-insensitive). */
export const TagAlreadyExistsError = TagAlreadyExists.pipe(
  HttpApiSchema.status(409)
);

/** The Tag is still referenced by one or more Incoming Webhook mappings and cannot be deleted yet. */
export const TagInUseError = TagInUse.pipe(HttpApiSchema.status(409));

/** The Organization already has the maximum number of Tags (500). */
export const TagLimitReachedError = TagLimitReached.pipe(
  HttpApiSchema.status(409)
);

/** A Contact already has or would exceed the maximum number of Tags (50). */
export const ContactTagLimitReachedError = ContactTagLimitReached.pipe(
  HttpApiSchema.status(409)
);

/** No Template with this ID exists in the Organization. */
export const TemplateNotFoundError = TemplateNotFound.pipe(
  HttpApiSchema.status(404)
);

/** No published Template version with this ID exists for the Template. */
export const TemplateVersionNotFoundError = TemplateVersionNotFound.pipe(
  HttpApiSchema.status(404)
);

/** The Template's revision changed since the caller last read it. */
export const TemplateRevisionConflictError = TemplateRevisionConflict.pipe(
  HttpApiSchema.status(409)
);

/** The Template's editor document, MJML, or Campaign creation input is invalid. */
export const InvalidTemplateContentError = InvalidTemplateContent.pipe(
  HttpApiSchema.status(422)
);

/** No Saved Content Block with this ID exists in the Organization. */
export const ContentBlockNotFoundError = ContentBlockNotFound.pipe(
  HttpApiSchema.status(404)
);

/** The Organization already has the maximum number of Saved Content Blocks (100). */
export const ContentBlockLimitReachedError = ContentBlockLimitReached.pipe(
  HttpApiSchema.status(409)
);

/** Caller-supplied Transactional variables are missing required keys or fail declared Template types. */
export const TemplateVariablesInvalidError = TemplateVariablesInvalid.pipe(
  HttpApiSchema.status(422)
);

/** The requested growth analytics date range is incomplete, inverted, longer than 365 days, or ends in the future. */
export const InvalidGrowthAnalyticsRangeError =
  InvalidGrowthAnalyticsRange.pipe(HttpApiSchema.status(400));

/** No Segment with this ID exists in the Organization. */
export const SegmentNotFoundError = SegmentNotFound.pipe(
  HttpApiSchema.status(404)
);

/** A Segment's rule definition references an unknown custom field or incompatible operator/value. */
export const InvalidSegmentDefinitionError = InvalidSegmentDefinition.pipe(
  HttpApiSchema.status(422)
);

/** The Segment is still referenced by active Campaigns (`scheduled`, `preparing`, `sending`, or `paused`) and cannot be deleted yet. */
export const SegmentInUseError = SegmentInUse.pipe(HttpApiSchema.status(409));

/** No matching third-party Integration is configured for this Organization. */
export const IntegrationNotFoundError = IntegrationNotFound.pipe(
  HttpApiSchema.status(404)
);

/** The third-party verification vendor rejected the supplied API key. */
export const InvalidIntegrationApiKeyError = InvalidIntegrationApiKey.pipe(
  HttpApiSchema.status(422)
);

/** The third-party address verification vendor could not be reached or failed unexpectedly. */
export const AddressVerificationUnavailableError =
  AddressVerificationUnavailable.pipe(HttpApiSchema.status(502));

/** The recipient address is Suppressed because of a prior bounce or complaint. */
export const RecipientSuppressedError = RecipientSuppressed.pipe(
  HttpApiSchema.status(422)
);

/** No Transactional Message with this ID exists in the Organization. */
export const TransactionalMessageNotFoundError =
  TransactionalMessageNotFound.pipe(HttpApiSchema.status(404));

/** The Transactional Message is not currently scheduled and cannot be rescheduled or cancelled. */
export const TransactionalMessageNotScheduledError =
  TransactionalMessageNotScheduled.pipe(HttpApiSchema.status(409));

/** Only a failed Transactional Message can be replayed. */
export const TransactionalMessageNotFailedError =
  TransactionalMessageNotFailed.pipe(HttpApiSchema.status(409));

/** The failed Transactional Message's rendered body and attachments have already been redacted. */
export const TransactionalBodyRedactedError = TransactionalBodyRedacted.pipe(
  HttpApiSchema.status(409)
);

/** The requested `sendAt` timestamp exceeds the 30-day Transactional Message scheduling horizon. */
export const TransactionalScheduleTooFarError =
  TransactionalScheduleTooFar.pipe(HttpApiSchema.status(422));

/** No Incoming Webhook with this ID exists in the Organization. */
export const IncomingWebhookNotFoundError = IncomingWebhookNotFound.pipe(
  HttpApiSchema.status(404)
);

/** No Outbound Webhook with this ID exists in the Organization. */
export const OutboundWebhookNotFoundError = OutboundWebhookNotFound.pipe(
  HttpApiSchema.status(404)
);

/** No Outbound Webhook delivery with this ID exists in the Organization. */
export const OutboundWebhookDeliveryNotFoundError =
  OutboundWebhookDeliveryNotFound.pipe(HttpApiSchema.status(404));

/** No Incoming Provider Webhook delivery with this ID exists in the Organization. */
export const ProviderWebhookDeliveryNotFoundError =
  ProviderWebhookDeliveryNotFound.pipe(HttpApiSchema.status(404));

/** The Organization already has the maximum number of Outbound Webhooks. */
export const OutboundWebhookLimitReachedError =
  OutboundWebhookLimitReached.pipe(HttpApiSchema.status(409));

/** The Outbound Webhook URL resolved to a blocked address or failed host validation. */
export const OutboundWebhookUrlBlockedError = OutboundWebhookUrlBlocked.pipe(
  HttpApiSchema.status(422)
);

/** The Outbound Webhook delivery cannot be retried in its current state. */
export const OutboundWebhookDeliveryNotRetryableError =
  OutboundWebhookDeliveryNotRetryable.pipe(HttpApiSchema.status(409));

/** The selected failed job cannot be retried safely in its current state. */
export const FailedJobNotRetryableError = FailedJobNotRetryable.pipe(
  HttpApiSchema.status(409)
);

/** An Incoming Webhook cannot be enabled until its email JSON path is configured. */
export const IncomingWebhookMappingRequiredError =
  IncomingWebhookMappingRequired.pipe(HttpApiSchema.status(409));

/** No Automation with this ID exists in the Organization. */
export const AutomationNotFoundError = AutomationNotFound.pipe(
  HttpApiSchema.status(404)
);

/** No published Automation version with this ID exists for the Automation. */
export const AutomationVersionNotFoundError = AutomationVersionNotFound.pipe(
  HttpApiSchema.status(404)
);

/** No Automation Run with this ID exists for the Automation. */
export const AutomationRunNotFoundError = AutomationRunNotFound.pipe(
  HttpApiSchema.status(404)
);

/** The Automation's Step graph violates acyclic DAG or Step rules. */
export const AutomationInvalidDefinitionError =
  AutomationInvalidDefinition.pipe(HttpApiSchema.status(422));

/** An A/B Campaign's resolved audience is smaller than required for test + holdout. */
export const AbTestAudienceTooSmallError = AbTestAudienceTooSmall.pipe(
  HttpApiSchema.status(400)
);

/** Sending or scheduling an A/B Campaign with `winningMetric: "verified_human_ctr"` requires `trackClicks: true`. */
export const AbTestClickTrackingRequiredError =
  AbTestClickTrackingRequired.pipe(HttpApiSchema.status(400));

/** The Campaign is not configured as an A/B test. */
export const CampaignNotAbTestError = CampaignNotAbTest.pipe(
  HttpApiSchema.status(400)
);

/** The A/B Campaign already locked its winning variant. */
export const CampaignAbWinnerAlreadySelectedError =
  CampaignAbWinnerAlreadySelected.pipe(HttpApiSchema.status(409));

/** The requested variant ID is not part of this A/B Campaign. */
export const CampaignAbVariantNotFoundError = CampaignAbVariantNotFound.pipe(
  HttpApiSchema.status(400)
);

/** A Campaign cannot combine an A/B test with multilingual locale variants. */
export const CampaignAbLocaleConflictError = CampaignAbLocaleConflict.pipe(
  HttpApiSchema.status(400)
);

/** The Automation cannot be published in its current state. */
export const AutomationNotPublishableError = AutomationNotPublishable.pipe(
  HttpApiSchema.status(409)
);

/** Only a draft Automation that has never been published can be deleted. */
export const AutomationNotDraftError = AutomationNotDraft.pipe(
  HttpApiSchema.status(409)
);

/** Only an active Automation can be paused. */
export const AutomationNotActiveError = AutomationNotActive.pipe(
  HttpApiSchema.status(409)
);

/** Only a paused Automation can be resumed. */
export const AutomationNotPausedError = AutomationNotPaused.pipe(
  HttpApiSchema.status(409)
);

/** An archived Automation cannot be edited, published, paused, or resumed. */
export const AutomationArchivedError = AutomationArchived.pipe(
  HttpApiSchema.status(409)
);

/** No hosted Billing Account with this ID exists. */
export const BillingAccountNotFoundError = BillingAccountNotFound.pipe(
  HttpApiSchema.status(404)
);

/** The hosted Billing Account is in read-only mode; sends, imports, and mutating writes are blocked while reports and exports stay open. */
export const BillingAccountReadOnlyError = BillingAccountReadOnly.pipe(
  HttpApiSchema.status(403)
);

/** Hosted billing is not enabled or its Merchant of Record credentials are not configured on this install. */
export const BillingNotConfiguredError = BillingNotConfigured.pipe(
  HttpApiSchema.status(503)
);

/** The requested Plan, add-on quantity, or portal action isn't allowed for this Billing Account right now. */
export const BillingPlanChangeNotAllowedError =
  BillingPlanChangeNotAllowed.pipe(HttpApiSchema.status(409));

/** The external billing provider could not be reached or returned an unexpected error. */
export const BillingProviderUnavailableError = BillingProviderUnavailable.pipe(
  HttpApiSchema.status(502)
);

/** The hosted Billing Account isn't eligible for a one-time 7-day trial extension. */
export const TrialExtensionNotEligibleError = TrialExtensionNotEligible.pipe(
  HttpApiSchema.status(409)
);

/** The hosted Billing Account has reached its maximum number of Organizations for its Plan and add-ons. */
export const OrganizationLimitReachedError = OrganizationLimitReached.pipe(
  HttpApiSchema.status(409)
);

/** No matching active Organization ownership transfer exists (or the token is invalid, expired, cancelled, or belongs to a different account). */
export const OrganizationTransferNotFoundError =
  OrganizationTransferNotFound.pipe(HttpApiSchema.status(404));

/** An active pending Organization ownership transfer already exists for this Organization. */
export const OrganizationTransferAlreadyPendingError =
  OrganizationTransferAlreadyPending.pipe(HttpApiSchema.status(409));

/** Non-enumerating refusal when the requested receiving email cannot accept an Organization ownership transfer right now. */
export const OrganizationTransferNotEligibleError =
  OrganizationTransferNotEligible.pipe(HttpApiSchema.status(422));

/** The Organization ownership transfer cannot be completed right now due to Billing Account status or Organization suspension. */
export const OrganizationTransferTargetUnavailableError =
  OrganizationTransferTargetUnavailable.pipe(HttpApiSchema.status(409));

/** Purchasing extra 10M/month send-volume blocks above 10M/month requires one-time high-volume verification by an instance admin. */
export const HighVolumeVerificationRequiredError =
  HighVolumeVerificationRequired.pipe(HttpApiSchema.status(409));

/** The hosted Billing Account (or Agency Organization) has reached its monthly send-volume ceiling. */
export const PlanVolumeLimitReachedError = PlanVolumeLimitReached.pipe(
  HttpApiSchema.status(409)
);

/** No active MCP OAuth grant with this ID exists in the Organization. */
export const McpGrantNotFoundError = McpGrantNotFound.pipe(
  HttpApiSchema.status(404)
);

/** No MCP approval request with this ID exists in the Organization. */
export const McpApprovalNotFoundError = McpApprovalNotFound.pipe(
  HttpApiSchema.status(404)
);

/** The MCP approval request has already been decided. */
export const McpApprovalAlreadyDecidedError = McpApprovalAlreadyDecided.pipe(
  HttpApiSchema.status(409)
);

/** The MCP approval request expired before a human acted on it. */
export const McpApprovalExpiredError = McpApprovalExpired.pipe(
  HttpApiSchema.status(409)
);

/** The Campaign or Automation was modified after the MCP approval request was created. */
export const McpApprovalTargetModifiedError = McpApprovalTargetModified.pipe(
  HttpApiSchema.status(409)
);

/** Only a signed-in human member can approve or reject MCP approval requests. */
export const McpHumanApprovalRequiredError = McpHumanApprovalRequired.pipe(
  HttpApiSchema.status(403)
);

/** The OAuth authorization request is malformed or missing PKCE S256. */
export const McpOAuthInvalidRequestError = McpOAuthInvalidRequest.pipe(
  HttpApiSchema.status(400)
);

/** The CIMD client_id URL, metadata document, or redirect_uri is invalid. */
export const McpOAuthInvalidClientError = McpOAuthInvalidClient.pipe(
  HttpApiSchema.status(400)
);

/** One or more requested OAuth scopes are unknown or disallowed. */
export const McpOAuthInvalidScopeError = McpOAuthInvalidScope.pipe(
  HttpApiSchema.status(400)
);

/** No AI writing integration is configured or enabled for this Organization. */
export const AiWritingNotConfiguredError = AiWritingNotConfigured.pipe(
  HttpApiSchema.status(404)
);

/** The configured AI provider could not be reached, timed out, or returned an invalid response. */
export const AiWritingUnavailableError = AiWritingUnavailable.pipe(
  HttpApiSchema.status(502)
);

/** The configured AI provider base URL failed validation or was refused by the outbound guard. */
export const AiWritingUrlBlockedError = AiWritingUrlBlocked.pipe(
  HttpApiSchema.status(400)
);

/** A non-admin member or API key attempted to modify locked brand regions or lock flags. */
export const LockedRegionModificationNotAllowedError =
  LockedRegionModificationNotAllowed.pipe(HttpApiSchema.status(403));

/** Cross-Organization cloning is not permitted for the selected destination Organization. */
export const CrossOrganizationCloneNotAllowedError =
  CrossOrganizationCloneNotAllowed.pipe(HttpApiSchema.status(403));

/** No active public share link exists for this target in the Organization. */
export const PublicShareLinkNotFoundError = PublicShareLinkNotFound.pipe(
  HttpApiSchema.status(404)
);

/** No proofing comment with this ID exists on this target in the Organization. */
export const ProofingCommentNotFoundError = ProofingCommentNotFound.pipe(
  HttpApiSchema.status(404)
);

/** Proofing or live report sharing is unavailable in the target's current state. */
export const ProofingNotAvailableError = ProofingNotAvailable.pipe(
  HttpApiSchema.status(409)
);

/** Enabling this Sunset Policy matches strictly more than 50% of subscribed Contacts and requires `confirmBlastRadius: true`. */
export const SunsetBlastRadiusConfirmationRequiredError =
  SunsetBlastRadiusConfirmationRequired.pipe(HttpApiSchema.status(409));

/** Enabling a `tag_only` Sunset Policy requires a valid `tagId`. */
export const SunsetTagRequiredError = SunsetTagRequired.pipe(
  HttpApiSchema.status(422)
);
