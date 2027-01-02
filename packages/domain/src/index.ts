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

export {
  AccountAlreadyExists,
  CaptchaFailed,
  InvalidPassword,
  PasswordCompromised,
  PasswordNotSet,
  RecentSignInRequired,
  SignInRequired,
  TwoFactorSignInRequired,
} from "./account/account-errors.ts";

export {
  ConfirmStepUpInput,
  StepUpConfirmed,
  StepUpStatus,
} from "./account/step-up.ts";

export {
  AddressBlocked,
  AddressVerificationUnavailable,
  IntegrationNotFound,
  InvalidIntegrationApiKey,
} from "./address-checks/address-errors.ts";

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

export { isDisposableDomain } from "./address-checks/disposable-domains.ts";

export {
  AddedToList,
  MAX_CONTACTS_ADDED_AT_ONCE,
} from "./lists/added-to-list.ts";

export {
  AcquisitionAttributionSchema,
  buildAcquisitionAttribution,
  sanitizeLandingPath,
  sanitizeReferrerHost,
  SelfReportedSource,
} from "./organizations/acquisition-attribution.ts";

export type { AcquisitionAttribution } from "./organizations/acquisition-attribution.ts";

export {
  API_KEY_DISPLAY_PREFIX_LENGTH,
  API_KEY_RATE_LIMIT,
  API_KEY_SCOPES,
  API_KEY_TOKEN_PREFIX,
  ApiKey,
  ApiKeyName,
  ApiKeyScopes,
  ApiKeyScopeSchema,
  CreatedApiKey,
} from "./organizations/api-key.ts";

export type { ApiKeyScope } from "./organizations/api-key.ts";

export {
  ApiKeyNotFound,
  InsufficientRole,
  InsufficientScope,
  OrganizationLimitReached,
  OrganizationNotFound,
  OrganizationSuspended,
  OrganizationTwoFactorRequired,
  PostalAddressRequired,
  PublicPagesDomainMatchesTrackingDomain,
  PublicPagesDomainRequired,
  PublicPagesDomainUnavailable,
  TrackingDomainRequired,
  TrackingDomainUnavailable,
  TwoFactorEnrollmentRequired,
} from "./organizations/organization-errors.ts";

export {
  PublicPagesDomainName,
  PublicPagesDomainStatus,
} from "./organizations/public-pages-domain.ts";

export type { PublicPagesDomainState } from "./organizations/public-pages-domain.ts";

export {
  Campaign,
  CampaignOverview,
  CampaignPage,
  CampaignPreview,
  CampaignPreviewRequest,
  CampaignSummary,
  CampaignTestSendRequest,
} from "./campaigns/campaign.ts";

export {
  CampaignDraft,
  CampaignHtml,
  campaignHtmlBytes,
  CampaignMarkdown,
  CampaignPreheader,
  CampaignRecipientCountQuery,
  CampaignSubject,
  CampaignUpdateDraft,
  duplicateCampaignSubject,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_CAMPAIGN_LISTS,
  MAX_CAMPAIGN_PREHEADER_LENGTH,
  MAX_CAMPAIGN_SEGMENTS,
  utf8ByteLength,
} from "./campaigns/campaign-content.ts";

export type { CampaignFormat } from "./campaigns/campaign-content.ts";

export {
  applyUtmParametersToHtml,
  applyUtmParametersToText,
  applyUtmParametersToUrl,
  normalizeUtmConfig,
  UtmConfigSchema,
  UtmParamValue,
} from "./campaigns/utm-config.ts";

export type { UtmConfig } from "./campaigns/utm-config.ts";

export {
  analyzeEmailPreflight,
  CampaignPreflightRequest,
  EmailPreflightReport,
} from "./campaigns/email-preflight.ts";

export type {
  EmailPreflightIssue,
  PreflightCategory,
} from "./campaigns/email-preflight.ts";

export {
  normalizePreheaderText,
  withPreheaderHtml,
} from "./campaigns/campaign-preheader.ts";

export {
  estimateDeliveredEmailSize,
  GMAIL_CLIP_LIMIT_BYTES,
} from "./campaigns/email-clip-meter.ts";

export { lintAppleIntelligenceOpening } from "./campaigns/apple-intelligence-lint.ts";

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
  buildWarmupDayBatchPlan,
  CampaignWarmupRamp,
  CampaignWarmupRampInput,
  effectiveWarmupSampleSize,
  formatWarmupRampSchedule,
  parseCustomWarmupLimits,
  resolveWarmupRamp,
  WARMUP_RAMP_PRESETS,
  warmupCurrentDayLimitFor,
  warmupDayMaxBatch,
} from "./campaigns/campaign-warmup.ts";

export type {
  WarmupDayBatchPlan,
  WarmupRampPreset,
} from "./campaigns/campaign-warmup.ts";

export {
  normalizeLegalFooter,
  postalAddressLine,
  withDocumentLocaleHtml,
  withFooterHtml,
  withFooterText,
} from "./campaigns/campaign-footer.ts";

export { RECIPIENT_CONFIRMATION_EMAIL_COPY } from "./i18n/confirmation-email-copy.ts";

export { privacyNoticeLabelsFor } from "./i18n/privacy-notice-copy.ts";

export { RECIPIENT_EMAIL_FOOTER_COPY } from "./i18n/email-footer-copy.ts";

export {
  DEFAULT_RECIPIENT_LOCALE,
  GERMAN_IMPRESSUM_TEMPLATE,
  isRtlLocale,
  LegalFooter,
  normalizeRecipientLocale,
  OptionalLegalFooter,
  RECIPIENT_LOCALE_CATALOG,
  RECIPIENT_LOCALE_INFO,
  RECIPIENT_LOCALES,
  RecipientLocaleSchema,
  resolveRecipientLocale,
  resolveRecipientLocaleVariant,
  textDirectionOf,
} from "./i18n/recipient-locales.ts";

export type { RecipientLocale } from "./i18n/recipient-locales.ts";

export {
  CampaignLocaleVariant,
  CampaignLocaleVariantContent,
  CampaignLocaleVariantInput,
  CampaignLocaleVariantSummary,
  hasValidLocaleVariantKeys,
  LocalePreflightBreakdownEntry,
  LocalePreflightReadinessEntry,
  MAX_LOCALE_VARIANTS,
  TemplateLocaleVariant,
  TemplateLocaleVariantInput,
} from "./i18n/locale-variants.ts";

export type {
  CampaignLocaleVariantInputValue,
  TemplateLocaleVariantInputValue,
} from "./i18n/locale-variants.ts";

export {
  scheduledInstant,
  ScheduleRequest,
} from "./campaigns/campaign-schedule.ts";

export type { MissedScheduleReason } from "./campaigns/campaign-schedule.ts";

export {
  AB_TEST_DEFAULT_EVALUATION_HOURS,
  AB_TEST_DEFAULT_SAMPLE_PERCENT,
  AB_TEST_RECOMMENDED_PER_VARIANT,
  AbVariantIdSchema,
  assessAbTestResultConfidence,
  assessAbTestSamplePower,
  CampaignAbHoldoutReport,
  CampaignAbReport,
  CampaignAbState,
  CampaignAbTest,
  CampaignAbTestInput,
  CampaignAbTestSummary,
  CampaignAbVariantContent,
  CampaignAbVariantReport,
  CampaignAbVariantSummary,
  computeAbTestSplit,
  computeVerifiedHumanCtr,
  deriveAbTestPhase,
  minimumRecipientsForAbTest,
  PickAbWinnerInput,
  selectAbTestWinner,
  StoredAbSummary,
} from "./campaigns/campaign-ab-test.ts";

export type {
  AbTestAxis,
  AbTestWinningMetric,
  AbVariantId,
  AbVariantTieBreakStats,
} from "./campaigns/campaign-ab-test.ts";

export {
  AbTestAudienceTooSmall,
  AbTestClickTrackingRequired,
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
  NoSubscribedContacts,
  ScheduleInPast,
} from "./campaigns/campaign-errors.ts";

