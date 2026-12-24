export {
  BROWSER_EMAIL_INPUT_PATTERN,
  CAPTCHA_FAILED,
  EmailAddress,
  MAX_EMAIL_LENGTH,
  MAX_PASSWORD_LENGTH,
  MAX_PERSON_NAME_LENGTH,
  MIN_PASSWORD_LENGTH,
  NewPassword,
  Password,
  PASSWORD_COMPROMISED,
  PersonName,
  RECENT_SIGN_IN_REQUIRED,
  RECENT_SIGN_IN_WINDOW_MINUTES,
  SIGN_UP_CLOSED,
} from "./account/account.ts";

export { AccountAlreadyExists } from "./account/account-errors.ts";

export { ConfirmStepUpInput } from "./account/confirm-step-up-input.ts";

export { InvalidPassword } from "./account/account-errors.ts";

export { PasswordNotSet } from "./account/account-errors.ts";

export { StepUpConfirmed } from "./account/step-up-confirmed.ts";

export { StepUpStatus } from "./account/step-up-status.ts";

export { AddressBlocked } from "./address-checks/address-errors.ts";

export {
  addressBlockedDetail,
  addressBlockedImportReason,
  addressBlockedSignupMessage,
  AddressCheckSettingsSchema,
  AddressFlagSchema,
  AddressVerificationStatusSchema,
  COMMON_DOMAIN_TYPOS,
  DEFAULT_ADDRESS_CHECK_SETTINGS,
  isRoleAddress,
  splitEmailAddress,
  suggestEmailTypo,
  VENDOR_ADDRESS_FLAGS,
} from "./address-checks/address-checks.ts";

export type {
  AddressCheckAction,
  AddressCheckSettings,
  AddressFlag,
  AddressVerificationStatus,
  EmailTypoSuggestion,
} from "./address-checks/address-checks.ts";

export { AddressVerificationUnavailable } from "./address-checks/address-errors.ts";

export {
  ADDRESS_VERIFICATION_CACHE_DAYS,
  AddressVerificationIntegration,
  AddressVerificationSettingsSchema,
  AddressVerificationVendorSchema,
  ConnectAddressVerificationInput,
  DEFAULT_ADDRESS_VERIFICATION_SETTINGS,
  INTEGRATION_VERIFY_LIMIT,
  IntegrationApiKey,
  UpdateAddressVerificationInput,
} from "./address-checks/integration.ts";

export type {
  AddressVerificationCatchAllAction,
  AddressVerificationInvalidAction,
  AddressVerificationSettings,
  AddressVerificationVendor,
} from "./address-checks/integration.ts";

export { IntegrationNotFound } from "./address-checks/address-errors.ts";

export { InvalidIntegrationApiKey } from "./address-checks/address-errors.ts";

export { isDisposableDomain } from "./address-checks/disposable-domains.ts";

export { CaptchaFailed } from "./account/account-errors.ts";

export { PasswordCompromised } from "./account/account-errors.ts";

export {
  AddedToList,
  MAX_CONTACTS_ADDED_AT_ONCE,
} from "./lists/added-to-list.ts";

export {
  API_KEY_DISPLAY_PREFIX_LENGTH,
  API_KEY_RATE_LIMIT,
  API_KEY_SCOPES,
  API_KEY_TOKEN_PREFIX,
  ApiKey,
  ApiKeyName,
  ApiKeyScopes,
  ApiKeyScopeSchema,
} from "./organizations/api-key.ts";

export type { ApiKeyScope } from "./organizations/api-key.ts";

export { ApiKeyNotFound } from "./organizations/organization-errors.ts";

export { CreatedApiKey } from "./organizations/created-api-key.ts";

export { InsufficientScope } from "./organizations/organization-errors.ts";

export { Campaign } from "./campaigns/campaign.ts";

export {
  CampaignDraft,
  CampaignHtml,
  CampaignLists,
  campaignHtmlBytes,
  CampaignSubject,
  duplicateCampaignSubject,
  ExcludedListIds,
  ExcludedSegmentIds,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_CAMPAIGN_LISTS,
  MAX_CAMPAIGN_SEGMENTS,
} from "./campaigns/campaign-content.ts";

export type { CampaignStatus } from "./campaigns/campaign-content.ts";

export {
  computeSampleSize,
  evaluateDeliveryHealth,
  evaluateSampleHealth,
  exceedsComplaintRateLimit,
  exceedsHardBounceRateLimit,
  formatComplaintRate,
  formatHardBounceRate,
  isAutoPauseReason,
  isFeedbackCapableConnection,
  SAMPLE_FIRST_MAX_SIZE,
  SAMPLE_FIRST_MIN_RECIPIENTS,
  SAMPLE_FIRST_MIN_SIZE,
  SAMPLE_FIRST_RATE,
  SAMPLE_FIRST_WAIT_MINUTES,
} from "./campaigns/campaign-guardrails.ts";

export type { AutoPauseReason } from "./campaigns/campaign-guardrails.ts";

export {
  postalAddressLine,
  withFooterHtml,
  withFooterText,
} from "./campaigns/campaign-footer.ts";

export {
  ScheduleRequest,
  scheduledInstant,
} from "./campaigns/campaign-schedule.ts";

