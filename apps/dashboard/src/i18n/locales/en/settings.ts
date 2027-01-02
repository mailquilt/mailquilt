export const enSettings = {
  addressChecksAbout:
    "Syntax is always on. Never probes recipient SMTP servers on port 25.",
  addressChecksLoadFailed: "Address check settings didn’t load",
  addressChecksLoading: "Loading address checks",
  addressChecksTitle: "Built-in address checks",
  aiWritingAbout:
    "Optional writing help inside visual editors using your organization’s own API key.",
  aiWritingTitle: "AI writing assistant",
  apiKeysAbout:
    "Scoped bearer tokens (600 req/min) for syncing contacts, lists, and campaigns. Keys do not expire until revoked.",
  apiKeysCopyKeyAction: "Copy key",
  apiKeysCreateAction: "Create API key",
  apiKeysDismissAction: "Dismiss",
  apiKeysEmptyActiveTitle: "No active API keys",
  apiKeysEmptyDescription:
    "Create a scoped bearer token to integrate Mailquilt with your backend.",
  apiKeysEmptyTitle: "No API keys yet",
  apiKeysLoadFailed: "API keys didn’t load",
  apiKeysLoading: "Loading API keys",
  apiKeysRestrictedDescription:
    "Only organization owners and admins can view or manage API keys.",
  apiKeysRestrictedTitle: "API keys are restricted",
  apiKeysRevokedSummary: "Revoked keys ({count})",
  archiveAbout:
    "Publish selected sent campaigns to a server-rendered web archive with an RSS feed. Off by default; archived email HTML is isolated with Content-Security-Policy: sandbox.",
  archiveAboutShort:
    "Publish selected sent campaigns to a server-rendered web archive with an RSS feed. Off by default.",
  archiveDescriptionLabel: "Archive description (optional)",
  archiveEnableHelp:
    "Only sent campaigns you explicitly publish appear publicly.",
  archiveEnableLabel: "Enable public web archive and RSS feed",
  archiveEnabledAt: "Enabled at /archive/{slug}",
  archiveReadOnlyNote:
    "Only an organization owner or admin can change public archive settings.",
  archiveRssUrlLabel: "RSS 2.0 feed URL",
  archiveSlugLabel: "Archive slug",
  archiveTitle: "Public web archive",
  archiveTitleLabel: "Archive title (optional)",
  archiveTurnedOff: "Public web archive is turned off.",
  archiveUrlLabel: "Public archive URL",
  billingAddOnsTitle: "Add-ons",
  billingAllowanceReachedDesc:
    "You’ve already sent {sent} emails this billing period, which has reached the {allowance} monthly allowance. Starting or scheduling new campaigns will be paused while transactional emails and active automations continue through the 10% soft buffer up to {buffer} emails until the next billing period.",
  billingBannerAddBurst: "Add +1M burst",
  billingBannerAddExtraOrgs: "Add extra organizations",
  billingBannerAddVolume: "Add 10M block",
  billingBannerChoosePaidPlan: "Choose a paid plan",
  billingBannerDeletionPrefix: " and data will be deleted on ",
  billingBannerDismissUsage: "Dismiss usage warning",
  billingBannerExtend7Days: "Extend 7 days",
  billingBannerExtendErrorFallback:
    "Mailquilt couldn’t extend your trial. Check your connection, then try again.",
  billingBannerExtendErrorTitle: "Couldn’t extend trial",
  billingBannerExtendedToastDesc: "Your trial now ends on {date}.",
  billingBannerExtendedToastTitle: "Trial extended by 7 days",
  billingBannerExtending: "Extending…",
  billingBannerFeedbackLink: "share why you didn’t upgrade",
  billingBannerOrgReadOnlyDesc:
    "This organization exceeds the billing account’s plan limit. Sending and writes stay paused until the billing account owner updates the plan or removes excess organizations.",
  billingBannerOrgReadOnlyTitle: "This organization is read-only",
  billingBannerOverOrgLimitDesc:
    "Sending and writes stay paused for organizations above your {limit}-organization limit until you add extra organizations in Billing or remove excess organizations.",
  billingBannerOverOrgLimitTitleMany:
    "{count} organizations are over your plan limit and read-only",
  billingBannerOverOrgLimitTitleOne:
    "1 organization is over your plan limit and read-only",
  billingBannerReviewBilling: "Review billing",
  billingBannerTrialEndedEligibleMiddle:
    ". You haven’t sent any emails yet, so you can extend once by 7 days, ",
  billingBannerTrialEndedExportLink: "export contacts",
  billingBannerTrialEndedMemberAsk:
    "Ask the billing account owner to choose a plan.",
  billingBannerTrialEndedMemberTitle:
    "Your organization’s 14-day free trial has ended",
  billingBannerTrialEndedOr: ", or ",
  billingBannerTrialEndedOwnerResumePrefix:
    "Choose a plan to keep your data and resume sending, or ",
  billingBannerTrialEndedOwnerTitle: "Your 14-day free trial has ended",
  billingBannerTrialEndedSendingPaused: "Sending is paused",
  billingBannerTrialEndedSharedTitle:
    "This billing account’s 14-day free trial has ended ({count} organizations)",
  billingBannerTrialEndingEligibleDesc:
    "You haven’t sent any emails yet, so you can extend once by 7 days or choose a plan to keep sending.",
  billingBannerTrialEndingMemberDesc:
    "Ask the billing account owner to choose a plan to keep sending.",
  billingBannerTrialEndingOwnerDesc:
    "Choose a plan to keep sending after your trial.",
  billingBannerTrialEndsManyDays: "Your trial ends in {days} days",
  billingBannerTrialEndsOneDay: "Your trial ends in 1 day",
  billingBannerTrialEndsToday: "Your trial ends today",
  billingBannerUpdatePayment: "Update payment",
  billingBannerUpgradePro: "Upgrade to Pro",
  billingBetaPlanName: "Beta (comped)",
  billingBurstDesc:
    "Each burst pack adds 1,000,000 emails/month at $25/month ($250/year), prorated through Creem.",
  billingBurstErrorFallback:
    "Mailquilt couldn’t update burst packs. Check your connection, then try again.",
  billingBurstLabel: "Extra 1M burst packs",
  billingBurstSaveAction: "Save burst packs",
  billingBurstStepperDescUnverified:
    "Adds 1,000,000 emails/month per pack (up to 10,000,000/month self-serve without verification).",
  billingBurstStepperDescVerified:
    "Number of additional 1M/month burst packs above your {base} allowance.",
  billingBurstTitle: "Extra send volume (+1M burst packs)",
  billingBurstUpdatedToastTitle: "Updated burst send capacity",
  billingCancelSubscriptionAction: "Cancel subscription",
  billingChangePlanAction: "Change plan",
  billingChoosePlanTitle: "Choose a plan",
  billingColOrganization: "Organization",
  billingColPerOrgShare: "Per-org share",
  billingColPoolShare: "Pool share",
  billingColSentThisPeriod: "Sent this period",
  billingContinueCheckoutAction: "Continue to checkout",
  billingDialogAddOnNote:
    "Extra organizations, +1M burst packs, or +10M volume blocks can be added after checkout under Add-ons.",
  billingDialogChangeDesc:
    "Changes apply immediately and prorate through Creem.",
  billingDialogCheckoutDesc:
    "Pick a hosted plan and billing cadence. You’ll finish checkout in Creem.",
  billingDialogCheckoutErrorFallback:
    "Mailquilt couldn’t start checkout. Check your connection, then try again.",
  billingDialogCheckoutTotalLabel: "Checkout total",
  billingDialogDoneAction: "Done",
  billingDialogInvalidCheckoutLink:
    "Mailquilt received an invalid checkout link from the billing provider.",
  billingDialogNewTotalLabel: "New total",
  billingDialogOrgLimitError:
    "This billing account has {count} organizations, which exceeds the {limit}-organization limit for {plan}.",
  billingDialogUpdatePlanAction: "Update plan",
  billingDialogUpdatePlanErrorFallback:
    "Mailquilt couldn’t update your plan. Check your connection, then try again.",
  billingDialogUpdatedPlanToast: "Updated your plan",
  billingEmailsPerMonth: "{count} emails/month",
  billingEmptyDescription:
    "This organization isn’t linked to a hosted billing account.",
  billingEmptyTitle: "No billing account",
  billingExportContactsAction: "Export contacts",
  billingExportDataTitle: "Export your data",
  billingExtraOrgsDescMany:
    "{plan} includes {base} isolated organizations. Add or remove extra organizations at $15/month ($150/year) each, prorated through Creem.",
  billingExtraOrgsDescOne:
    "{plan} includes {base} isolated organization. Add or remove extra organizations at $15/month ($150/year) each, prorated through Creem.",
  billingExtraOrgsErrorFallback:
    "Mailquilt couldn’t update extra organizations. Check your connection, then try again.",
  billingExtraOrgsSaveAction: "Save organizations",
  billingExtraOrgsStepperDescMinMany:
    "You currently have {count} organizations, so at least {min} extra organizations are required.",
  billingExtraOrgsStepperDescMinOne:
    "You currently have {count} organizations, so at least {min} extra organization is required.",
  billingExtraOrgsStepperDescUsage:
    "Currently using {count} of {limit} included organizations.",
  billingExtraOrgsTitle: "Extra organizations",
  billingExtraOrgsTotalLabel: "Total organizations",
  billingExtraOrgsTotalValue: "{total} ({base} base + {extra} extra)",
  billingExtraOrgsUpdatedToastDesc: "{total} total organizations included",
  billingExtraOrgsUpdatedToastTitle: "Updated extra organizations",
  billingExtraOrgsWarnBelowMinMany:
    "You currently have {count} organizations, which exceeds the {limit}-organization limit. Keep at least {min} extra organizations.",
  billingExtraOrgsWarnBelowMinOne:
    "You currently have {count} organizations, which exceeds the {limit}-organization limit. Keep at least {min} extra organization.",
  billingHeaderDescOwner:
    "Plan, shared send pool, and organization health across your {plan} billing account.",
  billingHeaderDescSingle:
    "Plan, monthly send allowance, and invoices for the billing account linked to this organization.",
  billingHealthLoadFailed: "Organizations health didn’t load",
  billingHealthLoading: "Loading organizations health",
  billingHealthRegionLabel: "Organizations health",
  billingIntervalAnnual: "Annual (2 months free)",
  billingIntervalLegend: "Billing interval",
  billingIntervalMonthly: "Monthly",
  billingLoadFailed: "Billing details didn’t load",
  billingLoading: "Loading billing",
  billingMonthlyAllowanceLabel: "Monthly allowance",
  billingMonthlySendsAbout:
    "Accepted sends across campaigns, automations, transactional emails, and confirmations. Test sends don’t count.",
  billingMonthlySendsTitle: "Monthly sends",
  billingNeedsOrgDesc:
    "Billing belongs to your organization’s billing account. Name an organization on Home first.",
  billingNoCardOnFile: "No card on file",
  billingOpenPortalAction: "Open billing portal",
  billingOpeningPortal: "Opening billing portal…",
  billingPaymentInvoicesAbout:
    "Payment methods, tax details, and PDF receipts are managed by Creem, our merchant of record.",
  billingPaymentInvoicesTitle: "Payment & invoices",
  billingPlanAboutBeta:
    "This billing account has comped beta access managed by the Mailquilt team.",
  billingPlanAboutShared:
    "Your hosted plan and billing cycle across every organization in this billing account.",
  billingPlanAboutSingle:
    "Your hosted plan and billing cycle for this organization.",
  billingPlanAboutTrial:
    "Your cardless 14-day hosted trial. Every core feature is included while you evaluate Mailquilt.",
  billingPlanTitle: "Plan",
  billingQuotaClearedToast: "Cleared monthly send quotas for {organization}.",
  billingQuotaDescription:
    "Hard caps stop sends for one organization without affecting sibling organizations.",
  billingQuotaHardDesc:
    "Stops campaign and transactional sends for this organization once reached. Leave blank to draw from the shared pool.",
  billingQuotaHardLabel: "Monthly hard send cap",
  billingQuotaHardPlaceholder: "e.g. 50000",
  billingQuotaPoolLabel: "{plan} pool",
  billingQuotaSaveAction: "Save quota",
  billingQuotaSaveErrorFallback:
    "Monthly send quota couldn’t be saved. Try again.",
  billingQuotaSaving: "Saving quota…",
  billingQuotaSentSummary:
    "{sent} sent this month ({remaining} of {allowance} left in {pool})",
  billingQuotaSoftDesc:
    "Sends one email to the billing account owner per billing period. Does not block sending.",
  billingQuotaSoftLabel: "Monthly soft alert threshold",
  billingQuotaSoftPlaceholder: "e.g. 40000",
  billingQuotaTitle: "Monthly send quota",
  billingQuotaUpdatedToast: "Updated monthly send quota for {organization}.",
  billingReactivateAction: "Reactivate plan",
  billingReactivateTitle: "Reactivate",
  billingRegionLabel: "Billing",
  billingRowGracePeriod: "Grace period",
  billingRowOrganizations: "Organizations",
  billingRowPayment: "Payment",
  billingRowPlan: "Plan",
  billingRowSendAllowance: "Send allowance",
  billingRowTotal: "Total",
  billingRowTrialEnds: "Trial ends",
  billingSendCapUpdatedDesc: "Monthly send cap is now {count} emails/month",
  billingSoftBufferReachedDesc:
    "You’ve already sent {sent} emails this billing period, which is at or above the {buffer} soft buffer ({allowance} allowance + 10% buffer). New or scheduled campaigns, transactional emails, active automations, and double opt-in confirmations will be blocked until the next billing period.",
  billingStartingCheckout: "Starting checkout…",
  billingStatusPastDue: "Past due",
  billingStatusReadOnly: "Read-only",
  billingStepperDecreaseAria: "Decrease {label}",
  billingStepperIncreaseAria: "Increase {label}",
  billingSwitchAnnualAction: "Switch to annual (2 months free)",
  billingTabPlanAndBilling: "Plan & billing",
  billingTrialPlanName: "14-day free trial",
  billingTwoFactorDefaultDetail:
    "This billing account includes an organization that requires two-factor authentication. Set up 2FA on your account to continue.",
  billingTwoFactorRequiredBy: "Required by {organization}. {detail}",
  billingUpdatedTotalLabel: "Updated total",
  billingUsageByOrgTitle: "Usage by organization",
  billingViewCampaignReportsAction: "View campaign reports",
  billingViewPastInvoicesAction: "View past invoices",
  billingViewSuppressionsAction: "View suppressions",
  billingVolumeDesc:
    "Each extra block adds 10,000,000 emails/month at $150/month ($1,500/year), prorated through Creem.",
  billingVolumeErrorFallback:
    "Mailquilt couldn’t update send volume blocks. Check your connection, then try again.",
  billingVolumeLabel: "Extra 10M blocks",
  billingVolumeSaveAction: "Save send volume",
  billingVolumeStepperDescUnverified:
    "High-volume verification is required to keep or add +10M blocks. Set this to 0 to remove existing blocks.",
  billingVolumeStepperDescVerified:
    "Number of additional 10M/month blocks above your {base} allowance.",
  billingVolumeTitle: "Extra send volume (+10M blocks)",
  billingVolumeUpdatedToastTitle: "Updated send volume capacity",
  billingWhenTrialEndsTitle: "When the trial ends",
  brandKitAccentColorLabel: "Accent color",
  brandKitAddLink: "Add link",
  brandKitBackgroundColorLabel: "Background color",
  brandKitFontStackLabel: "Email font stack",
  brandKitFooterLineLabel: "Brand footer line (optional)",
  brandKitGuardrailsAbout:
    "Checks visual emails against your saved colors and font stack before sending, with one-click undoable fixes.",
  brandKitGuardrailsTitle: "Brand guardrails",
  brandKitIdentityAbout:
    "Applied automatically as defaults in Markdown emails and visual starters. Every color must be a 6-digit hex value and links must use https://.",
  brandKitIdentityTitle: "Brand identity",
  brandKitLogoUrlLabel: "Logo URL (optional)",
  brandKitPreviewTitle: "Live preview",
  brandKitPrimaryColorLabel: "Primary color",
  brandKitRemoveLink: "Remove link",
  brandKitResetDefaults: "Reset defaults",
  brandKitSocialLinksLabel: "Social links ({count}/{max})",
  brandKitTextColorLabel: "Body text color",
  cloneAutomationAction: "Clone automation",
  cloneAutomationBusy: "Cloning automation…",
  cloneAutomationDesc:
    "Create a draft copy of this automation in another organization you manage.",
  cloneAutomationHelper:
    "Clones as a draft with zero active runs. Matching lists, tags, and fields remap automatically; images copy to the destination organization.",
  cloneChipAdminRequired: "Admin required",
  cloneChipDifferentAccount: "Different account",
  cloneChipNotEligible: "Not eligible",
  cloneCopiedHeading: "Copied to destination ({count})",
  cloneDestinationCount: "{count} organizations",
  cloneDestinationFilteredCount: "{filtered} of {total}",
  cloneDestinationLabel: "Destination organization",
  cloneDestinationListAria: "Destination organizations",
  cloneDoneAutomationAttention:
    "“{name}” was saved as a draft with zero active runs. Review the items below before turning it on.",
  cloneDoneAutomationClean:
    "“{name}” was saved as a draft with zero active runs. No references need attention.",
  cloneDoneSegmentAttention:
    "“{name}” was copied to {organization}. Review the rules below before using it in a campaign.",
  cloneDoneSegmentClean:
    "“{name}” was copied and is ready to use. No references need attention.",
  cloneDoneTemplateAttention:
    "“{name}” was saved as a draft template. Review the items below before publishing.",
  cloneDoneTemplateClean:
    "“{name}” was saved as a draft template and is ready to edit. No references need attention.",
  cloneEmptyDescription:
    "You need an Admin or Owner role in at least one other organization to clone here. Create another organization or ask an owner to update your role.",
  cloneEmptyTitle: "No eligible destination organizations",
  cloneErrorFallback:
    "Mailquilt couldn’t clone this item right now. Check your connection, then try again.",
  cloneErrorNotFound:
    "{target} is no longer accessible. Choose another organization.",
  cloneErrorReadOnly:
    "{target} is read-only due to billing status. Update billing before cloning here.",
  cloneErrorRole:
    "Your role in {target} changed. Admin or owner access is required to clone here.",
  cloneErrorStorage:
    "Image storage is temporarily unavailable. Try cloning again shortly.",
  cloneErrorSuspended: "{target} is suspended and cannot receive cloned items.",
  cloneErrorTwoFactor:
    "{target} requires two-factor authentication. Set up 2FA on your account before cloning here.",
  cloneFilterAria: "Filter organizations",
  cloneFilterPlaceholder: "Filter organizations…",
  cloneMatchedAutoHeading: "Matched automatically ({count})",
  cloneNeedsAttentionHeading: "Needs attention ({count})",
  cloneNoFilterMatches: "No organizations match your filter.",
  cloneOpenInOrgAction: "Open in {organization}",
  cloneSegmentAction: "Clone segment",
  cloneSegmentBusy: "Cloning segment…",
  cloneSegmentDesc:
    "Create a copy of this segment in another organization you manage.",
  cloneSegmentHelper:
    "Matching lists, tags, and custom fields remap automatically. Unmatched rules clear to safe placeholders for review.",
  cloneStatusCopied: "Copied",
  cloneStatusPreserved: "Preserved",
  cloneStatusRemapped: "Remapped",
  cloneStayHereAction: "Stay here",
  cloneTemplateAction: "Clone template",
  cloneTemplateBusy: "Cloning template…",
  cloneTemplateDesc:
    "Create a draft copy of this template in another organization you manage.",
  cloneTemplateHelper:
    "Clones as an unpublished draft. Locked brand regions stay preserved and internal images copy to the destination organization.",
  cloneTitleDone: "Cloned to {organization}",
  cloneTitleFallback: "Clone to another organization",
  cloneTitleItem: "Clone “{name}”",
  cloneUnsavedNotice:
    "Clones the last saved version. Save first to include unsaved edits.",
  cloudflareAddCnameVerifyAction: "Add CNAME & verify",
  cloudflareBadgeAlreadySet: "Already set",
  cloudflareBadgeCreate: "Create (DNS only)",
  cloudflareBadgeSkip: "Skip",
  cloudflareCheckDnsNowAction: "Check DNS now",
  cloudflareClearPreviewAction: "Clear preview",
  cloudflareCnameAddedToastDesc:
    "Added CNAME in {zone}. Mailquilt will check DNS again automatically.",
  cloudflareCnameAddedToastTitle: "CNAME added to Cloudflare",
  cloudflareCnameDialogDesc:
    "Add the CNAME record for {domain} with a one-time token. Mailquilt never saves this token, sets the record to DNS only, and never overwrites an existing conflicting record.",
  cloudflareCreateTokenLink: "Create one-time token in Cloudflare",
  cloudflareDnsAddRecordMany: "Add {count} records",
  cloudflareDnsAddRecordOne: "Add 1 record",
  cloudflareDnsDialogDescNonSes:
    "Add Mailquilt’s DMARC record for {domain} to Cloudflare with a one-time token. Mailquilt never saves this token, sets every record to DNS only, and never overwrites existing records; copy your provider’s DKIM keys separately.",
  cloudflareDnsDialogDescSes:
    "Add missing DNS records for {domain} to Cloudflare with a one-time token. Mailquilt never saves this token, sets every record to DNS only, and never overwrites existing DMARC, SPF, or apex MX records.",
  cloudflareDnsDialogTitle: "Add records to Cloudflare",
  cloudflareDnsDmarcLegend: "DMARC policy (when creating a new record)",
  cloudflareDnsDmarcNoneDesc:
    "v=DMARC1; p=none. Safe start that won’t quarantine existing office mail.",
  cloudflareDnsDmarcNoneLabel: "Monitor only (recommended safe start)",
  cloudflareDnsDmarcQuarantineDesc:
    "v=DMARC1; p=quarantine. Asks inboxes to send failing mail to spam.",
  cloudflareDnsDmarcQuarantineLabel: "Quarantine failing mail",
  cloudflareDnsDomainNotFound: "This domain no longer exists.",
  cloudflareDnsNoChangesToastDesc: "No new records were needed in {zone}.",
  cloudflareDnsNoChangesToastTitle: "No DNS changes needed",
  cloudflareDnsPlannedChangesZone: "Planned changes for zone {zone}",
  cloudflareDnsPriority: "Priority {priority}",
  cloudflareDnsRecheckAction: "Re-check DNS",
  cloudflareDnsUpdatedToastDescMany:
    "Added {count} DNS records to {zone} and re-checked {domain}.",
  cloudflareDnsUpdatedToastDescOne:
    "Added 1 DNS record to {zone} and re-checked {domain}.",
  cloudflareDnsUpdatedToastTitle: "Cloudflare DNS updated",
  cloudflareErrorFallback:
    "Mailquilt couldn’t reach Cloudflare DNS. Check the token and try again.",
  cloudflareErrorInsufficientRole:
    "Only an organization owner or admin can update Cloudflare DNS.",
  cloudflareErrorPublicPagesRequired:
    "Save a public pages domain first, then try again.",
  cloudflareErrorTrackingRequired:
    "Save a tracking domain first, then try again.",
  cloudflareNoChangesToastDesc: "No new records were added in {zone}.",
  cloudflareNoChangesToastTitle: "No DNS changes made",
  cloudflareOpensNewTabSr: " (opens in a new tab)",
  cloudflarePlannedChangeZone: "Planned change for zone {zone}",
  cloudflarePreviewChangesAction: "Preview changes",
  cloudflareRequestFailedTitle: "Cloudflare DNS request failed",
  cloudflareTargetPrefix: "Target: ",
  cloudflareTokenHelp:
    "Pre-selects Zone Read and DNS Edit. You can revoke it in Cloudflare right after this step.",
  cloudflareTokenLabel: "One-time Cloudflare API token",
  cloudflareTokenPlaceholder: "Paste token",
  cloudflareTokenRequiredError: "Paste a one-time Cloudflare API token.",
  cloudflareTokenShowLabel: "Show token",
  cloudflareTrackingVerifiedToast: "Tracking domain verified",
  consentAdminManaged: "Admin managed",
  consentCopiedSecretToast: "Copied signing secret",
  consentCopiedUrlToast: "Copied withdrawal endpoint URL",
  consentCopySecretAction: "Copy secret",
  consentCopySecretFailed:
    "Couldn’t copy the signing secret. Select it manually.",
  consentCopyUrlFailed: "Couldn’t copy the URL. Select it manually.",
  consentCopyUrlLabel: "Copy URL",
  consentEndpointHelp:
    "Accepts HMAC-SHA256 signed requests (x-mailquilt-signature and x-mailquilt-timestamp) or a scoped contacts:write API key.",
  consentEndpointLabel: "Consent Manager withdrawal endpoint",
  consentLoadFailedTitle: "Signing secret status didn’t load",
  consentLoadingStatusAria: "Loading Consent Manager webhook status",
  consentLoadingStatusText: "Loading signing secret status…",
  consentNewSecretNote:
    "Copy this signing secret now. Mailquilt won’t show it again.",
  consentNewSecretTitle: "New Consent Manager signing secret",
  consentReadOnlyNote:
    "Only organization owners and admins can view or rotate the Consent Manager signing secret.",
  consentRotateAction: "Rotate secret",
  consentRotateDialogDesc:
    "Rotating generates a new signing secret immediately. Any Consent Manager using the previous secret will receive 401 until updated.",
  consentRotateDialogTitle: "Rotate Consent Manager signing secret?",
  consentRotateErrorFallback:
    "Mailquilt couldn’t rotate the signing secret. Check your connection, then try again.",
  consentRotateErrorRole:
    "Only an organization owner or admin can rotate the Consent Manager signing secret.",
  consentRotatedToast: "Rotated Consent Manager signing secret",
  consentRotating: "Rotating…",
  consentSecretSetSr: "Consent Manager signing secret set ({prefix})",
  consentSigningSecretHelp:
    "Secrets are encrypted at rest and shown only once when rotated.",
  consentSigningSecretLabel: "Signing secret",
  consentWebhookLabel: "Consent Manager webhook",
  domainsAddAction: "Add a domain",
  domainsAddPageDescription:
    "Mailquilt shows the DNS records it needs, and checks them as soon as it’s added.",
  domainsAddPageTitle: "Add a domain",
  domainsAddSectionDkimTitle: "DKIM selectors",
  domainsAddSectionDomainTitle: "Domain",
  domainsAdminRequiredTitle: "Admin access required",
  domainsCheckNow: "Check now",
  domainsChecking: "Checking…",
  domainsColActions: "Actions",
  domainsColDomain: "Domain",
  domainsColLastChecked: "Last checked",
  domainsColStatus: "Status",
  domainsEditAddSelectorAction: "Add another selector",
  domainsEditDescription:
    "Update the DKIM selectors or return path for {domain}. Saving clears the previous check and re-checks DNS.",
  domainsEditDuplicateSelectorError: "Enter each selector once.",
  domainsEditErrorFallback:
    "Mailquilt couldn’t update {domain}. Check your connection, then try again.",
  domainsEditErrorRole:
    "Only an organization owner or admin can edit a domain.",
  domainsEditMaxSelectorsNote: "A domain can have up to {max} selectors.",
  domainsEditRemoveSelectorAria: "Remove selector {index}",
  domainsEditReturnPathHelp: "Leave empty to remove the return path.",
  domainsEditReturnPathLabel: "Return path domain (optional)",
  domainsEditSelectorHelp: "Only the part before ._domainkey. {examples}",
  domainsEditSelectorLabel: "Selector {index}",
  domainsEditTitle: "Edit {domain}",
  domainsEditTooLongError:
    "This domain and its selectors are too long for DNS to look up.",
  domainsEditUpdatedRecheckedDesc: "DNS records were re-checked.",
  domainsEditUpdatedRetryDesc:
    "Saved changes. Open the domain to retry the DNS check.",
  domainsEditUpdatedToastTitle: "Updated {domain}",
  domainsEmptyDescriptionAdmin:
    "Add the domain your Campaigns are sent from, such as the one in news@yourbrand.com. Mailquilt shows the DNS records it needs and checks them.",
  domainsEmptyDescriptionMember:
    "Ask an organization admin or owner to add the domain your Campaigns are sent from.",
  domainsEmptyTitle: "No domains yet",
  domainsGoToDomains: "Go to Domains",
  domainsLoadFailed: "The domains didn’t load",
  domainsLoading: "Loading the domains",
  domainsMenuEditAction: "Edit domain",
  domainsMenuMoreAria: "More for {domain}",
  domainsNeverChecked: "Never",
  domainsNotFoundError:
    "{domain} no longer exists. Someone may have removed it.",
  domainsPageDescription:
    "Campaigns are sent only from addresses at a domain here whose DKIM and DMARC records pass. Mailquilt checks again just before each send.",
  domainsPageTitle: "Domains",
  domainsReadGuide: "Read the guide",
  domainsRemoveAction: "Remove domain",
  domainsRemoveDescription:
    "Campaigns from addresses at {domain} can’t be sent, or start on schedule, until it’s added again. Its DNS records stay as they are.",
  domainsRemoveErrorFallback:
    "Mailquilt couldn’t confirm that {domain} was removed. Try again.",
  domainsRemoveErrorRole:
    "Only an organization owner or admin can remove a domain.",
  domainsRemoveTitle: "Remove {domain}?",
  domainsRemovedToast: "Removed {domain}",
  domainsStatusBlocked: "Can’t send yet",
  domainsStatusChecking: "Checking its DNS records…",
  domainsStatusReady: "Ready",
  domainsStatusUnchecked: "Not checked yet",
  domainsStatusWarningMany: "Ready, with {count} warnings",
  domainsStatusWarningOne: "Ready, with 1 warning",
  incomingWebhooksAbout:
    "Receive signed JSON webhooks to add contacts, subscribe them to lists, apply tags, or record events.",
  incomingWebhooksAddAction: "Add incoming webhook",
  incomingWebhooksEmptyDescription:
    "Connect Typeform, Tally, Cal.com, Calendly, or any app that sends signed JSON to add contacts, subscribe them to lists, and record events.",
  incomingWebhooksEmptyTitle: "No incoming webhooks yet",
  incomingWebhooksLoadFailed: "Incoming webhooks didn’t load",
  incomingWebhooksLoading: "Loading incoming webhooks",
  incomingWebhooksRestrictedDescription:
    "Only organization owners and admins can view or manage incoming webhooks.",
  incomingWebhooksRestrictedTitle: "Incoming webhooks are restricted",
  instanceAccountEmailsTitle: "Account emails",
  instanceAdminReadyTitle: "Your admin account is ready",
  instanceBillingAccountsAbout:
    "Hosted billing accounts on this install. Grant comped beta access, set beta send limits, or approve volume past 10M emails/month.",
  instanceBillingAccountsTitle: "Billing accounts",
  instanceContinueToHome: "Continue to Home",
  instanceGoToHome: "Go to Home",
  instanceLoadFailed: "Instance settings didn’t load",
  instanceLoading: "Loading instance settings",
  instanceNotAdminDescription:
    "Only the person who runs this Mailquilt can see or change its settings.",
  instanceOrgsClearFilters: "Clear filters",
  instanceOrgsFilterStatusLabel: "Filter organizations by status",
  instanceOrgsNoMatchesDescription:
    "No organizations match your search or status filter.",
  instanceOrgsNoMatchesTitle: "No matching organizations",
  instanceOrgsSearchLabel: "Search organizations",
  instanceOrgsSearchPlaceholder: "Search by name, org_ ID, or tracking domain",
  instanceOrgsSuspendAction: "Suspend",
  instanceOrgsSuspendedChip: "Suspended",
  instanceOrgsTitle: "Organizations",
  instanceOrgsUnsuspendAction: "Unsuspend",
  instanceOrgsUnsuspending: "Unsuspending…",
  instancePageDescription:
    "These apply to everyone on this Mailquilt. Only you can see them, as its admin.",
  instancePageTitle: "Instance settings",
  instanceReadinessAbout: "Operational checks for this self-hosted deployment.",
  instanceReadinessEnabled: "Enabled",
  instanceReadinessNotSet: "Not set",
  instanceReadinessOptional: "Optional",
  instanceReadinessReady: "Ready",
  instanceReadinessReminder: "Reminder",
  instanceReadinessSyncNeeded: "Sync needed",
  instanceReadinessTemplateUploads: "Template image uploads",
  instanceReadinessTitle: "Instance readiness",
  instanceSaveProvider: "Save provider",
  instanceSendTestEmail: "Send test email",
  instanceSignUpAbout:
    "Anyone can sign in once they have an account. This decides who can make one.",
  instanceSignUpInviteOnly: "Invite only",
  instanceSignUpInviteOnlyDesc:
    "Only people invited by an organization owner can make an account.",
  instanceSignUpOpen: "Anyone with the address",
  instanceSignUpOpenDesc:
    "Anyone who can open {host} can make an account and their own organizations.",
  instanceSignUpTitle: "Who can sign up",
  instanceTelemetryAbout:
    "Anonymous server-side counts, feature usage, and provider types help prioritize what Mailquilt builds next.",
  instanceTelemetrySwitchLabel: "Send anonymous usage telemetry",
  instanceTelemetryTitle: "Usage telemetry",
  mcpAgentsTitle: "MCP & agents",
  mcpApprovalsTitle: "Pending human approvals",
  mcpClientsTitle: "Connected MCP clients",
  mcpEndpointLabel: "Remote MCP endpoint",
  membersActiveHeading: "Active members ({count})",
  membersInviteAction: "Invite member",
  membersLoadFailed: "Members didn’t load",
  membersLoading: "Loading members",
  membersPendingEmptyDescription:
    "Invitations you send appear here until they’re accepted or expire.",
  membersPendingEmptyTitle: "No pending invitations",
  membersPendingHeading: "Pending invitations",
  membersPendingLoadFailed: "Pending invitations didn’t load",
  membersPendingLoading: "Loading invitations",
  orgBackToCampaign: "Back to campaign",
  orgCreateAction: "Create organization",
  orgCreateBillingAvailable:
    "{count} of {limit} {orgNoun} used ({remaining} remaining {scope}).",
  orgCreateBillingLimitReached:
    "You’re using {count} of {limit} {orgNoun} {scope}. {nextStep}",
  orgCreateBusy: "Creating…",
  orgCreateErrorFallback:
    "Mailquilt couldn’t create the organization. Check your connection, then try again.",
  orgCreateGoalClientBrandsDesc: "Separate organizations per brand.",
  orgCreateGoalClientBrandsLabel: "Client brands",
  orgCreateGoalLegend: "What are you starting with? (optional)",
  orgCreateGoalMigrateDesc: "Bring contacts over from another tool.",
  orgCreateGoalMigrateLabel: "Migrate a list",
  orgCreateGoalNewsletterDesc: "Publish recurring issues to readers.",
  orgCreateGoalNewsletterLabel: "Start a newsletter",
  orgCreateGoalOptional: "(optional)",
  orgCreateGoalPrompt: "What are you starting with?",
  orgCreateGoalTransactionalDesc: "Send receipts, resets, and alerts by API.",
  orgCreateGoalTransactionalLabel: "Transactional API",
  orgCreateHeardAboutHint: "Optional. Helps us know what to keep building.",
  orgCreateHeardAboutLabel: "How did you hear about Mailquilt?",
  orgCreateHeardAboutPlaceholder: "ChatGPT, Google, GitHub, or a friend",
  orgCreateNameHint: "Usually the brand or newsletter’s name.",
  orgCreateNextStepOpenExtra: "Go to Billing to add extra organizations.",
  orgCreateNextStepOpenPaid:
    "Go to Billing to choose a paid plan for more organizations.",
  orgCreateNextStepOpenUpgrade:
    "Go to Billing to upgrade for more organizations.",
  orgCreateNextStepOpenUpgradeOrExtra:
    "Go to Billing to upgrade or add extra organizations.",
  orgCreateNextStepSupportExtra: "Contact support to add extra organizations.",
  orgCreateNextStepSupportUpgrade:
    "Contact support to upgrade or adjust your plan limit.",
  orgCreateNextStepSwitchExtra: "{switchPhrase} to add extra organizations.",
  orgCreateNextStepSwitchPaid:
    "{switchPhrase} to choose a paid plan for more organizations.",
  orgCreateNextStepSwitchUpgrade:
    "{switchPhrase} to upgrade for more organizations.",
  orgCreateNextStepSwitchUpgradeOrExtra:
    "{switchPhrase} to upgrade or add extra organizations.",
  orgCreateNoticeNextStepAgencyOpen:
    "Add extra organizations in Billing to create another.",
  orgCreateNoticeNextStepBetaOpen:
    "Choose a paid plan in Billing to create more.",
  orgCreateNoticeNextStepBetaSupport:
    "Contact support to adjust your plan limit.",
  orgCreateNoticeNextStepBetaSwitch: "{switchPhrase} to choose a paid plan.",
  orgCreateNoticeNextStepUpgradeOpen:
    "Upgrade your plan in Billing to create more.",
  orgCreateOpenBillingAction: "Open billing",
  orgCreateReadOnlyOpenError:
    "Your billing account is read-only, so you can’t create a new organization right now. Go to Billing to pick or reactivate a plan.",
  orgCreateReadOnlyOpenNotice:
    "Your billing account is read-only, so you can’t create a new organization until you pick or reactivate a plan.",
  orgCreateReadOnlySupport:
    "Your billing account is read-only, so you can’t create a new organization right now. Contact support to pick or reactivate a plan.",
  orgCreateReadOnlySwitch:
    "Your billing account is read-only, so you can’t create a new organization right now. {switchPhrase} to pick or reactivate a plan.",
  orgCreateScopeBetaAvail: "in your beta access",
  orgCreateScopeBetaLimit: "included in your beta access",
  orgCreateScopePlan: "on your {plan} plan",
  orgCreateScopeTrialAvail: "in your trial",
  orgCreateScopeTrialLimit: "included in your trial",
  orgCreateSwitchBillingGeneric: "Switch organization & open billing",
  orgCreateSwitchBillingNamed: "Switch to {organization} & open billing",
  orgCreateSwitchPhraseGeneric:
    "Switch to an organization on your own billing account and open Billing",
  orgCreateSwitchPhraseNamed: "Switch to {organization} and open Billing",
  orgDeleteAction: "Delete organization",
  orgDeleteTitle: "Delete organization",
  orgDeleteWarning:
    "This cannot be undone. All owners are notified by email when an organization is deleted.",
  orgNameAbout:
    "Shown in the sidebar switcher, email footers, and team invitations.",
  orgNameFieldLabel: "Organization name",
  orgNameReadOnlyNote:
    "Only an organization owner or admin can rename this organization.",
  orgNameTitle: "Organization name",
  orgNewDialogDescription:
    "Make one for each brand or newsletter you send for. Its contacts, campaigns and sending settings stay separate from your others.",
  orgNewDialogTitle: "New organization",
  orgNounMany: "organizations",
  orgNounOne: "organization",
  orgPageDescription: "These apply to everyone in {organization}",
  orgPageTitle: "Settings",
  orgPostalAbout:
    "Anti-spam laws ask every marketing email to say where you can be reached by post, so each campaign ends with it.",
  orgPostalDialogDescription:
    "Anti-spam laws ask every marketing email to include where you can be reached by post. Line breaks become commas in the footer.",
  orgPostalDialogFieldHelp: "A street address, PO box or registered mailbox.",
  orgPostalDialogSaveAction: "Save postal address",
  orgPostalDialogTitle: "Add postal address",
  orgPostalEmpty: "No postal address set yet.",
  orgPostalFieldDescription:
    "A street address, PO box or registered mailbox. Line breaks become commas in the email.",
  orgPostalFieldLabel: "Postal address",
  orgPostalPreviewCaption: "How it ends every campaign",
  orgPostalPreviewPlaceholder: "Your postal address goes here",
  orgPostalReadOnlyNote:
    "Only an organization owner or admin can change the postal address.",
  orgPostalSaveErrorFallback:
    "Mailquilt couldn’t save the postal address. Check your connection, then try again.",
  orgPostalSavedToast: "Saved the postal address",
  orgPostalTitle: "Postal address",
  orgRecipientAbout:
    "Sets the language and writing direction for email footers, confirmation emails, and public unsubscribe, preference, confirmation, and signup pages. Add optional regional disclosures such as a German § 5 DDG Impressum.",
  orgRecipientGrievanceLabel: "Grievance officer contact or URL (optional)",
  orgRecipientGrievanceReadOnly: "Grievance officer contact or URL",
  orgRecipientInsertImpressum: "Insert § 5 DDG Impressum template",
  orgRecipientLegalFooterLabel: "Legal footer / Impressum",
  orgRecipientLocaleHelper:
    "Applies to recipient-facing emails and public pages. Does not change the dashboard language.",
  orgRecipientLocaleLabel: "Recipient language",
  orgRecipientLocaleRtlHelper:
    "Right-to-left layout is enabled for email footers, confirmation emails, and public pages.",
  orgRecipientNoLegalFooter: "No legal footer set.",
  orgRecipientNotSet: "Not set",
  orgRecipientPrivacyUrlLabel: "Privacy notice URL (optional)",
  orgRecipientPrivacyUrlReadOnly: "Privacy notice URL",
  orgRecipientReadOnlyNote:
    "Only an organization owner or admin can change recipient language and legal footer settings.",
  orgRecipientTitle: "Recipient language & legal footer",
  orgSaving: "Saving…",
  orgTabAddressChecks: "Address checks",
  orgTabAiAgents: "AI & agents",
  orgTabApiKeys: "API keys",
  orgTabBrandKit: "Brand kit",
  orgTabGeneral: "General",
  orgTabIncomingWebhooks: "Incoming webhooks",
  orgTabMembers: "Members",
  orgTabOutboundWebhooks: "Outbound webhooks",
  orgTabSecurity: "Security",
  orgTrackingAbout:
    "Tracked links and open pixels use this domain instead of the app’s own address. Required on hosted installs to enable tracking.",
  orgTrackingActionManage: "Manage",
  orgTrackingActionSetUp: "Set up tracking domain",
  orgTrackingActionVerifyDns: "Verify DNS",
  orgTrackingActionViewDetails: "View details",
  orgTrackingAwaitingCname: "Awaiting CNAME",
  orgTrackingDnsMismatch: "DNS mismatch",
  orgTrackingNotConfigured: "Not configured",
  orgTrackingTitle: "Tracking domain",
  orgTrackingVerified: "Verified",
  orgTransactionalAbout:
    "Choose how long Mailquilt keeps rendered HTML, plain text, and attachments after delivery so failed messages can be replayed. Delivery metadata and bounce tracking are always kept.",
  orgTransactionalDayMany: "{count} days",
  orgTransactionalDayOne: "{count} day",
  orgTransactionalDaysUnit: "days",
  orgTransactionalImmediateRedact: "Immediate redact-on-delivery",
  orgTransactionalReadOnlyNote:
    "Only an organization owner or admin can change transactional body retention.",
  orgTransactionalRetentionLabel: "Body retention (0–365 days)",
  orgTransactionalRetentionShort: "Body retention",
  orgTransactionalTitle: "Transactional messages",
  orgTwoFactorGateAccessibleNo2fa: "Still accessible without 2FA",
  orgTwoFactorGateAlsoRequire2fa: "Also require 2FA",
  orgTwoFactorGateDescription:
    "This organization requires authenticator app two-factor authentication for browser sessions and MCP OAuth grants.",
  orgTwoFactorGateLeaveAction: "Leave organization",
  orgTwoFactorGateLeaveDesc:
    "You will lose access to {organization} immediately. An owner will need to invite you again if you want to rejoin.",
  orgTwoFactorGateLeaveErrorFallback:
    "Mailquilt couldn’t remove you from this organization. Check your connection, then try again.",
  orgTwoFactorGateLeaveErrorLastOwner:
    "You can’t leave because you’re the last owner or the billing account owner for this organization. Set up 2FA to manage ownership or transfer billing first.",
  orgTwoFactorGateLeaveTitle: "Leave {organization}?",
  orgTwoFactorGateLeaving: "Leaving…",
  orgTwoFactorGateLeftToast: "Left {organization}",
  orgTwoFactorGateNoOtherOrgs: "No other organizations on this account",
  orgTwoFactorGateOtherOrgs: "Other organizations",
  orgTwoFactorGateSignOut: "Sign out",
  orgTwoFactorGateSignOutError:
    "Couldn’t sign out. Check your connection, then try again.",
  orgTwoFactorGateSignedInAs: "Signed in as",
  orgTwoFactorGateStayAction: "Stay in organization",
  orgTwoFactorGateSwitchOrg: "Switch organization",
  orgTwoFactorGateYourStatus: "Your 2FA status",
  orgsUnavailableDescription:
    "Nothing in your account has changed. Check your connection, then try again.",
  orgsUnavailableTitle: "Your organizations didn’t load",
  outboundTabDeliveries: "Outbound deliveries",
  outboundTabDeliveriesShort: "Deliveries",
  outboundTabEndpoints: "Endpoints",
  outboundTabFailed: "Failed jobs",
  outboundTabFailedCount: "Failed jobs ({count})",
  outboundTabFailedShort: "Failed",
  outboundTabFailedShortCount: "Failed ({count})",
  outboundTabProviders: "Provider webhooks",
  outboundTabProvidersShort: "Providers",
  outboundWebhooksAddAction: "Add endpoint",
  outboundWebhooksEmptyDescription:
    "Send HMAC-SHA256 signed HTTPS events to your server, Zapier, Make, n8n, or Activepieces when contacts, campaigns, or transactional emails change.",
  outboundWebhooksEmptyTitle: "No outbound webhooks yet",
  outboundWebhooksLoadFailed: "Outbound webhooks didn’t load",
  outboundWebhooksLoading: "Loading outbound webhooks",
  pendingInvitesAcceptAction: "Accept invitation",
  pendingInvitesAcceptAria: "Accept invitation to {organization}",
  pendingInvitesCreateHeading: "Or create your own organization",
  pendingInvitesCreateSubtitle:
    "It holds one brand’s contacts, campaigns and sending settings.",
  pendingInvitesErrorAlreadyMember:
    "You’re already a member of this organization.",
  pendingInvitesErrorExpired: "This invitation has expired or been revoked.",
  pendingInvitesErrorFallback:
    "Mailquilt couldn’t accept this invitation. Check your connection, then try again.",
  pendingInvitesHeadingManyPrefix: "You have {count} invitations ",
  pendingInvitesHeadingOnePrefix: "You have an invitation ",
  pendingInvitesHeadingTone: "waiting",
  pendingInvitesJoinErrorTitle: "Couldn’t join {organization}",
  pendingInvitesJoinedToast: "Joined {organization}",
  pendingInvitesJoining: "Joining…",
  pendingInvitesRoleExpires: "{role}, expires {date}",
  pendingInvitesSubtitle:
    "Accept to join right away, or create your own organization below.",
  pendingInvitesWelcome: "Welcome, {firstName}.",
  prefCenterAbout:
    "Controls the snooze pause buttons, email frequency options, and branding shown on recipient public pages.",
  prefCenterBrandLogoLabel: "Brand Kit logo",
  prefCenterBrandLogoSwitch:
    "Show Brand Kit logo on preference center, unsubscribe, and confirmation pages",
  prefCenterFrequencyLabel: "Email frequency selector",
  prefCenterFrequencySwitch:
    "Show email frequency selector (All updates, Weekly digest, Monthly highlights)",
  prefCenterHidden: "Hidden",
  prefCenterSavedToast: "Saved preference center settings",
  prefCenterShown: "Shown",
  prefCenterSnoozeDays: "{days} days",
  prefCenterSnoozePresets: "Snooze presets",
  prefCenterSnoozePresetsHelp:
    "Choose which temporary pause durations appear on the preference center.",
  prefCenterSnoozeRequiredError: "Choose at least one snooze preset duration.",
  prefCenterTitle: "Preference center",
  providersBadgeCampaignsDefault: "Campaigns default",
  providersBadgeDefault: "Default",
  providersBadgeTransactionalDefault: "Transactional default",
  providersBadgeTransactionalOnly: "Transactional only",
  providersColActions: "Actions",
  providersColName: "Name",
  providersColSecurity: "Security",
  providersColSendsAs: "Sends as",
  providersColServer: "Server",
  providersConnectAction: "Connect a provider",
  providersConnectBusy: "Connecting…",
  providersConnectPageDescription:
    "Verify credentials, import domain settings automatically when available, and send a test email.",
  providersConnectPageTitle: "Connect a provider",
  providersConnectedCount: "{count} connected",
  providersDeleteAction: "Delete connection",
  providersDeleteDescLettermint:
    "{organization} can’t send through it any more, and its saved Lettermint API token and webhook signing secret are erased. This can’t be undone.",
  providersDeleteDescMailgun:
    "{organization} can’t send through it any more, and its saved API key and webhook signing key are erased. This can’t be undone.",
  providersDeleteDescNoSecret:
    "{organization} can’t send through it any more. This can’t be undone.",
  providersDeleteDescPostmark:
    "{organization} can’t send through it any more, and its saved Server API token and webhook secret are erased. This can’t be undone.",
  providersDeleteDescSendgrid:
    "{organization} can’t send through it any more, and its saved API key and Event Webhook verification key are erased. This can’t be undone.",
  providersDeleteDescSesKey:
    "{organization} can’t send through it any more, and its saved access key is erased. This can’t be undone.",
  providersDeleteDescSmtpAuth:
    "{organization} can’t send through it any more, and its saved username and password are erased. This can’t be undone.",
  providersDeleteErrorFallback:
    "Mailquilt couldn’t confirm that {name} was deleted. Try again.",
  providersDeleteErrorNotFound:
    "This connection no longer exists. Someone may have deleted it.",
  providersDeleteErrorRole:
    "Only an organization owner or admin can delete a provider connection.",
  providersDeleteTitle: "Delete {name}?",
  providersDeletedToast: "Deleted {name}",
  providersEditConnectionTitle: "Edit {name}",
  providersEditPageTitle: "Edit connection",
  providersEmptyDescriptionAdmin:
    "Connect Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, or the SMTP server you send with.",
  providersEmptyDescriptionMember:
    "Ask an organization admin or owner to connect Amazon SES, Lettermint, Mailgun, Postmark, SendGrid, or an SMTP provider.",
  providersEmptyTitle: "No provider connected yet",
  providersGoToProviders: "Go to Providers",
  providersLoadFailed: "Your providers didn’t load",
  providersLoading: "Loading providers",
  providersMenuBounces: "Bounces and complaints",
  providersMenuMakeCampaignDefault: "Make default for new Campaigns",
  providersMenuMakeTransactionalDefault: "Make default for Transactional",
  providersPageDescription:
    "{organization} sends through these, at your provider’s own price. Mailquilt never sends your email itself.",
  providersPageTitle: "Providers",
  providersSendTestAction: "Send test",
  providersTestAcceptedPrefix: "It should reach ",
  providersTestAcceptedSuffix:
    " within a minute, titled “{subject}”. If it doesn’t, check the spam folder.",
  providersTestAcceptedTitle: "{name} accepted the email",
  providersTestCopyMessageId: "Copy message ID",
  providersTestCredsUnreadableFix:
    "Re-enter the connection’s credentials, then try again. No email was sent.",
  providersTestCredsUnreadableTitle:
    "Mailquilt couldn’t read the saved credentials",
  providersTestDescription:
    "One email through {name}, from {email}, so you can check it arrives.",
  providersTestDetailServerSaid: "What the server said",
  providersTestDetailWentWrong: "What went wrong",
  providersTestMessageIdTrigger: "Message ID",
  providersTestNotFoundFix:
    "Someone deleted it. Reload the page to see your connections.",
  providersTestNotFoundTitle: "This connection no longer exists",
  providersTestRateLimitedFixMany: "Try again in {minutes} minutes.",
  providersTestRateLimitedFixOne: "Try again in 1 minute.",
  providersTestRateLimitedTitle:
    "You’ve sent {max} test emails in the last {minutes} minutes",
  providersTestReadOnlyFix:
    "Go to Billing to pick or reactivate a plan, then try sending test emails again.",
  providersTestReadOnlyTitle: "This organization is read-only",
  providersTestRoleFix:
    "Ask an organization admin or owner to send test emails through this provider.",
  providersTestRoleTitle:
    "Only an organization owner or admin can send test emails",
  providersTestSendAction: "Send",
  providersTestSendAgainAction: "Send again",
  providersTestSendToLabel: "Send to",
  providersTestServerUnreachableFix: "Check your connection, then try again.",
  providersTestServerUnreachableTitle: "Mailquilt couldn’t reach the server",
  providersTestSignedOutFix: "Sign in again, then try again.",
  providersTestSignedOutTitle: "You’ve been signed out",
  providersTestSuspendedFix:
    "Contact your instance administrator to lift the suspension before sending test emails.",
  providersTestSuspendedTitle: "Sending for this organization is suspended",
  providersTestTitle: "Send a test email",
  publicPagesDomainAddCloudflare: "Add CNAME to Cloudflare",
  publicPagesDomainAddCnameHelp:
    "Add this CNAME record at {provider}. Until verified, recipient links continue using Mailquilt’s default public pages URL.",
  publicPagesDomainChangeAction: "Change",
  publicPagesDomainChangeDomainAction: "Change domain",
  publicPagesDomainCheckedInline: " Checked {when}.",
  publicPagesDomainCheckedRecheckNote:
    "Checked {when}. Checks again every minute while this page is open.",
  publicPagesDomainCheckedSuffix: ". Checked {when}.",
  publicPagesDomainCheckingDns: "Checking DNS records…",
  publicPagesDomainCloudflareHintPrefix:
    "Using Cloudflare? Set proxy status to ",
  publicPagesDomainCloudflareHintStrong: "DNS only (grey cloud)",
  publicPagesDomainCloudflareHintSuffix:
    " so Mailquilt can verify the CNAME and provision HTTPS.",
  publicPagesDomainCnameNameLabel: "CNAME name",
  publicPagesDomainCnamePointsTo: "CNAME points to ",
  publicPagesDomainCnameTargetLabel: "CNAME target",
  publicPagesDomainDescription:
    "Serve signup forms, preference centers, unsubscribe, confirmation, re-confirmation, and web archive pages from your own subdomain.",
  publicPagesDomainDnsCheckFailedTitle: "DNS check failed",
  publicPagesDomainExpectedCnameTarget: "Expected CNAME target: ",
  publicPagesDomainFieldHelpDistinct:
    "Use a dedicated subdomain distinct from your tracking domain ({trackingDomain}).",
  publicPagesDomainFieldHelpNoTracking:
    "Use a dedicated subdomain like pages.yourdomain.com. Do not reuse your root domain or a hostname already serving a website.",
  publicPagesDomainFieldHelpPointPrefix: "Point the new subdomain to ",
  publicPagesDomainFieldHelpPointSuffix: " after saving.",
  publicPagesDomainFieldLabel: "Public pages domain",
  publicPagesDomainLoadFailed: "Public pages domain settings didn’t load",
  publicPagesDomainLoading: "Loading public pages domain settings",
  publicPagesDomainMatchesTrackingError:
    "Public pages domain must be different from your tracking domain. Choose a separate subdomain.",
  publicPagesDomainMemberEmpty: "No public pages domain configured",
  publicPagesDomainMemberPendingHelp:
    "Public pages continue serving on Mailquilt’s default URL until DNS verification succeeds.",
  publicPagesDomainMemberReadOnly:
    "Only an organization owner or admin can change the public pages domain.",
  publicPagesDomainNotVerifiedDesc:
    "CNAME record not matched yet. DNS updates can take a few minutes.",
  publicPagesDomainNotVerifiedToast: "DNS not verified yet",
  publicPagesDomainPageTitle: "Public pages domain",
  publicPagesDomainPreviewHeading: "Hosted public URLs using this domain",
  publicPagesDomainRemoveAction: "Remove domain",
  publicPagesDomainRemoveDesc:
    "Public pages on {domain} will stop serving immediately and new emails will use Mailquilt’s default public pages URL.",
  publicPagesDomainRemoveDialogTitle: "Remove public pages domain",
  publicPagesDomainRemoveErrorFallback:
    "Mailquilt couldn’t remove the public pages domain. Check your connection, then try again.",
  publicPagesDomainRemoveFallbackDesc:
    "Remove this custom public pages domain?",
  publicPagesDomainRemovedToast: "Public pages domain removed",
  publicPagesDomainRemovedToastDesc:
    "Public pages now use Mailquilt’s default public pages URL.",
  publicPagesDomainRemoving: "Removing…",
  publicPagesDomainResetWarningPrefix: "Switching away from ",
  publicPagesDomainResetWarningSuffix:
    " resets verification. New links fall back to Mailquilt’s default public pages URL until the new subdomain verifies.",
  publicPagesDomainResetWarningTitle:
    "Changing this domain resets verification",
  publicPagesDomainSaveAction: "Save domain",
  publicPagesDomainSaveErrorFallback:
    "Mailquilt couldn’t save the public pages domain. Check your connection, then try again.",
  publicPagesDomainSavedToast: "Public pages domain saved",
  publicPagesDomainSavedToastDesc:
    "Saved {domain}. Add the CNAME record below, then verify DNS.",
  publicPagesDomainShowFullHostname: "Show full hostname",
  publicPagesDomainShowHostOnly: "Show host label only",
  publicPagesDomainStatusNotConfigured: "Not configured",
  publicPagesDomainStatusPending: "Pending verification",
  publicPagesDomainStatusVerified: "Verified",
  publicPagesDomainStep1Title: "Choose a subdomain",
  publicPagesDomainStep2Title: "Add the CNAME record and verify DNS",
  publicPagesDomainStep2WaitHelp:
    "Save your subdomain in step 1 to get the CNAME record to add at your DNS host.",
  publicPagesDomainStepSrDone: "Step {number}, done: ",
  publicPagesDomainStepSrLater: "Step {number}: ",
  publicPagesDomainStepSrNext: "Step {number}, next: ",
  publicPagesDomainStepSrWaiting: "Step {number}, missing: ",
  publicPagesDomainTargetUnavailable:
    "Unavailable right now. Run Verify DNS or contact your instance administrator.",
  publicPagesDomainUnavailableError:
    "That domain isn’t available. It may be reserved or already used by another organization.",
  publicPagesDomainVerifiedToast: "Public pages domain verified",
  publicPagesDomainVerifyAction: "Verify DNS",
  publicPagesDomainVerifyErrorFallback:
    "Mailquilt couldn’t check DNS right now. Check your connection, then try again.",
  publicPagesDomainVerifyRequiredError:
    "Save a public pages domain first, then verify DNS.",
  publicPagesDomainVerifyRoleError:
    "Only an organization owner or admin can verify the public pages domain.",
  publicPagesDomainVerifying: "Verifying DNS…",
  publicPagesDomainWaitingCname: "Waiting for CNAME record. Not found yet.",
  publicPagesDomainWrongTargetFoundPrefix: "Found CNAME pointing to ",
  publicPagesDomainWrongTargetTitle: "CNAME points to the wrong target",
  publicPagesDomainWrongTargetUpdatePrefix: ". Update it to ",
  publicPagesDomainYourDnsProvider: "your DNS provider",
  roleAdmin: "Admin",
  roleMember: "Member",
  roleOwner: "Owner",
  securityEnforced: "Enforced",
  securityLogClearFilter: "Clear filter",
  securityLogEmptyTitle: "No security events yet",
  securityLogFilterLabel: "Filter by event type",
  securityLogLoadFailed: "Security log didn’t load",
  securityLogLoading: "Loading security log",
  securityLogNoMatchesTitle: "No matching security events",
  securityLogRestrictedDescription:
    "Only organization owners can view the {days}-day security event log.",
  securityLogRestrictedTitle: "Security log is restricted",
  securityLogTitle: "Security log",
  securityNotEnrolled: "Not enrolled",
  securityOptional: "Optional",
  securityOrgPolicyLabel: "Organization policy",
  securityRequire2faLabel: "Require two-factor authentication for all members",
  securitySetUp2fa: "Set up 2FA",
  securityTrackingPrivacyAbout:
    "Default open-pixel and click-link measurement policy when a contact has no explicit tracking preference, plus idempotent Consent Manager withdrawal webhooks.",
  securityTrackingPrivacyAboutShort:
    "Default open-pixel and click-link measurement policy and Consent Manager withdrawal webhook settings for this organization.",
  securityTrackingPrivacyLegend: "Default tracking privacy profile",
  securityTrackingPrivacyStandard: "Standard",
  securityTrackingPrivacyStrict: "Strict default-off",
  securityTrackingPrivacyTitle: "Tracking privacy & consent withdrawal",
  securityTwoFactorAbout:
    "Require authenticator app two-factor authentication for browser sessions and MCP OAuth grants in this organization.",
  securityTwoFactorTitle: "Two-factor authentication",
  securityYourTwoFactorLabel: "Your account 2FA",
  trackingDomainAddCloudflare: "Add CNAME to Cloudflare",
  trackingDomainChangeAction: "Change domain",
  trackingDomainClearAction: "Clear domain",
  trackingDomainDnsName: "Name",
  trackingDomainDnsOnly: "DNS only",
  trackingDomainDnsProxy: "Proxy status",
  trackingDomainDnsTarget: "Target",
  trackingDomainDnsType: "Type",
  trackingDomainFieldLabel: "Tracking domain",
  trackingDomainKeepCurrentAction: "Keep current domain",
  trackingDomainLoadFailed: "Tracking domain settings didn’t load",
  trackingDomainLoading: "Loading tracking domain settings",
  trackingDomainNotConfiguredMember: "No tracking domain configured",
  trackingDomainPageTitle: "Tracking domain",
  trackingDomainSaveAction: "Save domain",
  trackingDomainSaveResetAction: "Save & reset verification",
  trackingDomainStep1SavedTitle: "Tracking hostname saved",
  trackingDomainStep1Title: "Choose a tracking domain",
  trackingDomainStep2Title: "Point your CNAME record",
  transferAction: "Transfer ownership",
  transferAwaitingAcceptance: "Awaiting acceptance",
  transferCancelAction: "Cancel transfer",
  transferPendingTitle: "Ownership transfer pending",
  transferReceivingOwnerLabel: "Receiving owner",
  transferStatusLabel: "Status",
  transferTitle: "Transfer ownership",
  twoFactorRequiredTitle: "Two-factor authentication required",
  twoFactorSetUpAction: "Set up two-factor authentication",
} as const satisfies Record<string, string>;

export type SettingsMessages = Record<keyof typeof enSettings, string>;