export {
  compileHtmlMergeTags,
  compileSubjectMergeTags,
  compileTextMergeTags,
  hasLiquidSyntax,
  MAX_MERGE_TAG_HTML_LENGTH,
  MAX_MERGE_TAG_SUBSTITUTIONS,
  renderCompiledHtmlMergeTags,
  renderCompiledSubjectMergeTags,
  renderCompiledTextMergeTags,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  renderMergeTagsText,
  resolveCompiledHtmlMergeTag,
  resolveCompiledHtmlMergeTagValue,
} from "./campaigns/merge-tags.ts";

/**
 * Safe bounded Liquid-subset syntax validator and runtime budget constants.
 *
 * @public
 */
export {
  MAX_LIQUID_AST_NODES,
  MAX_LIQUID_CONDITION_TOKENS,
  MAX_LIQUID_DIAGNOSTICS,
  MAX_LIQUID_EXPR_DEPTH,
  MAX_LIQUID_FILTERS_PER_TAG,
  MAX_LIQUID_LOOP_DEPTH,
  MAX_LIQUID_LOOP_ITEMS,
  MAX_LIQUID_NESTING_DEPTH,
  MAX_LIQUID_OPERATIONS,
  MAX_LIQUID_PATH_SEGMENTS,
  MAX_LIQUID_TOTAL_ITERATIONS,
  validateLiquidSyntax,
} from "./campaigns/merge-tags.ts";

export type {
  CompiledHtmlMergeTag,
  CompiledHtmlMergeTemplate,
  CompiledSubjectMergeTemplate,
  CompiledTextMergeTemplate,
  MergeTagEventData,
  MergeTagEventValue,
} from "./campaigns/merge-tags.ts";

/**
 * Liquid syntax validation diagnostic types and render context.
 *
 * @public
 */
export type {
  LiquidDiagnostic,
  LiquidDiagnosticCode,
  LiquidValidationResult,
  MergeTagContext,
} from "./campaigns/merge-tags.ts";

export {
  CampaignDeliveryIssuePage,
  CampaignIspBreakdown,
  CampaignReport,
} from "./campaigns/campaign-report.ts";

export {
  classifyMailboxProvider,
  evaluateIspSpike,
} from "./campaigns/mailbox-provider.ts";

export type { MailboxProvider } from "./campaigns/mailbox-provider.ts";

export {
  checkMarketingTransactionalDomainOverlap,
  formatMarketingListId,
} from "./campaigns/list-id.ts";

/**
 * Per-link click summary row included in `CampaignReport.links`.
 *
 * @public
 */
export { CampaignLinkClick } from "./campaigns/campaign-report.ts";

/**
 * Per-recipient delivery issue row included in `CampaignDeliveryIssuePage.issues`.
 *
 * @public
 */
export {
  CampaignDeliveryIssue,
  CampaignDeliveryIssueTypeSchema,
} from "./campaigns/campaign-report.ts";

export type { CampaignDeliveryIssueType } from "./campaigns/campaign-report.ts";

/**
 * Shared NUL-byte validation filter applied across persisted free-text schemas.
 *
 * @public
 */
export { emailBreakPoints } from "./shared/email-break-points.ts";

export { noNulCharacters } from "./shared/no-nul-characters.ts";

export {
  ContactAlreadyExists,
  ContactFieldAlreadyExists,
  ContactFieldLimitReached,
  ContactFieldNotFound,
  ContactNotFound,
  ContactTagLimitReached,
  InvalidContactFieldValue,
  InvalidConsentExpiry,
  SubscriptionNotFound,
  SubscriptionNotPending,
  SubscriptionNotSubscribed,
} from "./contacts/contact-errors.ts";

export {
  ContactField,
  ContactFieldFilterOperatorSchema,
  ContactFieldFilterValue,
  ContactFieldKey,
  ContactFieldName,
  ContactFieldsInput,
  ContactFieldTypeSchema,
  ContactSearch,
  isValidIsoDate,
  MAX_CONTACT_FIELD_KEY_LENGTH,
  MAX_CONTACT_FIELD_TEXT_LENGTH,
  MAX_CONTACT_FIELDS,
  MAX_CONTACT_SEARCH_LENGTH,
  NewContactFieldKey,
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

export {
  ContactImportNotFound,
  ContactImportNotStartable,
  InvalidContactImportMapping,
  InvalidCsvFile,
  LiveImportFailed,
} from "./imports/contact-import-errors.ts";

export {
  isLiveImportPlatform,
  KitApiKeyInput,
  ListmonkApiTokenInput,
  ListmonkBaseUrl,
  ListmonkUsername,
  LIVE_IMPORT_LISTS_LIMIT,
  LiveImportListsInput,
  LiveImportListsResponse,
  LiveImportPullInput,
  LiveImportSource,
  MailchimpApiKeyInput,
  normalizeLiveImportSourceName,
  parseKitApiKey,
  parseListmonkBaseUrl,
  parseMailchimpApiKey,
} from "./imports/live-import.ts";

export type {
  LiveImportListsRequest,
  LiveImportPlatform,
  LiveImportPullRequest,
} from "./imports/live-import.ts";

export {
  ContactImport,
  ContactImportColumnIndex,
  ContactImportFilename,
  ContactImportMappingSchema,
  ContactImportPage,
  ContactImportRowDispositionSchema,
  ContactImportRowNumber,
  ContactImportSkippedRowPage,
  ContactImportSourcePlatformSchema,
  ContactImportStartInput,
  ContactImportVerificationEstimate,
  EMPTY_CONTACT_IMPORT_PREVIEW_SUMMARY,
  MAX_CSV_IMPORT_BYTES,
  MAX_CSV_IMPORT_CELL_LENGTH,
  MAX_CSV_IMPORT_COLUMNS,
  MAX_CSV_IMPORT_LISTS,
  MAX_CSV_IMPORT_ROWS,
  MAX_CSV_IMPORT_SAMPLE_ROWS,
  parseCsvFieldValue,
} from "./imports/contact-import.ts";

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
  formatContactImportSkippedRowCsvHeader,
  formatContactImportSkippedRowCsvRows,
  formatCsvRow,
  formatSkippedRowsCsvFilename,
  formatSuppressionCsvHeader,
  formatSuppressionCsvRows,
} from "./contacts/csv-export.ts";

export type {
  ContactCsvRow,
  ContactImportSkippedRowCsvRow,
  SuppressionCsvRow,
} from "./contacts/csv-export.ts";

export { createCsvStreamParser } from "./imports/csv-parser.ts";

export {
  Contact,
  ContactEmail,
  ContactGdprExport,
  ContactPage,
  ContactSuppression,
  PAGE_SIZE,
  PAGE_TOTAL_CAP,
} from "./contacts/contact.ts";

/**
 * Required by `@repo/contract` declaration portability for `ContactGdprExport.deliveryEvents`.
 *
 * @public
 */
export { ContactDeliveryEvent } from "./contacts/contact.ts";

/**
 * Required by `@repo/contract` declaration portability for `Contact.engagement`.
 *
 * @public
 */
export { ContactEngagement } from "./contacts/contact.ts";

export {
  canonicalizeConsentArtifactPayload,
  ConsentArtifactPayloadSchema,
  ConsentUtmSchema,
  normalizeConsentUtm,
} from "./contacts/consent-artifact.ts";

export type {
  ConsentArtifactCollectedField,
  ConsentArtifactPayload,
  ConsentUtm,
} from "./contacts/consent-artifact.ts";

export {
  ConsentEvent,
  ConsentEventMetadataSchema,
  ConsentExternalRef,
  ConsentManagerId,
  EMPTY_CONSENT_PROOF,
  normalizeConsentIp,
  scrubConsentUserAgent,
} from "./contacts/consent-event.ts";

export {
  CONSENT_MANAGER_REPLAY_WINDOW_SECONDS,
  CONSENT_MANAGER_SECRET_PREFIX,
  CONSENT_MANAGER_SIGNATURE_HEADER,
  CONSENT_MANAGER_TIMESTAMP_HEADER,
  ConsentManagerWithdrawalReceipt,
  ConsentManagerWithdrawalRequest,
  MAX_CONSENT_MANAGER_WITHDRAWAL_BODY_BYTES,
} from "./contacts/consent-manager.ts";

export type { ConsentManagerWithdrawalRequestValue } from "./contacts/consent-manager.ts";