export type { MissedScheduleReason } from "./campaigns/campaign-schedule.ts";

export { CampaignSummary } from "./campaigns/campaign-summary.ts";

export { CampaignNotDraft } from "./campaigns/campaign-errors.ts";

export { CampaignNotSending } from "./campaigns/campaign-errors.ts";

export { CampaignNotFound } from "./campaigns/campaign-errors.ts";

export { CampaignOverview } from "./campaigns/campaign-overview.ts";

export { CampaignPage } from "./campaigns/campaign-page.ts";

export {
  CampaignPreview,
  CampaignPreviewRequest,
  CampaignTestSendRequest,
} from "./campaigns/campaign-preview.ts";

export {
  compileHtmlMergeTags,
  compileSubjectMergeTags,
  MAX_MERGE_TAG_HTML_LENGTH,
  MAX_MERGE_TAG_SUBSTITUTIONS,
  renderCompiledHtmlMergeTags,
  renderCompiledSubjectMergeTags,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  resolveCompiledHtmlMergeTag,
  resolveCompiledHtmlMergeTagValue,
} from "./campaigns/merge-tags.ts";

export type {
  CompiledHtmlMergeTag,
  CompiledHtmlMergeTemplate,
  CompiledSubjectMergeTemplate,
} from "./campaigns/merge-tags.ts";

/**
 * Per-link click summary row included in `CampaignReport.links`.
 *
 * @public
 */
export { CampaignLinkClick } from "./campaigns/campaign-link-click.ts";

export { CampaignReport } from "./campaigns/campaign-report.ts";

/**
 * Per-recipient delivery issue row included in `CampaignDeliveryIssuePage.issues`.
 *
 * @public
 */
export {
  CampaignDeliveryIssue,
  CampaignDeliveryIssueTypeSchema,
} from "./campaigns/campaign-delivery-issue.ts";

export type { CampaignDeliveryIssueType } from "./campaigns/campaign-delivery-issue.ts";

export { CampaignDeliveryIssuePage } from "./campaigns/campaign-delivery-issue-page.ts";

export { NoSubscribedContacts } from "./campaigns/campaign-errors.ts";

/**
 * Shared NUL-byte validation filter applied across persisted free-text schemas.
 *
 * @public
 */
export { noNulCharacters } from "./shared/no-nul-characters.ts";

export { ContactAlreadyExists } from "./contacts/contact-errors.ts";

export { ContactFieldAlreadyExists } from "./contacts/contact-errors.ts";

export { ContactFieldLimitReached } from "./contacts/contact-errors.ts";

export { ContactFieldNotFound } from "./contacts/contact-errors.ts";

export {
  ContactField,
  ContactFieldFilterOperatorSchema,
  ContactFieldFilterValue,
  ContactFieldKey,
  ContactFieldName,
  ContactFieldsInput,
  ContactFieldTypeSchema,
  isValidIsoDate,
  ContactSearch,
  MAX_CONTACT_FIELD_KEY_LENGTH,
  MAX_CONTACT_FIELD_TEXT_LENGTH,
  MAX_CONTACT_FIELDS,
  MAX_CONTACT_SEARCH_LENGTH,
  parseContactFieldFilterValue,
  validateContactFieldValue,
} from "./contacts/contact-field.ts";

export type {
  ContactFieldFilterOperator,
  ContactFields,
  ContactFieldsPatch,
  ContactFieldType,
  ContactFieldValue,
  TypedContactFieldValue,
} from "./contacts/contact-field.ts";

export { ContactNotFound } from "./contacts/contact-errors.ts";

export { ContactImportNotFound } from "./imports/contact-import-errors.ts";

export { ContactImportNotStartable } from "./imports/contact-import-errors.ts";

export {
  ContactImport,
  ContactImportColumnIndex,
  ContactImportFilename,
  ContactImportMappingSchema,
  ContactImportRowDispositionSchema,
  ContactImportSourcePlatformSchema,
  ContactImportStartInput,
  EMPTY_CONTACT_IMPORT_PREVIEW_SUMMARY,
  MAX_CSV_IMPORT_BYTES,
  MAX_CSV_IMPORT_CELL_LENGTH,
  MAX_CSV_IMPORT_COLUMNS,
  MAX_CSV_IMPORT_LISTS,
  MAX_CSV_IMPORT_ROWS,
  MAX_CSV_IMPORT_SAMPLE_ROWS,
  parseCsvFieldValue,
} from "./imports/contact-import.ts";

export { ContactImportVerificationEstimate } from "./imports/contact-import-verification-estimate.ts";

export { ContactImportPage } from "./imports/contact-import-page.ts";

export {
  ContactImportRowNumber,
  ContactImportSkippedRow,
} from "./imports/contact-import-skipped-row.ts";

export { ContactImportSkippedRowPage } from "./imports/contact-import-skipped-row-page.ts";

export type {
  ContactImportMapping,
  ContactImportMappingInput,
  ContactImportPreviewSummary,
  ContactImportRowDisposition,
  ContactImportSourceFile,
  ContactImportSourcePlatform,
} from "./imports/contact-import.ts";

