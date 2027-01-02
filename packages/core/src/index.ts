export { EMAIL_LOGO_PATH } from "@repo/domain";

export {
  AccountSessions,
  confirmAccountStepUp,
  getAccountStepUpStatus,
  STEP_UP_USER_LIMIT,
} from "./account/account-step-up.ts";

export {
  AccountPreferences,
  getMyUiLocale,
  updateMyUiLocale,
} from "./account/ui-locale.ts";

export { AdvanceAutomationRun } from "./automations/advance-automation-run.ts";

export type {
  AutomationRunFilter,
  AutomationTriggerOptions,
} from "./automations/automations-port.ts";

export {
  archiveAutomation,
  Automations,
  createAutomation,
  deleteAutomation,
  getAutomation,
  getAutomationRunSteps,
  getAutomationStepCounts,
  listAutomationRuns,
  listAutomations,
  pauseAutomation,
  publishAutomation,
  resumeAutomation,
  sendAutomationStepTest,
  simulateAutomation,
  updateAutomation,
} from "./automations/automations.ts";

export type {
  AutomationDeliveryInteractionSignal,
  AutomationTriggerSignal,
  EnrolledAutomationRun,
  EnterWaitForEventResult,
  ListStepOutcome,
  LoadedAutomationRun,
  MutationStepOutcome,
  PublishAutomationResult,
  ResumedAutomationRun,
  SendStepClaimResult,
  SendStepPreflightResult,
  WokenAutomationRun,
} from "./automations/automations.ts";

export type { EventRecordedAutomationTriggerSignal } from "./automations/automations-port.ts";

export { plainTextOf } from "./shared/plain-text.ts";

export {
  AddressVerifier,
  builtInAddressFlags,
} from "./address-checks/address-verifier.ts";

export type { AddressVerificationVerdict } from "./address-checks/address-verifier.ts";

export {
  connectAddressVerificationIntegration,
  disconnectAddressVerificationIntegration,
  getAddressVerificationIntegration,
  Integrations,
  updateAddressVerificationIntegration,
} from "./address-checks/integrations.ts";

export type {
  AddressVerificationWithCredentials,
  ContactVerificationState,
  ContactVerificationTarget,
} from "./address-checks/integrations.ts";

export {
  scrubErrorOnce,
  scrubLogText,
  scrubUrl,
} from "./observability/log-scrub.ts";

export { parseOptionalBooleanFlag } from "./instance/env-flags.ts";

export {
  ApiKeys,
  asApiKeyByHash,
  asApiKeyOf,
  createApiKey,
  hashApiKeyToken,
  listApiKeys,
  revokeApiKey,
  verifyScopedApiKeyToken,
} from "./organizations/api-keys.ts";

export {
  McpApprovals,
  McpCimdFetcher,
  McpOAuthStore,
} from "./mcp/mcp-ports.ts";

export type { ApprovalCommitGuard } from "./mcp/mcp-ports.ts";

export {
  approveMcpAuthorization,
  authenticateMcpBearerToken,
  denyMcpAuthorization,
  exchangeMcpAuthorizationCode,
  listMcpGrants,
  previewMcpAuthorization,
  refreshMcpOAuthToken,
  revokeMcpGrant,
  revokeMcpOAuthToken,
} from "./mcp/mcp-oauth.ts";

export type { AuthenticatedMcpCaller } from "./mcp/mcp-oauth.ts";

export {
  approveMcpApproval,
  listMcpApprovals,
  rejectMcpApproval,
} from "./mcp/mcp-approvals.ts";

export {
  callMcpTool,
  listMcpResources,
  listMcpTools,
  readMcpResource,
} from "./mcp/mcp-tools.ts";

export type {
  RequiredApiKeyScope,
  VerifiedApiKeySession,
} from "./organizations/api-keys.ts";

export {
  CAMPAIGN_DISPATCH_WINDOW_SIZE,
  CAMPAIGN_RECIPIENT_PRUNE_BATCH_SIZE,
  CAMPAIGN_RECIPIENT_PRUNE_MAX_CHUNKS,
  CAMPAIGN_SCALE_DISPATCH_WINDOW_SIZE,
  Campaigns,
  cancelCampaign,
  cancelCampaignSchedule,
  countRecipients,
  createCampaign,
  deleteCampaign,
  duplicateCampaign,
  getCampaign,
  getCampaignDeliveryIssues,
  getCampaignOverview,
  getCampaignReport,
  handleQueueMessage,
  listCampaigns,
  pauseCampaign,
  pickCampaignAbWinner,
  preflightCampaign,
  previewCampaign,
  pruneExpiredCampaignRecipients,
  resumeCampaign,
  scheduleCampaign,
  SEND_BATCH_SIZE,
  sendCampaign,
  sendCampaignTest,
  updateCampaign,
  updateCampaignArchive,
} from "./campaigns/campaigns.ts";

export type {
  CampaignBatchVariantContent,
  CampaignDeliveryIssueFilter,
  CampaignFilter,
  CheckedCampaignSend,
  PruneExpiredRecipientsOptions,
  RecipientClaim,
  RecipientOutcome,
} from "./campaigns/campaigns.ts";