export type {
  ConsentEventAction,
  ConsentEventSource,
  ConsentProof,
} from "./contacts/consent-event.ts";

export {
  ContactTimelineCategorySchema,
  ContactTimelineCursor,
  ContactTimelineLimit,
  ContactTimelinePage,
  DEFAULT_TIMELINE_PAGE_SIZE,
  formatContactTimelineCursor,
  MAX_TIMELINE_PAGE_SIZE,
  parseContactTimelineCursor,
} from "./contacts/contact-timeline.ts";

export type {
  ContactTimelineCategory,
  ContactTimelineItem,
  ParsedTimelineCursor,
} from "./contacts/contact-timeline.ts";

export {
  normalizeSegmentEventName,
  normalizeSegmentTraitKey,
  resolveSegmentIdentifyTarget,
  resolveSegmentTrackTarget,
  sanitizeSegmentTrackProperties,
  SegmentIdentifyPayload,
  SegmentTrackPayload,
} from "./contacts/segment-compat.ts";

export {
  ContactEvent,
  ContactEventPage,
  EVENT_IDEMPOTENCY_TTL_HOURS,
  EventIdempotencyKey,
  EventName,
  EventProperties,
  EventPropertyKey,
  MAX_EVENT_PROPERTIES_BYTES,
  MAX_EVENT_PROPERTY_KEYS,
} from "./contacts/contact-event.ts";

/**
 * Distinct Event name summary returned by `GET .../events/names`.
 *
 * @public
 */
export { EventNameSummary } from "./contacts/contact-event.ts";

export type {
  ContactEventSource,
  EventPropertiesRecord,
} from "./contacts/contact-event.ts";

export { Count } from "./shared/count.ts";

/**
 * Resolves uploaded `/images/...` paths against the operator `PublicPagesUrl` origin.
 *
 * @public
 */
export { absolutizePublicAssetUrl } from "./organizations/brand-kit.ts";

export {
  BRAND_KIT_FONT_FAMILIES,
  BRAND_KIT_FONT_LABELS,
  BRAND_KIT_MAX_HTML_KB_PRESETS,
  BrandKitSchema,
  DEFAULT_BRAND_KIT,
  DEFAULT_BRAND_KIT_MAX_HTML_KB,
  isSafeBrandLogoUrl,
  MAX_BRAND_KIT_SOCIAL_LINKS,
  resolveBrandKitStyles,
} from "./organizations/brand-kit.ts";

export type { BrandKit } from "./organizations/brand-kit.ts";

export {
  ALLOWED_SNOOZE_PRESET_DAYS,
  ConsentManagerSecretRotated,
  ConsentManagerSecretStatus,
  DEFAULT_SNOOZE_PRESETS_DAYS,
  DEFAULT_TRANSACTIONAL_BODY_RETENTION_DAYS,
  GrievanceOfficerContact,
  grievanceOfficerHref,
  hasRole,
  isValidPrivacyNoticeUrl,
  MAX_TRANSACTIONAL_BODY_RETENTION_DAYS,
  MIN_TRANSACTIONAL_BODY_RETENTION_DAYS,
  OnboardingGoalSchema,
  OptionalGrievanceOfficerContact,
  OptionalPrivacyNoticeUrl,
  Organization,
  OrganizationName,
  OrganizationTwoFactorPolicy,
  PostalAddress,
  PreferenceCenterSettingsInput,
  PrivacyNoticeUrl,
  RoleSchema,
  SidebarCounts,
  SnoozePresetDaySchema,
  SuspensionReason,
  TrackingDomainCheck,
  TransactionalBodyRetentionDays,
} from "./organizations/organization.ts";

export {
  parseCsvTrackingConsentValue,
  resolveEffectiveTrackingConsent,
  TrackingPrivacyProfileSchema,
} from "./organizations/tracking-privacy.ts";

export type { TrackingPrivacyProfile } from "./organizations/tracking-privacy.ts";

export type {
  OnboardingGoal,
  Role,
  SnoozePresetDay,
} from "./organizations/organization.ts";

export {
  CredentialsRequired,
  DomainConnectStateInvalid,
  DomainConnectUnavailable,
  ProviderConnectionNotFound,
  SendFailed,
  SesSetupSessionExpired,
  SesSetupSessionNotFound,
} from "./providers/provider-errors.ts";

export {
  DOMAIN_CONNECT_LIMIT,
  DOMAIN_CONNECT_SENDING_SERVICE_ID,
  DOMAIN_CONNECT_STATE_TTL_MINUTES,
  DOMAIN_CONNECT_TRACKING_SERVICE_ID,
  DomainConnectDiscovery,
  DomainConnectStartResult,
  DomainConnectStateToken,
  SendingDomainConnectCompleteResult,
  TrackingDomainConnectCompleteResult,
} from "./providers/domain-connect.ts";

export type { SendFailureReason } from "./providers/provider-errors.ts";

export {
  DASHBOARD_API_RATE_LIMIT,
  DatabaseUnreachable,
  InstanceAdminRequired,
  RateLimited,
  SetupClosed,
  SystemMailerFromEnvironment,
  TelemetryDisabledByEnvironment,
} from "./instance/instance-errors.ts";

export {
  DnsLookupFailed,
  SendingDomainAlreadyExists,
  SendingDomainNameTooLong,
  SendingDomainNotFound,
  SendingDomainNotReady,
  SendingDomainRequired,
} from "./sending-domains/sending-domain-errors.ts";

export {
  Health,
  InstanceOrganization,
  InstanceSettings,
  InstanceStatus,
  SignUpPolicySchema,
  SystemMailerSesAccount,
  UpdateCheck,
} from "./instance/instance.ts";

export type {
  AuthCaptchaProvider,
  ImageStorageBackend,
  SignUpPolicy,
  SystemMailerSettings,
} from "./instance/instance.ts";

export {
  escapeHtml,
  findLastClosingBodyIndex,
  scanHtmlOpenTags,
} from "./shared/html-scan.ts";

export {
  Image,
  ImageContentTypeSchema,
  ImageFilename,
  ImagePage,
  imagePublicPath,
  imageStorageKey,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_FILENAME_LENGTH,
  sanitizeImageFilename,
  sniffImageContentType,
} from "./images/image.ts";

export type { ImageContentType } from "./images/image.ts";

export {
  ImageNotFound,
  InvalidImageFile,
  StorageUnavailable,
} from "./images/image-errors.ts";

export {
  ApiKeyIdSchema,
  AutomationIdSchema,
  AutomationRunIdSchema,
  AutomationVersionIdSchema,
  BillingAccountIdSchema,
  CampaignIdSchema,
  ConsentArtifactIdSchema,
  ContactFieldIdSchema,
  ContactIdSchema,
  ContactImportIdSchema,
  ContentBlockIdSchema,
  EventIdSchema,
  ImageIdSchema,
  IncomingWebhookIdSchema,
  IntegrationIdSchema,
  InvitationIdSchema,
  ListIdSchema,
  MemberIdSchema,
  newApiKeyId,
  newAutomationDeliveryId,
  newAutomationId,
  newAutomationRunId,
  newAutomationVersionId,
  newBillingAccountId,
  newCampaignId,
  newConsentArtifactId,
  newContactFieldId,
  newContactId,
  newContactImportId,
  newContentBlockId,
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
  newOrganizationTransferId,
  OrganizationTransferIdSchema,
  newOutboundWebhookDeliveryId,
  newOutboundWebhookId,
  newProviderConnectionId,
  newProviderSetupSessionId,
  newProviderWebhookDeliveryId,
  newSecurityEventId,
  newSegmentId,
  newSendingDomainId,
  newSubscriptionId,
  newSuppressionId,
  newTagId,
  newTemplateId,
  newTemplateVersionId,
  newTransactionalMessageId,
  OrganizationIdSchema,
  OutboundWebhookDeliveryIdSchema,
  OutboundWebhookIdSchema,
  ProviderConnectionIdSchema,
  ProviderSetupSessionIdSchema,
  ProviderWebhookDeliveryIdSchema,
  SecurityEventIdSchema,
  SegmentIdSchema,
  SendingDomainIdSchema,
  SuppressionIdSchema,
  TagIdSchema,
  TemplateIdSchema,
  TemplateVersionIdSchema,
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
  ContentBlockId,
  EventId,
  ImageId,
  IncomingWebhookId,
  IntegrationId,
  InvitationId,
  ListId,
  MemberId,
  OrganizationId,
  OutboundWebhookDeliveryId,
  OutboundWebhookId,
  ProviderConnectionId,
  ProviderSetupSessionId,
  ProviderWebhookDeliveryId,
  SecurityEventId,
  SegmentId,
  SendingDomainId,
  SuppressionId,
  TagId,
  TemplateId,
  TemplateVersionId,
  TransactionalMessageId,
  UserId,
} from "./ids.ts";