export {
  buildPlatformDispositionIndex,
  classifyMailchimpFileName,
  detectPlatformColumnRoles,
  mergeRowDisposition,
  parseListmonkAttributesCell,
  parsePlatformFieldValue,
  parsePlatformTagsCell,
  resolvePlatformRowDisposition,
  suggestPlatformFieldKey,
} from "./imports/platform-import.ts";

export {
  formatContactCsvHeader,
  formatContactCsvRows,
  formatCsvRow,
} from "./contacts/csv-export.ts";

export type { ContactCsvRow } from "./contacts/csv-export.ts";

export { createCsvStreamParser } from "./imports/csv-parser.ts";

export { InvalidContactImportMapping } from "./imports/contact-import-errors.ts";

export { InvalidCsvFile } from "./imports/contact-import-errors.ts";

export { InvalidContactFieldValue } from "./contacts/contact-errors.ts";

export {
  ContactPage,
  PAGE_SIZE,
  PAGE_TOTAL_CAP,
} from "./contacts/contact-page.ts";

export { Contact, ContactEmail } from "./contacts/contact.ts";

export {
  ConsentEvent,
  EMPTY_CONSENT_PROOF,
  normalizeConsentIp,
  scrubConsentUserAgent,
} from "./contacts/consent-event.ts";

export type {
  ConsentEventAction,
  ConsentEventSource,
  ConsentProof,
} from "./contacts/consent-event.ts";

/**
 * Required by `@repo/contract` declaration portability for `ContactGdprExport.deliveryEvents`.
 *
 * @public
 */
export { ContactDeliveryEvent } from "./contacts/contact-delivery-event.ts";

export {
  ContactEvent,
  EVENT_IDEMPOTENCY_TTL_HOURS,
  EventIdempotencyKey,
  EventName,
  EventProperties,
  EventPropertyKey,
  MAX_EVENT_PROPERTIES_BYTES,
  MAX_EVENT_PROPERTY_KEYS,
} from "./contacts/contact-event.ts";

export type {
  ContactEventSource,
  EventPropertiesRecord,
} from "./contacts/contact-event.ts";

export { ContactEventPage } from "./contacts/contact-event-page.ts";

/**
 * Distinct Event name summary returned by `GET .../events/names`.
 *
 * @public
 */
export { EventNameSummary } from "./contacts/event-name-summary.ts";

export { ContactGdprExport } from "./contacts/contact-gdpr-export.ts";

export { ContactSuppression } from "./contacts/contact-suppression.ts";

/**
 * Required by `@repo/contract` declaration portability for `Contact.engagement`.
 *
 * @public
 */
export { ContactEngagement } from "./contacts/contact-engagement.ts";

export { Count } from "./shared/count.ts";

export { SidebarCounts } from "./organizations/sidebar-counts.ts";

export { CredentialsRequired } from "./providers/provider-errors.ts";

export { DatabaseUnreachable } from "./instance/instance-errors.ts";

export { DnsLookupFailed } from "./sending-domains/sending-domain-errors.ts";

export { Health } from "./instance/health.ts";

export {
  escapeHtml,
  findLastClosingBodyIndex,
  scanHtmlOpenTags,
} from "./shared/html-scan.ts";

export {
  Image,
  ImageContentTypeSchema,
  ImageFilename,
  imagePublicPath,
  imageStorageKey,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_FILENAME_LENGTH,
  sanitizeImageFilename,
  sniffImageContentType,
} from "./images/image.ts";

export type { ImageContentType } from "./images/image.ts";

export { ImageNotFound } from "./images/image-errors.ts";

export { ImagePage } from "./images/image-page.ts";

export { InvalidImageFile } from "./images/image-errors.ts";

export { StorageUnavailable } from "./images/image-errors.ts";

export {
  ApiKeyIdSchema,
  AutomationIdSchema,
  AutomationRunIdSchema,
  AutomationVersionIdSchema,
  BillingAccountIdSchema,
  CampaignIdSchema,
  ContactFieldIdSchema,
  ContactIdSchema,
  ContactImportIdSchema,
  EventIdSchema,
  ImageIdSchema,
  IncomingWebhookIdSchema,
  IntegrationIdSchema,
  InvitationIdSchema,
  ListIdSchema,
  MemberIdSchema,
  newApiKeyId,
  newAutomationId,
  newAutomationRunId,
  newAutomationVersionId,
  newBillingAccountId,
  newCampaignId,
  newContactFieldId,
  newContactId,
  newContactImportId,
  newEventId,
  newImageId,
  newIncomingWebhookDeliveryId,
  newIncomingWebhookId,
  newIncomingWebhookSampleId,
  newIntegrationId,
  newInvitationId,
  newListId,
  newMemberId,
  newOrganizationId,
  newSubscriptionId,
  newSuppressionId,
  newProviderConnectionId,
  newProviderSetupSessionId,
  newSecurityEventId,
  newSegmentId,
  newSendingDomainId,
  newTagId,
  newTemplateId,
  newTransactionalMessageId,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderSetupSessionIdSchema,
  SecurityEventIdSchema,
  SegmentIdSchema,
  SendingDomainIdSchema,
  SuppressionIdSchema,
  TagIdSchema,
  TemplateIdSchema,
  TransactionalMessageIdSchema,
  UserIdSchema,
} from "./ids.ts";