export {
  BatchDeferred,
  BatchStillSending,
  CampaignChanged,
} from "./campaigns/campaign-errors.ts";

export {
  CAMPAIGN_SNAPSHOT_CHUNK_SIZE,
  CampaignSnapshotConfig,
} from "./campaigns/campaign-snapshot-config.ts";

export {
  BillingCampaignDispatchLaneLive,
  CampaignDispatchLaneResolver,
} from "./campaigns/campaign-dispatch-lane.ts";

export type { CampaignDispatchLane } from "./campaigns/campaign-dispatch-lane.ts";

export {
  ContentBlocks,
  createContentBlock,
  deleteContentBlock,
  getContentBlock,
  getContentBlockUsage,
  listContentBlocks,
  syncVisualContentBlock,
  updateContentBlock,
} from "./templates/content-blocks.ts";

export {
  applyAndRenderSyncedVisualRow,
  renderVisualDocument,
  stampSyncedVisualRow,
} from "./templates/synced-row.ts";

export { checkEmailLinks, EmailLinkChecker } from "./templates/link-checker.ts";

export {
  createCampaignFromTemplate,
  createTemplate,
  deleteTemplate,
  getTemplate,
  getTemplateVersion,
  importTemplate,
  listTemplates,
  listTemplateVersions,
  publishTemplate,
  rollbackTemplateVersion,
  Templates,
  updateTemplate,
} from "./templates/templates.ts";

export type { TemplateForTransactionalSend } from "./templates/templates.ts";

export {
  ContactEventPartitions,
  createContactEventPartitions,
  maintainContactEventPartitions,
} from "./contacts/contact-event-partitions.ts";

export {
  ContactEvents,
  listContactEvents,
  listEventNames,
  pruneExpiredContactEventIdempotencyKeys,
  recordContactEvent,
  trackSegmentEvent,
} from "./contacts/contact-events.ts";

export type { RecordContactEventTarget } from "./contacts/contact-events.ts";

export {
  createDeliveryEventPartitions,
  DeliveryEventPartitions,
  maintainDeliveryEventPartitions,
  PARTITION_MONTHS_AHEAD,
} from "./delivery/delivery-events.ts";

export {
  EventRetention,
  eventRetentionCutoff,
  EventRetentionFromEnv,
} from "./delivery/event-retention.ts";

export {
  OPERATIONAL_RETENTION_BATCH_SIZE,
  OPERATIONAL_RETENTION_FIXED_DAYS,
  OPERATIONAL_RETENTION_MAX_CHUNKS,
  OperationalRetention,
  pruneOperationalRetention,
} from "./instance/retention.ts";

export type { OperationalRetentionPruneResult } from "./instance/retention.ts";

export {
  Queue,
  QUEUE_RETRIES,
  QUEUE_RETRY_DELAY_SECONDS,
  QueueMessageSchema,
  queueRetryDelaySeconds,
} from "./queue/queue.ts";

export type { QueueMessage } from "./queue/queue.ts";

export { SendBounced, SendDeferred } from "./providers/send-errors.ts";

export type { RejectedRecipient } from "./providers/send-errors.ts";

export type { SyncBounceKind } from "./providers/send-errors.ts";

export {
  messageIdCandidates,
  normalizeMessageId,
  SMTP_FEEDBACK_HEADER,
  verifySmtpFeedbackToken,
} from "./providers/smtp/smtp-feedback-token.ts";

export { ImapClient } from "./providers/smtp/imap-client.ts";

export type {
  ImapConnectionSettings,
  ImapFetchInput,
} from "./providers/smtp/imap-client.ts";

export {
  dispatchDueSmtpBouncePolls,
  removeSmtpBounceMailbox,
  saveSmtpBounceMailbox,
  SmtpBounceMailboxes,
  triggerSmtpBounceMailboxPoll,
  verifySmtpBounceMailbox,
} from "./providers/smtp/smtp-bounce-mailboxes.ts";

export type { OpenedSmtpBounceMailbox } from "./providers/smtp/smtp-bounce-mailboxes.ts";

export { Scheduler } from "./queue/scheduler.ts";

export { ProcessContactImport } from "./contacts/process-contact-import.ts";

export { ProcessProviderFeedback } from "./delivery/provider-feedback-job.ts";

export { dispatchDueSesHealthPolls } from "./providers/ses/ses-health.ts";

export type { DueSesHealthPoll } from "./providers/ses/ses-health.ts";

export { PollSesAccountHealth } from "./providers/ses/ses-health-job.ts";

export { PollSmtpBounceMailbox } from "./providers/smtp/poll-smtp-bounce-mailbox.ts";

export {
  AdvanceCampaignWarmup,
  EvaluateCampaignAbTest,
  EvaluateCampaignSample,
  PrepareCampaignSnapshot,
  SendCampaignBatch,
  StartScheduledCampaign,
} from "./campaigns/campaign-jobs.ts";

export {
  SendConfirmationEmail,
  VerifySignupAddress,
} from "./lists/list-jobs.ts";

export {
  ContactFields,
  createContactField,
  getContactField,
  listContactFields,
  removeContactField,
  updateContactField,
} from "./contacts/contact-fields.ts";