export {
  CreateIncomingWebhookInput,
  EMPTY_INCOMING_WEBHOOK_MAPPING,
  INCOMING_WEBHOOK_AUTH_MODES,
  INCOMING_WEBHOOK_DEDUP_TTL_DAYS,
  INCOMING_WEBHOOK_RATE_LIMIT,
  INCOMING_WEBHOOK_REPLAY_WINDOW_SECONDS,
  INCOMING_WEBHOOK_SAMPLE_TTL_HOURS,
  IncomingWebhook,
  IncomingWebhookAuthHeader,
  IncomingWebhookAuthModeSchema,
  IncomingWebhookDelivery,
  IncomingWebhookMappingInputSchema,
  IncomingWebhookMappingSchema,
  IncomingWebhookName,
  IncomingWebhookSafeHeader,
  IncomingWebhookSample,
  IncomingWebhookSourceEvent,
  hasNoAuthHeaderConflict,
  isSensitiveIncomingWebhookHeader,
  MAX_INCOMING_WEBHOOK_BODY_BYTES,
  MAX_INCOMING_WEBHOOK_CUSTOM_FIELDS,
  MAX_INCOMING_WEBHOOK_DEDUP_ID_LENGTH,
  MAX_INCOMING_WEBHOOK_DELIVERIES,
  MAX_INCOMING_WEBHOOK_DELIVERY_DETAIL_LENGTH,
  MAX_INCOMING_WEBHOOK_EVENT_RULES,
  MAX_INCOMING_WEBHOOK_FALLBACK_EMAIL_PATHS,
  MAX_INCOMING_WEBHOOK_SAMPLES,
  MAX_INCOMING_WEBHOOK_SECRET_LENGTH,
  MAX_INCOMING_WEBHOOK_TAGS,
  normalizeIncomingWebhookMapping,
  RotateIncomingWebhookSecretInput,
  UpdateIncomingWebhookInput,
} from "./incoming-webhooks/incoming-webhook.ts";

export type {
  IncomingWebhookAuthMode,
  IncomingWebhookDeduplication,
  IncomingWebhookDeliveryOutcome,
  IncomingWebhookEventRouting,
  IncomingWebhookEventRule,
  IncomingWebhookMapping,
  IncomingWebhookMappingInput,
  IncomingWebhookValueSource,
} from "./incoming-webhooks/incoming-webhook.ts";

export {
  IncomingWebhookMappingRequired,
  IncomingWebhookNotFound,
} from "./incoming-webhooks/incoming-webhook-errors.ts";

export {
  CreatedOutboundWebhook,
  CreateOutboundWebhookInput,
  FailedJobsResponse,
  FailedJobSummary,
  MAX_OUTBOUND_WEBHOOK_ATTEMPTS,
  MAX_OUTBOUND_WEBHOOK_DESCRIPTION_LENGTH,
  MAX_OUTBOUND_WEBHOOKS_PER_ORG,
  OUTBOUND_WEBHOOK_DELIVERY_STATUSES,
  OUTBOUND_WEBHOOK_EVENTS,
  OUTBOUND_WEBHOOK_REQUEST_TIMEOUT_MS,
  OUTBOUND_WEBHOOK_RESPONSE_SNIPPET_MAX_BYTES,
  OUTBOUND_WEBHOOK_SECRET_PREFIX,
  OutboundWebhook,
  OutboundWebhookDelivery,
  OutboundWebhookDeliveryEventSchema,
  OutboundWebhookDeliveryPage,
  OutboundWebhookDeliveryStatusSchema,
  parseOutboundWebhookUrl,
  PROVIDER_WEBHOOK_DELIVERY_STATUSES,
  PROVIDER_WEBHOOK_PROVIDERS,
  ProviderWebhookDelivery,
  ProviderWebhookDeliveryPage,
  ProviderWebhookDeliveryStatusSchema,
  ProviderWebhookProviderSchema,
  RetryFailedJobInput,
  RetryFailedJobResult,
  UpdateOutboundWebhookInput,
} from "./outbound-webhooks/outbound-webhook.ts";

export type {
  FailedJobKind,
  OutboundWebhookDeliveryEvent,
  OutboundWebhookDeliveryStatus,
  OutboundWebhookEvent,
  ProviderWebhookDeliveryStatus,
  ProviderWebhookProvider,
} from "./outbound-webhooks/outbound-webhook.ts";

export {
  FailedJobNotRetryable,
  OutboundWebhookDeliveryNotFound,
  OutboundWebhookDeliveryNotRetryable,
  OutboundWebhookLimitReached,
  OutboundWebhookNotFound,
  OutboundWebhookUrlBlocked,
  ProviderWebhookDeliveryNotFound,
} from "./outbound-webhooks/outbound-webhook-errors.ts";

export {
  evaluateJsonPath,
  extractJsonPathEntries,
  parseJsonPath,
} from "./shared/json-path.ts";

export type { ExtractedJsonPathEntry, JsonValue } from "./shared/json-path.ts";

export {
  ConfirmationEmailBody,
  ConfirmationEmailButtonLabel,
  confirmationEmailHtml,
  ConfirmationEmailInput,
  ConfirmationEmailSubject,
  confirmationEmailText,
  DEFAULT_CONFIRMATION_BODY,
  DEFAULT_CONFIRMATION_BUTTON_LABEL,
  DEFAULT_CONFIRMATION_SUBJECT,
  resolveConfirmationEmailCopy,
} from "./lists/confirmation-email.ts";

/**
 * Required by `@repo/contract` declaration portability for `List.confirmationEmail`.
 *
 * @public
 */
export { ConfirmationEmail } from "./lists/confirmation-email.ts";

export {
  ListInUse,
  ListInUseAutomationSchema,
  ListInUseCampaignSchema,
  ListInUseIncomingWebhookSchema,
  ListInUseSegmentSchema,
  ListNotFound,
  SignupFormCaptchaRequired,
  SignupFormCaptchaUnavailable,
  SignupFormInvalidAdditionalList,
  SignupFormInvalidField,
  SignupFormSlugRequired,
  SignupFormSlugTaken,
} from "./lists/list-errors.ts";

export type {
  BlockingAutomationStatus,
  BlockingCampaignStatus,
  ListInUseAutomation,
  ListInUseCampaign,
  ListInUseIncomingWebhook,
  ListInUseSegment,
} from "./lists/list-errors.ts";

export {
  List,
  ListName,
  MAX_PUBLIC_TOPIC_DESCRIPTION_LENGTH,
  PublicTopicDescription,
} from "./lists/list.ts";

export { Member } from "./organizations/member.ts";

export {
  InvitationAlreadyExists,
  InvitationEmailMismatch,
  InvitationNotFound,
  LastOwnerRequired,
  MemberAlreadyExists,
  MemberNotFound,
} from "./organizations/member-errors.ts";

export {
  Invitation,
  INVITATION_LIFETIME_DAYS,
  INVITATION_PREVIEW_LIMIT,
  INVITATION_SEND_LIMIT,
  INVITATION_SIGN_UP_LIMIT,
  InvitationEmail,
  InvitationPreview,
  PendingInvitation,
} from "./organizations/invitation.ts";