export type {
  ApiKeyId,
  AutomationId,
  AutomationRunId,
  AutomationVersionId,
  BillingAccountId,
  CampaignId,
  ContactFieldId,
  ContactId,
  ContactImportId,
  EventId,
  ImageId,
  IncomingWebhookId,
  IntegrationId,
  InvitationId,
  ListId,
  MemberId,
  OrganizationId,
  ProviderConnectionId,
  ProviderSetupSessionId,
  SecurityEventId,
  SegmentId,
  SendingDomainId,
  SuppressionId,
  TagId,
  TemplateId,
  TransactionalMessageId,
  UserId,
} from "./ids.ts";

export {
  CreateIncomingWebhookInput,
  EMPTY_INCOMING_WEBHOOK_MAPPING,
  INCOMING_WEBHOOK_AUTH_MODES,
  INCOMING_WEBHOOK_CALENDLY_REPLAY_WINDOW_SECONDS,
  INCOMING_WEBHOOK_RATE_LIMIT,
  INCOMING_WEBHOOK_SAMPLE_TTL_HOURS,
  IncomingWebhook,
  IncomingWebhookAuthHeader,
  IncomingWebhookAuthModeSchema,
  IncomingWebhookMappingSchema,
  IncomingWebhookName,
  MAX_INCOMING_WEBHOOK_BODY_BYTES,
  MAX_INCOMING_WEBHOOK_CUSTOM_FIELDS,
  MAX_INCOMING_WEBHOOK_DELIVERIES,
  MAX_INCOMING_WEBHOOK_SAMPLES,
  MAX_INCOMING_WEBHOOK_SECRET_LENGTH,
  MAX_INCOMING_WEBHOOK_TAGS,
  RotateIncomingWebhookSecretInput,
  UpdateIncomingWebhookInput,
} from "./incoming-webhooks/incoming-webhook.ts";

export type {
  IncomingWebhookAuthMode,
  IncomingWebhookDeliveryOutcome,
  IncomingWebhookMapping,
} from "./incoming-webhooks/incoming-webhook.ts";

export { IncomingWebhookDelivery } from "./incoming-webhooks/incoming-webhook-delivery.ts";

export { IncomingWebhookMappingRequired } from "./incoming-webhooks/incoming-webhook-errors.ts";

export { IncomingWebhookNotFound } from "./incoming-webhooks/incoming-webhook-errors.ts";

export { IncomingWebhookSample } from "./incoming-webhooks/incoming-webhook-sample.ts";

export {
  evaluateJsonPath,
  extractJsonPathEntries,
  parseJsonPath,
} from "./shared/json-path.ts";

export type { ExtractedJsonPathEntry, JsonValue } from "./shared/json-path.ts";

export { SignUpPolicySchema } from "./instance/instance.ts";

export { InstanceSettings } from "./instance/instance-settings.ts";

export { InstanceStatus } from "./instance/instance-status.ts";

export { UpdateCheck } from "./instance/update-check.ts";

export { SystemMailerSesAccount } from "./instance/system-mailer-settings.ts";

export type { SystemMailerSettings } from "./instance/system-mailer-settings.ts";

export type { SignUpPolicy } from "./instance/instance.ts";

export { InstanceAdminRequired } from "./instance/instance-errors.ts";

/**
 * Required by `@repo/contract` declaration portability for `List.confirmationEmail`.
 *
 * @public
 */
export { ConfirmationEmail } from "./lists/confirmation-email.ts";

export {
  ConfirmationEmailBody,
  ConfirmationEmailButtonLabel,
  ConfirmationEmailInput,
  ConfirmationEmailSubject,
  confirmationEmailHtml,
  confirmationEmailText,
  DEFAULT_CONFIRMATION_BODY,
  DEFAULT_CONFIRMATION_BUTTON_LABEL,
  DEFAULT_CONFIRMATION_SUBJECT,
} from "./lists/confirmation-email.ts";

export {
  ListInUse,
  ListInUseAutomationSchema,
  ListInUseCampaignSchema,
  ListInUseSegmentSchema,
} from "./lists/list-errors.ts";

export type {
  BlockingAutomationStatus,
  BlockingCampaignStatus,
  ListInUseAutomation,
  ListInUseCampaign,
  ListInUseSegment,
} from "./lists/list-errors.ts";

export { ListNotFound } from "./lists/list-errors.ts";

export { List, ListName } from "./lists/list.ts";

export { SubscriptionNotPending } from "./contacts/contact-errors.ts";

export { OrganizationNotFound } from "./organizations/organization-errors.ts";

export { OrganizationSuspended } from "./organizations/organization-errors.ts";

export { InstanceOrganization } from "./instance/instance-organization.ts";

export {
  hasRole,
  OnboardingGoalSchema,
  Organization,
  OrganizationName,
  PostalAddress,
  RoleSchema,
  SuspensionReason,
  TrackingDomainCheck,
} from "./organizations/organization.ts";

export type { OnboardingGoal } from "./organizations/organization.ts";

export { InsufficientRole } from "./organizations/organization-errors.ts";

export { Member } from "./organizations/member.ts";