export {
  CONTACT_IMPORT_BATCH_SIZE,
  CONTACT_IMPORT_FAILED_MESSAGE,
  ContactImports,
  countActiveContactImports,
  discardContactImport,
  estimateContactImportVerification,
  exportContactImportSkippedRows,
  getContactImport,
  listContactImports,
  listContactImportSkippedRows,
  pruneAbandonedContactImports,
  startContactImport,
  uploadContactImport,
} from "./contacts/contact-imports.ts";

export {
  listLiveImportSources,
  LiveContactImporter,
  pullLiveContactImport,
} from "./contacts/live-contact-importer.ts";

export type { LiveContactPullPayload } from "./contacts/live-contact-importer.ts";

export type {
  ContactImportFilter,
  ContactImportSkippedRowFilter,
  ImportEmailEvaluationOutcome,
  ImportEmailVerificationResult,
} from "./contacts/contact-imports.ts";

export {
  CONTACT_EXPORT_BATCH_SIZE,
  Contacts,
  createContact,
  exportContactData,
  exportContacts,
  getContact,
  getContactTimeline,
  identifyContact,
  listContactConsentEvents,
  listContacts,
  removeContact,
  unsubscribeContactFromList,
  updateContact,
  updateSubscriptionConsent,
} from "./contacts/contacts.ts";

export type {
  ContactFilter,
  ContactTimelineFilter,
  IdentifyContactInput,
  IdentifyContactOutcome,
  PendingSubscription,
} from "./contacts/contacts.ts";

export {
  addSendingDomain,
  checkSendingDomain,
  getSendingDomain,
  listSendingDomains,
  removeSendingDomain,
  SendingDomains,
  updateSendingDomain,
} from "./sending-domains/sending-domains.ts";

export type { CheckedSendingDomainConfig } from "./sending-domains/sending-domains.ts";

export { dnsWithDevRecords } from "./sending-domains/dev-dns-records.ts";

export {
  addSuppressions,
  exportSuppressions,
  listSuppressions,
  removeSuppression,
  Suppressions,
} from "./contacts/suppressions.ts";

export { SyncSesTenantSuppressions } from "./contacts/sync-ses-tenant-suppressions-job.ts";

export { checkHealth, DatabaseHealth } from "./instance/health.ts";

export {
  isQuietObservabilityPath,
  JsonLoggingLive,
  ObservabilityFromEnv,
} from "./observability/observability.ts";

export {
  classifyHttpRouteGroup,
  recordHttpRequestMetrics,
  recordQueueJobMetrics,
  recordRuntimeSnapshot,
  recordRuntimeSnapshotUnsafe,
} from "./observability/metrics.ts";

export {
  MetricsConfig,
  MetricsConfigFromEnv,
} from "./observability/metrics-config.ts";

export {
  checkForUpdate,
  UpdateChecker,
  updateCheckerDisabled,
  UpdateCheckerFromEnv,
} from "./instance/update-check.ts";

export {
  addToList,
  createList,
  deleteList,
  getList,
  listLists,
  Lists,
  resendListConfirmation,
  updateList,
} from "./lists/lists.ts";

export {
  attachTagsBulk,
  attachTagToContact,
  createTag,
  detachTagFromContact,
  detachTagsBulk,
  getTag,
  listTags,
  removeTag,
  Tags,
  updateTag,
} from "./contacts/tags.ts";

export {
  createSegment,
  getSegment,
  listSegmentContacts,
  listSegments,
  previewSegment,
  removeSegment,
  Segments,
  updateSegment,
} from "./contacts/segments.ts";

export type { SegmentContactsFilter } from "./contacts/segments.ts";

export {
  CONFIRMATION_TOKEN_LIFETIME_DAYS,
  confirmationPage,
  Confirmations,
  confirmSubscription,
} from "./lists/confirmations.ts";

export {
  Reconfirmations,
  reconfirmationPage,
  reconfirmSubscription,
  sendReconfirmationEmail,
} from "./lists/reconfirmations.ts";

export type { ReconfirmationPage } from "./lists/reconfirmations.ts";

export type {
  ConfirmationPage,
  SubscriptionConfirmation,
} from "./lists/confirmations.ts";

export {
  asMemberOf,
  asMemberOfIgnoringTwoFactor,
  asWritableMemberOf as asWritableOrganizationMemberOf,
  createOrganization,
  deleteOrganization,
  dispatchTombstonedOrganizationPurges,
  getAddressCheckSettings,
  getOrganization,
  getSidebarCounts,
  listOrganizations,
  Organizations,
  updateAddressCheckSettings,
  updateBrandKit,
  updateOnboardingGoal,
  updateOrganizationName,
  updatePostalAddress,
  updatePreferenceCenterSettings,
  updatePublicArchiveSettings,
  updateRecipientSettings,
  updateTrackingDomain,
  updateTrackingPrivacyProfile,
  updateTransactionalSettings,
} from "./organizations/organizations.ts";

export { PurgeOrganization } from "./organizations/purge-organization-job.ts";

export {
  isTlsDomainAllowed,
  publishTrackingDomainToCloudflare,
  verifyTrackingDomain,
} from "./delivery/tracking-domain.ts";