export {
  AwsRoleArn,
  awsRoleArnAccountId,
  EmailsPerMinute,
  isSuppressionSyncSupportedProvider,
  MailAddress,
  MAX_CREDENTIAL_LENGTH,
  MAX_EMAILS_PER_MINUTE,
  MAX_SUPPRESSION_SYNC_ERROR_LENGTH,
  MIN_EMAILS_PER_MINUTE,
  normalizeSender,
  normalizeSenderName,
  ProviderConnectionName,
  ProviderSuppressionSync,
  ProviderSuppressionSyncInput,
  Sender,
  SenderInput,
  SenderNameInput,
  SesAccount,
  SesAuthModeSchema,
  SesConfigurationSetName,
  SesCredentials,
  SesRegion,
  SesTenantName,
  SesTenantStatusOriginSchema,
  SesTenantStatusSchema,
  SmtpCredentials,
  SmtpHost,
  SmtpPort,
  SmtpSecuritySchema,
  SmtpServer,
  StoredSesCredentials,
  UnsupportedProviderSuppressionSyncInput,
} from "./providers/provider-connection.ts";

export type {
  SesAuthMode,
  SesEnforcementStatus,
  SesTenantStatus,
  SesTenantStatusOrigin,
  SmtpSecurity,
} from "./providers/provider-connection.ts";

export {
  DEFAULT_SES_CONFIGURATION_SET,
  SES_SETUP_SESSION_LIMIT,
  SES_SETUP_SESSION_TTL_HOURS,
  SesSetupSession,
} from "./providers/provider-setup-session.ts";

export {
  LettermintAccount,
  LettermintConnection,
  LettermintCredentials,
  LettermintNotificationsUrl,
  LettermintRouteId,
  LettermintTarget,
  LettermintTargetInput,
  LettermintWebhookSecretInput,
  normalizeLettermintTarget,
  StoredLettermintCredentials,
} from "./providers/lettermint-connection.ts";

export type { LettermintRouteType } from "./providers/lettermint-connection.ts";

export {
  MAILGUN_WEBHOOK_SETUP_LIMIT,
  MailgunAccount,
  MailgunConnection,
  MailgunCredentials,
  MailgunNotificationsUrl,
  MailgunRegionSchema,
  MailgunTarget,
  MailgunWebhookSetupResult,
  MailgunWebhookSigningKeyInput,
  StoredMailgunCredentials,
} from "./providers/mailgun-connection.ts";

export type { MailgunRegion } from "./providers/mailgun-connection.ts";

export {
  POSTMARK_STREAM_CREATE_LIMIT,
  POSTMARK_WEBHOOK_SETUP_LIMIT,
  PostmarkAccount,
  PostmarkConnection,
  PostmarkCreatedStream,
  PostmarkCredentials,
  PostmarkMessageStreamId,
  PostmarkNotificationsUrl,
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
  SendGridNotificationsUrl,
  SendGridWebhookPublicKey,
  SendGridWebhookPublicKeyInput,
  SendGridWebhookSetupResult,
  StoredSendGridCredentials,
} from "./providers/sendgrid-connection.ts";

export {
  ProviderConnectionSchema,
  ProviderKindSchema,
} from "./providers/provider-connection-schema.ts";

export type {
  ProviderConnection,
  ProviderKind,
} from "./providers/provider-connection-schema.ts";

export {
  LettermintAccountInspection,
  LettermintDiscoveredDomain,
  LettermintDiscoveredRoute,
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

export {
  SES_BOUNCE_PREFLIGHT_LIMIT,
  SES_BOUNCE_SIMULATOR_ADDRESS,
  SesBouncePreflightResult,
  SesConnection,
  SesNotificationsUrl,
} from "./providers/ses-connection.ts";

export {
  SmtpConnection,
  SmtpNotificationsUrl,
  SmtpWebhookSigningSecretInput,
} from "./providers/smtp-connection.ts";

export {
  DEFAULT_IMAP_FOLDER,
  ImapCredentials,
  ImapSecuritySchema,
  SMTP_BOUNCE_MAILBOX_POLL_LIMIT,
  SMTP_BOUNCE_MAILBOX_VERIFY_LIMIT,
  SmtpBounceMailbox,
  SmtpBounceMailboxInput,
  SmtpBounceMailboxInspection,
  SmtpBounceMailboxVerifyInput,
  SmtpBouncePollResult,
} from "./providers/smtp-bounce-mailbox.ts";

export type { ImapSecurity } from "./providers/smtp-bounce-mailbox.ts";

export {
  DEFAULT_SECURITY_LOG_RETENTION_DAYS,
  MAX_SECURITY_LOG_RETENTION_DAYS,
  MIN_SECURITY_LOG_RETENTION_DAYS,
  SecurityEventKindSchema,
  SecurityEventPage,
} from "./organizations/security-event.ts";

export type { SecurityEventKind } from "./organizations/security-event.ts";

export {
  RecipientSuppressed,
  TransactionalBodyRedacted,
  TransactionalMessageNotFailed,
  TransactionalMessageNotFound,
  TransactionalMessageNotScheduled,
  TransactionalScheduleTooFar,
  TransactionalSuppressionReasonSchema,
} from "./transactional/transactional-errors.ts";

export type { TransactionalSuppressionReason } from "./transactional/transactional-errors.ts";

export {
  IdempotencyKey,
  MAX_TRANSACTIONAL_SCHEDULE_AHEAD_DAYS,
  normalizeTransactionalAttachments,
  normalizeTransactionalRecipients,
  RescheduleTransactionalMessageInput,
  SendTransactionalBatchInput,
  SendTransactionalMessageInput,
  StoredTransactionalAttachment,
  TRANSACTIONAL_DNS_CACHE_TTL_MINUTES,
  TRANSACTIONAL_IDEMPOTENCY_TTL_HOURS,
  TransactionalAttachmentMetadata,
  TransactionalBatchAccepted,
  TransactionalCustomHeaders,
  TransactionalMessage,
  TransactionalMessageAccepted,
  TransactionalMessagePage,
  TransactionalMessageStatusSchema,
} from "./transactional/transactional-message.ts";

/**
 * Structural limits for nested Transactional Message `variables`.
 *
 * @public
 */
export {
  MAX_TRANSACTIONAL_VARIABLE_ARRAY_LENGTH,
  MAX_TRANSACTIONAL_VARIABLE_DEPTH,
  MAX_TRANSACTIONAL_VARIABLE_TOTAL_KEYS,
  MAX_TRANSACTIONAL_VARIABLE_TOTAL_NODES,
  MAX_TRANSACTIONAL_VARIABLES_BYTES,
} from "./transactional/transactional-message.ts";

export type {
  SendTransactionalBatchPayload,
  SendTransactionalMessagePayload,
  StoredTransactionalAttachmentValue,
  TransactionalAttachmentMetadataValue,
  TransactionalMessageStatus,
} from "./transactional/transactional-message.ts";

/**
 * Validated nested Transactional Message `variables` payload type.
 *
 * @public
 */
export type { TransactionalVariablesValue } from "./transactional/transactional-message.ts";

export {
  InvalidSegmentDefinition,
  SegmentInUse,
  SegmentNotFound,
} from "./segments/segment-errors.ts";

export {
  collectSegmentReferences,
  MAX_SEGMENT_NAME_LENGTH,
  MAX_SEGMENT_PREDICATES,
  MAX_SEGMENT_RELATIVE_DAYS,
  Segment,
  SegmentContactPage,
  SegmentDefinitionSchema,
  SegmentDraft,
  SegmentName,
  SegmentPredicateSchema,
  SegmentPreviewRequest,
  validateSegmentFieldPredicate,
} from "./segments/segment.ts";

export type {
  SegmentDefinition,
  SegmentMatchMode,
  SegmentPredicate,
  SegmentRuleGroup,
  SegmentRuleItem,
} from "./segments/segment.ts";

export {
  DkimCheck,
  DkimSelector,
  DmarcCheck,
  DomainName,
  evaluateSendingDomainBulkReadiness,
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
  PublicPagesDomainCloudflareDnsApplied,
  PublicPagesDomainCloudflareDnsResult,
  TrackingDomainCloudflareDnsApplied,
  TrackingDomainCloudflareDnsResult,
} from "./providers/cloudflare-dns.ts";

export type { CloudflareDnsRecordType } from "./providers/cloudflare-dns.ts";

export { TestEmailSent } from "./shared/test-email-sent.ts";

export {
  InvalidTemplateContent,
  TemplateNotFound,
  TemplateRevisionConflict,
  TemplateVariablesInvalid,
  TemplateVersionNotFound,
} from "./templates/template-errors.ts";

export {
  ContactsTagged,
  ContactsUntagged,
  MAX_CONTACTS_TAGGED_AT_ONCE,
  MAX_TAG_NAME_LENGTH,
  MAX_TAGS_PER_CONTACT,
  MAX_TAGS_PER_ORGANIZATION,
  Tag,
  TagName,
} from "./tags/tag.ts";

/**
 * Required by `@repo/contract` declaration portability for `Contact.tags`.
 *
 * @public
 */
export { ContactTag } from "./tags/tag.ts";

export {
  TagAlreadyExists,
  TagInUse,
  TagLimitReached,
  TagNotFound,
} from "./tags/tag-errors.ts";

export {
  Template,
  TemplatePage,
  TemplateSummary,
  TemplateVersion,
  TemplateVersionPage,
  TemplateVersionSummary,
} from "./templates/template.ts";

export {
  CampaignFromTemplateDraft,
  MAX_TEMPLATE_CONTENT_BYTES,
  MAX_TEMPLATE_SOURCE_BYTES,
  MAX_TEMPLATE_TEXT_BYTES,
  PublishTemplateRequest,
  RollbackTemplateVersionRequest,
  templateContentBytes,
  TemplateDocument,
  templateDocumentBytes,
  TemplateDraft,
  TemplateFormatSchema,
  TemplateName,
  TemplateUpdateDraft,
  TemplateVersionNote,
} from "./templates/template-content.ts";

export type {
  TemplateDocumentValue,
  TemplateFormat,
} from "./templates/template-content.ts";

export {
  MAX_TEMPLATE_REQUIRED_VARIABLES,
  normalizeTemplateVariables,
  TEMPLATE_VARIABLE_TYPES,
  TemplateVariableDescriptionInput,
  TemplateVariableKey,
  TemplateVariables,
  validateTemplateVariables,
} from "./templates/template-variables.ts";

export type {
  TemplateVariableType,
  TemplateVariableValue,
} from "./templates/template-variables.ts";

export {
  reconfirmEmailCopy,
  reconfirmEmailHtml,
  reconfirmEmailText,
} from "./lists/reconfirm-email.ts";

export {
  ConsentLegalBasisSchema,
  daysUntilConsentExpiry,
  isSubscriptionActive,
  isSubscriptionConsentExpired,
  legalBasisRank,
  legalBasisSupportsExpiry,
  parseCsvConsentExpiresAtValue,
  parseCsvLegalBasisValue,
  resolveConsentExpiryInput,
  Subscription,
  SubscriptionStatusSchema,
} from "./lists/subscription.ts";

export type {
  ConsentLegalBasis,
  SubscriptionStatus,
} from "./lists/subscription.ts";

export {
  SuppressionNotFound,
  SuppressionNotRemovable,
} from "./suppressions/suppression-errors.ts";

export {
  formatKeyedHashDisplayPrefix,
  MAX_SUPPRESSIONS_ADDED_AT_ONCE,
  Suppression,
  SuppressionKeyedHashPrefix,
  SuppressionPage,
  SuppressionsAdded,
} from "./suppressions/suppression.ts";

export { SuppressionReasonSchema } from "./suppressions/suppression-reason.ts";

export type { SuppressionReason } from "./suppressions/suppression-reason.ts";

export {
  DEFAULT_SIGNUP_CONFIRMATION_MESSAGE,
  DEFAULT_SIGNUP_SUCCESS_MESSAGE,
  isValidHttpsRedirectUrl,
  MAX_SIGNUP_FORM_ADDITIONAL_LISTS,
  MAX_SIGNUP_FORM_FIELD_LABEL_LENGTH,
  MAX_SIGNUP_FORM_FIELDS,
  SignupForm,
  SignupFormAdditionalListIdsSchema,
  SignupFormButtonLabel,
  SignupFormConsentText,
  SignupFormDescription,
  signupFormEmbedHtml,
  SignupFormFieldLabel,
  SignupFormFieldsSchema,
  SignupFormHeading,
  SignupFormInput,
  SignupFormRedirectUrl,
  SignupFormSlug,
  SignupFormSpamProtectionSchema,
  SignupFormSuccessMessage,
} from "./lists/signup-form.ts";

export type {
  SignupFormChallenge,
  SignupFormEmbedAdditionalList,
  SignupFormEmbedField,
  SignupFormFieldConfig,
  SignupFormSpamProtection,
} from "./lists/signup-form.ts";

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
  organizationSoftQuotaAlertEmailContent,
  campaignAutoPausedEmailContent,
  campaignAutoPausedEmailSubject,
  EMAIL_LOGO_PATH,
  emailVerificationContent,
  invitationEmailContent,
  invitationEmailSubject,
  organizationTransferCancelledEmailContent,
  organizationTransferCompletedEmailContent,
  organizationTransferRequestEmailContent,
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
  sesHealthAlertEmailContent,
  sesHealthAlertEmailSubject,
  sesTenantDisabledEmailContent,
  systemMailerTestEmailContent,
  TEST_EMAIL_LIMIT,
  TEST_EMAIL_SUBJECT,
  VERIFICATION_EMAIL_SUBJECT,
} from "./instance/system-email.ts";