export { MemberAlreadyExists } from "./organizations/member-errors.ts";

export { MemberNotFound } from "./organizations/member-errors.ts";

export { LastOwnerRequired } from "./organizations/member-errors.ts";

export {
  INVITATION_LIFETIME_DAYS,
  INVITATION_SEND_LIMIT,
  INVITATION_SIGN_UP_LIMIT,
  Invitation,
  InvitationEmail,
} from "./organizations/invitation.ts";

export { InvitationPreview } from "./organizations/invitation-preview.ts";

export { PendingInvitation } from "./organizations/pending-invitation.ts";

export { InvitationAlreadyExists } from "./organizations/member-errors.ts";

export { InvitationEmailMismatch } from "./organizations/member-errors.ts";

export { InvitationNotFound } from "./organizations/member-errors.ts";

export { PostalAddressRequired } from "./organizations/organization-errors.ts";

export type { Role } from "./organizations/organization.ts";

export { ProviderConnectionNotFound } from "./providers/provider-errors.ts";

export {
  AwsRoleArn,
  awsRoleArnAccountId,
  EmailsPerMinute,
  MailAddress,
  MAX_CREDENTIAL_LENGTH,
  MAX_EMAILS_PER_MINUTE,
  MIN_EMAILS_PER_MINUTE,
  normalizeSender,
  normalizeSenderName,
  ProviderConnectionName,
  Sender,
  SenderInput,
  SenderNameInput,
  SesAccount,
  SesAuthModeSchema,
  SesConfigurationSetName,
  SesCredentials,
  SesRegion,
  SmtpCredentials,
  SmtpHost,
  SmtpPort,
  SmtpSecuritySchema,
  SmtpServer,
  StoredSesCredentials,
} from "./providers/provider-connection.ts";

export type {
  SesAuthMode,
  SmtpSecurity,
} from "./providers/provider-connection.ts";

export {
  DEFAULT_SES_CONFIGURATION_SET,
  SES_SETUP_SESSION_LIMIT,
  SES_SETUP_SESSION_TTL_HOURS,
  SesSetupSession,
} from "./providers/provider-setup-session.ts";

export { SesSetupSessionExpired } from "./providers/provider-errors.ts";

export { SesSetupSessionNotFound } from "./providers/provider-errors.ts";

export {
  MAILGUN_WEBHOOK_SETUP_LIMIT,
  MailgunAccount,
  MailgunConnection,
  MailgunCredentials,
  MailgunRegionSchema,
  MailgunTarget,
  MailgunWebhookSetupResult,
  MailgunWebhookSigningKeyInput,
  StoredMailgunCredentials,
} from "./providers/mailgun-connection.ts";

export { MailgunNotificationsUrl } from "./providers/mailgun-notifications-url.ts";

export type { MailgunRegion } from "./providers/mailgun-connection.ts";

export {
  POSTMARK_STREAM_CREATE_LIMIT,
  POSTMARK_WEBHOOK_SETUP_LIMIT,
  PostmarkAccount,
  PostmarkConnection,
  PostmarkCreatedStream,
  PostmarkCredentials,
  PostmarkMessageStreamId,
  PostmarkStreamName,
  PostmarkStreamTypeSchema,
  PostmarkTarget,
  PostmarkWebhookSecretInput,
  PostmarkWebhookSetupResult,
  StoredPostmarkCredentials,
} from "./providers/postmark-connection.ts";

/**
 * Postmark Message Stream unsubscribe handling mode schema (`"postmark"`, `"custom"`, or `"none"`).
 *
 * @public
 */
export { PostmarkUnsubscribeHandlingSchema } from "./providers/postmark-connection.ts";

export { PostmarkNotificationsUrl } from "./providers/postmark-notifications-url.ts";

export type {
  PostmarkStreamType,
  PostmarkUnsubscribeHandling,
} from "./providers/postmark-connection.ts";

export {
  normalizeSendGridWebhookPublicKey,
  SENDGRID_WEBHOOK_SETUP_LIMIT,
  SendGridAccount,
  SendGridConnection,
  SendGridCredentials,
  SendGridWebhookPublicKey,
  SendGridWebhookPublicKeyInput,
  SendGridWebhookSetupResult,
  StoredSendGridCredentials,
} from "./providers/sendgrid-connection.ts";

export { SendGridNotificationsUrl } from "./providers/sendgrid-notifications-url.ts";

export {
  ProviderConnectionSchema,
  ProviderKindSchema,
} from "./providers/provider-connection-schema.ts";

export type { ProviderKind } from "./providers/provider-connection-schema.ts";

export {
  MailgunAccountInspection,
  MailgunDiscoveredDomain,
  PostmarkAccountInspection,
  PostmarkDiscoveredStream,
  PROVIDER_INSPECT_LIMIT,
  ProviderInspectionResult,
  SendGridAccountInspection,
  SendGridDiscoveredDomain,
  SES_IDENTITY_CREATE_LIMIT,
  SesAccountInspection,
  SesCreatedIdentity,
  SesDiscoveredIdentity,
} from "./providers/provider-inspection.ts";

export type { ProviderConnection } from "./providers/provider-connection-schema.ts";