export {
  getPublicPagesDomainStatus,
  lookupPublicPagesDomainHost,
  publishPublicPagesDomainToCloudflare,
  removePublicPagesDomain,
  updatePublicPagesDomain,
  verifyPublicPagesDomain,
} from "./organizations/public-pages-domain.ts";

export type {
  PublicPagesDomainHostLookup,
  PublicPagesDomainSnapshotEntry,
} from "./organizations/organizations.ts";

export {
  AbuseContact,
  DeploymentMode,
  DeploymentModeFromEnv,
  deploymentModeLayer,
  OperatorPostalAddress,
  parseRuntimeMode,
  PublicPagesUrl,
  PublicUrl,
  RuntimeMode,
  RuntimeModeFromEnv,
  runtimeModeLayer,
  TlsAllowConfig,
} from "./instance/instance-config.ts";

export {
  normalizeDnsHostname,
  TrackingDomainConfig,
} from "./delivery/tracking-domain-config.ts";

export {
  listSecurityEvents,
  notifyOwnersOfUserOrganizations,
  pruneExpiredSecurityEvents,
  SecurityEvents,
} from "./organizations/security-events.ts";

export {
  leaveOrganization,
  listMembers,
  Members,
  removeMember,
  updateMemberRole,
} from "./organizations/members.ts";

export {
  getOrganizationTwoFactorPolicy,
  updateOrganizationTwoFactorPolicy,
} from "./organizations/two-factor-policy.ts";

export {
  acceptInvitation,
  acceptInvitationWithNewAccount,
  acceptPendingInvitation,
  hasPendingInvitationForEmail,
  Invitations,
  inviteMember,
  listInvitations,
  listPendingInvitations,
  previewInvitation,
  resendInvitation,
  revokeInvitation,
  verifyInvitationForSignUp,
} from "./organizations/invitations.ts";

export {
  acceptOrganizationTransfer,
  cancelOrganizationTransfer,
  getPendingOrganizationTransfer,
  initiateOrganizationTransfer,
  OrganizationTransfers,
  previewOrganizationTransfer,
} from "./organizations/organization-transfers.ts";

export {
  CredentialCipher,
  credentialCipherLayer,
  CredentialsUnreadable,
} from "./security/credential-cipher.ts";

export {
  ALTCHA_FIELD_NAME,
  AltchaChallengeSchema,
  SIGNUP_ALTCHA_SCRIPT,
  SIGNUP_ALTCHA_SCRIPT_PATH,
  solveAltchaChallenge,
} from "./security/altcha.ts";

export {
  COMPACT_TAG_BYTES,
  decodeCompactTag,
  encodeCompactTag,
  InvalidToken,
  SignedTokens,
  signedTokensLayer,
} from "./security/signed-tokens.ts";

export type { TokenPurpose } from "./security/signed-tokens.ts";

export {
  listAllOrganizations,
  suspendOrganization,
  unsuspendOrganization,
} from "./organizations/organization-suspension.ts";

export {
  getMyOnboardingEmailPreferences,
  maintainOnboardingLifecycleEmails,
  OnboardingEmails,
  optOutOnboardingEmails,
  sendWelcomeOnboardingEmail,
  updateMyOnboardingEmailPreferences,
  verifyOnboardingUnsubscribeToken,
} from "./account/onboarding-emails.ts";

export type {
  OnboardingRecipient,
  StalledFirstSendEmailClaim,
  StalledSetupEmailClaim,
  TrialEndingEmailClaim,
} from "./account/onboarding-emails.ts";

export {
  stopAllEmail,
  unsubscribe,
  unsubscribePage,
  Unsubscribes,
} from "./campaigns/unsubscribe.ts";

export type { UnsubscribePage } from "./campaigns/unsubscribe.ts";

export {
  Preferences,
  preferencesPage,
  resumeSnoozeFromPreferences,
  snoozeFromPreferences,
  snoozeFromUnsubscribe,
  stopAllFromPreferences,
  subscribeToList,
  unsubscribeFromList,
  updateFrequencyFromPreferences,
  updateTrackingFromPreferences,
} from "./lists/preferences.ts";

export type {
  ContactPreferences,
  PreferenceList,
} from "./lists/preferences.ts";

export {
  ConsentManager,
  consentManagerReceiptId,
  consentManagerSecretContext,
  generateConsentManagerSecret,
  getConsentManagerSecretStatus,
  processConsentManagerWithdrawal,
  processVerifiedConsentManagerWithdrawal,
  rotateConsentManagerSecret,
  verifyConsentManagerWebhook,
} from "./contacts/consent-manager.ts";

export { parseEncryptionKeys } from "./security/encryption-keys.ts";

export {
  SecurityLogRetention,
  SecurityLogRetentionFromEnv,
} from "./security/security-log-retention.ts";

export {
  classifyAddress,
  HostLookupFailed,
  HostNotFound,
  OutboundBlocked,
  OutboundGuard,
  outboundGuardLayer,
  resolveBlockPrivateNetworks,
} from "./security/outbound-guard.ts";

export type {
  BatchSendItemResult,
  OutgoingEmail,
  SentEmail,
} from "./providers/provider-port.ts";

export type { ProviderConnectionWithCredentials } from "./providers/provider.ts";

export {
  CloudflareDns,
  publishSendingDomainToCloudflare,
} from "./providers/cloudflare-dns.ts";