export {
  Automation,
  AutomationStepCount,
  AutomationSummary,
  AutomationTestSendRequest,
  AutomationVersion,
} from "./automations/automation.ts";

/**
 * Canonicalizes a tracked click URL by stripping `utm_*` parameters and
 * fragments and sorting remaining query parameters deterministically.
 *
 * @public
 */
export { canonicalizeTrackedClickUrl } from "./automations/automation-definition.ts";

/**
 * Published Automation version summary included in `AutomationRunPage.versions`.
 *
 * @public
 */
export { AutomationVersionSummary } from "./automations/automation.ts";

/**
 * Dry-run simulation request, step outcome, step trace, and result schemas.
 *
 * @public
 */
export {
  AutomationSimulationEmailPreview,
  AutomationSimulationOutcomeSchema,
  AutomationSimulationRequest,
  AutomationSimulationResult,
  AutomationSimulationStep,
} from "./automations/automation.ts";

export {
  AutomationDefinitionSchema,
  AutomationDraftSchema,
  automationDraftBytes,
  AutomationGoalSchema,
  AutomationSendStepMarkdown,
  AutomationStatusSchema,
  AutomationStepSchema,
  AutomationTriggerContextSchema,
  AutomationTriggerSchema,
  collectAutomationReferences,
  EventPropertyFilterSchema,
  matchesTrackedTriggerUrl,
  MAX_AUTOMATION_DRAFT_BYTES,
  MAX_AUTOMATION_GOAL_CONDITIONS,
  MAX_AUTOMATION_HOP_DEPTH,
  MAX_AUTOMATION_SEND_MARKDOWN_BYTES,
  MAX_AUTOMATION_STEPS,
  MAX_WAIT_DURATION_BY_UNIT,
  MAX_CONCURRENT_RUNS_PER_CONTACT,
  StepIdSchema,
  validateAutomationDefinition,
} from "./automations/automation-definition.ts";

export type {
  AutomationDefinition,
  AutomationDraft,
  AutomationGoal,
  AutomationGoalCondition,
  AutomationSendFormat,
  AutomationSendStep,
  AutomationStep,
  AutomationTrigger,
  AutomationTriggerContext,
  BranchComparisonOperator,
  EventPropertyFilter,
  StepId,
  WaitForEventCondition,
} from "./automations/automation-definition.ts";

export {
  AutomationRun,
  AutomationRunPage,
  AutomationRunStatusSchema,
  AutomationRunStep,
} from "./automations/automation-run.ts";

export type {
  AutomationRunExitReason,
  AutomationRunStatus,
  AutomationRunStepStatus,
} from "./automations/automation-run.ts";

export {
  AutomationArchived,
  AutomationInvalidDefinition,
  AutomationNotActive,
  AutomationNotDraft,
  AutomationNotFound,
  AutomationNotPaused,
  AutomationNotPublishable,
  AutomationRunNotFound,
  AutomationVersionNotFound,
} from "./automations/automation-errors.ts";

export { isLikelyMachineOpen } from "./campaigns/machine-open.ts";

export {
  CLICK_BURST_MIN_DISTINCT_LINKS,
  CLICK_BURST_WINDOW_MS,
  ClickBotReasonSchema,
  classifyClickEvent,
} from "./delivery/nhi-classifier.ts";