export { SesConnection } from "./providers/ses-connection.ts";

export { SmtpConnection } from "./providers/smtp-connection.ts";

export { SmtpNotificationsUrl } from "./providers/smtp-notifications-url.ts";

export { SmtpWebhookSigningSecretInput } from "./providers/smtp-webhook.ts";

export {
  DEFAULT_IMAP_FOLDER,
  ImapCredentials,
  ImapSecuritySchema,
  SMTP_BOUNCE_MAILBOX_POLL_LIMIT,
  SMTP_BOUNCE_MAILBOX_VERIFY_LIMIT,
  SmtpBounceMailbox,
  SmtpBounceMailboxInput,
  SmtpBounceMailboxVerifyInput,
} from "./providers/smtp-bounce-mailbox.ts";

export { SmtpBounceMailboxInspection } from "./providers/smtp-bounce-mailbox-inspection.ts";

export { SmtpBouncePollResult } from "./providers/smtp-bounce-poll-result.ts";

export type { ImapSecurity } from "./providers/smtp-bounce-mailbox.ts";

export {
  DASHBOARD_API_RATE_LIMIT,
  RateLimited,
} from "./instance/instance-errors.ts";

export { RecentSignInRequired } from "./account/account-errors.ts";

export {
  SECURITY_EVENT_RETENTION_DAYS,
  SecurityEventKindSchema,
} from "./organizations/security-event.ts";

export type { SecurityEventKind } from "./organizations/security-event.ts";

export { SecurityEventPage } from "./organizations/security-event-page.ts";

export { SendFailed } from "./providers/provider-errors.ts";

export type { SendFailureReason } from "./providers/provider-errors.ts";

export {
  RecipientSuppressed,
  TransactionalSuppressionReasonSchema,
} from "./transactional/transactional-errors.ts";

export type { TransactionalSuppressionReason } from "./transactional/transactional-errors.ts";

export { TransactionalMessageNotFound } from "./transactional/transactional-errors.ts";

export {
  IdempotencyKey,
  SendTransactionalMessageInput,
  TRANSACTIONAL_DNS_CACHE_TTL_MINUTES,
  TRANSACTIONAL_IDEMPOTENCY_TTL_HOURS,
  TransactionalMessage,
  TransactionalMessageStatusSchema,
} from "./transactional/transactional-message.ts";

export { TransactionalMessagePage } from "./transactional/transactional-message-page.ts";

export { TransactionalMessageAccepted } from "./transactional/transactional-message-accepted.ts";

export type {
  SendTransactionalMessagePayload,
  TransactionalMessageStatus,
  TransactionalVariablesValue,
} from "./transactional/transactional-message.ts";

export { InvalidSegmentDefinition } from "./segments/segment-errors.ts";

export {
  collectSegmentReferences,
  MAX_SEGMENT_NAME_LENGTH,
  MAX_SEGMENT_PREDICATES,
  MAX_SEGMENT_RELATIVE_DAYS,
  Segment,
  SegmentDefinitionSchema,
  SegmentDraft,
  SegmentName,
  SegmentPredicateSchema,
  SegmentPreviewRequest,
  validateSegmentFieldPredicate,
} from "./segments/segment.ts";

export { SegmentContactPage } from "./segments/segment-contact-page.ts";

export type {
  SegmentDefinition,
  SegmentMatchMode,
  SegmentPredicate,
  SegmentRuleGroup,
  SegmentRuleItem,
} from "./segments/segment.ts";

export { SegmentInUse } from "./segments/segment-errors.ts";

export { SegmentNotFound } from "./segments/segment-errors.ts";

export { SesNotificationsUrl } from "./providers/ses-notifications-url.ts";

export {
  DkimCheck,
  DkimSelector,
  DmarcCheck,
  DomainName,
  fitsSendingDomainDns,
  MAX_DKIM_SELECTORS,
  NewSendingDomain,
  ReturnPathCheck,
  SendingDomain,
  SendingDomainChanges,
  SendingDomainCheck,
  SpfCheck,
} from "./sending-domains/sending-domain.ts";

export type { DnsHost } from "./sending-domains/sending-domain.ts";

export {
  CLOUDFLARE_DNS_PUSH_LIMIT,
  CloudflareDnsApiToken,
  CloudflareDnsApplied,
  CloudflareDnsPreview,
  CloudflareDnsRecordInput,
  CloudflareDnsResult,
  PlannedDnsAction,
  TrackingDomainCloudflareDnsApplied,
  TrackingDomainCloudflareDnsResult,
} from "./providers/cloudflare-dns.ts";

export type { CloudflareDnsRecordType } from "./providers/cloudflare-dns.ts";

export { SendingDomainAlreadyExists } from "./sending-domains/sending-domain-errors.ts";

export { SendingDomainNameTooLong } from "./sending-domains/sending-domain-errors.ts";

export { SendingDomainNotFound } from "./sending-domains/sending-domain-errors.ts";

export { SendingDomainNotReady } from "./sending-domains/sending-domain-errors.ts";

export { SendingDomainRequired } from "./sending-domains/sending-domain-errors.ts";

export { TrackingDomainRequired } from "./organizations/organization-errors.ts";