export type {
  CloudflareDnsZone,
  ExistingCloudflareDnsRecord,
} from "./providers/cloudflare-dns.ts";

export {
  DomainConnectConfig,
  DomainConnectConfigFromEnv,
  domainConnectConfigLayer,
} from "./providers/domain-connect-config.ts";

export type { DomainConnectSigningConfig } from "./providers/domain-connect-config.ts";

export {
  completeSendingDomainConnect,
  completeTrackingDomainConnect,
  DomainConnect,
  getSendingDomainConnect,
  getTrackingDomainConnect,
  startSendingDomainConnect,
  startTrackingDomainConnect,
  validateDomainConnectSyncUxUrl,
  validateDomainConnectUrlApi,
} from "./providers/domain-connect.ts";

export type { DomainConnectSettings } from "./providers/domain-connect.ts";

export {
  InvalidLettermintWebhook,
  LETTERMINT_WEBHOOK_SIGNATURE_HEADER,
  LETTERMINT_WEBHOOK_TOLERANCE_SECONDS,
  LettermintProvider,
  parseLettermintSignatureHeader,
  parseLettermintWebhookPayload,
  resolveLettermintRoute,
} from "./providers/lettermint/lettermint-provider.ts";

export type {
  LettermintInspectInput,
  LettermintSettings,
  LettermintVerifyWebhookInput,
  VerifiedLettermintWebhook,
} from "./providers/lettermint/lettermint-provider.ts";

export {
  InvalidMailgunWebhook,
  MailgunProvider,
  parseMailgunWebhookPayload,
} from "./providers/mailgun/mailgun-provider.ts";

export type {
  MailgunConfiguredWebhooks,
  MailgunConfigureWebhooksInput,
  MailgunInspectInput,
  MailgunSettings,
  MailgunVerifyWebhookInput,
  VerifiedMailgunWebhook,
} from "./providers/mailgun/mailgun-provider.ts";

export {
  InvalidPostmarkWebhook,
  parsePostmarkWebhookPayload,
  PostmarkProvider,
} from "./providers/postmark/postmark-provider.ts";

export type {
  PostmarkConfiguredWebhooks,
  PostmarkConfigureWebhooksInput,
  PostmarkCreateBroadcastStreamInput,
  PostmarkInspectInput,
  PostmarkSettings,
  PostmarkVerifyWebhookInput,
} from "./providers/postmark/postmark-provider.ts";

/**
 * Required by `@repo/providers` declaration portability for `verifyPostmarkWebhook`.
 *
 * @public
 */
export type { VerifiedPostmarkWebhook } from "./providers/postmark/postmark-provider.ts";

export {
  InvalidSendGridWebhook,
  parseSendGridWebhookPayload,
  SendGridProvider,
} from "./providers/sendgrid/sendgrid-provider.ts";

export type {
  SendGridConfiguredWebhooks,
  SendGridConfigureWebhooksInput,
  SendGridInspectInput,
  SendGridSettings,
  SendGridVerifyWebhookInput,
  VerifiedSendGridWebhook,
} from "./providers/sendgrid/sendgrid-provider.ts";

/**
 * Required by `@repo/providers` declaration portability for `verifySendGridWebhook`.
 *
 * @public
 */
export type { VerifiedSendGridWebhookItem } from "./providers/sendgrid/sendgrid-provider.ts";

export { SesProvider } from "./providers/ses/ses-provider.ts";

export type {
  SesAccountHealthSnapshot,
  SesAccountInput,
  SesSettings,
  SesSuppressedDestination,
  SesSuppressedDestinationsPage,
  SesSuppressionReason,
  SesTenantHealthSnapshot,
} from "./providers/ses/ses-provider.ts";

export { SmtpProvider } from "./providers/smtp/smtp-provider.ts";

export type { SmtpSettings } from "./providers/smtp/smtp-provider.ts";

export {
  configureMailgunWebhooks,
  configurePostmarkWebhooks,
  configureSendGridWebhooks,
  createPostmarkBroadcastStream,
  createProviderConnection,
  createSesDomainIdentity,
  deleteProviderConnection,
  inspectProviderConnection,
  listProviderConnections,
  makeCampaignDefault,
  makeTransactionalDefault,
  ProviderConnections,
  removeLettermintWebhookSecret,
  removeSmtpWebhookSigningSecret,
  runSesBouncePreflight,
  saveLettermintWebhookSecret,
  saveMailgunWebhookSigningKey,
  savePostmarkWebhookSecret,
  saveSendGridWebhookPublicKey,
  saveSmtpWebhookSigningSecret,
  sendTestEmail,
  updateProviderConnection,
} from "./providers/provider-connections.ts";

export type {
  ProviderConnectionChanges,
  ProviderWebhookAuth,
  StoredNewProviderConnection,
} from "./providers/provider-connections.ts";

export {
  SesSetupConfig,
  SesSetupConfigFromEnv,
  sesSetupConfigLayer,
} from "./providers/ses/ses-setup-config.ts";

export type { HostedAwsCredentials } from "./providers/ses/ses-setup-config.ts";