export type {
  ClickBotReason,
  ClickClassification,
  ClickRequestSignals,
} from "./delivery/nhi-classifier.ts";

export {
  BillingFeedbackReasonSchema,
  BillingIntervalSchema,
  BillingStatusSchema,
  billingUsagePeriodFor,
  CreateBillingCheckoutInput,
  excessOrganizationsAfterCheckout,
  ExtraBurstBlocks,
  ExtraOrganizations,
  ExtraVolumeBlocks,
  hasReachedSoftSendQuota,
  hasReachedUsageThreshold,
  HIGH_VOLUME_VERIFICATION_THRESHOLD,
  includedOrganizationsForPlan,
  MAX_ORGANIZATION_SEND_QUOTA,
  monthlySendLimitFor,
  organizationLimitFor,
  PAST_DUE_GRACE_DAYS,
  perOrganizationMonthlySendLimitFor,
  PlanSchema,
  planSupportsExtraBurstBlocks,
  planSupportsExtraOrganizations,
  planSupportsExtraVolumeBlocks,
  READ_ONLY_RETENTION_DAYS,
  requiresHighVolumeVerification,
  SetBillingAccountBetaInput,
  SetBillingAccountHighVolumeVerificationInput,
  SetOrganizationSendQuotaInput,
  softBufferLimitFor,
  SubmitBillingFeedbackPayload,
  TRIAL_DURATION_DAYS,
  TRIAL_EXTENSION_DAYS,
  UpdateBillingPlanInput,
} from "./billing/billing.ts";

export type {
  BillingFeedbackContext,
  BillingFeedbackReason,
  BillingInterval,
  BillingProviderKind,
  BillingStatus,
  Plan,
  ReadOnlyReminderDay,
  UsageAlertThreshold,
} from "./billing/billing.ts";

export {
  AgencyOrganizationUsage,
  BillingAccount,
  BillingCheckoutSession,
  BillingPortalSession,
  InstanceBillingAccount,
  InstanceBillingAccountPage,
  InstanceBillingAccountStatusFilterSchema,
  OrganizationBilling,
  OrganizationBillingUsage,
} from "./billing/billing-account.ts";

export type { InstanceBillingAccountStatusFilter } from "./billing/billing-account.ts";

export {
  BillingAccountOrganizationsHealth,
  OrganizationHealthDnsSummary,
  OrganizationHealthIspAnomaly,
  OrganizationHealthPausedCampaign,
  OrganizationHealthProviderSummary,
  OrganizationHealthRow,
  OrganizationSendQuota,
} from "./billing/organizations-health.ts";

export type {
  OrganizationHealthDnsIssueKind,
  OrganizationHealthDnsStatus,
} from "./billing/organizations-health.ts";

export {
  BillingAccountNotFound,
  BillingAccountReadOnly,
  BillingNotConfigured,
  BillingPlanChangeNotAllowed,
  BillingProviderUnavailable,
  HighVolumeVerificationRequired,
  PlanVolumeLimitReached,
  TrialExtensionNotEligible,
} from "./billing/billing-errors.ts";

export type { PlanVolumeLimitScope } from "./billing/billing-errors.ts";

export {
  importTemplateSource,
  TemplateImportReport,
  TemplateImportRequest,
  TemplateImportResult,
} from "./templates/template-importer.ts";

export {
  renderMarkdownBodyHtml,
  renderMarkdownEmailHtml,
} from "./templates/markdown-email.ts";

export {
  CONTENT_BLOCK_CATEGORIES,
  CONTENT_BLOCK_FORMATS,
  ContentBlock,
  ContentBlockCategorySchema,
  ContentBlockInput,
  ContentBlockLimitReached,
  ContentBlockNotFound,
  ContentBlockRow,
  MAX_CONTENT_BLOCK_BYTES,
  MAX_CONTENT_BLOCKS_PER_ORG,
  SyncContentBlockInput,
  SyncContentBlockResult,
  SyncedBlockUsage,
} from "./templates/content-block.ts";

export type {
  ContentBlockCategory,
  ContentBlockFormat,
  ContentBlockInputValue,
  ContentBlockKind,
  ContentBlockRowValue,
  SyncContentBlockInputValue,
  SyncedBlockAffectedDraftValue,
} from "./templates/content-block.ts";

export {
  LINK_CHECK_RATE_LIMIT,
  LinkCheckRequest,
  LinkCheckResponse,
  MAX_LINK_CHECK_URL_LENGTH,
  MAX_LINK_CHECK_URLS,
} from "./templates/link-check.ts";

export type {
  LinkCheckItemResultValue,
  LinkCheckRequestValue,
} from "./templates/link-check.ts";

/**
 * Required by `@repo/contract` declaration portability for `TemplateImportReport.warnings`.
 *
 * @public
 */
export { TemplateImportWarning } from "./templates/template-importer.ts";

export {
  addCalendarDays,
  calendarDaysBetweenInclusive,
  DEFAULT_GROWTH_ANALYTICS_TIME_ZONE,
  EngagementDailyBucket,
  formatCalendarDayInTimeZone,
  GrowthAnalytics,
  GrowthAnalyticsWindowParamSchema,
  GrowthDailyBucket,
  IanaTimeZoneSchema,
  InvalidGrowthAnalyticsRange,
  isValidIanaTimeZone,
  MAX_GROWTH_ANALYTICS_RANGE_DAYS,
  resolveGrowthAnalyticsRange,
  UtcDateStringSchema,
} from "./analytics/growth-analytics.ts";

export type {
  GrowthAnalyticsWindowParam,
  IanaTimeZone,
  ResolvedGrowthAnalyticsRange,
  UtcDateString,
} from "./analytics/growth-analytics.ts";

export {
  TransactionalAnalytics,
  TransactionalDailyBucket,
  TransactionalTemplateBreakdown,
} from "./analytics/transactional-analytics.ts";

export {
  ArchiveSlugRequired,
  ArchiveSlugTaken,
  CrossOrganizationCloneNotAllowed,
} from "./organizations/organization-errors.ts";

export {
  InitiateOrganizationTransferInput,
  ORGANIZATION_TRANSFER_LIFETIME_DAYS,
  ORGANIZATION_TRANSFER_SEND_LIMIT,
  OrganizationTransfer,
  OrganizationTransferPreview,
} from "./organizations/organization-transfer.ts";

export type { OrganizationTransferBlockedReason } from "./organizations/organization-transfer.ts";

export {
  OrganizationTransferAlreadyPending,
  OrganizationTransferNotEligible,
  OrganizationTransferNotFound,
  OrganizationTransferTargetUnavailable,
} from "./organizations/organization-transfer-errors.ts";

export type { OrganizationTransferId } from "./ids.ts";

export {
  ARCHIVE_PUBLIC_RATE_LIMIT,
  buildArchiveRssXml,
  CampaignArchiveSlug,
  CampaignArchiveUpdateInput,
  deriveCampaignArchiveSlug,
  PublicArchiveDescription,
  PublicArchiveSettingsInput,
  PublicArchiveSlug,
  PublicArchiveTitle,
  renderArchivedCampaignContent,
} from "./organizations/public-archive.ts";

export type {
  CampaignArchiveUpdateInputValue,
  PublicArchiveSettingsInputValue,
} from "./organizations/public-archive.ts";

export type {
  TemplateImportDetectedPlatform,
  TemplateImportFormat,
  TemplateImportPlatform,
} from "./templates/template-importer.ts";

export {
  McpApprovalRequestIdSchema,
  McpOAuthCodeIdSchema,
  McpOAuthGrantIdSchema,
  newMcpApprovalRequestId,
  newMcpOAuthCodeId,
  newMcpOAuthGrantId,
} from "./ids.ts";

export type {
  McpApprovalRequestId,
  McpOAuthCodeId,
  McpOAuthGrantId,
} from "./ids.ts";