export { TrackingDomainUnavailable } from "./organizations/organization-errors.ts";

export { TestEmailSent } from "./shared/test-email-sent.ts";

export { InvalidTemplateContent } from "./templates/template-errors.ts";

export { ContactTagLimitReached } from "./contacts/contact-errors.ts";

/**
 * Required by `@repo/contract` declaration portability for `Contact.tags`.
 *
 * @public
 */
export { ContactTag } from "./tags/contact-tag.ts";

export { ContactsTagged } from "./tags/contacts-tagged.ts";

export { ContactsUntagged } from "./tags/contacts-untagged.ts";

export {
  MAX_CONTACTS_TAGGED_AT_ONCE,
  MAX_TAG_NAME_LENGTH,
  MAX_TAGS_PER_CONTACT,
  MAX_TAGS_PER_ORGANIZATION,
  Tag,
  TagName,
} from "./tags/tag.ts";

export { TagAlreadyExists } from "./tags/tag-errors.ts";

export { TagLimitReached } from "./tags/tag-errors.ts";

export { TagNotFound } from "./tags/tag-errors.ts";

export { TemplateNotFound } from "./templates/template-errors.ts";

export { TemplatePage } from "./templates/template-page.ts";

export { Template } from "./templates/template.ts";

export { TemplateSummary } from "./templates/template-summary.ts";

export {
  CampaignFromTemplateDraft,
  MAX_TEMPLATE_CONTENT_BYTES,
  TemplateDocument,
  TemplateDraft,
  TemplateName,
  templateContentBytes,
} from "./templates/template-content.ts";

export type {
  TemplateDocumentValue,
  TemplateFormat,
} from "./templates/template-content.ts";

export {
  Subscription,
  SubscriptionStatusSchema,
} from "./lists/subscription.ts";

export type { SubscriptionStatus } from "./lists/subscription.ts";

export { SuppressionNotFound } from "./suppressions/suppression-errors.ts";

export { SuppressionNotRemovable } from "./suppressions/suppression-errors.ts";

export { SuppressionPage } from "./suppressions/suppression-page.ts";

export { Suppression } from "./suppressions/suppression.ts";

export { SuppressionReasonSchema } from "./suppressions/suppression-reason.ts";

export type { SuppressionReason } from "./suppressions/suppression-reason.ts";

export {
  MAX_SUPPRESSIONS_ADDED_AT_ONCE,
  SuppressionsAdded,
} from "./suppressions/suppressions-added.ts";

export { ScheduleInPast } from "./campaigns/campaign-errors.ts";

export { SetupClosed } from "./instance/instance-errors.ts";

export { SignInRequired } from "./account/account-errors.ts";

export {
  DEFAULT_SIGNUP_CONFIRMATION_MESSAGE,
  DEFAULT_SIGNUP_SUCCESS_MESSAGE,
  SignupForm,
  SignupFormButtonLabel,
  SignupFormDescription,
  SignupFormHeading,
  SignupFormInput,
  SignupFormSlug,
  SignupFormSuccessMessage,
  signupFormEmbedHtml,
} from "./lists/signup-form.ts";

export type { SignupFormChallenge } from "./lists/signup-form.ts";

export { SignupFormSlugRequired } from "./lists/list-errors.ts";

export { SignupFormSlugTaken } from "./lists/list-errors.ts";

export { SystemMailerFromEnvironment } from "./instance/instance-errors.ts";

export { TelemetryDisabledByEnvironment } from "./instance/instance-errors.ts";

export {
  OnboardingEmailPreferences,
  UpdateOnboardingEmailPreferencesInput,
} from "./account/onboarding-emails.ts";

export type { OnboardingEmailKind } from "./account/onboarding-emails.ts";

export {
  BILLING_PAYMENT_FAILED_EMAIL_SUBJECT,
  billingHighVolumeVerificationEmailContent,
  billingHighVolumeVerificationEmailSubject,
  billingPaymentFailedEmailContent,
  billingReadOnlyReminderEmailContent,
  billingReadOnlyReminderEmailSubject,
  billingUsageAlertEmailContent,
  billingUsageAlertEmailSubject,
  campaignAutoPausedEmailContent,
  campaignAutoPausedEmailSubject,
  EMAIL_LOGO_PATH,
  emailVerificationContent,
  invitationEmailContent,
  invitationEmailSubject,
  MAGIC_LINK_EMAIL_SUBJECT,
  magicLinkEmailContent,
  ONBOARDING_STALLED_NO_ORG_EMAIL_SUBJECT,
  ONBOARDING_WELCOME_EMAIL_SUBJECT,
  onboardingStalledFirstSendEmailContent,
  onboardingStalledFirstSendEmailSubject,
  onboardingStalledNoOrgEmailContent,
  onboardingStalledSetupEmailContent,
  onboardingStalledSetupEmailSubject,
  onboardingTrialEndingEmailContent,
  onboardingTrialEndingEmailSubject,
  onboardingWelcomeEmailContent,
  PASSWORD_RESET_EMAIL_SUBJECT,
  passwordResetEmailContent,
  providerTestEmailContent,
  securityAlertEmailContent,
  securityAlertEmailSubject,
  systemMailerTestEmailContent,
  TEST_EMAIL_LIMIT,
  TEST_EMAIL_SUBJECT,
  VERIFICATION_EMAIL_SUBJECT,
} from "./instance/system-email.ts";