export {
  createSesSetupSession,
  getSesSetupSession,
  ProviderSetupSessions,
  pruneExpiredSetupSessions,
} from "./providers/ses/ses-setup-sessions.ts";

export type { StoredSetupSession } from "./providers/ses/ses-setup-sessions.ts";

export {
  consumeRateLimit,
  makeInMemoryRateLimiter,
  makeRateLimiterPrunerLive,
  pruneExpiredRateLimits,
  RateLimiter,
  RateLimiterConfigFromEnv,
  RateLimiterMemoryLive,
  readRateLimiterBackend,
  readRedisUrl,
} from "./security/rate-limiter.ts";

export type {
  RateLimitDecision,
  RateLimiterBackend,
  RateLimitInfo,
  RateLimitRule,
} from "./security/rate-limiter.ts";

export { currentRole } from "./organizations/current-membership.ts";

export type { CurrentMembership } from "./organizations/current-membership.ts";

export { currentOrganizationId } from "./organizations/current-organization.ts";

export type { CurrentOrganization } from "./organizations/current-organization.ts";

export {
  currentUserId,
  optionalCurrentUserId,
} from "./account/current-user.ts";

export type { CurrentUser } from "./account/current-user.ts";

export { asSignedIn, Sessions } from "./account/sessions.ts";

export {
  sendBillingUsageAlertEmail,
  sendEmailVerification,
  sendMagicLinkEmail,
  sendOrganizationSoftQuotaAlertEmail,
  sendPasswordResetEmail,
  sendSystemMailerTestEmail,
  SystemMailer,
  SystemMailerAfterResponding,
  SystemMailerLive,
} from "./instance/system-mailer.ts";

export {
  HibpPasswordBreachCheckerLive,
  hibpSha1PrefixAndSuffix,
  PasswordBreachChecker,
  passwordBreachCheckerDisabled,
} from "./account/password-breach-check.ts";

export {
  SystemMailerConfig,
  SystemMailerConfigFromEnv,
} from "./instance/system-mailer-config.ts";

export type { SystemMailerTarget } from "./instance/system-mailer-config.ts";

export {
  asInstanceAdmin,
  getInstanceSettings,
  Instance,
  instanceStatus,
  setUpAndSignUp,
  setUpInstance,
  updateSignUp,
  updateSystemMailer,
  updateTelemetry,
} from "./instance/instance.ts";

export type {
  SavedSystemMailer,
  SystemMailerChanges,
} from "./instance/instance.ts";

export type { InstanceAdmin } from "./instance/instance-admin.ts";

export {
  lettermintNotificationsUrl,
  receiveLettermintNotification,
  verifyLettermintNotificationsToken,
} from "./providers/lettermint/lettermint-notifications.ts";

export {
  mailgunNotificationsUrl,
  receiveMailgunNotification,
  verifyMailgunNotificationsToken,
} from "./providers/mailgun/mailgun-notifications.ts";

export {
  postmarkNotificationsUrl,
  receivePostmarkNotification,
  verifyPostmarkNotificationsToken,
} from "./providers/postmark/postmark-notifications.ts";

export {
  receiveSendGridNotification,
  sendGridNotificationsUrl,
  verifySendGridNotificationsToken,
} from "./providers/sendgrid/sendgrid-notifications.ts";

export {
  receiveSesNotification,
  SesNotifications,
  sesNotificationsUrl,
  verifySesNotificationsToken,
} from "./providers/ses/ses-notifications.ts";

export type {
  SesTenantStatusEvent,
  SnsMessage,
} from "./providers/ses/ses-notifications.ts";

export {
  receiveSmtpNotification,
  SMTP_WEBHOOK_SIGNATURE_HEADER,
  SMTP_WEBHOOK_TIMESTAMP_HEADER,
  smtpNotificationsUrl,
  verifySmtpNotificationsToken,
} from "./providers/smtp/smtp-notifications.ts";

export { SendTransactionalMessage } from "./transactional/send-transactional-message.ts";

export {
  cancelTransactionalMessage,
  replayTransactionalMessage,
  rescheduleTransactionalMessage,
  sendTransactionalBatchRequest,
  sendTransactionalMessageRequest,
} from "./transactional/send-transactional-request.ts";

export {
  getTransactionalMessage,
  listTransactionalMessages,
  pruneExpiredTransactionalIdempotencyKeys,
  redactExpiredTransactionalBodies,
  TransactionalMessages,
} from "./transactional/transactional-messages.ts";

export type {
  NewTransactionalMessageRecord,
  QueuedTransactionalMessage,
  QueuedTransactionalMessageMetadata,
  ReplayableTransactionalMessage,
  TransactionalClaimResult,
  TransactionalClaimWithPayloadResult,
} from "./transactional/transactional-messages.ts";

export {
  DeliveryFeedback,
  pruneExpiredSnsMessages,
} from "./delivery/delivery-feedback.ts";

export { OutboundWebhookDeliveryDeferred } from "./outbound-webhooks/deliver-outbound-webhook.ts";

export {
  ProviderSuppressionSyncDeferred,
  ProviderSuppressionSyncError,
} from "./providers/suppression-sync.ts";

export type { ProviderSuppressionReason } from "./providers/suppression-sync.ts";