export {
  CimdMetadataDocument,
  isValidPkceCodeChallenge,
  isValidPkceCodeVerifier,
  mapApiKeyScopesToMcpScopes,
  MCP_APPROVAL_TTL_HOURS,
  MCP_CIMD_MAX_DOCUMENT_BYTES,
  MCP_MAX_REQUEST_BODY_BYTES,
  MCP_OAUTH_ACCESS_TOKEN_PREFIX,
  MCP_OAUTH_ACCESS_TOKEN_TTL_SECONDS,
  MCP_OAUTH_CODE_PREFIX,
  MCP_OAUTH_CODE_TTL_MINUTES,
  MCP_OAUTH_REFRESH_TOKEN_PREFIX,
  MCP_OAUTH_REFRESH_TOKEN_TTL_DAYS,
  MCP_OAUTH_SCOPES,
  MCP_PROTOCOL_VERSION,
  MCP_SUPPORTED_PROTOCOL_VERSIONS,
  McpApprovalDecisionInput,
  McpApprovalPayloadSchema,
  McpApprovalRequest,
  McpApprovalStatusSchema,
  McpOAuthAuthorizeDecisionInput,
  McpOAuthAuthorizeDecisionResult,
  McpOAuthAuthorizePreview,
  McpOAuthGrant,
  McpOAuthScopes,
  parseRequestedMcpScopes,
  validateCimdClientId,
  validateCimdMetadataDocument,
  validateMcpResourceUri,
  validateOAuthRedirectUri,
} from "./mcp/mcp.ts";

export type {
  McpApprovalActionType,
  McpApprovalPayload,
  McpOAuthScope,
} from "./mcp/mcp.ts";

export {
  McpApprovalAlreadyDecided,
  McpApprovalExpired,
  McpApprovalNotFound,
  McpApprovalTargetModified,
  McpGrantNotFound,
  McpHumanApprovalRequired,
  McpOAuthInvalidClient,
  McpOAuthInvalidGrant,
  McpOAuthInvalidRequest,
  McpOAuthInvalidScope,
} from "./mcp/mcp-errors.ts";

export {
  AI_WRITING_COMPLETE_LIMIT,
  AI_WRITING_PROVIDER_INFO,
  AI_WRITING_PROVIDERS,
  AI_WRITING_TEST_LIMIT,
  AiCompleteInput,
  AiCompleteResponse,
  AiWritingBaseUrl,
  AiWritingIntegrationStatus,
  AiWritingModelId,
  AiWritingProviderSchema,
  formatAiWritingKeyHint,
  parseAiWritingBaseUrl,
  SaveAiWritingIntegrationInput,
  TestAiWritingIntegrationInput,
  TestAiWritingIntegrationResult,
  UNCONFIGURED_AI_WRITING_STATUS,
} from "./ai/ai-writing.ts";

export type {
  AiTaskKind,
  AiUsage,
  AiWritingProvider,
} from "./ai/ai-writing.ts";

export {
  AiWritingNotConfigured,
  AiWritingUnavailable,
  AiWritingUrlBlocked,
} from "./ai/ai-writing-errors.ts";

export { LockedRegionModificationNotAllowed } from "./templates/template-errors.ts";

export {
  countLockedRegions,
  describeLockedRows,
  effectiveLockConfig,
  LOCK_CONTENT_PROP_KEYS,
  restoreLockedRegions,
  stripSyncedRowReferences,
  validateLockedRegions,
} from "./templates/locked-regions.ts";

export {
  ClonedAutomationResult,
  ClonedSegmentResult,
  ClonedTemplateResult,
  CloneToOrganizationRequest,
  collectSourceOrganizationImageIds,
  collectSourceOrganizationImageIdsInJson,
  rewriteOrganizationImageUrls,
  rewriteOrganizationImageUrlsInJson,
} from "./organizations/cross-org-clone.ts";

export type {
  CloneResolutionMatchedItem,
  CloneResolutionSummary,
  CloneResolutionUnresolvedItem,
} from "./organizations/cross-org-clone.ts";

export { findUnresolvedSegmentReference } from "./segments/segment.ts";

export { findUnresolvedAutomationReference } from "./automations/automation-definition.ts";

export {
  newProofingApprovalId,
  newProofingCommentId,
  newProofingVersionId,
  newPublicShareLinkId,
  ProofingApprovalIdSchema,
  ProofingCommentIdSchema,
  ProofingVersionIdSchema,
  PublicShareLinkIdSchema,
} from "./ids.ts";

export type {
  ProofingCommentId,
  ProofingVersionId,
  PublicShareLinkId,
} from "./ids.ts";

export {
  CreatePublicShareLinkInput,
  CreateTeamProofingCommentInput,
  extractProofingBlockAnchors,
  ProofingApprovalSummary,
  ProofingBlockAnchor,
  ProofingBlockAnchorsSchema,
  ProofingCommentItem,
  ProofingInvalidationReasonSchema,
  ProofingStatus,
  ProofingTargetKindSchema,
  proofingVerificationIdOf,
  ProofingVersionSummary,
  PUBLIC_PROOFING_WRITE_RATE_LIMIT,
  PUBLIC_SHARE_READ_RATE_LIMIT,
  PublicClientApprovalInput,
  PublicClientCommentInput,
  PublicShareLinkSummary,
  ResolveProofingCommentInput,
  ShareLinkKindSchema,
} from "./proofing/proofing.ts";

export type {
  ProofingAnchorTargetType,
  ProofingAuthorKind,
  ProofingInvalidationReason,
  ProofingTargetKind,
  ShareLinkKind,
} from "./proofing/proofing.ts";

export {
  ProofingCommentNotFound,
  ProofingNotAvailable,
  PublicShareLinkNotFound,
} from "./proofing/proofing-errors.ts";

/**
 * Wave 0 `v0.14.0` TypeID schemas and generators for Sunset Policies.
 *
 * @public
 */
export {
  newSunsetPolicyId,
  newSunsetPolicyRunId,
  SunsetPolicyIdSchema,
  SunsetPolicyRunIdSchema,
} from "./ids.ts";

/** @public */
export type { SunsetPolicyId, SunsetPolicyRunId } from "./ids.ts";

export { isContactSnoozed } from "./contacts/contact.ts";

/**
 * Wave 0 `v0.14.0` Contact email frequency cadence schema.
 *
 * @public
 */
export {
  EMAIL_FREQUENCIES,
  EmailFrequencySchema,
} from "./contacts/email-frequency.ts";

/** @public */
export type { EmailFrequency } from "./contacts/email-frequency.ts";

/**
 * Wave 0 `v0.14.0` Dashboard UI locale catalog and schema (`#870`).
 *
 * @public
 */
export {
  AccountUiLocalePreference,
  DASHBOARD_UI_LOCALE_CATALOG,
  DASHBOARD_UI_LOCALE_INFO,
  DASHBOARD_UI_LOCALES,
  DashboardUiLocaleSchema,
  dashboardTextDirectionOf,
  DEFAULT_DASHBOARD_UI_LOCALE,
  normalizeDashboardUiLocale,
  resolveBrowserDashboardLocale,
  UpdateAccountUiLocaleInput,
} from "./i18n/dashboard-locales.ts";

/** @public */
export type {
  DashboardUiLocale,
  DashboardUiLocaleInfo,
} from "./i18n/dashboard-locales.ts";

export {
  computeSunsetBlastRadius,
  CreatedSunsetWinBackAutomation,
  DEFAULT_SUNSET_INACTIVITY_DAYS,
  DEFAULT_SUNSET_MIN_EMAILS_DELIVERED,
  defaultSunsetPolicy,
  SUNSET_MIN_EMAILS_DELIVERED_MAX,
  SUNSET_MIN_EMAILS_DELIVERED_MIN,
  SUNSET_WARNING_EVENT_NAME,
  SunsetDryRunPreview,
  SunsetExcludedListIds,
  SunsetPolicy,
  SunsetPolicyConfigInput,
  SunsetPolicyRun,
  SunsetPolicyState,
  UpdateSunsetPolicyInput,
} from "./sunset/sunset-policy.ts";

export type {
  EngagementBasis,
  SunsetAction,
  SunsetPolicyConfigInputValue,
  SunsetPolicyRunStatus,
  UpdateSunsetPolicyInputValue,
} from "./sunset/sunset-policy.ts";

export {
  SunsetBlastRadiusConfirmationRequired,
  SunsetTagRequired,
} from "./sunset/sunset-errors.ts";