export { Automation } from "./automations/automation.ts";

export { AutomationTestSendRequest } from "./automations/automation-test-send.ts";

export {
  AutomationDefinitionSchema,
  AutomationDraftSchema,
  AutomationStatusSchema,
  AutomationStepSchema,
  AutomationTriggerContextSchema,
  AutomationTriggerSchema,
  collectAutomationReferences,
  MAX_AUTOMATION_HOP_DEPTH,
  MAX_AUTOMATION_STEPS,
  MAX_CONCURRENT_RUNS_PER_CONTACT,
  StepIdSchema,
  validateAutomationDefinition,
} from "./automations/automation-definition.ts";

export type {
  AutomationDefinition,
  AutomationDraft,
  AutomationSendStep,
  AutomationStep,
  AutomationTrigger,
  AutomationTriggerContext,
  BranchComparisonOperator,
  StepId,
} from "./automations/automation-definition.ts";

export { AutomationSummary } from "./automations/automation-summary.ts";

export { AutomationVersion } from "./automations/automation-version.ts";

/**
 * Published Automation version summary included in `AutomationRunPage.versions`.
 *
 * @public
 */
export { AutomationVersionSummary } from "./automations/automation-version-summary.ts";

/**
 * Dry-run simulation request, step outcome, step trace, and result schemas.
 *
 * @public
 */
export {
  AutomationSimulationOutcomeSchema,
  AutomationSimulationRequest,
  AutomationSimulationResult,
  AutomationSimulationStep,
} from "./automations/automation-simulation.ts";

export {
  AutomationRun,
  AutomationRunStatusSchema,
} from "./automations/automation-run.ts";

export type { AutomationRunStatus } from "./automations/automation-run.ts";

export { AutomationRunPage } from "./automations/automation-run-page.ts";

export { AutomationRunStep } from "./automations/automation-run-step.ts";

export type { AutomationRunStepStatus } from "./automations/automation-run-step.ts";

export { AutomationStepCount } from "./automations/automation-step-count.ts";

export { AutomationArchived } from "./automations/automation-errors.ts";

export { AutomationInvalidDefinition } from "./automations/automation-errors.ts";

export { AutomationNotActive } from "./automations/automation-errors.ts";

export { AutomationNotDraft } from "./automations/automation-errors.ts";

export { AutomationNotFound } from "./automations/automation-errors.ts";

export { AutomationNotPaused } from "./automations/automation-errors.ts";

export { AutomationNotPublishable } from "./automations/automation-errors.ts";

export { AutomationRunNotFound } from "./automations/automation-errors.ts";

export { AutomationVersionNotFound } from "./automations/automation-errors.ts";

export { isLikelyMachineOpen } from "./campaigns/machine-open.ts";

export {
  BillingIntervalSchema,
  BillingStatusSchema,
  billingUsagePeriodFor,
  CreateBillingCheckoutInput,
  ExtraOrganizations,
  ExtraVolumeBlocks,
  hasReachedUsageThreshold,
  monthlySendLimitFor,
  organizationLimitFor,
  PAST_DUE_GRACE_DAYS,
  perOrganizationMonthlySendLimitFor,
  PlanSchema,
  READ_ONLY_RETENTION_DAYS,
  SetBillingAccountBetaInput,
  SetBillingAccountHighVolumeVerificationInput,
  softBufferLimitFor,
  TRIAL_DURATION_DAYS,
  TRIAL_EXTENSION_DAYS,
  UpdateBillingPlanInput,
} from "./billing/billing.ts";

export { BillingAccount } from "./billing/billing-account.ts";

export { BillingCheckoutSession } from "./billing/billing-checkout-session.ts";

export { BillingPortalSession } from "./billing/billing-portal-session.ts";

export { InstanceBillingAccount } from "./billing/instance-billing-account.ts";

export { AgencyOrganizationUsage } from "./billing/agency-organization-usage.ts";

export { OrganizationBilling } from "./billing/organization-billing.ts";

export { OrganizationBillingUsage } from "./billing/organization-billing-usage.ts";

export type {
  BillingInterval,
  BillingProviderKind,
  BillingStatus,
  Plan,
  ReadOnlyReminderDay,
  UsageAlertThreshold,
} from "./billing/billing.ts";

export { BillingAccountNotFound } from "./billing/billing-errors.ts";

export { BillingAccountReadOnly } from "./billing/billing-errors.ts";

export { BillingNotConfigured } from "./billing/billing-errors.ts";

export { BillingPlanChangeNotAllowed } from "./billing/billing-errors.ts";

export { BillingProviderUnavailable } from "./billing/billing-errors.ts";

export { HighVolumeVerificationRequired } from "./billing/billing-errors.ts";

export { OrganizationLimitReached } from "./organizations/organization-errors.ts";

export { PlanVolumeLimitReached } from "./billing/billing-errors.ts";

export { TrialExtensionNotEligible } from "./billing/billing-errors.ts";

export type { PlanVolumeLimitScope } from "./billing/billing-errors.ts";