export {
  createOutboundWebhook,
  deleteOutboundWebhook,
  getOutboundWebhook,
  listFailedJobs,
  listOutboundWebhookDeliveries,
  listOutboundWebhooks,
  listProviderWebhookDeliveries,
  OutboundWebhooks,
  OutboundWebhookSender,
  retryOutboundWebhookDelivery,
  rotateOutboundWebhookSecret,
  sendTestOutboundWebhook,
  updateOutboundWebhook,
} from "./outbound-webhooks/outbound-webhooks.ts";

export type {
  OutboundWebhookDeliveryDispatchRecord,
  OutboundWebhookSendOutcome,
} from "./outbound-webhooks/outbound-webhooks.ts";

export {
  retryFailedJob,
  retryProviderWebhookDelivery,
} from "./outbound-webhooks/retry-failed-job.ts";

export type {
  AppliedDeliveryFeedbackOutcome,
  AppliedUnsubscribeOutcome,
  AutoPausedCampaign,
  DeliveryFeedbackBatchItem,
  ProviderFeedback,
  ProviderFeedbackKind,
  SesFeedback,
  SesFeedbackKind,
} from "./delivery/delivery-feedback.ts";

export {
  InvalidSnsMessage,
  SnsUnreachable,
} from "./providers/ses/ses-errors.ts";

export {
  Captcha,
  CaptchaFromEnv,
  HCAPTCHA_RESPONSE_FIELD,
  HCAPTCHA_SCRIPT_URL,
  HONEYPOT_FIELD_NAME,
  HoneypotCaptchaLive,
  TURNSTILE_RESPONSE_FIELD,
  TURNSTILE_SCRIPT_URL,
} from "./account/captcha.ts";

export {
  createPublicAltchaChallenge,
  getSignupForm,
  publicSignupPage,
  publicSignupPageCached,
  SignupForms,
  submitSignupForm,
  updateSignupForm,
} from "./lists/signup-forms.ts";

export type {
  PendingSignupSubscription,
  PublicSignupForm,
  PublicSignupFormAdditionalList,
  PublicSignupFormField,
  PublicSignupPage,
  SavedSignupForm,
  SignupAddressVerificationJob,
  SignupFormChanges,
} from "./lists/signup-forms.ts";

export type { SignupFieldErrorKind } from "./lists/signup-errors.ts";

export { withUploadTimeouts } from "./images/upload-stream.ts";

export {
  createIncomingWebhook,
  deleteIncomingWebhook,
  getIncomingWebhook,
  IncomingWebhooks,
  listIncomingWebhookDeliveries,
  listIncomingWebhooks,
  listIncomingWebhookSamples,
  pruneExpiredIncomingWebhookSamples,
  pruneOverflowIncomingWebhookDeliveries,
  receiveIncomingWebhook,
  rotateIncomingWebhookSecret,
  updateIncomingWebhook,
  verifyIncomingWebhookToken,
} from "./incoming-webhooks/incoming-webhooks.ts";

export type {
  AppliedIncomingWebhookOutcome,
  ApplyIncomingWebhookResult,
  IncomingWebhookWithSecret,
  StoredIncomingWebhook,
} from "./incoming-webhooks/incoming-webhooks.ts";

export {
  ImageCacheConfig,
  ImageCacheConfigFromEnv,
} from "./images/image-cache-config.ts";

export {
  makeSignupPageCache,
  SignupPageCache,
  signupPageCacheLayer,
} from "./lists/signup-page-cache.ts";

export type { SignupPageCacheService } from "./lists/signup-page-cache.ts";

export {
  ImageCache,
  imageCacheLayer,
  ImageCacheLive,
  makeImageCache,
} from "./images/image-cache.ts";

export type { ImageCacheService } from "./images/image-cache.ts";

export {
  deleteImage,
  getCachedPublicImage,
  getPublicImage,
  Images,
  listImages,
  serveImage,
  serveImageStream,
  uploadImage,
} from "./images/images.ts";

export type { ImageRecord } from "./images/images.ts";

export {
  Storage,
  storageBackendOf,
  StorageError,
  StorageUnconfigured,
} from "./images/storage.ts";

export type { StoredObjectStream } from "./images/storage.ts";

export {
  canaryTrackingUrl,
  isTrackingHostAllowed,
  recordVerifiedClick,
  recordVerifiedOpen,
  signClickToken,
  signOpenToken,
  TrackingEvents,
  verifyClickToken,
  verifyOpenToken,
} from "./delivery/tracking.ts";

export type {
  ClickTrackingContext,
  OpenTrackingContext,
  RecordedClickResult,
  RecordedOpenResult,
  RecordedTrackingEvent,
  TrackingEventInput,
} from "./delivery/tracking.ts";

export { makeClickBurstTracker } from "./delivery/tracking-burst.ts";

export {
  makeTrackingDomainCache,
  TrackingDomainCache,
  trackingDomainCacheLayer,
} from "./delivery/tracking-domain-cache.ts";

export type { TrackingDomainCacheService } from "./delivery/tracking-domain-cache.ts";

export {
  SendingDomainReadyCache,
  sendingDomainReadyCacheLayer,
} from "./sending-domains/sending-domain-ready-cache.ts";

export type { SendingDomainReadyCacheService } from "./sending-domains/sending-domain-ready-cache.ts";

export {
  makeTrackingRecorderBatchedLayer,
  TrackingRecorder,
  TrackingRecorderBatchedLive,
  TrackingRecorderImmediateLive,
} from "./delivery/tracking-recorder.ts";

export { Telemetry } from "./observability/telemetry-port.ts";

export type {
  TelemetryCaptureInput,
  TelemetryProvider,
} from "./observability/telemetry-port.ts";

export {
  sendTelemetryHeartbeat,
  TelemetryConfigFromEnv,
  TelemetryFromEnv,
} from "./observability/telemetry.ts";

export {
  TelemetryRuntimeInfo,
  TelemetrySnapshot,
} from "./observability/telemetry-snapshot.ts";

export type { TelemetryDbSnapshot } from "./observability/telemetry-snapshot.ts";

export {
  BillingAccounts,
  createBillingCheckout,
  createBillingPortal,
  extendOrganizationTrial,
  getBillingAccountOrganizationsHealth,
  getOrganizationBilling,
  listAllBillingAccounts,
  maintainBillingLifecycle,
  receiveBillingWebhook,
  BILLING_CONCURRENT_UPDATE_DETAIL,
  requestHighVolumeVerification,
  requireBillingAccountWritable,
  setBillingAccountBeta,
  setBillingAccountHighVolumeVerification,
  setOrganizationSendQuota,
  BILLING_FEEDBACK_RATE_LIMIT,
  submitBillingFeedback,
  updateBillingPlan,
} from "./billing/billing.ts";

export type {
  AppliedBillingWebhookResult,
  BillingUsageAlert,
  DueReadOnlyReminder,
  HighVolumeVerificationTransition,
  InstanceBillingAccountFilter,
  OrganizationSoftQuotaAlert,
  PurgedBillingOrganization,
  SendVolumeGateMode,
} from "./billing/billing.ts";

export {
  BillingProvider,
  BillingProviderUnconfigured,
} from "./billing/billing-provider.ts";

export type { BillingWebhookEvent } from "./billing/billing-provider.ts";

export {
  InvalidBillingWebhookPayload,
  InvalidBillingWebhookSignature,
} from "./billing/billing-errors.ts";

export {
  getGrowthAnalytics,
  GrowthAnalyticsPort,
} from "./analytics/growth-analytics.ts";

export {
  getTransactionalAnalytics,
  TransactionalAnalyticsPort,
} from "./analytics/transactional-analytics.ts";

export {
  getPublicArchiveIndex,
  getPublicArchiveIssue,
  PublicArchive,
} from "./archive/public-archive.ts";

export type {
  PublicArchiveIndexData,
  PublicArchiveIssueData,
  PublicArchiveOrganization,
} from "./archive/public-archive.ts";

export { AiWritingClient } from "./ai/ai-writing-provider.ts";

export type {
  AiWritingCompleteRequest,
  AiWritingConnectionTarget,
} from "./ai/ai-writing-provider.ts";

export {
  AiWritingIntegrations,
  completeAiWriting,
  getAiWritingIntegration,
  removeAiWritingIntegration,
  saveAiWritingIntegration,
  testAiWritingIntegration,
} from "./ai/ai-writing.ts";

export type { AiWritingIntegrationWithCredentials } from "./ai/ai-writing.ts";

export {
  cloneAutomationToOrganization,
  cloneSegmentToOrganization,
  cloneTemplateToOrganization,
} from "./organizations/cross-org-clone.ts";

export { Proofing } from "./proofing/proofing-port.ts";

export type {
  ProofingDraftSnapshotInput,
  PublicLiveReportLookupResult,
  PublicProofingLookupResult,
  PublicProofingWriteResult,
  StoredProofingState,
  StoredProofingVersion,
  StoredPublicShareLink,
  VerifiedCampaignLiveReportToken,
  VerifiedClientProofingToken,
} from "./proofing/proofing-port.ts";

export {
  approvePublicProofingVersion,
  createCampaignLiveReportLink,
  createCampaignProofingComment,
  createCampaignProofingLink,
  createTemplateProofingComment,
  createTemplateProofingLink,
  deleteCampaignProofingComment,
  deleteTemplateProofingComment,
  getCampaignProofingStatus,
  getPublicLiveReportData,
  getPublicProofingPageData,
  getTemplateProofingStatus,
  postPublicProofingComment,
  resolveCampaignProofingComment,
  resolveTemplateProofingComment,
  revokeCampaignLiveReportLink,
  revokeCampaignProofingLink,
  revokeTemplateProofingLink,
  signCampaignLiveReportToken,
  signClientProofingToken,
} from "./proofing/proofing.ts";

export type { PublicLiveReportResult } from "./proofing/proofing.ts";

export { RunSunsetPolicyForOrganization } from "./sunset/run-sunset-policy-job.ts";

export {
  createSunsetWinBackAutomation,
  dispatchDueSunsetPolicies,
  getSunsetPolicyState,
  previewSunsetPolicy,
  SunsetPolicies,
  updateSunsetPolicy,
} from "./sunset/sunset-policies.ts";

export type {
  ContactSunsettedNotification,
  SunsetWarningEmitted,
} from "./sunset/sunset-policies.ts";
