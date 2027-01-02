/**
 * Auto-generated from apps/docs/public/specs/openapi.json (bearerAuth operations only).
 * Do not edit manually; run `bun --filter @mailquilt/sdk generate`.
 */

/** Binary payload accepted by Mailquilt upload operations. @public */
export type BinaryBody = ArrayBuffer | Blob | Uint8Array | string;

/**
 * Ab Test Audience Too Small schema.
 * @public
 */
export type AbTestAudienceTooSmallEncoded = {
  readonly _tag: "AbTestAudienceTooSmall";
  readonly actualRecipients: number;
  readonly minimumRecipients: number;
};

/**
 * Ab Test Click Tracking Required schema.
 * @public
 */
export type AbTestClickTrackingRequiredEncoded = {
  readonly _tag: "AbTestClickTrackingRequired";
};

/**
 * Added To List schema.
 * @public
 */
export type AddedToListEncoded = {
  readonly added: number;
  readonly alreadySubscribed: number;
  readonly leftPending: number;
  readonly leftUnsubscribed: number;
};

/**
 * Address Blocked schema.
 * @public
 */
export type AddressBlockedEncoded = {
  readonly _tag: "AddressBlocked";
  readonly detail: string;
  readonly reason: "disposable" | "no_mx" | "role" | "vendor-invalid" | "vendor-catch-all" | "vendor-unknown";
};

/**
 * Address Flag Match Segment Predicate schema.
 * @public
 */
export type AddressFlagMatchSegmentPredicate = {
  readonly flag: "disposable" | "no_mx" | "role" | "vendor-invalid" | "vendor-catch-all" | "vendor-unknown";
  readonly kind: "address_flag";
  readonly operator: "has" | "not_has";
};

/**
 * Address Flag Presence Segment Predicate schema.
 * @public
 */
export type AddressFlagPresenceSegmentPredicate = {
  readonly kind: "address_flag";
  readonly operator: "any_flag" | "clean";
};

/**
 * Address Flag Segment Predicate schema.
 * @public
 */
export type AddressFlagSegmentPredicate = AddressFlagMatchSegmentPredicate | AddressFlagPresenceSegmentPredicate;

/**
 * Archive Slug Taken schema.
 * @public
 */
export type ArchiveSlugTakenEncoded = {
  readonly _tag: "ArchiveSlugTaken";
};

/**
 * Automation Ab Split Step schema.
 * @public
 */
export type AutomationAbSplitStep = {
  readonly id: StepId;
  readonly kind: "ab_split";
  readonly pathAStepId: StepId | null;
  readonly pathBStepId: StepId | null;
  readonly percentageA: number;
};

/**
 * Automation Add Tag Step schema.
 * @public
 */
export type AutomationAddTagStep = {
  readonly id: StepId;
  readonly kind: "add_tag";
  readonly nextStepId: StepId | null;
  readonly tagId: string | null;
};

/**
 * Automation Add To List Step schema.
 * @public
 */
export type AutomationAddToListStep = {
  readonly id: StepId;
  readonly kind: "add_to_list";
  readonly listId: string | null;
  readonly nextStepId: StepId | null;
};

/**
 * Automation Archived schema.
 * @public
 */
export type AutomationArchivedEncoded = {
  readonly _tag: "AutomationArchived";
};

/**
 * Automation Branch Step schema.
 * @public
 */
export type AutomationBranchStep = {
  readonly condition: BranchCondition;
  readonly id: StepId;
  readonly kind: "branch";
  readonly noStepId: StepId | null;
  readonly yesStepId: StepId | null;
};

/**
 * Validated immutable Automation Trigger and acyclic Step graph.
 * @public
 */
export type AutomationDefinition = {
  readonly entryStepId: StepId | null;
  readonly goal?: AutomationGoal | null | undefined;
  readonly steps: readonly (AutomationStep)[];
  readonly trigger: AutomationTrigger;
};

/**
 * Editable Automation Trigger and Step graph draft validated on save.
 * @public
 */
export type AutomationDefinitionDraft = {
  readonly entryStepId: StepId | null;
  readonly goal?: AutomationGoalDraft | null | undefined;
  readonly steps: readonly (AutomationStepDraft)[];
  readonly trigger: AutomationTrigger;
};

/**
 * Request payload for creating or updating an Automation draft.
 * @public
 */
export type AutomationDraft = {
  readonly definition: AutomationDefinitionDraft;
  readonly name: string;
  readonly providerConnectionId?: string | null | undefined;
};

/**
 * Automation resource with its editable draft definition and latest immutable published version.
 * @public
 */
export type AutomationEncoded = {
  readonly createdAt: string;
  readonly draftDefinition: AutomationDefinition;
  readonly id: string;
  readonly name: string;
  readonly providerConnectionId: string | null;
  readonly publishedVersion: AutomationVersionEncoded | null;
  readonly publishedVersionId: string | null;
  readonly status: AutomationStatus;
  readonly updatedAt: string;
};

/**
 * Automation Exit Step schema.
 * @public
 */
export type AutomationExitStep = {
  readonly id: StepId;
  readonly kind: "exit";
};

/**
 * Automation Goal schema.
 * @public
 */
export type AutomationGoal = {
  readonly conditions: readonly (AutomationGoalCondition)[];
};

/**
 * Automation Goal Condition schema.
 * @public
 */
export type AutomationGoalCondition = {
  readonly eventName: string;
  readonly kind: "event_recorded";
  readonly propertyFilter: EventPropertyFilter | null;
};

/**
 * Automation Goal Condition Draft schema.
 * @public
 */
export type AutomationGoalConditionDraft = {
  readonly eventName: string;
  readonly kind: "event_recorded";
  readonly propertyFilter?: EventPropertyFilter | null | undefined;
};

/**
 * Automation Goal Draft schema.
 * @public
 */
export type AutomationGoalDraft = {
  readonly conditions: readonly (AutomationGoalConditionDraft)[];
};

/**
 * Automation Invalid Definition schema.
 * @public
 */
export type AutomationInvalidDefinitionEncoded = {
  readonly _tag: "AutomationInvalidDefinition";
  readonly message: string;
};

/**
 * Automation Not Active schema.
 * @public
 */
export type AutomationNotActiveEncoded = {
  readonly _tag: "AutomationNotActive";
};

/**
 * Automation Not Draft schema.
 * @public
 */
export type AutomationNotDraftEncoded = {
  readonly _tag: "AutomationNotDraft";
};

/**
 * Returned with `404` when the requested Automation does not exist in this scope.
 * @public
 */
export type AutomationNotFoundEncoded = {
  readonly _tag: "AutomationNotFound";
};

/**
 * Automation Not Paused schema.
 * @public
 */
export type AutomationNotPausedEncoded = {
  readonly _tag: "AutomationNotPaused";
};

/**
 * Automation Not Publishable schema.
 * @public
 */
export type AutomationNotPublishableEncoded = {
  readonly _tag: "AutomationNotPublishable";
  readonly message: string;
};

/**
 * Automation Re Entry Policy schema.
 * @public
 */
export type AutomationReEntryPolicy = "once" | "when_not_active" | "always";

/**
 * Automation Remove From List Step schema.
 * @public
 */
export type AutomationRemoveFromListStep = {
  readonly id: StepId;
  readonly kind: "remove_from_list";
  readonly listId: string | null;
  readonly nextStepId: StepId | null;
};

/**
 * Automation Remove Tag Step schema.
 * @public
 */
export type AutomationRemoveTagStep = {
  readonly id: StepId;
  readonly kind: "remove_tag";
  readonly nextStepId: StepId | null;
  readonly tagId: string | null;
};

/**
 * Single Contact execution instance of a published Automation version.
 * @public
 */
export type AutomationRunEncoded = {
  readonly automationId: string;
  readonly completedAt: string | null;
  readonly contactEmail: string;
  readonly contactId: string;
  readonly currentStepId: StepId | null;
  readonly exitDetail?: string | null | undefined;
  readonly exitReason?: AutomationRunExitReason | null | undefined;
  readonly hopDepth: number;
  readonly id: string;
  readonly startedAt: string;
  readonly status: AutomationRunStatus;
  readonly updatedAt: string;
  readonly versionId: string;
  readonly versionNumber: number;
  readonly wakeAt: string | null;
};

/**
 * Automation Run Exit Reason schema.
 * @public
 */
export type AutomationRunExitReason = "exit_step" | "goal_met" | "consent_blocked" | "archived";

/**
 * Returned with `404` when the requested Automation Run does not exist in this scope.
 * @public
 */
export type AutomationRunNotFoundEncoded = {
  readonly _tag: "AutomationRunNotFound";
};

/**
 * Cursor-paginated page of Automation Run records with next/previous pagination cursors.
 * @public
 */
export type AutomationRunPageEncoded = {
  readonly next: string | null;
  readonly previous: string | null;
  readonly runs: readonly (AutomationRunEncoded)[];
  readonly start: number;
  readonly total: number;
  readonly totalCapped?: boolean | undefined;
  readonly versions: readonly (AutomationVersionSummaryEncoded)[];
};

/**
 * Automation Run Status schema.
 * @public
 */
export type AutomationRunStatus = "running" | "waiting" | "paused" | "completed" | "exited" | "failed";

/**
 * Chronological step execution record inside an Automation Run.
 * @public
 */
export type AutomationRunStepEncoded = {
  readonly detail: string | null;
  readonly executedAt: string;
  readonly runId: string;
  readonly status: AutomationRunStepStatus;
  readonly stepId: StepId;
};

/**
 * Automation Run Step Status schema.
 * @public
 */
export type AutomationRunStepStatus = "completed" | "waiting" | "skipped" | "failed";

/**
 * Automation Send Format schema.
 * @public
 */
export type AutomationSendFormat = "html" | "markdown";

/**
 * Automation Send Step schema.
 * @public
 */
export type AutomationSendStep = {
  readonly document: Readonly<Record<string, never>> | null;
  readonly format?: AutomationSendFormat | undefined;
  readonly fromEmail: string | null;
  readonly fromName: string | null | null;
  readonly html: string;
  readonly id: StepId;
  readonly kind: "send";
  readonly markdown?: string | null | undefined;
  readonly nextStepId: StepId | null;
  readonly preheader: string | null;
  readonly providerConnectionId: string | null;
  readonly replyTo: string | null;
  readonly subject: string;
  readonly text: string | null;
  readonly trackClicks: boolean;
  readonly trackOpens: boolean;
  readonly utmConfig?: {
    readonly campaign: string | null;
    readonly content: string | null;
    readonly enabled: boolean;
    readonly medium: string | null;
    readonly overwriteExisting: boolean;
    readonly source: string | null;
    readonly term: string | null;
  } | null | undefined;
};

/**
 * Automation Send Step Draft schema.
 * @public
 */
export type AutomationSendStepDraft = {
  readonly document?: Readonly<Record<string, never>> | null | undefined;
  readonly format?: AutomationSendFormat | undefined;
  readonly fromEmail: string | null;
  readonly fromName: string | null | null;
  readonly html?: string | undefined;
  readonly id: StepId;
  readonly kind: "send";
  readonly markdown?: string | null | undefined;
  readonly nextStepId: StepId | null;
  readonly preheader?: string | null | undefined;
  readonly providerConnectionId: string | null;
  readonly replyTo: string | null;
  readonly subject: string;
  readonly text: string | null;
  readonly trackClicks: boolean;
  readonly trackOpens: boolean;
  readonly utmConfig?: {
    readonly campaign?: string | null | undefined;
    readonly content?: string | null | undefined;
    readonly enabled: boolean;
    readonly medium?: string | null | undefined;
    readonly overwriteExisting?: boolean | undefined;
    readonly source?: string | null | undefined;
    readonly term?: string | null | undefined;
  } | null | undefined;
};

/**
 * Automation Simulation Email Preview schema.
 * @public
 */
export type AutomationSimulationEmailPreview = {
  readonly preheader: string | null;
  readonly subject: string;
  readonly text: string;
};

/**
 * Automation Simulation Outcome schema.
 * @public
 */
export type AutomationSimulationOutcome = "enters" | "would-send" | "waiting" | "matched" | "timed-out" | "yes-branch" | "no-branch" | "path-a" | "path-b" | "would-apply" | "goal-met" | "exits" | "skipped" | "stopped";

/**
 * Request payload for dry-running an Automation against a single Contact.
 * @public
 */
export type AutomationSimulationRequest = {
  readonly contactId: string;
  readonly eventProperties?: Readonly<Record<string, string | number | boolean | null>> | undefined;
  readonly goalEventMet?: boolean | undefined;
  readonly version?: AutomationSimulationVersion | undefined;
  readonly waitForEventOutcome?: AutomationSimulationWaitOutcome | undefined;
};

/**
 * Dry-run trace of Steps an Automation would execute for a Contact without sending email or mutating state.
 * @public
 */
export type AutomationSimulationResultEncoded = {
  readonly contactEmail: string;
  readonly contactId: string;
  readonly eligible: boolean;
  readonly goalSummary?: string | null | undefined;
  readonly optedOut: boolean;
  readonly steps: readonly (AutomationSimulationStep)[];
  readonly stopReason: string | null;
  readonly suppressedReason: "hard-bounce" | "soft-bounce" | "complaint" | "unsubscribed" | "manual" | null;
  readonly version: AutomationSimulationVersion;
  readonly versionNumber: number | null;
};

/**
 * Automation Simulation Step schema.
 * @public
 */
export type AutomationSimulationStep = {
  readonly detail: string;
  readonly emailPreview?: AutomationSimulationEmailPreview | undefined;
  readonly kind: AutomationSimulationStepKind;
  readonly outcome: AutomationSimulationOutcome;
  readonly stepId: StepId | null;
  readonly title: string;
};

/**
 * Automation Simulation Step Kind schema.
 * @public
 */
export type AutomationSimulationStepKind = "trigger" | "send" | "wait" | "wait_for_event" | "branch" | "ab_split" | "add_tag" | "remove_tag" | "add_to_list" | "remove_from_list" | "update_field" | "goal" | "exit";

/**
 * Automation Simulation Version schema.
 * @public
 */
export type AutomationSimulationVersion = "draft" | "live";

/**
 * Automation Simulation Wait Outcome schema.
 * @public
 */
export type AutomationSimulationWaitOutcome = "matched" | "timeout";

/**
 * Automation Status schema.
 * @public
 */
export type AutomationStatus = "draft" | "active" | "paused" | "archived";

/**
 * Automation Step schema.
 * @public
 */
export type AutomationStep = AutomationSendStep | AutomationWaitStep | AutomationWaitForEventStep | AutomationBranchStep | AutomationAbSplitStep | AutomationAddTagStep | AutomationRemoveTagStep | AutomationAddToListStep | AutomationRemoveFromListStep | AutomationUpdateFieldStep | AutomationExitStep;

/**
 * Aggregate per-step entry, waiting, sent, exited, and failed counts for an Automation version.
 * @public
 */
export type AutomationStepCountEncoded = {
  readonly automationId: string;
  readonly entered: number;
  readonly exited: number;
  readonly failed: number;
  readonly sent: number;
  readonly stepId: StepId;
  readonly versionId: string;
  readonly waiting: number;
};

/**
 * Automation Step Draft schema.
 * @public
 */
export type AutomationStepDraft = AutomationSendStepDraft | AutomationWaitStep | AutomationWaitForEventStepDraft | AutomationBranchStep | AutomationAbSplitStep | AutomationAddTagStep | AutomationRemoveTagStep | AutomationAddToListStep | AutomationRemoveFromListStep | AutomationUpdateFieldStep | AutomationExitStep;

/**
 * Summary view of an Automation returned in list responses.
 * @public
 */
export type AutomationSummaryEncoded = {
  readonly createdAt: string;
  readonly id: string;
  readonly name: string;
  readonly providerConnectionId: string | null;
  readonly publishedVersionId: string | null;
  readonly publishedVersionNumber: number | null;
  readonly status: AutomationStatus;
  readonly triggerKind: "list_joined" | "tag_added" | "tag_removed" | "field_changed" | "event_recorded" | "link_clicked" | "email_opened";
  readonly updatedAt: string;
};

/**
 * Automation Trigger schema.
 * @public
 */
export type AutomationTrigger = ListJoinedTrigger | TagAddedTrigger | TagRemovedTrigger | FieldChangedTrigger | EventRecordedTrigger | LinkClickedTrigger | EmailOpenedTrigger;

/**
 * Automation Update Field Step schema.
 * @public
 */
export type AutomationUpdateFieldStep = {
  readonly fieldKey: string | null;
  readonly id: StepId;
  readonly kind: "update_field";
  readonly nextStepId: StepId | null;
  readonly value: string | number | boolean | null;
};

/**
 * Immutable published snapshot of an Automation definition pinned to in-flight Runs.
 * @public
 */
export type AutomationVersionEncoded = {
  readonly automationId: string;
  readonly createdAt: string;
  readonly entryStepId: StepId;
  readonly goal?: AutomationGoal | null | undefined;
  readonly id: string;
  readonly steps: readonly (AutomationStep)[];
  readonly trigger: AutomationTrigger;
  readonly versionNumber: number;
};

/**
 * Returned with `404` when the requested Automation Version does not exist in this scope.
 * @public
 */
export type AutomationVersionNotFoundEncoded = {
  readonly _tag: "AutomationVersionNotFound";
};

/**
 * Automation Version Summary schema.
 * @public
 */
export type AutomationVersionSummaryEncoded = {
  readonly id: string;
  readonly publishedAt: string;
  readonly versionNumber: number;
};

/**
 * Automation Wait For Event Step schema.
 * @public
 */
export type AutomationWaitForEventStep = {
  readonly condition: WaitForEventCondition;
  readonly id: StepId;
  readonly kind: "wait_for_event";
  readonly matchedStepId: StepId | null;
  readonly timeout: DurationWaitSchedule;
  readonly timeoutStepId: StepId | null;
};

/**
 * Automation Wait For Event Step Draft schema.
 * @public
 */
export type AutomationWaitForEventStepDraft = {
  readonly condition: WaitForEventConditionDraft;
  readonly id: StepId;
  readonly kind: "wait_for_event";
  readonly matchedStepId: StepId | null;
  readonly timeout: DurationWaitSchedule;
  readonly timeoutStepId: StepId | null;
};

/**
 * Automation Wait Step schema.
 * @public
 */
export type AutomationWaitStep = {
  readonly id: StepId;
  readonly kind: "wait";
  readonly nextStepId: StepId | null;
  readonly schedule: WaitSchedule;
};

/**
 * Returned with `403` when a hosted Billing Account is past due or cancelled and mutating writes are frozen.
 * @public
 */
export type BillingAccountReadOnlyEncoded = {
  readonly _tag: "BillingAccountReadOnly";
};

/**
 * Branch Comparison Operator schema.
 * @public
 */
export type BranchComparisonOperator = "eq" | "neq" | "contains" | "gt" | "gte" | "lt" | "lte" | "is_set" | "is_empty";

/**
 * Branch Condition schema.
 * @public
 */
export type BranchCondition = ClickedStepBranchCondition | OpenedStepBranchCondition | HasTagBranchCondition | FieldValueBranchCondition | EventPropertyBranchCondition;

/**
 * Campaign Ab Holdout Report schema.
 * @public
 */
export type CampaignAbHoldoutReportEncoded = {
  readonly bounced: number;
  readonly complained: number;
  readonly delivered: number;
  readonly failed: number;
  readonly hardBounced: number;
  readonly humanClicked: number;
  readonly rawClicked: number;
  readonly sent: number;
  readonly softBounced: number;
  readonly total: number;
  readonly unsubscribed: number;
  readonly verifiedHumanCtr: number;
};

/**
 * Campaign Ab Locale Conflict schema.
 * @public
 */
export type CampaignAbLocaleConflictEncoded = {
  readonly _tag: "CampaignAbLocaleConflict";
};

/**
 * Campaign Ab Report schema.
 * @public
 */
export type CampaignAbReportEncoded = {
  readonly axis: "subject_preheader" | "content";
  readonly evaluationAt: string | null;
  readonly evaluationWindowHours: number;
  readonly holdout: CampaignAbHoldoutReportEncoded;
  readonly phase: "testing" | "awaiting_winner" | "sending_holdout" | "completed" | "halted";
  readonly samplePercent: number;
  readonly testCount: number;
  readonly variants: readonly (CampaignAbVariantReportEncoded)[];
  readonly winnerSelectedAt: string | null;
  readonly winnerSelectedBy: "auto" | "manual" | null;
  readonly winnerVariantId: "A" | "B" | "C" | null;
  readonly winningMetric: "verified_human_ctr" | "manual";
};

/**
 * Campaign Ab State schema.
 * @public
 */
export type CampaignAbStateEncoded = {
  readonly evaluationAt: string | null;
  readonly holdoutCount: number;
  readonly phase: "testing" | "awaiting_winner" | "sending_holdout" | "completed" | "halted";
  readonly testCount: number;
  readonly winnerSelectedAt: string | null;
  readonly winnerSelectedBy: "auto" | "manual" | null;
  readonly winnerVariantId: "A" | "B" | "C" | null;
};

/**
 * Campaign Ab Test schema.
 * @public
 */
export type CampaignAbTestEncoded = {
  readonly axis: "subject_preheader" | "content";
  readonly evaluationWindowHours: number;
  readonly samplePercent: number;
  readonly variants: readonly (CampaignAbVariantEncoded)[];
  readonly winningMetric: "verified_human_ctr" | "manual";
};

/**
 * Campaign Ab Test Summary schema.
 * @public
 */
export type CampaignAbTestSummaryEncoded = {
  readonly axis: "subject_preheader" | "content";
  readonly evaluationWindowHours: number;
  readonly samplePercent: number;
  readonly variants: readonly (CampaignAbVariantSummaryEncoded)[];
  readonly winningMetric: "verified_human_ctr" | "manual";
};

/**
 * Campaign Ab Variant schema.
 * @public
 */
export type CampaignAbVariantEncoded = {
  readonly document: Readonly<Record<string, never>> | null;
  readonly format: "visual" | "html" | "markdown" | null;
  readonly html: string | null;
  readonly id: "A" | "B" | "C";
  readonly markdown: string | null;
  readonly preheader: string | null;
  readonly subject: string;
};

/**
 * Returned with `400` when the requested variant ID is not part of this A/B Campaign.
 * @public
 */
export type CampaignAbVariantNotFoundEncoded = {
  readonly _tag: "CampaignAbVariantNotFound";
};

/**
 * Campaign Ab Variant Report schema.
 * @public
 */
export type CampaignAbVariantReportEncoded = {
  readonly bounced: number;
  readonly complained: number;
  readonly delivered: number;
  readonly failed: number;
  readonly hardBounced: number;
  readonly humanClicked: number;
  readonly rawClicked: number;
  readonly sent: number;
  readonly softBounced: number;
  readonly subject: string;
  readonly unsubscribed: number;
  readonly variantId: "A" | "B" | "C";
  readonly verifiedHumanCtr: number;
};

/**
 * Campaign Ab Variant Summary schema.
 * @public
 */
export type CampaignAbVariantSummaryEncoded = {
  readonly id: "A" | "B" | "C";
  readonly preheader: string | null;
  readonly subject: string;
};

/**
 * Campaign Ab Winner Already Selected schema.
 * @public
 */
export type CampaignAbWinnerAlreadySelectedEncoded = {
  readonly _tag: "CampaignAbWinnerAlreadySelected";
};

/**
 * Matches per-recipient delivery, open, or click activity for a specific Campaign (`status = 'sent'`). `not_opened` and `not_clicked` scope to Contacts who received the Campaign; once a Campaign is deleted or its per-recipient rows are pruned after `EVENT_RETENTION_MONTHS`, all operators (including `not_received`) match 0 Contacts.
 * @public
 */
export type CampaignActivitySegmentPredicate = {
  readonly campaignId: string | null;
  readonly kind: "campaign_activity";
  readonly operator: "received" | "not_received" | "opened" | "not_opened" | "clicked" | "not_clicked";
};

/**
 * Campaign Audience Required schema.
 * @public
 */
export type CampaignAudienceRequiredEncoded = {
  readonly _tag: "CampaignAudienceRequired";
};

/**
 * Recipient-level bounce, complaint, or delivery failure recorded for a Campaign.
 * @public
 */
export type CampaignDeliveryIssueEncoded = {
  readonly contactId: string;
  readonly email: string | null;
  readonly reason: string | null;
  readonly recordedAt: string | null;
  readonly suppressed: boolean;
  readonly type: "hard-bounce" | "soft-bounce" | "complaint" | "failed";
};

/**
 * Cursor-paginated page of Campaign Delivery Issue records with next/previous pagination cursors.
 * @public
 */
export type CampaignDeliveryIssuePageEncoded = {
  readonly issues: readonly (CampaignDeliveryIssueEncoded)[];
  readonly next: string | null;
  readonly previous: string | null;
  readonly start: number;
  readonly total: number;
  readonly totalCapped?: boolean | undefined;
};

/**
 * Full Campaign record including subject, content, audience Lists and Segments, schedule, and delivery state.
 * @public
 */
export type CampaignEncoded = {
  readonly abState: CampaignAbStateEncoded | null;
  readonly abTest: CampaignAbTestEncoded | null;
  readonly archiveSlug: string | null;
  readonly archivedAt: string | null;
  readonly createdAt: string;
  readonly defaultLocale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
  readonly document: Readonly<Record<string, never>> | null;
  readonly excludedListIds: readonly (string)[];
  readonly excludedSegmentIds: readonly (string)[];
  readonly format: "visual" | "html" | "markdown";
  readonly from: {
    readonly email: string;
    readonly name: string | null;
  } | null;
  readonly html: string;
  readonly id: string;
  readonly listIds: readonly (string)[];
  readonly localeVariants: readonly (CampaignLocaleVariantEncoded)[];
  readonly markdown: string | null;
  readonly pauseDetail: string | null;
  readonly pauseReason: "manual" | "complaint-rate" | "hard-bounce-rate" | "sample-failed" | "ses-tenant-disabled" | null;
  readonly preheader: string | null;
  readonly providerConnectionId: string | null;
  readonly publishedToArchive: boolean;
  readonly recipients: {
    readonly failed: number;
    readonly sent: number;
    readonly total: number;
  };
  readonly replyTo: string | null;
  readonly revision: number;
  readonly sampleEvaluateAt: string | null;
  readonly sampleEvaluatedAt: string | null;
  readonly sampleFirst: boolean;
  readonly sampleSize: number | null;
  readonly schedule: {
    readonly at: string;
    readonly missed: "no-provider-connection" | "no-subscribed-contacts" | "ab-test-audience-too-small" | "no-sending-domain" | "sending-domain-not-ready" | "organization-suspended" | "tracking-domain-required" | "billing-read-only" | "plan-volume-limit-reached" | null;
    readonly timeZone: string;
  } | null;
  readonly segmentIds: readonly (string)[];
  readonly sendingStartedAt: string | null;
  readonly sentAt: string | null;
  readonly status: "draft" | "scheduled" | "preparing" | "sending" | "paused" | "sent" | "cancelled";
  readonly subject: string;
  readonly trackClicks: boolean;
  readonly trackOpens: boolean;
  readonly utmConfig: {
    readonly campaign: string | null;
    readonly content: string | null;
    readonly enabled: boolean;
    readonly medium: string | null;
    readonly overwriteExisting: boolean;
    readonly source: string | null;
    readonly term: string | null;
  } | null;
  readonly warmupCurrentDayLimit: number | null;
  readonly warmupDay: number | null;
  readonly warmupDaySentCount: number;
  readonly warmupNextSliceAt: string | null;
  readonly warmupRamp: CampaignWarmupRampEncoded | null;
};

/**
 * Per-mailbox-provider (`gmail`, `outlook`, `yahoo`, `apple`, `other`) delivery, bounce, complaint, and click counts for a Campaign.
 * @public
 */
export type CampaignIspBreakdownEncoded = {
  readonly bounced: number;
  readonly clicked: number;
  readonly complained: number;
  readonly delivered: number;
  readonly hardBounced: number;
  readonly provider: "gmail" | "outlook" | "yahoo" | "apple" | "other";
  readonly sent: number;
  readonly softBounced: number;
};

/**
 * Campaign Link Click schema.
 * @public
 */
export type CampaignLinkClickEncoded = {
  readonly botClicks: number;
  readonly humanClicks: number;
  readonly reviewClicks: number;
  readonly totalClicks: number;
  readonly uniqueClicks: number;
  readonly uniqueHumanClicks: number;
  readonly url: string;
};

/**
 * Campaign Locale Variant schema.
 * @public
 */
export type CampaignLocaleVariantEncoded = {
  readonly html: string;
  readonly locale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
  readonly markdown: string | null;
  readonly preheader: string | null;
  readonly subject: string;
};

/**
 * Campaign Locale Variant Summary schema.
 * @public
 */
export type CampaignLocaleVariantSummaryEncoded = {
  readonly locale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
  readonly preheader: string | null;
  readonly subject: string;
};

/**
 * Campaign Not Ab Test schema.
 * @public
 */
export type CampaignNotAbTestEncoded = {
  readonly _tag: "CampaignNotAbTest";
};

/**
 * Campaign Not Draft schema.
 * @public
 */
export type CampaignNotDraftEncoded = {
  readonly _tag: "CampaignNotDraft";
};

/**
 * Returned with `404` when the requested Campaign does not exist in this scope.
 * @public
 */
export type CampaignNotFoundEncoded = {
  readonly _tag: "CampaignNotFound";
};

/**
 * Campaign Not Sending schema.
 * @public
 */
export type CampaignNotSendingEncoded = {
  readonly _tag: "CampaignNotSending";
};

/**
 * Aggregate Campaign counts and recent delivery overview metrics for an Organization.
 * @public
 */
export type CampaignOverviewEncoded = {
  readonly delivered: {
    readonly campaigns: number;
    readonly sent: number;
    readonly total: number;
  };
  readonly drafts: number;
  readonly hasActiveCampaign: boolean;
  readonly nextScheduled: {
    readonly id: string;
    readonly schedule: {
      readonly at: string;
      readonly missed: "no-provider-connection" | "no-subscribed-contacts" | "ab-test-audience-too-small" | "no-sending-domain" | "sending-domain-not-ready" | "organization-suspended" | "tracking-domain-required" | "billing-read-only" | "plan-volume-limit-reached" | null;
      readonly timeZone: string;
    };
    readonly subject: string;
  } | null;
  readonly total: number;
};

/**
 * Cursor-paginated page of Campaign records with next/previous pagination cursors.
 * @public
 */
export type CampaignPageEncoded = {
  readonly campaigns: readonly (CampaignSummaryEncoded)[];
  readonly next: string | null;
  readonly previous: string | null;
  readonly start: number;
  readonly total: number;
  readonly totalCapped?: boolean | undefined;
};

/**
 * Rendered Campaign subject, HTML, and plain-text output with merge tags and required footer applied.
 * @public
 */
export type CampaignPreviewEncoded = {
  readonly html: string;
  readonly preheader: string | null;
  readonly subject: string;
  readonly text: string;
};

/**
 * Aggregate delivery, engagement, privacy-protection open flag, per-mailbox-provider (`ispBreakdown`) deliverability metrics, and per-link click totals for a Campaign.
 * @public
 */
export type CampaignReportEncoded = {
  readonly abTest: CampaignAbReportEncoded | null;
  readonly botClicks: number;
  readonly bounced: number;
  readonly clicked: number;
  readonly complained: number;
  readonly delivered: number;
  readonly failed: number;
  readonly feedbackTracked: boolean;
  readonly hardBounced: number;
  readonly humanClicked: number;
  readonly ispBreakdown: readonly (CampaignIspBreakdownEncoded)[];
  readonly links: readonly (CampaignLinkClickEncoded)[];
  readonly opened: number;
  readonly opensInflatedByPrivacyProtection: boolean;
  readonly reviewClicks: number;
  readonly sent: number;
  readonly softBounced: number;
  readonly trackedDeliveredCount: number;
  readonly unsubscribed: number;
  readonly untrackedDeliveredCount: number;
};

/**
 * Campaign Revision Conflict schema.
 * @public
 */
export type CampaignRevisionConflictEncoded = {
  readonly _tag: "CampaignRevisionConflict";
  readonly currentRevision: number;
  readonly expectedRevision: number;
};

/**
 * Campaign Sender Required schema.
 * @public
 */
export type CampaignSenderRequiredEncoded = {
  readonly _tag: "CampaignSenderRequired";
};

/**
 * Summary view of a Campaign returned in paginated list responses.
 * @public
 */
export type CampaignSummaryEncoded = {
  readonly abState: CampaignAbStateEncoded | null;
  readonly abTest: CampaignAbTestSummaryEncoded | null;
  readonly archiveSlug: string | null;
  readonly archivedAt: string | null;
  readonly createdAt: string;
  readonly defaultLocale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
  readonly excludedListIds: readonly (string)[];
  readonly excludedSegmentIds: readonly (string)[];
  readonly format: "visual" | "html" | "markdown";
  readonly from: {
    readonly email: string;
    readonly name: string | null;
  } | null;
  readonly id: string;
  readonly listIds: readonly (string)[];
  readonly localeVariants: readonly (CampaignLocaleVariantSummaryEncoded)[];
  readonly pauseDetail: string | null;
  readonly pauseReason: "manual" | "complaint-rate" | "hard-bounce-rate" | "sample-failed" | "ses-tenant-disabled" | null;
  readonly preheader: string | null;
  readonly providerConnectionId: string | null;
  readonly publishedToArchive: boolean;
  readonly recipients: {
    readonly failed: number;
    readonly sent: number;
    readonly total: number;
  };
  readonly replyTo: string | null;
  readonly revision: number;
  readonly sampleEvaluateAt: string | null;
  readonly sampleEvaluatedAt: string | null;
  readonly sampleFirst: boolean;
  readonly sampleSize: number | null;
  readonly schedule: {
    readonly at: string;
    readonly missed: "no-provider-connection" | "no-subscribed-contacts" | "ab-test-audience-too-small" | "no-sending-domain" | "sending-domain-not-ready" | "organization-suspended" | "tracking-domain-required" | "billing-read-only" | "plan-volume-limit-reached" | null;
    readonly timeZone: string;
  } | null;
  readonly segmentIds: readonly (string)[];
  readonly sendingStartedAt: string | null;
  readonly sentAt: string | null;
  readonly status: "draft" | "scheduled" | "preparing" | "sending" | "paused" | "sent" | "cancelled";
  readonly subject: string;
  readonly trackClicks: boolean;
  readonly trackOpens: boolean;
  readonly utmConfig: {
    readonly campaign: string | null;
    readonly content: string | null;
    readonly enabled: boolean;
    readonly medium: string | null;
    readonly overwriteExisting: boolean;
    readonly source: string | null;
    readonly term: string | null;
  } | null;
  readonly warmupCurrentDayLimit: number | null;
  readonly warmupDay: number | null;
  readonly warmupDaySentCount: number;
  readonly warmupNextSliceAt: string | null;
  readonly warmupRamp: CampaignWarmupRampEncoded | null;
};

/**
 * Campaign Warmup Ramp schema.
 * @public
 */
export type CampaignWarmupRampEncoded = {
  readonly dailyLimits: readonly (number)[];
  readonly intervalHours: number;
  readonly preset: "conservative" | "standard" | "aggressive" | "custom";
};

/**
 * Matches Contacts by effective click-profiling permission after applying the Organization's `trackingPrivacyProfile` default when the Contact's override is `null`.
 * @public
 */
export type ClickProfilingAllowedSegmentPredicate = {
  readonly kind: "click_profiling_allowed";
  readonly operator: "eq";
  readonly value: boolean;
};

/**
 * Clicked Step Branch Condition schema.
 * @public
 */
export type ClickedStepBranchCondition = {
  readonly kind: "clicked_step";
  readonly stepId: StepId;
  readonly url: string | null;
};

/**
 * Confirmation Email schema.
 * @public
 */
export type ConfirmationEmailEncoded = {
  readonly body: string;
  readonly buttonLabel: string;
  readonly providerConnectionId: string | null;
  readonly subject: string;
};

/**
 * Consent Artifact schema.
 * @public
 */
export type ConsentArtifactEncoded = {
  readonly createdAt: string;
  readonly id: string;
  readonly kind: "signup_form" | "double_opt_in" | "reconfirm";
  readonly payload: {
    readonly additionalLists: readonly ({
      readonly id: string;
      readonly name: string;
    })[];
    readonly collectedFields: readonly ({
      readonly key: string;
      readonly label: string;
      readonly required: boolean;
      readonly type: "email" | "text" | "number" | "date" | "boolean";
    })[];
    readonly confirmationEmail: {
      readonly body: string;
      readonly buttonLabel: string;
      readonly subject: string;
    } | null;
    readonly consentText: string | null;
    readonly grievanceOfficerContact?: string | null | undefined;
    readonly kind: "signup_form" | "double_opt_in" | "reconfirm";
    readonly legalFooter: string | null;
    readonly listId: string;
    readonly listName: string;
    readonly locale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
    readonly privacyNoticeUrl?: string | null | undefined;
    readonly trackingOptIn?: boolean | undefined;
    readonly version: 1;
  };
  readonly sha256: string;
};

/**
 * Append-only consent audit entry recording a Contact's opt-in, opt-out, or Subscription transition.
 * @public
 */
export type ConsentEventEncoded = {
  readonly action: "subscribed" | "confirmed" | "reconfirmed" | "consent_expired" | "unsubscribed" | "opted_out" | "opt_out_lifted" | "tracking_consent_updated" | "consent_manager_linked" | "sunset_warned" | "sunset_tagged" | "snoozed" | "snooze_resumed" | "frequency_updated";
  readonly consentArtifactId: string | null;
  readonly consentManagerId: string | null;
  readonly externalRef: string | null;
  readonly id: number;
  readonly ipAddress: string | null;
  readonly listId: string | null;
  readonly listName: string | null;
  readonly metadata: {
    readonly clickProfilingAllowed: boolean | null;
    readonly openPixelAllowed: boolean | null;
    readonly previousClickProfilingAllowed: boolean | null;
    readonly previousOpenPixelAllowed: boolean | null;
  } | {
    readonly emailFrequency: "all" | "weekly" | "monthly";
    readonly previousEmailFrequency?: "all" | "weekly" | "monthly" | undefined;
  } | {
    readonly days?: number | undefined;
    readonly previousSnoozedUntil?: string | null | undefined;
    readonly snoozedUntil: string | null;
  } | {
    readonly reason?: string | undefined;
    readonly withdrawalId?: string | undefined;
  } | null;
  readonly occurredAt: string;
  readonly source: "signup-form" | "double-opt-in" | "reconfirm-link" | "import" | "member" | "preferences" | "unsubscribe-link" | "one-click" | "api" | "incoming-webhook" | "automation" | "consent-manager" | "system" | "sunset";
  readonly userAgent: string | null;
  readonly utm: {
    readonly campaign?: string | undefined;
    readonly content?: string | undefined;
    readonly medium?: string | undefined;
    readonly referrer?: string | undefined;
    readonly source?: string | undefined;
    readonly term?: string | undefined;
  } | null;
};

/**
 * Matches Contacts with at least one active subscribed Subscription whose CASL implied consent expires after `now()` and within the next `days` days.
 * @public
 */
export type ConsentExpiresWithinDaysSegmentPredicate = {
  readonly days: number;
  readonly kind: "consent_expires_within_days";
  readonly operator: "within_days";
};

/**
 * Returned with `409` when a conflicting Contact already exists.
 * @public
 */
export type ContactAlreadyExistsEncoded = {
  readonly _tag: "ContactAlreadyExists";
};

/**
 * Matches a Contact's `created_at` timestamp or earliest active subscription date (`subscribed_at`, computed per Contact as `MIN(COALESCE(consented_at, created_at))` across active `subscribed` Subscriptions) against a UTC calendar date (`YYYY-MM-DD`).
 * @public
 */
export type ContactDateAbsoluteSegmentPredicate = {
  readonly date: string;
  readonly field: "created_at" | "subscribed_at";
  readonly kind: "contact_date";
  readonly operator: "before" | "after" | "on";
};

/**
 * Matches a Contact's `created_at` timestamp or earliest active subscription date (`subscribed_at`, computed per Contact as `MIN(COALESCE(consented_at, created_at))` across active `subscribed` Subscriptions) against a relative day window.
 * @public
 */
export type ContactDateRelativeSegmentPredicate = {
  readonly days: number;
  readonly field: "created_at" | "subscribed_at";
  readonly kind: "contact_date";
  readonly operator: "within_last_days" | "more_than_days_ago";
};

/**
 * Matches a Contact's `created_at` timestamp or earliest active subscription date (`subscribed_at`, computed per Contact as `MIN(COALESCE(consented_at, created_at))` across active `subscribed` Subscriptions, so multi-List Contacts fall into one non-overlapping signup cohort).
 * @public
 */
export type ContactDateSegmentPredicate = ContactDateRelativeSegmentPredicate | ContactDateAbsoluteSegmentPredicate;

/**
 * Contact Delivery Event schema.
 * @public
 */
export type ContactDeliveryEventEncoded = {
  readonly automationRunId: string | null;
  readonly automationStepId: StepId | null;
  readonly campaignId: string | null;
  readonly campaignSubject: string | null;
  readonly id: number;
  readonly kind: "sent" | "bounced" | "soft-bounced" | "complained" | "unsubscribed" | "opened" | "clicked";
  readonly occurredAt: string;
  readonly providerMessageId: string | null;
};

/**
 * Contact profile including email address, custom fields, List Subscriptions, Tags, Suppression state, and engagement summary.
 * @public
 */
export type ContactEncoded = {
  readonly addressFlags: readonly ("disposable" | "no_mx" | "role" | "vendor-invalid" | "vendor-catch-all" | "vendor-unknown")[];
  readonly addressVerificationStatus: "valid" | "invalid" | "catch-all" | "unknown" | null;
  readonly addressVerifiedAt: string | null;
  readonly clickProfilingAllowed: boolean | null;
  readonly createdAt: string;
  readonly email: string;
  readonly emailFrequency?: "all" | "weekly" | "monthly" | undefined;
  readonly engagement: ContactEngagementEncoded;
  readonly fields: Readonly<Record<string, string | number | boolean>>;
  readonly id: string;
  readonly locale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af" | null;
  readonly openPixelAllowed: boolean | null;
  readonly optedOutAt: string | null;
  readonly snoozedUntil?: string | null | undefined;
  readonly subscriptions: readonly (SubscriptionEncoded)[];
  readonly suppression: ContactSuppressionEncoded | null;
  readonly tags: readonly (ContactTagEncoded)[];
};

/**
 * Contact Engagement schema.
 * @public
 */
export type ContactEngagementEncoded = {
  readonly bounced: number;
  readonly clicked: number;
  readonly complained: number;
  readonly humanClicked?: number | undefined;
  readonly humanOpened?: number | undefined;
  readonly lastClickedAt: string | null;
  readonly lastHumanClickedAt?: string | null | undefined;
  readonly lastHumanOpenedAt?: string | null | undefined;
  readonly lastOpenedAt: string | null;
  readonly lastSentAt: string | null;
  readonly opened: number;
  readonly sent: number;
  readonly unsubscribed: number;
};

/**
 * Recorded Contact Event (`evt_…`) with name, shallow JSON properties, and timestamp.
 * @public
 */
export type ContactEventEncoded = {
  readonly contactId: string;
  readonly id: string;
  readonly name: string;
  readonly occurredAt: string;
  readonly properties: Readonly<Record<string, string | number | boolean | null>>;
  readonly source: "api" | "incoming-webhook";
};

/**
 * Cursor-paginated page of Contact Event records with next/previous pagination cursors.
 * @public
 */
export type ContactEventPageEncoded = {
  readonly events: readonly (ContactEventEncoded)[];
  readonly next: string | null;
  readonly previous: string | null;
  readonly start: number;
  readonly total: number;
  readonly totalCapped?: boolean | undefined;
};

/**
 * Returned with `409` when a conflicting Contact Field already exists.
 * @public
 */
export type ContactFieldAlreadyExistsEncoded = {
  readonly _tag: "ContactFieldAlreadyExists";
};

/**
 * Organization-level typed custom field definition (`text`, `number`, `date`, or `boolean`).
 * @public
 */
export type ContactFieldEncoded = {
  readonly createdAt: string;
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly type: "text" | "number" | "date" | "boolean";
};

/**
 * Contact Field Limit Reached schema.
 * @public
 */
export type ContactFieldLimitReachedEncoded = {
  readonly _tag: "ContactFieldLimitReached";
};

/**
 * Returned with `404` when the requested Contact Field does not exist in this scope.
 * @public
 */
export type ContactFieldNotFoundEncoded = {
  readonly _tag: "ContactFieldNotFound";
};

/**
 * Complete single-Contact JSON export containing profile, consent history, delivery events, and retained Events.
 * @public
 */
export type ContactGdprExportEncoded = {
  readonly consentArtifacts: readonly (ConsentArtifactEncoded)[];
  readonly consentEvents: readonly (ConsentEventEncoded)[];
  readonly contact: ContactEncoded;
  readonly deliveryEvents: readonly (ContactDeliveryEventEncoded)[];
  readonly events: readonly (ContactEventEncoded)[];
  readonly exportedAt: string;
  readonly grievanceOfficerContact: string | null;
  readonly organizationId: string;
  readonly privacyNoticeUrl: string | null;
};

/**
 * Contact import job status, detected source files, consent preview, headers, sample rows, and processing counts.
 * @public
 */
export type ContactImportEncoded = {
  readonly completedAt: string | null;
  readonly createdAt: string;
  readonly createdCount: number;
  readonly errorMessage: string | null;
  readonly filename: string | null;
  readonly headers: readonly (string)[];
  readonly id: string;
  readonly listIds: readonly (string)[];
  readonly mapping: {
    readonly attributesColumn: number | null;
    readonly clickProfilingAllowedColumn?: number | null | undefined;
    readonly consentExpiresAtColumn?: number | null | undefined;
    readonly emailColumn: number;
    readonly fields: Readonly<Record<string, number>>;
    readonly legalBasisColumn?: number | null | undefined;
    readonly localeColumn?: number | null | undefined;
    readonly openPixelAllowedColumn?: number | null | undefined;
    readonly tagsColumn: number | null;
  } | null;
  readonly optOutUnsubscribed: boolean;
  readonly optedOutCount: number;
  readonly pendingCount: number;
  readonly previewSummary: {
    readonly complaint: number;
    readonly detectedTagCount: number;
    readonly hardBounce: number;
    readonly nonSubscribed: number;
    readonly optedOut: number;
    readonly sampleTags: readonly (string)[];
    readonly subscribed: number;
    readonly unsubscribed: number;
  };
  readonly processedRows: number;
  readonly sampleRows: readonly (readonly (string)[])[];
  readonly skippedCount: number;
  readonly sourceFiles: readonly ({
    readonly disposition: "subscribed" | "unsubscribed" | "opted_out" | "hard_bounce" | "complaint" | "non_subscribed";
    readonly name: string;
    readonly rowCount: number;
  })[];
  readonly sourcePlatform: "csv" | "mailchimp" | "klaviyo" | "beehiiv" | "brevo" | "kit" | "substack" | "sendy" | "listmonk";
  readonly startedAt: string | null;
  readonly status: "pending_mapping" | "queued" | "processing" | "completed" | "failed";
  readonly suppressedCount: number;
  readonly taggedCount: number;
  readonly totalRows: number;
  readonly unsubscribedCount: number;
  readonly updatedCount: number;
};

/**
 * Returned with `404` when the requested Contact Import does not exist in this scope.
 * @public
 */
export type ContactImportNotFoundEncoded = {
  readonly _tag: "ContactImportNotFound";
};

/**
 * Contact Import Not Startable schema.
 * @public
 */
export type ContactImportNotStartableEncoded = {
  readonly _tag: "ContactImportNotStartable";
};

/**
 * Cursor-paginated page of Contact Import records with next/previous pagination cursors.
 * @public
 */
export type ContactImportPageEncoded = {
  readonly imports: readonly (ContactImportSummaryEncoded)[];
  readonly next: string | null;
  readonly previous: string | null;
  readonly start: number;
  readonly total: number;
  readonly totalCapped?: boolean | undefined;
};

/**
 * Row skipped during a Contact import along with its 1-based row number and validation reason.
 * @public
 */
export type ContactImportSkippedRowEncoded = {
  readonly email: string | null;
  readonly reason: string;
  readonly rowNumber: number;
};

/**
 * Cursor-paginated page of Contact Import Skipped Row records with next/previous pagination cursors.
 * @public
 */
export type ContactImportSkippedRowPageEncoded = {
  readonly next: number | null;
  readonly previous: number | null;
  readonly rows: readonly (ContactImportSkippedRowEncoded)[];
  readonly start: number;
  readonly total: number;
  readonly totalCapped?: boolean | undefined;
};

/**
 * Summary view of a Contact import job returned in paginated list responses.
 * @public
 */
export type ContactImportSummaryEncoded = {
  readonly completedAt: string | null;
  readonly createdAt: string;
  readonly createdCount: number;
  readonly errorMessage: string | null;
  readonly filename: string | null;
  readonly id: string;
  readonly listIds: readonly (string)[];
  readonly mapping: {
    readonly attributesColumn: number | null;
    readonly clickProfilingAllowedColumn?: number | null | undefined;
    readonly consentExpiresAtColumn?: number | null | undefined;
    readonly emailColumn: number;
    readonly fields: Readonly<Record<string, number>>;
    readonly legalBasisColumn?: number | null | undefined;
    readonly localeColumn?: number | null | undefined;
    readonly openPixelAllowedColumn?: number | null | undefined;
    readonly tagsColumn: number | null;
  } | null;
  readonly optOutUnsubscribed: boolean;
  readonly optedOutCount: number;
  readonly pendingCount: number;
  readonly processedRows: number;
  readonly skippedCount: number;
  readonly sourcePlatform: "csv" | "mailchimp" | "klaviyo" | "beehiiv" | "brevo" | "kit" | "substack" | "sendy" | "listmonk";
  readonly startedAt: string | null;
  readonly status: "pending_mapping" | "queued" | "processing" | "completed" | "failed";
  readonly suppressedCount: number;
  readonly taggedCount: number;
  readonly totalRows: number;
  readonly unsubscribedCount: number;
  readonly updatedCount: number;
};

/**
 * Contact Import Verification Estimate schema.
 * @public
 */
export type ContactImportVerificationEstimateEncoded = {
  readonly alreadyMailedCount: number;
  readonly billableCount: number;
  readonly cachedCount: number;
  readonly enabled: boolean;
  readonly onlyUnmailed: boolean;
  readonly totalUniqueCount: number;
  readonly vendor: "zerobounce" | "millionverifier" | "bouncer" | null;
};

/**
 * Returned with `404` when the requested Contact does not exist in this scope.
 * @public
 */
export type ContactNotFoundEncoded = {
  readonly _tag: "ContactNotFound";
};

/**
 * Cursor-paginated page of Contact records with next/previous pagination cursors.
 * @public
 */
export type ContactPageEncoded = {
  readonly contacts: readonly (ContactEncoded)[];
  readonly next: string | null;
  readonly previous: string | null;
  readonly start: number;
  readonly total: number;
  readonly totalCapped?: boolean | undefined;
};

/**
 * Contact Suppression schema.
 * @public
 */
export type ContactSuppressionEncoded = {
  readonly createdAt: string;
  readonly id: string;
  readonly reason: "hard-bounce" | "soft-bounce" | "complaint" | "unsubscribed" | "manual";
};

/**
 * Contact Tag schema.
 * @public
 */
export type ContactTagEncoded = {
  readonly id: string;
  readonly name: string;
};

/**
 * Contact Tag Limit Reached schema.
 * @public
 */
export type ContactTagLimitReachedEncoded = {
  readonly _tag: "ContactTagLimitReached";
};

/**
 * Cursor-paged chronological slice of a Contact's Activity Timeline across sends, opens, clicks, bounces, complaints, consent changes, and Contact Events.
 * @public
 */
export type ContactTimelinePageEncoded = {
  readonly items: readonly ({
    readonly campaignId: string | null;
    readonly campaignSubject: string | null;
    readonly id: string;
    readonly kind: "campaign_sent";
    readonly occurredAt: string;
    readonly summary: string | null;
    readonly title: string;
  } | {
    readonly automationId: string | null;
    readonly automationName: string | null;
    readonly automationRunId: string | null;
    readonly automationStepId: StepId | null;
    readonly id: string;
    readonly kind: "automation_sent";
    readonly occurredAt: string;
    readonly summary: string | null;
    readonly title: string;
  } | {
    readonly id: string;
    readonly kind: "transactional_sent";
    readonly occurredAt: string;
    readonly status: "scheduled" | "queued" | "sending" | "sent" | "failed" | "cancelled" | "sandbox";
    readonly subject: string;
    readonly summary: string | null;
    readonly templateId: string | null;
    readonly title: string;
    readonly transactionalMessageId: string;
  } | {
    readonly automationId: string | null;
    readonly automationName: string | null;
    readonly automationRunId: string | null;
    readonly automationStepId: StepId | null;
    readonly campaignId: string | null;
    readonly campaignSubject: string | null;
    readonly id: string;
    readonly kind: "email_opened";
    readonly likelyMachineOpen: boolean | null;
    readonly occurredAt: string;
    readonly summary: string | null;
    readonly title: string;
  } | {
    readonly automationId: string | null;
    readonly automationName: string | null;
    readonly automationRunId: string | null;
    readonly automationStepId: StepId | null;
    readonly botScore: number | null;
    readonly campaignId: string | null;
    readonly campaignSubject: string | null;
    readonly clickClassification: "human" | "review" | "bot" | null;
    readonly id: string;
    readonly kind: "link_clicked";
    readonly occurredAt: string;
    readonly summary: string | null;
    readonly title: string;
    readonly url: string | null;
  } | {
    readonly automationId: string | null;
    readonly automationName: string | null;
    readonly automationRunId: string | null;
    readonly automationStepId: StepId | null;
    readonly bounceType: "hard" | "soft";
    readonly campaignId: string | null;
    readonly campaignSubject: string | null;
    readonly id: string;
    readonly kind: "bounced";
    readonly occurredAt: string;
    readonly summary: string | null;
    readonly title: string;
    readonly transactionalMessageId: string | null;
    readonly transactionalSubject: string | null;
  } | {
    readonly automationId: string | null;
    readonly automationName: string | null;
    readonly automationRunId: string | null;
    readonly automationStepId: StepId | null;
    readonly campaignId: string | null;
    readonly campaignSubject: string | null;
    readonly id: string;
    readonly kind: "complained";
    readonly occurredAt: string;
    readonly summary: string | null;
    readonly title: string;
    readonly transactionalMessageId: string | null;
    readonly transactionalSubject: string | null;
  } | {
    readonly automationId: string | null;
    readonly automationName: string | null;
    readonly automationRunId: string | null;
    readonly automationStepId: StepId | null;
    readonly campaignId: string | null;
    readonly campaignSubject: string | null;
    readonly id: string;
    readonly kind: "unsubscribed";
    readonly occurredAt: string;
    readonly summary: string | null;
    readonly title: string;
  } | {
    readonly action: "subscribed" | "confirmed" | "reconfirmed" | "consent_expired" | "unsubscribed" | "opted_out" | "opt_out_lifted" | "tracking_consent_updated" | "consent_manager_linked" | "sunset_warned" | "sunset_tagged" | "snoozed" | "snooze_resumed" | "frequency_updated";
    readonly consentArtifactId: string | null;
    readonly id: string;
    readonly kind: "consent_event";
    readonly listId: string | null;
    readonly listName: string | null;
    readonly occurredAt: string;
    readonly source: "signup-form" | "double-opt-in" | "reconfirm-link" | "import" | "member" | "preferences" | "unsubscribe-link" | "one-click" | "api" | "incoming-webhook" | "automation" | "consent-manager" | "system" | "sunset";
    readonly summary: string | null;
    readonly title: string;
  } | {
    readonly eventId: string;
    readonly eventName: string;
    readonly id: string;
    readonly kind: "contact_event";
    readonly occurredAt: string;
    readonly properties: Readonly<Record<string, string | number | boolean | null>>;
    readonly source: "api" | "incoming-webhook";
    readonly summary: string | null;
    readonly title: string;
  })[];
  readonly nextCursor: string | null;
};

/**
 * Contacts Tagged schema.
 * @public
 */
export type ContactsTaggedEncoded = {
  readonly alreadyAttached: number;
  readonly attached: number;
};

/**
 * Contacts Untagged schema.
 * @public
 */
export type ContactsUntaggedEncoded = {
  readonly detached: number;
  readonly notAttached: number;
};

/**
 * Content Block schema.
 * @public
 */
export type ContentBlockEncoded = {
  readonly category: "header" | "footer" | "cta" | "callout" | "signature" | "custom";
  readonly content: string;
  readonly createdAt: string;
  readonly format: "html" | "markdown" | "visual";
  readonly id: string;
  readonly kind?: "snippet" | "visual_row" | undefined;
  readonly name: string;
  readonly row?: Readonly<Record<string, never>> | null | undefined;
  readonly rowDocumentVersion?: number | null | undefined;
  readonly updatedAt: string;
  readonly version?: number | undefined;
};

/**
 * Content Block Limit Reached schema.
 * @public
 */
export type ContentBlockLimitReachedEncoded = {
  readonly _tag: "ContentBlockLimitReached";
  readonly limit: number;
};

/**
 * Returned with `404` when the requested Content Block does not exist in this scope.
 * @public
 */
export type ContentBlockNotFoundEncoded = {
  readonly _tag: "ContentBlockNotFound";
};

/**
 * Create Public Share Link Input schema.
 * @public
 */
export type CreatePublicShareLinkInput = {
  readonly expiresInDays?: number | null | undefined;
};

/**
 * Create Team Proofing Comment Input schema.
 * @public
 */
export type CreateTeamProofingCommentInput = {
  readonly blockId?: string | null | undefined;
  readonly blockLabel?: string | null | undefined;
  readonly body: string;
  readonly parentCommentId?: string | null | undefined;
  readonly targetType?: "email" | "row" | "block" | undefined;
};

/**
 * Created Outbound Webhook schema.
 * @public
 */
export type CreatedOutboundWebhookEncoded = {
  readonly secret: string;
  readonly webhook: OutboundWebhookEncoded;
};

/**
 * Created Sunset Win Back Automation schema.
 * @public
 */
export type CreatedSunsetWinBackAutomationEncoded = {
  readonly automationId: string;
  readonly name: string;
};

/**
 * Dns Lookup Failed schema.
 * @public
 */
export type DnsLookupFailedEncoded = {
  readonly _tag: "DnsLookupFailed";
  readonly detail: string;
  readonly name: string;
};

/**
 * Duration Wait Schedule schema.
 * @public
 */
export type DurationWaitSchedule = {
  readonly amount: number;
  readonly kind: "duration";
  readonly unit: WaitDurationUnit;
};

/**
 * Matches Contacts by their preferred marketing email frequency (`all`, `weekly`, or `monthly`).
 * @public
 */
export type EmailFrequencySegmentPredicate = {
  readonly kind: "email_frequency";
  readonly operator: "eq" | "neq";
  readonly value: "all" | "weekly" | "monthly";
};

/**
 * Email Opened Trigger schema.
 * @public
 */
export type EmailOpenedTrigger = {
  readonly excludeMachineOpens: boolean;
  readonly kind: "email_opened";
  readonly reEntry: AutomationReEntryPolicy;
};

/**
 * Email Preflight Report schema.
 * @public
 */
export type EmailPreflightReportEncoded = {
  readonly issues: readonly ({
    readonly category: "size" | "links" | "images" | "spam" | "liquid" | "readability";
    readonly code: string;
    readonly detail: string;
    readonly sample: string | null;
    readonly severity: "error" | "warning" | "info";
    readonly title: string;
  })[];
  readonly localeBreakdown?: readonly (LocalePreflightBreakdownEntryEncoded)[] | undefined;
  readonly localeChecks?: readonly (LocalePreflightReadinessEntryEncoded)[] | undefined;
  readonly score: number;
  readonly size: {
    readonly estimatedDeliveredBytes: number;
    readonly htmlBytes: number;
    readonly limitBytes: number;
    readonly status: "ok" | "warning" | "clipping";
    readonly warningBytes: number;
  };
  readonly snoozedExcluded?: number | undefined;
  readonly status: "pass" | "warning" | "fail";
  readonly summary: {
    readonly errorCount: number;
    readonly imageCount: number;
    readonly imagesMissingAlt: number;
    readonly infoCount: number;
    readonly linkCount: number;
    readonly warningCount: number;
  };
};

/**
 * Email Segment Predicate schema.
 * @public
 */
export type EmailSegmentPredicate = {
  readonly kind: "email";
  readonly operator: "eq" | "neq" | "contains" | "ends_with";
  readonly value: string;
};

/**
 * Engagement Absolute Date Segment Predicate schema.
 * @public
 */
export type EngagementAbsoluteDateSegmentPredicate = {
  readonly date: string;
  readonly kind: "engagement";
  readonly metric: "last_sent_at" | "last_opened_at" | "last_clicked_at" | "last_human_opened_at" | "last_human_clicked_at";
  readonly operator: "before" | "after" | "on";
};

/**
 * Engagement Basis schema.
 * @public
 */
export type EngagementBasis = "verified_human_clicks" | "human_clicks_or_non_machine_opens" | "clicks_or_opens_with_mpp_caveat";

/**
 * Engagement Count Segment Predicate schema.
 * @public
 */
export type EngagementCountSegmentPredicate = {
  readonly kind: "engagement";
  readonly metric: "sent_count" | "opened_count" | "clicked_count";
  readonly operator: "eq" | "neq" | "gt" | "gte" | "lt" | "lte";
  readonly value: number;
};

/**
 * Engagement Daily Bucket schema.
 * @public
 */
export type EngagementDailyBucketEncoded = {
  readonly botClicked: number;
  readonly bounced: number;
  readonly date: string;
  readonly humanClicked: number;
  readonly opened: number;
  readonly sent: number;
};

/**
 * Engagement Presence Segment Predicate schema.
 * @public
 */
export type EngagementPresenceSegmentPredicate = {
  readonly kind: "engagement";
  readonly metric: "last_sent_at" | "last_opened_at" | "last_clicked_at" | "last_human_opened_at" | "last_human_clicked_at";
  readonly operator: "is_set" | "is_empty";
};

/**
 * Engagement Relative Date Segment Predicate schema.
 * @public
 */
export type EngagementRelativeDateSegmentPredicate = {
  readonly days: number;
  readonly kind: "engagement";
  readonly metric: "last_sent_at" | "last_opened_at" | "last_clicked_at" | "last_human_opened_at" | "last_human_clicked_at";
  readonly operator: "within_last_days" | "more_than_days_ago";
};

/**
 * Engagement Segment Predicate schema.
 * @public
 */
export type EngagementSegmentPredicate = EngagementCountSegmentPredicate | EngagementRelativeDateSegmentPredicate | EngagementAbsoluteDateSegmentPredicate | EngagementPresenceSegmentPredicate;

/**
 * Event Name Summary schema.
 * @public
 */
export type EventNameSummaryEncoded = {
  readonly lastOccurredAt: string | null;
  readonly name: string;
  readonly propertyKeys: readonly (string)[];
};

/**
 * Event Property Branch Condition schema.
 * @public
 */
export type EventPropertyBranchCondition = {
  readonly kind: "event_property";
  readonly operator: BranchComparisonOperator;
  readonly propertyKey: string;
  readonly value: string | number | boolean | null;
};

/**
 * Event Property Filter schema.
 * @public
 */
export type EventPropertyFilter = {
  readonly operator: BranchComparisonOperator;
  readonly propertyKey: string;
  readonly value: string | number | boolean | null;
};

/**
 * Event Property Match schema.
 * @public
 */
export type EventPropertyMatch = {
  readonly key: string;
  readonly value: string | number | boolean | null;
};

/**
 * Event Recorded Trigger schema.
 * @public
 */
export type EventRecordedTrigger = {
  readonly eventName: string;
  readonly kind: "event_recorded";
  readonly reEntry: AutomationReEntryPolicy;
};

/**
 * Event Segment Predicate schema.
 * @public
 */
export type EventSegmentPredicate = {
  readonly eventName: string;
  readonly kind: "event";
  readonly operator: "occurred" | "not_occurred";
  readonly property?: EventPropertyMatch | undefined;
  readonly withinDays?: number | undefined;
};

/**
 * Field Changed Trigger schema.
 * @public
 */
export type FieldChangedTrigger = {
  readonly fieldKey: string | null;
  readonly kind: "field_changed";
  readonly reEntry: AutomationReEntryPolicy;
  readonly value: string | number | boolean | null;
};

/**
 * Field Comparison Segment Predicate schema.
 * @public
 */
export type FieldComparisonSegmentPredicate = {
  readonly fieldKey: string | null;
  readonly kind: "field";
  readonly operator: "eq" | "neq" | "contains" | "gt" | "gte" | "lt" | "lte";
  readonly value: string | number | boolean;
};

/**
 * Field Presence Segment Predicate schema.
 * @public
 */
export type FieldPresenceSegmentPredicate = {
  readonly fieldKey: string | null;
  readonly kind: "field";
  readonly operator: "is_set" | "is_empty";
};

/**
 * Field Segment Predicate schema.
 * @public
 */
export type FieldSegmentPredicate = FieldPresenceSegmentPredicate | FieldComparisonSegmentPredicate;

/**
 * Field Value Branch Condition schema.
 * @public
 */
export type FieldValueBranchCondition = {
  readonly fieldKey: string | null;
  readonly kind: "field_value";
  readonly operator: BranchComparisonOperator;
  readonly value: string | number | boolean | null;
};

/**
 * Growth Analytics schema.
 * @public
 */
export type GrowthAnalyticsEncoded = {
  readonly engagementSeries: readonly (EngagementDailyBucketEncoded)[];
  readonly from: string;
  readonly growthSeries: readonly (GrowthDailyBucketEncoded)[];
  readonly listId: string | null;
  readonly summary: GrowthAnalyticsSummaryEncoded;
  readonly timeZone: string;
  readonly to: string;
  readonly topCampaigns: readonly (TopCampaignPerformanceEncoded)[];
  readonly windowDays: number;
};

/**
 * Growth Analytics Summary schema.
 * @public
 */
export type GrowthAnalyticsSummaryEncoded = {
  readonly activeSubscribedContacts: number;
  readonly bounced: number;
  readonly complained: number;
  readonly growthRate: number;
  readonly netDelta: number;
  readonly newContacts: number;
  readonly optedOut: number;
  readonly totalBotClicked: number;
  readonly totalHumanClicked: number;
  readonly totalOpened: number;
  readonly totalSent: number;
  readonly unsubscribed: number;
  readonly verifiedHumanCtr: number;
};

/**
 * Growth Daily Bucket schema.
 * @public
 */
export type GrowthDailyBucketEncoded = {
  readonly bounced: number;
  readonly complained: number;
  readonly date: string;
  readonly netGrowth: number;
  readonly newContacts: number;
  readonly optedOut: number;
  readonly unsubscribed: number;
};

/**
 * Has Tag Branch Condition schema.
 * @public
 */
export type HasTagBranchCondition = {
  readonly kind: "has_tag";
  readonly tagId: string | null;
};

/**
 * Uploaded image asset metadata, content type, byte size, and public URL.
 * @public
 */
export type ImageEncoded = {
  readonly byteSize: number;
  readonly contentType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  readonly createdAt: string;
  readonly filename: string;
  readonly id: string;
  readonly url: string;
};

/**
 * Returned with `404` when the requested Image does not exist in this scope.
 * @public
 */
export type ImageNotFoundEncoded = {
  readonly _tag: "ImageNotFound";
  readonly id: string;
};

/**
 * Cursor-paginated page of Image records with next/previous pagination cursors.
 * @public
 */
export type ImagePageEncoded = {
  readonly items: readonly (ImageEncoded)[];
  readonly next: string | null;
  readonly previous: string | null;
  readonly start: number;
  readonly total: number;
  readonly totalCapped?: boolean | undefined;
};

/**
 * Returned with `403` when the signed-in Member's Organization role lacks permission for the operation.
 * @public
 */
export type InsufficientRoleEncoded = {
  readonly _tag: "InsufficientRole";
  readonly required: "owner" | "admin" | "member";
};

/**
 * Returned with `403` when the Organization API key does not grant the required scope.
 * @public
 */
export type InsufficientScopeEncoded = {
  readonly _tag: "InsufficientScope";
  readonly required: "contacts:read" | "contacts:write" | "lists:read" | "lists:write" | "segments:read" | "segments:write" | "tags:read" | "tags:write" | "events:read" | "events:write" | "campaigns:read" | "campaigns:write" | "templates:read" | "templates:write" | "suppressions:read" | "suppressions:write" | "transactional:send" | "transactional:read" | "automations:read" | "automations:write" | "webhooks:read" | "webhooks:write";
};

/**
 * Invalid Consent Expiry schema.
 * @public
 */
export type InvalidConsentExpiryEncoded = {
  readonly _tag: "InvalidConsentExpiry";
  readonly detail: string;
};

/**
 * Invalid Contact Field Value schema.
 * @public
 */
export type InvalidContactFieldValueEncoded = {
  readonly _tag: "InvalidContactFieldValue";
  readonly detail: string;
  readonly key: string;
};

/**
 * Invalid Contact Import Mapping schema.
 * @public
 */
export type InvalidContactImportMappingEncoded = {
  readonly _tag: "InvalidContactImportMapping";
  readonly detail: string;
};

/**
 * Invalid Csv File schema.
 * @public
 */
export type InvalidCsvFileEncoded = {
  readonly _tag: "InvalidCsvFile";
  readonly detail: string;
};

/**
 * Invalid Growth Analytics Range schema.
 * @public
 */
export type InvalidGrowthAnalyticsRangeEncoded = {
  readonly _tag: "InvalidGrowthAnalyticsRange";
  readonly detail: string;
};

/**
 * Invalid Image File schema.
 * @public
 */
export type InvalidImageFileEncoded = {
  readonly _tag: "InvalidImageFile";
  readonly detail: string;
};

/**
 * Invalid Segment Definition schema.
 * @public
 */
export type InvalidSegmentDefinitionEncoded = {
  readonly _tag: "InvalidSegmentDefinition";
  readonly detail: string;
};

/**
 * Invalid Template Content schema.
 * @public
 */
export type InvalidTemplateContentEncoded = {
  readonly _tag: "InvalidTemplateContent";
  readonly detail: string;
};

/**
 * Matches Contacts holding an active (non-expired) subscribed Subscription with the given CASL/GDPR legal basis.
 * @public
 */
export type LegalBasisSegmentPredicate = {
  readonly kind: "legal_basis";
  readonly operator: "eq" | "neq";
  readonly value: "express" | "implied_purchase" | "implied_inquiry" | "legitimate_interest";
};

/**
 * Link Clicked Trigger schema.
 * @public
 */
export type LinkClickedTrigger = {
  readonly kind: "link_clicked";
  readonly reEntry: AutomationReEntryPolicy;
  readonly url: string | null;
};

/**
 * Consent List with Subscription counts, double opt-in mode, and confirmation email settings.
 * @public
 */
export type ListEncoded = {
  readonly confirmationEmail: ConfirmationEmailEncoded;
  readonly createdAt: string;
  readonly doubleOptIn: boolean;
  readonly id: string;
  readonly lastImportedAt: string | null;
  readonly lastSentAt: string | null;
  readonly name: string;
  readonly publicTopicDescription?: string | null | undefined;
  readonly publicTopicEnabled?: boolean | undefined;
  readonly signupFormUrl: string | null;
  readonly subscriptions: {
    readonly pending: number;
    readonly subscribed: number;
    readonly unsubscribed: number;
  };
};

/**
 * List In Use Automation schema.
 * @public
 */
export type ListInUseAutomation = {
  readonly id: string;
  readonly name: string;
  readonly status: "active" | "paused";
};

/**
 * List In Use Campaign schema.
 * @public
 */
export type ListInUseCampaign = {
  readonly id: string;
  readonly status: "scheduled" | "preparing" | "sending" | "paused";
  readonly subject: string;
};

/**
 * List In Use schema.
 * @public
 */
export type ListInUseEncoded = {
  readonly _tag: "ListInUse";
  readonly automations: readonly (ListInUseAutomation)[];
  readonly campaigns: readonly (ListInUseCampaign)[];
  readonly incomingWebhooks: readonly (ListInUseIncomingWebhook)[];
  readonly segments: readonly (ListInUseSegment)[];
};

/**
 * List In Use Incoming Webhook schema.
 * @public
 */
export type ListInUseIncomingWebhook = {
  readonly id: string;
  readonly name: string;
};

/**
 * List In Use Segment schema.
 * @public
 */
export type ListInUseSegment = {
  readonly id: string;
  readonly name: string;
};

/**
 * List Joined Trigger schema.
 * @public
 */
export type ListJoinedTrigger = {
  readonly kind: "list_joined";
  readonly listId: string | null;
  readonly reEntry: AutomationReEntryPolicy;
};

/**
 * Returned with `404` when the requested List does not exist in this scope.
 * @public
 */
export type ListNotFoundEncoded = {
  readonly _tag: "ListNotFound";
};

/**
 * List Subscription Segment Predicate schema.
 * @public
 */
export type ListSubscriptionSegmentPredicate = {
  readonly kind: "list_subscription";
  readonly listId: string | null;
  readonly operator: "subscribed" | "pending" | "unsubscribed" | "not_in";
};

/**
 * Locale List Segment Predicate schema.
 * @public
 */
export type LocaleListSegmentPredicate = {
  readonly kind: "locale";
  readonly operator: "is_one_of" | "is_not_one_of";
  readonly values: readonly ["en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af", ...("en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af")[]];
};

/**
 * Locale Prefix Segment Predicate schema.
 * @public
 */
export type LocalePrefixSegmentPredicate = {
  readonly kind: "locale";
  readonly operator: "starts_with";
  readonly value: string;
};

/**
 * Locale Preflight Breakdown Entry schema.
 * @public
 */
export type LocalePreflightBreakdownEntryEncoded = {
  readonly exactCount: number;
  readonly fallbackCount: number;
  readonly isDefault: boolean;
  readonly locale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
  readonly prefixCount: number;
  readonly samplePrefixLocale: string | null;
  readonly totalCount: number;
};

/**
 * Locale Preflight Readiness Entry schema.
 * @public
 */
export type LocalePreflightReadinessEntryEncoded = {
  readonly clipStatus: "ok" | "warning" | "clipping";
  readonly estimatedDeliveredBytes: number;
  readonly hasSubject: boolean;
  readonly htmlBytes: number;
  readonly isDefault: boolean;
  readonly locale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
};

/**
 * Locale Presence Segment Predicate schema.
 * @public
 */
export type LocalePresenceSegmentPredicate = {
  readonly kind: "locale";
  readonly operator: "is_set" | "is_unset";
};

/**
 * Matches a Contact's preferred BCP-47 `locale` by exact value, multi-locale list, language prefix (such as `fr` matching `fr` and `fr-CA`), or presence.
 * @public
 */
export type LocaleSegmentPredicate = LocaleSingleSegmentPredicate | LocaleListSegmentPredicate | LocalePrefixSegmentPredicate | LocalePresenceSegmentPredicate;

/**
 * Locale Single Segment Predicate schema.
 * @public
 */
export type LocaleSingleSegmentPredicate = {
  readonly kind: "locale";
  readonly operator: "equals" | "not_equals";
  readonly value: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
};

/**
 * Locked Region Modification Not Allowed schema.
 * @public
 */
export type LockedRegionModificationNotAllowedEncoded = {
  readonly _tag: "LockedRegionModificationNotAllowed";
  readonly detail: string;
  readonly lockedRows: readonly (string)[];
};

/**
 * No Subscribed Contacts schema.
 * @public
 */
export type NoSubscribedContactsEncoded = {
  readonly _tag: "NoSubscribedContacts";
};

/**
 * Matches Contacts by effective open-tracking pixel permission after applying the Organization's `trackingPrivacyProfile` default when the Contact's override is `null`.
 * @public
 */
export type OpenPixelAllowedSegmentPredicate = {
  readonly kind: "open_pixel_allowed";
  readonly operator: "eq";
  readonly value: boolean;
};

/**
 * Opened Step Branch Condition schema.
 * @public
 */
export type OpenedStepBranchCondition = {
  readonly excludeMachineOpens: boolean;
  readonly kind: "opened_step";
  readonly stepId: StepId;
};

/**
 * Opted Out Segment Predicate schema.
 * @public
 */
export type OptedOutSegmentPredicate = {
  readonly kind: "opted_out";
  readonly operator: "eq";
  readonly value: boolean;
};

/**
 * Returned with `404` when the requested Organization does not exist in this scope.
 * @public
 */
export type OrganizationNotFoundEncoded = {
  readonly _tag: "OrganizationNotFound";
};

/**
 * Organization Suspended schema.
 * @public
 */
export type OrganizationSuspendedEncoded = {
  readonly _tag: "OrganizationSuspended";
};

/**
 * Organization Two Factor Required schema.
 * @public
 */
export type OrganizationTwoFactorRequiredEncoded = {
  readonly _tag: "OrganizationTwoFactorRequired";
  readonly detail: string;
  readonly organizationId: string;
  readonly organizationName?: string | undefined;
};

/**
 * Outbound Webhook Delivery schema.
 * @public
 */
export type OutboundWebhookDeliveryEncoded = {
  readonly attemptCount: number;
  readonly createdAt: string;
  readonly deliveredAt: string | null;
  readonly errorMessage: string | null;
  readonly eventType: "contact.created" | "contact.unsubscribed" | "contact.opted_out" | "contact.snoozed" | "contact.sunsetted" | "campaign.completed" | "campaign.paused" | "transactional.sent" | "transactional.failed" | "transactional.bounced" | "transactional.complained" | "email.bounced" | "email.complained" | "email.opened" | "email.clicked" | "link_trigger.triggered" | "webhook.test";
  readonly failedAt: string | null;
  readonly httpStatus: number | null;
  readonly id: string;
  readonly maxAttempts: number;
  readonly nextRetryAt: string | null;
  readonly responseSnippet: string | null;
  readonly status: "pending" | "delivered" | "retrying" | "failed";
  readonly updatedAt: string;
  readonly webhookId: string;
  readonly webhookUrl: string;
};

/**
 * Returned with `404` when the requested Outbound Webhook Delivery does not exist in this scope.
 * @public
 */
export type OutboundWebhookDeliveryNotFoundEncoded = {
  readonly _tag: "OutboundWebhookDeliveryNotFound";
};

/**
 * Outbound Webhook Delivery Not Retryable schema.
 * @public
 */
export type OutboundWebhookDeliveryNotRetryableEncoded = {
  readonly _tag: "OutboundWebhookDeliveryNotRetryable";
  readonly detail: string;
};

/**
 * Cursor-paginated page of Outbound Webhook Delivery records with next/previous pagination cursors.
 * @public
 */
export type OutboundWebhookDeliveryPageEncoded = {
  readonly deliveries: readonly (OutboundWebhookDeliveryEncoded)[];
  readonly nextCursor: string | null;
  readonly prevCursor: string | null;
  readonly total: number;
  readonly totalCapped: boolean;
};

/**
 * Outbound Webhook schema.
 * @public
 */
export type OutboundWebhookEncoded = {
  readonly createdAt: string;
  readonly description: string | null;
  readonly enabled: boolean;
  readonly events: readonly ["contact.created" | "contact.unsubscribed" | "contact.opted_out" | "contact.snoozed" | "contact.sunsetted" | "campaign.completed" | "campaign.paused" | "transactional.sent" | "transactional.failed" | "transactional.bounced" | "transactional.complained" | "email.bounced" | "email.complained" | "email.opened" | "email.clicked" | "link_trigger.triggered", ...("contact.created" | "contact.unsubscribed" | "contact.opted_out" | "contact.snoozed" | "contact.sunsetted" | "campaign.completed" | "campaign.paused" | "transactional.sent" | "transactional.failed" | "transactional.bounced" | "transactional.complained" | "email.bounced" | "email.complained" | "email.opened" | "email.clicked" | "link_trigger.triggered")[]];
  readonly id: string;
  readonly lastDeliveredAt: string | null;
  readonly lastDeliveryStatus: "pending" | "delivered" | "retrying" | "failed" | null;
  readonly updatedAt: string;
  readonly url: string;
};

/**
 * Outbound Webhook Limit Reached schema.
 * @public
 */
export type OutboundWebhookLimitReachedEncoded = {
  readonly _tag: "OutboundWebhookLimitReached";
  readonly limit: number;
};

/**
 * Returned with `404` when the requested Outbound Webhook does not exist in this scope.
 * @public
 */
export type OutboundWebhookNotFoundEncoded = {
  readonly _tag: "OutboundWebhookNotFound";
};

/**
 * Outbound Webhook Url Blocked schema.
 * @public
 */
export type OutboundWebhookUrlBlockedEncoded = {
  readonly _tag: "OutboundWebhookUrlBlocked";
  readonly detail: string;
};

/**
 * Plan Volume Limit Reached schema.
 * @public
 */
export type PlanVolumeLimitReachedEncoded = {
  readonly _tag: "PlanVolumeLimitReached";
  readonly allowance: number | null;
  readonly limit: number | null;
  readonly plan: "starter" | "pro" | "scale" | "agency";
  readonly scope: "account" | "organization";
  readonly sentCount: number | null;
};

/**
 * Postal Address Required schema.
 * @public
 */
export type PostalAddressRequiredEncoded = {
  readonly _tag: "PostalAddressRequired";
};

/**
 * Proofing Approval Summary schema.
 * @public
 */
export type ProofingApprovalSummaryEncoded = {
  readonly approvedAt: string;
  readonly approverEmail: string | null;
  readonly approverName: string;
  readonly contentSha256: string;
  readonly id: string;
  readonly invalidatedAt: string | null;
  readonly invalidatedReason: "edited" | "content_block_synced" | "rolled_back" | null;
  readonly note: string | null;
  readonly verificationId: string;
  readonly versionId: string;
  readonly versionNumber: number;
};

/**
 * Proofing Block Anchor schema.
 * @public
 */
export type ProofingBlockAnchorEncoded = {
  readonly id: string;
  readonly index: number;
  readonly kind: "row" | "block";
  readonly label: string;
};

/**
 * Proofing Comment Item schema.
 * @public
 */
export type ProofingCommentItemEncoded = {
  readonly authorEmail: string | null;
  readonly authorKind: "team" | "client";
  readonly authorName: string;
  readonly authorUserId: string | null;
  readonly blockId: string | null;
  readonly blockLabel: string | null;
  readonly body: string;
  readonly createdAt: string;
  readonly id: string;
  readonly parentCommentId: string | null;
  readonly resolvedAt: string | null;
  readonly resolvedByName: string | null;
  readonly resolvedByUserId: string | null;
  readonly targetType: "email" | "row" | "block";
  readonly versionId: string;
  readonly versionNumber: number;
};

/**
 * Returned with `404` when the requested Proofing Comment does not exist in this scope.
 * @public
 */
export type ProofingCommentNotFoundEncoded = {
  readonly _tag: "ProofingCommentNotFound";
};

/**
 * Proofing Not Available schema.
 * @public
 */
export type ProofingNotAvailableEncoded = {
  readonly _tag: "ProofingNotAvailable";
  readonly detail: string;
};

/**
 * Proofing Status schema.
 * @public
 */
export type ProofingStatusEncoded = {
  readonly comments: readonly (ProofingCommentItemEncoded)[];
  readonly currentVersion: ProofingVersionSummaryEncoded | null;
  readonly invalidatedApproval: ProofingApprovalSummaryEncoded | null;
  readonly latestApproval: ProofingApprovalSummaryEncoded | null;
  readonly liveReportLink: PublicShareLinkSummaryEncoded | null;
  readonly proofingLink: PublicShareLinkSummaryEncoded | null;
  readonly targetId: string;
  readonly targetKind: "campaign" | "template";
  readonly versions: readonly (ProofingVersionSummaryEncoded)[];
};

/**
 * Proofing Version Summary schema.
 * @public
 */
export type ProofingVersionSummaryEncoded = {
  readonly approval: ProofingApprovalSummaryEncoded | null;
  readonly blockAnchors: readonly (ProofingBlockAnchorEncoded)[];
  readonly contentSha256: string;
  readonly createdAt: string;
  readonly createdByName: string | null;
  readonly id: string;
  readonly preheader: string | null;
  readonly subject: string;
  readonly verificationId: string;
  readonly versionNumber: number;
};

/**
 * Returned with `404` when the requested Provider Connection does not exist in this scope.
 * @public
 */
export type ProviderConnectionNotFoundEncoded = {
  readonly _tag: "ProviderConnectionNotFound";
};

/**
 * Returned with `404` when the requested Public Share Link does not exist in this scope.
 * @public
 */
export type PublicShareLinkNotFoundEncoded = {
  readonly _tag: "PublicShareLinkNotFound";
};

/**
 * Public Share Link Summary schema.
 * @public
 */
export type PublicShareLinkSummaryEncoded = {
  readonly createdAt: string;
  readonly expiresAt: string | null;
  readonly id: string;
  readonly kind: "proofing" | "live_report";
  readonly targetId: string;
  readonly targetKind: "campaign" | "template";
  readonly url: string;
};

/**
 * Returned with `429` when a per-key, per-user, or per-IP rate limit is exceeded; inspect `Retry-After` and `RateLimit-*` headers.
 * @public
 */
export type RateLimitedEncoded = {
  readonly _tag: "RateLimited";
  readonly retryAfterSeconds: number;
};

/**
 * Recipient Suppressed schema.
 * @public
 */
export type RecipientSuppressedEncoded = {
  readonly _tag: "RecipientSuppressed";
  readonly reason: "hard-bounce" | "soft-bounce" | "complaint";
};

/**
 * Request payload for recording a named Contact Event (`evt_…`) with shallow JSON properties.
 * @public
 */
export type RecordEventPayload = {
  readonly contactId?: string | undefined;
  readonly email?: string | undefined;
  readonly idempotencyKey?: string | undefined;
  readonly name: string;
  readonly properties?: Readonly<Record<string, string | number | boolean | null>> | undefined;
};

/**
 * Resolve Proofing Comment Input schema.
 * @public
 */
export type ResolveProofingCommentInput = {
  readonly resolved: boolean;
};

/**
 * Schedule In Past schema.
 * @public
 */
export type ScheduleInPastEncoded = {
  readonly _tag: "ScheduleInPast";
};

/**
 * Cursor-paginated page of Segment Contact records with next/previous pagination cursors.
 * @public
 */
export type SegmentContactPageEncoded = {
  readonly contacts: readonly (ContactEncoded)[];
  readonly emailable: number;
  readonly next: string | null;
  readonly previous: string | null;
  readonly start: number;
  readonly total: number;
  readonly totalCapped?: boolean | undefined;
};

/**
 * Two-level boolean rule tree evaluated live against Contacts in SQL.
 * @public
 */
export type SegmentDefinition = {
  readonly match: "all" | "any";
  readonly rules: readonly [SegmentRuleItem, ...(SegmentRuleItem)[]];
};

/**
 * Request payload for creating or updating a saved Segment.
 * @public
 */
export type SegmentDraft = {
  readonly definition: SegmentDefinition;
  readonly name: string;
};

/**
 * Saved Segment definition with its name, rule tree, and timestamps.
 * @public
 */
export type SegmentEncoded = {
  readonly createdAt: string;
  readonly definition: SegmentDefinition;
  readonly id: string;
  readonly name: string;
  readonly updatedAt: string;
};

/**
 * Segment-compatible HTTP API `/identify` payload mapping `email`, `userId`, `traits`, and optional `listIds` onto a Mailquilt Contact.
 * @public
 */
export type SegmentIdentifyPayload = {
  readonly consentExpiresAt?: string | null | undefined;
  readonly consentManagerId?: string | undefined;
  readonly email?: string | undefined;
  readonly externalRef?: string | undefined;
  readonly legalBasis?: "express" | "implied_purchase" | "implied_inquiry" | "legitimate_interest" | undefined;
  readonly listIds?: readonly (string)[] | undefined;
  readonly messageId?: string | undefined;
  readonly timestamp?: string | undefined;
  readonly traits?: Readonly<Record<string, never>> | undefined;
  readonly userId?: string | undefined;
};

/**
 * Segment In Use schema.
 * @public
 */
export type SegmentInUseEncoded = {
  readonly _tag: "SegmentInUse";
  readonly campaigns: readonly (ListInUseCampaign)[];
};

/**
 * Returned with `404` when the requested Segment does not exist in this scope.
 * @public
 */
export type SegmentNotFoundEncoded = {
  readonly _tag: "SegmentNotFound";
};

/**
 * Segment Predicate schema.
 * @public
 */
export type SegmentPredicate = AddressFlagSegmentPredicate | CampaignActivitySegmentPredicate | ConsentExpiresWithinDaysSegmentPredicate | ContactDateSegmentPredicate | EmailSegmentPredicate | EventSegmentPredicate | FieldSegmentPredicate | LegalBasisSegmentPredicate | LocaleSegmentPredicate | TagSegmentPredicate | ListSubscriptionSegmentPredicate | OptedOutSegmentPredicate | SnoozedSegmentPredicate | EmailFrequencySegmentPredicate | OpenPixelAllowedSegmentPredicate | ClickProfilingAllowedSegmentPredicate | EngagementSegmentPredicate;

/**
 * Request payload for live-evaluating an unsaved Segment rule tree.
 * @public
 */
export type SegmentPreviewRequest = {
  readonly definition: SegmentDefinition;
};

/**
 * Segment Rule Group schema.
 * @public
 */
export type SegmentRuleGroup = {
  readonly kind: "group";
  readonly match: "all" | "any";
  readonly rules: readonly [SegmentPredicate, ...(SegmentPredicate)[]];
};

/**
 * Segment Rule Item schema.
 * @public
 */
export type SegmentRuleItem = SegmentPredicate | SegmentRuleGroup;

/**
 * Segment-compatible HTTP API `/track` payload mapping `event`, `email`/`userId`, `properties`, and `messageId` onto a Mailquilt Contact Event (`timestamp` is accepted for Segment wire compatibility while server receipt time is stored).
 * @public
 */
export type SegmentTrackPayload = {
  readonly contactId?: string | undefined;
  readonly email?: string | undefined;
  readonly event: string;
  readonly messageId?: string | undefined;
  readonly properties?: Readonly<Record<string, never>> | undefined;
  readonly timestamp?: string | undefined;
  readonly userId?: string | undefined;
};

/**
 * Send Failed schema.
 * @public
 */
export type SendFailedEncoded = {
  readonly _tag: "SendFailed";
  readonly detail: string;
  readonly reason: "blocked" | "host-not-found" | "unreachable" | "tls" | "auth" | "rejected" | "unavailable" | "failed";
};

/**
 * Sending Domain Not Ready schema.
 * @public
 */
export type SendingDomainNotReadyEncoded = {
  readonly _tag: "SendingDomainNotReady";
  readonly domain: string;
  readonly sendingDomainId: string;
};

/**
 * Sending Domain Required schema.
 * @public
 */
export type SendingDomainRequiredEncoded = {
  readonly _tag: "SendingDomainRequired";
  readonly domain: string;
};

/**
 * Returned with `401` when credentials are missing, invalid, revoked, or an API key is sent to a session-only endpoint.
 * @public
 */
export type SignInRequiredEncoded = {
  readonly _tag: "SignInRequired";
};

/**
 * Signup Form Captcha Required schema.
 * @public
 */
export type SignupFormCaptchaRequiredEncoded = {
  readonly _tag: "SignupFormCaptchaRequired";
};

/**
 * Signup Form Captcha Unavailable schema.
 * @public
 */
export type SignupFormCaptchaUnavailableEncoded = {
  readonly _tag: "SignupFormCaptchaUnavailable";
  readonly provider: "hcaptcha" | "turnstile";
};

/**
 * Public List signup form copy, enabled state, and published slug.
 * @public
 */
export type SignupFormEncoded = {
  readonly additionalListIds: readonly (string)[];
  readonly altchaChallengeUrl: string | null;
  readonly availableCaptchaProviders: {
    readonly hcaptcha: boolean;
    readonly turnstile: boolean;
  };
  readonly buttonLabel: string;
  readonly captchaMode: "turnstile" | "hcaptcha" | "honeypot" | "altcha";
  readonly captureUtm: boolean;
  readonly consentText: string | null;
  readonly defaultCaptchaMode: "turnstile" | "hcaptcha" | "honeypot";
  readonly description: string | null;
  readonly embedHtml: string | null;
  readonly enabled: boolean;
  readonly fields: readonly ({
    readonly fieldKey: string;
    readonly label: string | null;
    readonly required: boolean;
  })[];
  readonly heading: string | null;
  readonly hosted: boolean;
  readonly hostedUrl: string | null;
  readonly listId: string;
  readonly redirectUrl: string | null;
  readonly showTrackingOptIn: boolean;
  readonly slug: string | null;
  readonly spamProtection: "none" | "altcha" | "turnstile" | "hcaptcha" | "honeypot";
  readonly successMessage: string | null;
};

/**
 * Signup Form Invalid Additional List schema.
 * @public
 */
export type SignupFormInvalidAdditionalListEncoded = {
  readonly _tag: "SignupFormInvalidAdditionalList";
  readonly detail: string;
};

/**
 * Signup Form Invalid Field schema.
 * @public
 */
export type SignupFormInvalidFieldEncoded = {
  readonly _tag: "SignupFormInvalidField";
  readonly fieldKey: string;
};

/**
 * Signup Form Slug Required schema.
 * @public
 */
export type SignupFormSlugRequiredEncoded = {
  readonly _tag: "SignupFormSlugRequired";
};

/**
 * Signup Form Slug Taken schema.
 * @public
 */
export type SignupFormSlugTakenEncoded = {
  readonly _tag: "SignupFormSlugTaken";
};

/**
 * Matches Contacts whose temporary marketing pause (`snoozed_until > now()`) is active (`true`) or inactive (`false`).
 * @public
 */
export type SnoozedSegmentPredicate = {
  readonly kind: "snoozed";
  readonly operator: "eq";
  readonly value: boolean;
};

/**
 * Unique identifier for a Step within an Automation graph (1–64 alphanumeric, `_`, or `-` characters).
 * @public
 */
export type StepId = string;

/**
 * Storage Unavailable schema.
 * @public
 */
export type StorageUnavailableEncoded = {
  readonly _tag: "StorageUnavailable";
  readonly detail: string;
};

/**
 * Subscription schema.
 * @public
 */
export type SubscriptionEncoded = {
  readonly consentExpiresAt: string | null;
  readonly consentSource: "api" | "automation" | "double-opt-in" | "import" | "incoming-webhook" | "member" | "preferences" | "reconfirm-link" | "signup-form" | null;
  readonly consentedAt: string | null;
  readonly createdAt: string;
  readonly legalBasis: "express" | "implied_purchase" | "implied_inquiry" | "legitimate_interest";
  readonly listId: string;
  readonly listName: string;
  readonly status: "subscribed" | "pending" | "unsubscribed";
  readonly updatedAt: string;
};

/**
 * Returned with `404` when the requested Subscription does not exist in this scope.
 * @public
 */
export type SubscriptionNotFoundEncoded = {
  readonly _tag: "SubscriptionNotFound";
};

/**
 * Subscription Not Pending schema.
 * @public
 */
export type SubscriptionNotPendingEncoded = {
  readonly _tag: "SubscriptionNotPending";
};

/**
 * Subscription Not Subscribed schema.
 * @public
 */
export type SubscriptionNotSubscribedEncoded = {
  readonly _tag: "SubscriptionNotSubscribed";
  readonly detail: string;
};

/**
 * Sunset Action schema.
 * @public
 */
export type SunsetAction = "unsubscribe_all_lists" | "opt_out" | "tag_only";

/**
 * Sunset Blast Radius Confirmation Required schema.
 * @public
 */
export type SunsetBlastRadiusConfirmationRequiredEncoded = {
  readonly _tag: "SunsetBlastRadiusConfirmationRequired";
  readonly matchingCount: number;
  readonly percentage: number;
  readonly subscribedTotal: number;
};

/**
 * Sunset Dry Run Preview schema.
 * @public
 */
export type SunsetDryRunPreviewEncoded = {
  readonly inWinBackWindow: number;
  readonly matchingCount: number;
  readonly percentage: number;
  readonly requiresBlastRadiusConfirmation: boolean;
  readonly sampleContacts: readonly (SunsetDryRunSampleContact)[];
  readonly skippedSnoozed: number;
  readonly subscribedTotal: number;
};

/**
 * Sunset Dry Run Sample Contact schema.
 * @public
 */
export type SunsetDryRunSampleContact = {
  readonly email: string;
  readonly id: string;
  readonly lastEngagedAt: string | null;
  readonly sentCount: number;
  readonly sunsetEligibleAt: string | null;
  readonly warnedAt: string | null;
};

/**
 * Sunset Policy Config Input schema.
 * @public
 */
export type SunsetPolicyConfigInput = {
  readonly action: SunsetAction;
  readonly engagementBasis: EngagementBasis;
  readonly excludedListIds: readonly (string)[];
  readonly inactivityDays: number;
  readonly minEmailsDelivered: number;
  readonly tagId: string | null;
  readonly warningDaysBefore: number | null;
};

/**
 * Sunset Policy schema.
 * @public
 */
export type SunsetPolicyEncoded = {
  readonly action: SunsetAction;
  readonly createdAt: string | null;
  readonly enabled: boolean;
  readonly engagementBasis: EngagementBasis;
  readonly excludedListIds: readonly (string)[];
  readonly id: string | null;
  readonly inactivityDays: number;
  readonly lastRunAt: string | null;
  readonly minEmailsDelivered: number;
  readonly organizationId: string;
  readonly tagId: string | null;
  readonly updatedAt: string | null;
  readonly warningDaysBefore: number | null;
};

/**
 * Sunset Policy Run schema.
 * @public
 */
export type SunsetPolicyRunEncoded = {
  readonly errorDetail: string | null;
  readonly evaluatedCount: number;
  readonly finishedAt: string | null;
  readonly id: string;
  readonly skippedSnoozedCount: number;
  readonly startedAt: string;
  readonly status: SunsetPolicyRunStatus;
  readonly sunsettedCount: number;
  readonly warnedCount: number;
};

/**
 * Sunset Policy Run Status schema.
 * @public
 */
export type SunsetPolicyRunStatus = "running" | "completed" | "failed";

/**
 * Sunset Policy State schema.
 * @public
 */
export type SunsetPolicyStateEncoded = {
  readonly policy: SunsetPolicyEncoded;
  readonly recentRuns: readonly (SunsetPolicyRunEncoded)[];
};

/**
 * Sunset Tag Required schema.
 * @public
 */
export type SunsetTagRequiredEncoded = {
  readonly _tag: "SunsetTagRequired";
};

/**
 * Organization-wide Suppression record with reason, creation timestamp, and either plaintext `email` or GDPR-erased keyed-hash metadata (`email: null`, `erased: true`, truncated `keyedHashPrefix`).
 * @public
 */
export type SuppressionEncoded = {
  readonly createdAt: string;
  readonly email: string | null;
  readonly erased: boolean;
  readonly id: string;
  readonly keyedHashPrefix: string | null;
  readonly reason: "hard-bounce" | "soft-bounce" | "complaint" | "unsubscribed" | "manual";
};

/**
 * Returned with `404` when the requested Suppression does not exist in this scope.
 * @public
 */
export type SuppressionNotFoundEncoded = {
  readonly _tag: "SuppressionNotFound";
};

/**
 * Suppression Not Removable schema.
 * @public
 */
export type SuppressionNotRemovableEncoded = {
  readonly _tag: "SuppressionNotRemovable";
};

/**
 * Cursor-paginated page of Suppression records with next/previous pagination cursors.
 * @public
 */
export type SuppressionPageEncoded = {
  readonly next: string | null;
  readonly previous: string | null;
  readonly start: number;
  readonly suppressions: readonly (SuppressionEncoded)[];
  readonly total: number;
  readonly totalCapped?: boolean | undefined;
};

/**
 * Suppressions Added schema.
 * @public
 */
export type SuppressionsAddedEncoded = {
  readonly added: number;
  readonly alreadySuppressed: number;
};

/**
 * Sync Content Block Result schema.
 * @public
 */
export type SyncContentBlockResultEncoded = {
  readonly block: ContentBlockEncoded;
  readonly updatedCampaigns: readonly ({
    readonly id: string;
    readonly revision: number;
  })[];
  readonly updatedTemplates: readonly ({
    readonly id: string;
    readonly revision: number;
  })[];
};

/**
 * Synced Block Usage schema.
 * @public
 */
export type SyncedBlockUsageEncoded = {
  readonly blockId: string;
  readonly blockName: string;
  readonly campaignsCount: number;
  readonly drafts: readonly ({
    readonly id: string;
    readonly kind: "campaign";
    readonly subject: string;
    readonly updatedAt: string;
  } | {
    readonly hasPublishedVersion: boolean;
    readonly id: string;
    readonly kind: "template";
    readonly name: string;
    readonly updatedAt: string;
  })[];
  readonly templatesCount: number;
  readonly totalDrafts: number;
  readonly version: number;
};

/**
 * Tag Added Trigger schema.
 * @public
 */
export type TagAddedTrigger = {
  readonly kind: "tag_added";
  readonly reEntry: AutomationReEntryPolicy;
  readonly tagId: string | null;
};

/**
 * Returned with `409` when a conflicting Tag already exists.
 * @public
 */
export type TagAlreadyExistsEncoded = {
  readonly _tag: "TagAlreadyExists";
};

/**
 * Organization-scoped Tag label and attached Contact count.
 * @public
 */
export type TagEncoded = {
  readonly contactCount: number;
  readonly createdAt: string;
  readonly id: string;
  readonly name: string;
};

/**
 * Tag In Use schema.
 * @public
 */
export type TagInUseEncoded = {
  readonly _tag: "TagInUse";
  readonly incomingWebhooks: readonly (ListInUseIncomingWebhook)[];
  readonly sunsetPolicy?: boolean | undefined;
};

/**
 * Tag Limit Reached schema.
 * @public
 */
export type TagLimitReachedEncoded = {
  readonly _tag: "TagLimitReached";
};

/**
 * Returned with `404` when the requested Tag does not exist in this scope.
 * @public
 */
export type TagNotFoundEncoded = {
  readonly _tag: "TagNotFound";
};

/**
 * Tag Removed Trigger schema.
 * @public
 */
export type TagRemovedTrigger = {
  readonly kind: "tag_removed";
  readonly reEntry: AutomationReEntryPolicy;
  readonly tagId: string | null;
};

/**
 * Tag Segment Predicate schema.
 * @public
 */
export type TagSegmentPredicate = {
  readonly kind: "tag";
  readonly operator: "has" | "not_has";
  readonly tagId: string | null;
};

/**
 * Reusable email Template (`visual`, `mjml`, `markdown`, or `html`) with editor source and rendered HTML/plain-text bodies.
 * @public
 */
export type TemplateEncoded = {
  readonly createdAt: string;
  readonly defaultLocale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
  readonly document: Readonly<Record<string, never>> | null;
  readonly format: "visual" | "html" | "mjml" | "markdown";
  readonly hasUnpublishedChanges: boolean;
  readonly html: string;
  readonly id: string;
  readonly localeVariants: readonly (TemplateLocaleVariantEncoded)[];
  readonly locales: readonly ("en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af")[];
  readonly markdown: string | null;
  readonly mjml: string | null;
  readonly name: string;
  readonly publishedVersionId: string | null;
  readonly publishedVersionNumber: number | null;
  readonly requiredVariables: readonly ({
    readonly description: string | null;
    readonly key: string;
    readonly required: boolean;
    readonly type: "string" | "number" | "boolean" | "array" | "object";
  })[];
  readonly revision: number;
  readonly subject: string | null;
  readonly text: string;
  readonly updatedAt: string;
};

/**
 * Template Import Report schema.
 * @public
 */
export type TemplateImportReportEncoded = {
  readonly convertedTagCount: number;
  readonly detectedPlatform: "mailchimp" | "klaviyo" | "generic";
  readonly externalImageCount: number;
  readonly format: "html" | "mjml";
  readonly html: string;
  readonly mjml: string | null;
  readonly name: string;
  readonly preheader: string | null;
  readonly strippedElementCount: number;
  readonly subject: string | null;
  readonly warnings: readonly (TemplateImportWarningEncoded)[];
};

/**
 * Template Import Result schema.
 * @public
 */
export type TemplateImportResultEncoded = {
  readonly report: TemplateImportReportEncoded;
  readonly template: TemplateEncoded | null;
};

/**
 * Template Import Warning schema.
 * @public
 */
export type TemplateImportWarningEncoded = {
  readonly code: "sanitized_content" | "compliance_footer" | "external_images" | "unsupported_tag" | "preheader_extracted" | "mjml_fallback_html";
  readonly message: string;
  readonly severity: "info" | "warning";
  readonly tag: string | null;
};

/**
 * Template Locale Variant schema.
 * @public
 */
export type TemplateLocaleVariantEncoded = {
  readonly html: string;
  readonly locale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
  readonly markdown: string | null;
  readonly mjml: string | null;
  readonly preheader: string | null;
  readonly subject: string | null;
  readonly text: string;
};

/**
 * Returned with `404` when the requested Template does not exist in this scope.
 * @public
 */
export type TemplateNotFoundEncoded = {
  readonly _tag: "TemplateNotFound";
};

/**
 * Cursor-paginated page of Template records with next/previous pagination cursors.
 * @public
 */
export type TemplatePageEncoded = {
  readonly next: string | null;
  readonly previous: string | null;
  readonly start: number;
  readonly templates: readonly (TemplateSummaryEncoded)[];
  readonly total: number;
  readonly totalCapped?: boolean | undefined;
};

/**
 * Template Revision Conflict schema.
 * @public
 */
export type TemplateRevisionConflictEncoded = {
  readonly _tag: "TemplateRevisionConflict";
  readonly currentRevision: number;
  readonly expectedRevision: number;
};

/**
 * Template Summary schema.
 * @public
 */
export type TemplateSummaryEncoded = {
  readonly createdAt: string;
  readonly defaultLocale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
  readonly format: "visual" | "html" | "mjml" | "markdown";
  readonly hasUnpublishedChanges: boolean;
  readonly id: string;
  readonly locales: readonly ("en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af")[];
  readonly name: string;
  readonly publishedVersionId: string | null;
  readonly publishedVersionNumber: number | null;
  readonly revision: number;
  readonly subject: string | null;
  readonly updatedAt: string;
};

/**
 * Template Variables Invalid schema.
 * @public
 */
export type TemplateVariablesInvalidEncoded = {
  readonly _tag: "TemplateVariablesInvalid";
  readonly detail: string;
  readonly invalid: readonly ({
    readonly actualType: string;
    readonly expectedType: "string" | "number" | "boolean" | "array" | "object";
    readonly key: string;
  })[];
  readonly missing: readonly (string)[];
};

/**
 * Template Version schema.
 * @public
 */
export type TemplateVersionEncoded = {
  readonly createdAt: string;
  readonly defaultLocale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
  readonly document: Readonly<Record<string, never>> | null;
  readonly format: "visual" | "html" | "mjml" | "markdown";
  readonly html: string;
  readonly id: string;
  readonly localeVariants: readonly (TemplateLocaleVariantEncoded)[];
  readonly locales: readonly ("en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af")[];
  readonly markdown: string | null;
  readonly mjml: string | null;
  readonly note: string | null;
  readonly requiredVariables: readonly ({
    readonly description: string | null;
    readonly key: string;
    readonly required: boolean;
    readonly type: "string" | "number" | "boolean" | "array" | "object";
  })[];
  readonly subject: string | null;
  readonly templateId: string;
  readonly text: string;
  readonly versionNumber: number;
};

/**
 * Returned with `404` when the requested Template Version does not exist in this scope.
 * @public
 */
export type TemplateVersionNotFoundEncoded = {
  readonly _tag: "TemplateVersionNotFound";
};

/**
 * Cursor-paginated page of Template Version records with next/previous pagination cursors.
 * @public
 */
export type TemplateVersionPageEncoded = {
  readonly next: string | null;
  readonly previous: string | null;
  readonly start: number;
  readonly total: number;
  readonly totalCapped?: boolean | undefined;
  readonly versions: readonly (TemplateVersionSummaryEncoded)[];
};

/**
 * Template Version Summary schema.
 * @public
 */
export type TemplateVersionSummaryEncoded = {
  readonly createdAt: string;
  readonly defaultLocale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
  readonly format: "visual" | "html" | "mjml" | "markdown";
  readonly id: string;
  readonly locales: readonly ("en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af")[];
  readonly note: string | null;
  readonly requiredVariables: readonly ({
    readonly description: string | null;
    readonly key: string;
    readonly required: boolean;
    readonly type: "string" | "number" | "boolean" | "array" | "object";
  })[];
  readonly subject: string | null;
  readonly templateId: string;
  readonly versionNumber: number;
};

/**
 * Test Email Sent schema.
 * @public
 */
export type TestEmailSentEncoded = {
  readonly messageId: string;
};

/**
 * Top Campaign Performance schema.
 * @public
 */
export type TopCampaignPerformanceEncoded = {
  readonly humanClickRate: number;
  readonly id: string;
  readonly name: string;
  readonly openRate: number;
  readonly sentAt: string | null;
  readonly sentCount: number;
};

/**
 * Tracking Domain Required schema.
 * @public
 */
export type TrackingDomainRequiredEncoded = {
  readonly _tag: "TrackingDomainRequired";
};

/**
 * Organization-scoped live transactional delivery analytics payload with summary KPIs, daily volume/issue buckets, and top templates.
 * @public
 */
export type TransactionalAnalyticsEncoded = {
  readonly daily: readonly (TransactionalDailyBucketEncoded)[];
  readonly from: string;
  readonly summary: TransactionalAnalyticsSummaryEncoded;
  readonly timeZone: string;
  readonly to: string;
  readonly topTemplates: readonly (TransactionalTemplateBreakdownEncoded)[];
  readonly windowDays: number;
};

/**
 * Aggregate live transactional KPIs (`sent`, `delivered`, `deliveryRate`, `failed`, `hardBounced`, `averagePerDay`, `zeroIssueDays`) over the requested window.
 * @public
 */
export type TransactionalAnalyticsSummaryEncoded = {
  readonly averagePerDay: number;
  readonly delivered: number;
  readonly deliveryRate: number;
  readonly failed: number;
  readonly hardBounced: number;
  readonly sent: number;
  readonly zeroIssueDays: number;
};

/**
 * Transactional Batch Accepted schema.
 * @public
 */
export type TransactionalBatchAcceptedEncoded = {
  readonly messages: readonly (TransactionalMessageAcceptedEncoded)[];
};

/**
 * Transactional Body Redacted schema.
 * @public
 */
export type TransactionalBodyRedactedEncoded = {
  readonly _tag: "TransactionalBodyRedacted";
};

/**
 * One calendar day of live transactional send volume, accepted deliveries, failures, hard bounces, and 7-day rolling average.
 * @public
 */
export type TransactionalDailyBucketEncoded = {
  readonly date: string;
  readonly delivered: number;
  readonly failed: number;
  readonly hardBounced: number;
  readonly rollingAverage7d: number;
  readonly sent: number;
};

/**
 * Accepted Transactional Message receipt returned with `202 Accepted` once queued for delivery.
 * @public
 */
export type TransactionalMessageAcceptedEncoded = {
  readonly id: string;
  readonly sandbox: boolean;
  readonly scheduledFor: string | null;
  readonly status: "scheduled" | "queued" | "sending" | "sent" | "failed" | "cancelled" | "sandbox";
};

/**
 * Transactional Message record with delivery status, provider message ID, timestamps, and bounce/failure details.
 * @public
 */
export type TransactionalMessageEncoded = {
  readonly attachments: readonly ({
    readonly contentId: string | null;
    readonly contentType: string;
    readonly disposition: "attachment" | "inline";
    readonly filename: string;
    readonly sizeBytes: number;
  })[];
  readonly bcc: readonly (string)[];
  readonly bodyRedactedAt: string | null;
  readonly bodyRetentionDays: number;
  readonly cancelledAt: string | null;
  readonly cc: readonly (string)[];
  readonly complainedAt: string | null;
  readonly createdAt: string;
  readonly failedAt: string | null;
  readonly failureDetail: string | null;
  readonly failureReason: "blocked" | "host-not-found" | "unreachable" | "tls" | "auth" | "rejected" | "unavailable" | "failed" | null;
  readonly from: {
    readonly email: string;
    readonly name: string | null;
  };
  readonly hardBouncedAt: string | null;
  readonly headers: Readonly<Record<string, string>>;
  readonly id: string;
  readonly providerConnectionId: string | null;
  readonly providerMessageId: string | null;
  readonly replayedFromMessageId: string | null;
  readonly replyTo: string | null;
  readonly sandbox: boolean;
  readonly scheduledFor: string | null;
  readonly sentAt: string | null;
  readonly softBouncedAt: string | null;
  readonly status: "scheduled" | "queued" | "sending" | "sent" | "failed" | "cancelled" | "sandbox";
  readonly subject: string;
  readonly templateId: string | null;
  readonly to: string;
  readonly updatedAt: string;
};

/**
 * Transactional Message Not Failed schema.
 * @public
 */
export type TransactionalMessageNotFailedEncoded = {
  readonly _tag: "TransactionalMessageNotFailed";
};

/**
 * Returned with `404` when the requested Transactional Message does not exist in this scope.
 * @public
 */
export type TransactionalMessageNotFoundEncoded = {
  readonly _tag: "TransactionalMessageNotFound";
};

/**
 * Transactional Message Not Scheduled schema.
 * @public
 */
export type TransactionalMessageNotScheduledEncoded = {
  readonly _tag: "TransactionalMessageNotScheduled";
};

/**
 * Cursor-paginated page of Transactional Message records with next/previous pagination cursors.
 * @public
 */
export type TransactionalMessagePageEncoded = {
  readonly messages: readonly (TransactionalMessageEncoded)[];
  readonly next: string | null;
  readonly previous: string | null;
  readonly start: number;
  readonly total: number;
  readonly totalCapped?: boolean | undefined;
};

/**
 * Transactional Schedule Too Far schema.
 * @public
 */
export type TransactionalScheduleTooFarEncoded = {
  readonly _tag: "TransactionalScheduleTooFar";
  readonly maxDays: number | "Infinity" | "-Infinity" | "NaN";
};

/**
 * Live transactional volume and delivery outcomes grouped by Template (`templateId: null` for inline sends).
 * @public
 */
export type TransactionalTemplateBreakdownEncoded = {
  readonly delivered: number;
  readonly failed: number;
  readonly hardBounced: number;
  readonly sent: number;
  readonly templateId: string | null;
  readonly templateName: string | null;
};

/**
 * Until Wait Schedule schema.
 * @public
 */
export type UntilWaitSchedule = {
  readonly kind: "until";
  readonly until: string;
};

/**
 * Update Sunset Policy Input schema.
 * @public
 */
export type UpdateSunsetPolicyInput = {
  readonly action: SunsetAction;
  readonly confirmBlastRadius?: boolean | undefined;
  readonly enabled: boolean;
  readonly engagementBasis: EngagementBasis;
  readonly excludedListIds: readonly (string)[];
  readonly inactivityDays: number;
  readonly minEmailsDelivered: number;
  readonly tagId: string | null;
  readonly warningDaysBefore: number | null;
};

/**
 * Wait Duration Unit schema.
 * @public
 */
export type WaitDurationUnit = "minutes" | "hours" | "days";

/**
 * Wait For Clicked Step Condition schema.
 * @public
 */
export type WaitForClickedStepCondition = {
  readonly kind: "clicked_step";
  readonly stepId: StepId;
  readonly url: string | null;
};

/**
 * Wait For Clicked Step Condition_1 schema.
 * @public
 */
export type WaitForClickedStepCondition_1 = {
  readonly kind: "clicked_step";
  readonly stepId: StepId;
  readonly url: string | null;
};

/**
 * Wait For Event Condition schema.
 * @public
 */
export type WaitForEventCondition = WaitForEventRecordedCondition | WaitForClickedStepCondition_1 | WaitForOpenedStepCondition_1;

/**
 * Wait For Event Condition Draft schema.
 * @public
 */
export type WaitForEventConditionDraft = WaitForEventRecordedConditionDraft | WaitForClickedStepCondition | WaitForOpenedStepCondition;

/**
 * Wait For Event Recorded Condition schema.
 * @public
 */
export type WaitForEventRecordedCondition = {
  readonly eventName: string;
  readonly kind: "event_recorded";
  readonly propertyFilter: EventPropertyFilter | null;
};

/**
 * Wait For Event Recorded Condition Draft schema.
 * @public
 */
export type WaitForEventRecordedConditionDraft = {
  readonly eventName: string;
  readonly kind: "event_recorded";
  readonly propertyFilter?: EventPropertyFilter | null | undefined;
};

/**
 * Wait For Opened Step Condition schema.
 * @public
 */
export type WaitForOpenedStepCondition = {
  readonly excludeMachineOpens: boolean;
  readonly kind: "opened_step";
  readonly stepId: StepId;
};

/**
 * Wait For Opened Step Condition_1 schema.
 * @public
 */
export type WaitForOpenedStepCondition_1 = {
  readonly excludeMachineOpens: boolean;
  readonly kind: "opened_step";
  readonly stepId: StepId;
};

/**
 * Wait Schedule schema.
 * @public
 */
export type WaitSchedule = DurationWaitSchedule | UntilWaitSchedule;

/** Union of all structured API error `_tag` codes returned by bearer-authenticated Mailquilt operations. @public */
export type MailquiltErrorTag =
  | "AbTestAudienceTooSmall"
  | "AbTestClickTrackingRequired"
  | "AddressBlocked"
  | "ArchiveSlugTaken"
  | "AutomationArchived"
  | "AutomationInvalidDefinition"
  | "AutomationNotActive"
  | "AutomationNotDraft"
  | "AutomationNotFound"
  | "AutomationNotPaused"
  | "AutomationNotPublishable"
  | "AutomationRunNotFound"
  | "AutomationVersionNotFound"
  | "BillingAccountReadOnly"
  | "CampaignAbLocaleConflict"
  | "CampaignAbVariantNotFound"
  | "CampaignAbWinnerAlreadySelected"
  | "CampaignAudienceRequired"
  | "CampaignNotAbTest"
  | "CampaignNotDraft"
  | "CampaignNotFound"
  | "CampaignNotSending"
  | "CampaignRevisionConflict"
  | "CampaignSenderRequired"
  | "ContactAlreadyExists"
  | "ContactFieldAlreadyExists"
  | "ContactFieldLimitReached"
  | "ContactFieldNotFound"
  | "ContactImportNotFound"
  | "ContactImportNotStartable"
  | "ContactNotFound"
  | "ContactTagLimitReached"
  | "ContentBlockLimitReached"
  | "ContentBlockNotFound"
  | "DnsLookupFailed"
  | "ImageNotFound"
  | "InsufficientRole"
  | "InsufficientScope"
  | "InvalidConsentExpiry"
  | "InvalidContactFieldValue"
  | "InvalidContactImportMapping"
  | "InvalidCsvFile"
  | "InvalidGrowthAnalyticsRange"
  | "InvalidImageFile"
  | "InvalidSegmentDefinition"
  | "InvalidTemplateContent"
  | "ListInUse"
  | "ListNotFound"
  | "LockedRegionModificationNotAllowed"
  | "NoSubscribedContacts"
  | "OrganizationNotFound"
  | "OrganizationSuspended"
  | "OrganizationTwoFactorRequired"
  | "OutboundWebhookDeliveryNotFound"
  | "OutboundWebhookDeliveryNotRetryable"
  | "OutboundWebhookLimitReached"
  | "OutboundWebhookNotFound"
  | "OutboundWebhookUrlBlocked"
  | "PlanVolumeLimitReached"
  | "PostalAddressRequired"
  | "ProofingCommentNotFound"
  | "ProofingNotAvailable"
  | "ProviderConnectionNotFound"
  | "PublicShareLinkNotFound"
  | "RateLimited"
  | "RecipientSuppressed"
  | "ScheduleInPast"
  | "SegmentInUse"
  | "SegmentNotFound"
  | "SendFailed"
  | "SendingDomainNotReady"
  | "SendingDomainRequired"
  | "SignInRequired"
  | "SignupFormCaptchaRequired"
  | "SignupFormCaptchaUnavailable"
  | "SignupFormInvalidAdditionalList"
  | "SignupFormInvalidField"
  | "SignupFormSlugRequired"
  | "SignupFormSlugTaken"
  | "StorageUnavailable"
  | "SubscriptionNotFound"
  | "SubscriptionNotPending"
  | "SubscriptionNotSubscribed"
  | "SunsetBlastRadiusConfirmationRequired"
  | "SunsetTagRequired"
  | "SuppressionNotFound"
  | "SuppressionNotRemovable"
  | "TagAlreadyExists"
  | "TagInUse"
  | "TagLimitReached"
  | "TagNotFound"
  | "TemplateNotFound"
  | "TemplateRevisionConflict"
  | "TemplateVariablesInvalid"
  | "TemplateVersionNotFound"
  | "TrackingDomainRequired"
  | "TransactionalBodyRedacted"
  | "TransactionalMessageNotFailed"
  | "TransactionalMessageNotFound"
  | "TransactionalMessageNotScheduled"
  | "TransactionalScheduleTooFar";

/** Typed map of all bearer-authenticated OpenAPI operations keyed by exact `operationId`. @public */
export interface MailquiltOperations {
  readonly "analytics.growth": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly days?: "7" | "30" | "90" | undefined;
      readonly from?: string | undefined;
      readonly listId?: string | undefined;
      readonly to?: string | undefined;
      readonly tz?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/analytics/growth";
    readonly response: GrowthAnalyticsEncoded;
  };
  readonly "analytics.transactional": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly days?: "7" | "30" | "90" | undefined;
      readonly from?: string | undefined;
      readonly to?: string | undefined;
      readonly tz?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/analytics/transactional";
    readonly response: TransactionalAnalyticsEncoded;
  };
  readonly "automations.archive": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly automationId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/automations/{automationId}/archive";
    readonly response: AutomationEncoded;
  };
  readonly "automations.create": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: AutomationDraft;
  };
    readonly path: "/api/organizations/{organizationId}/automations";
    readonly response: AutomationEncoded;
  };
  readonly "automations.get": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly automationId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/automations/{automationId}";
    readonly response: AutomationEncoded;
  };
  readonly "automations.getRunSteps": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly automationId: string;
    readonly organizationId?: string | undefined;
    readonly runId: string;
  };
    readonly path: "/api/organizations/{organizationId}/automations/{automationId}/runs/{runId}/steps";
    readonly response: readonly (AutomationRunStepEncoded)[];
  };
  readonly "automations.getStepCounts": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly automationId: string;
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly versionId?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/automations/{automationId}/step-counts";
    readonly response: readonly (AutomationStepCountEncoded)[];
  };
  readonly "automations.list": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/automations";
    readonly response: readonly (AutomationSummaryEncoded)[];
  };
  readonly "automations.listRuns": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly automationId: string;
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly after?: string | undefined;
      readonly before?: string | undefined;
      readonly email?: string | undefined;
      readonly status?: AutomationRunStatus | undefined;
      readonly stepId?: StepId | undefined;
      readonly versionId?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/automations/{automationId}/runs";
    readonly response: AutomationRunPageEncoded;
  };
  readonly "automations.pause": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly automationId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/automations/{automationId}/pause";
    readonly response: AutomationEncoded;
  };
  readonly "automations.publish": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly automationId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/automations/{automationId}/publish";
    readonly response: AutomationEncoded;
  };
  readonly "automations.remove": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly automationId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/automations/{automationId}";
    readonly response: void;
  };
  readonly "automations.resume": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly automationId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/automations/{automationId}/resume";
    readonly response: AutomationEncoded;
  };
  readonly "automations.simulate": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly automationId: string;
    readonly organizationId?: string | undefined;
    readonly body: AutomationSimulationRequest;
  };
    readonly path: "/api/organizations/{organizationId}/automations/{automationId}/simulate";
    readonly response: AutomationSimulationResultEncoded;
  };
  readonly "automations.testSend": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly automationId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly eventProperties?: Readonly<Record<string, string | number | boolean | null>> | undefined;
      readonly format?: AutomationSendFormat | undefined;
      readonly fromEmail?: string | undefined;
      readonly fromName?: string | null | null | undefined;
      readonly html?: string | undefined;
      readonly markdown?: string | null | undefined;
      readonly preheader?: string | null | undefined;
      readonly providerConnectionId?: string | null | undefined;
      readonly replyTo?: string | null | undefined;
      readonly stepId: StepId;
      readonly subject?: string | undefined;
      readonly text?: string | null | undefined;
      readonly to?: string | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/automations/{automationId}/test-send";
    readonly response: TestEmailSentEncoded;
  };
  readonly "automations.update": {
    readonly hasRequiredParams: true;
    readonly method: "PUT";
    readonly params: {
    readonly automationId: string;
    readonly organizationId?: string | undefined;
    readonly body: AutomationDraft;
  };
    readonly path: "/api/organizations/{organizationId}/automations/{automationId}";
    readonly response: AutomationEncoded;
  };
  readonly "campaigns.cancel": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/cancel";
    readonly response: CampaignEncoded;
  };
  readonly "campaigns.cancelSchedule": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/schedule";
    readonly response: CampaignEncoded;
  };
  readonly "campaigns.countRecipients": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly emailFrequency?: "all" | "weekly" | "monthly" | undefined;
      readonly excludedListIds?: readonly (string)[] | undefined;
      readonly excludedSegmentIds?: readonly (string)[] | undefined;
      readonly listIds?: readonly (string)[] | undefined;
      readonly segmentIds?: readonly (string)[] | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/recipient-count";
    readonly response: {
      readonly recipients: number;
      readonly snoozedExcluded?: number | undefined;
    };
  };
  readonly "campaigns.create": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly abTest?: {
        readonly axis: "subject_preheader" | "content";
        readonly evaluationWindowHours?: number | undefined;
        readonly samplePercent?: number | undefined;
        readonly variants: readonly ({
          readonly document?: Readonly<Record<string, never>> | null | undefined;
          readonly format?: "visual" | "html" | "markdown" | null | undefined;
          readonly html?: string | null | undefined;
          readonly id: "A" | "B" | "C";
          readonly markdown?: string | null | undefined;
          readonly preheader?: string | null | undefined;
          readonly subject: string;
        })[];
        readonly winningMetric?: "verified_human_ctr" | "manual" | undefined;
      } | null | undefined;
      readonly defaultLocale?: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af" | undefined;
      readonly document?: Readonly<Record<string, never>> | null | undefined;
      readonly excludedListIds?: readonly (string)[] | undefined;
      readonly excludedSegmentIds?: readonly (string)[] | undefined;
      readonly format?: "visual" | "html" | "markdown" | undefined;
      readonly from?: {
        readonly email: string;
        readonly name?: string | null | undefined;
      } | null | undefined;
      readonly html?: string | undefined;
      readonly listIds?: readonly (string)[] | undefined;
      readonly localeVariants?: readonly ({
        readonly html?: string | undefined;
        readonly locale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
        readonly markdown?: string | null | undefined;
        readonly preheader?: string | null | undefined;
        readonly subject: string;
      })[] | undefined;
      readonly markdown?: string | null | undefined;
      readonly preheader?: string | null | undefined;
      readonly providerConnectionId: string | null;
      readonly replyTo?: string | undefined;
      readonly sampleFirst?: boolean | undefined;
      readonly segmentIds?: readonly (string)[] | undefined;
      readonly subject: string;
      readonly trackClicks?: boolean | undefined;
      readonly trackOpens?: boolean | undefined;
      readonly utmConfig?: {
        readonly campaign?: string | null | undefined;
        readonly content?: string | null | undefined;
        readonly enabled: boolean;
        readonly medium?: string | null | undefined;
        readonly overwriteExisting?: boolean | undefined;
        readonly source?: string | null | undefined;
        readonly term?: string | null | undefined;
      } | null | undefined;
      readonly warmupRamp?: {
        readonly dailyLimits?: readonly (number)[] | undefined;
        readonly intervalHours?: number | undefined;
        readonly preset: "conservative" | "standard" | "aggressive" | "custom";
      } | null | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/campaigns";
    readonly response: CampaignEncoded;
  };
  readonly "campaigns.createLiveReportLink": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
    readonly body: CreatePublicShareLinkInput;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/report/link";
    readonly response: PublicShareLinkSummaryEncoded;
  };
  readonly "campaigns.createProofingComment": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
    readonly body: CreateTeamProofingCommentInput;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/proofing/comments";
    readonly response: ProofingCommentItemEncoded;
  };
  readonly "campaigns.createProofingLink": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
    readonly body: CreatePublicShareLinkInput;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/proofing/link";
    readonly response: PublicShareLinkSummaryEncoded;
  };
  readonly "campaigns.delete": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}";
    readonly response: void;
  };
  readonly "campaigns.deleteProofingComment": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly campaignId: string;
    readonly commentId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/proofing/comments/{commentId}";
    readonly response: void;
  };
  readonly "campaigns.duplicate": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/duplicate";
    readonly response: CampaignEncoded;
  };
  readonly "campaigns.get": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}";
    readonly response: CampaignEncoded;
  };
  readonly "campaigns.getProofing": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/proofing";
    readonly response: ProofingStatusEncoded;
  };
  readonly "campaigns.issues": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
    readonly query: {
      readonly after?: string | undefined;
      readonly before?: string | undefined;
      readonly type: "hard-bounce" | "soft-bounce" | "complaint" | "failed";
    };
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/issues";
    readonly response: CampaignDeliveryIssuePageEncoded;
  };
  readonly "campaigns.list": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly after?: string | undefined;
      readonly before?: string | undefined;
      readonly search?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns";
    readonly response: CampaignPageEncoded;
  };
  readonly "campaigns.overview": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/overview";
    readonly response: CampaignOverviewEncoded;
  };
  readonly "campaigns.pause": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/pause";
    readonly response: CampaignEncoded;
  };
  readonly "campaigns.pickAbWinner": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly variantId: "A" | "B" | "C";
    };
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/ab-winner";
    readonly response: CampaignEncoded;
  };
  readonly "campaigns.preflight": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly html?: string | undefined;
      readonly locale?: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af" | undefined;
      readonly markdown?: string | null | undefined;
      readonly preheader?: string | null | undefined;
      readonly subject?: string | undefined;
      readonly trackClicks?: boolean | undefined;
      readonly trackOpens?: boolean | undefined;
      readonly variantId?: "A" | "B" | "C" | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/preflight";
    readonly response: EmailPreflightReportEncoded;
  };
  readonly "campaigns.preview": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly contactId?: string | undefined;
      readonly email?: string | undefined;
      readonly fields?: Readonly<Record<string, string | number | boolean>> | undefined;
      readonly html?: string | undefined;
      readonly locale?: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af" | undefined;
      readonly markdown?: string | null | undefined;
      readonly preheader?: string | null | undefined;
      readonly subject?: string | undefined;
      readonly variantId?: "A" | "B" | "C" | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/preview";
    readonly response: CampaignPreviewEncoded;
  };
  readonly "campaigns.report": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/report";
    readonly response: CampaignReportEncoded;
  };
  readonly "campaigns.resolveProofingComment": {
    readonly hasRequiredParams: true;
    readonly method: "PATCH";
    readonly params: {
    readonly campaignId: string;
    readonly commentId: string;
    readonly organizationId?: string | undefined;
    readonly body: ResolveProofingCommentInput;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/proofing/comments/{commentId}";
    readonly response: ProofingCommentItemEncoded;
  };
  readonly "campaigns.resume": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/resume";
    readonly response: CampaignEncoded;
  };
  readonly "campaigns.revokeLiveReportLink": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/report/link";
    readonly response: void;
  };
  readonly "campaigns.revokeProofingLink": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/proofing/link";
    readonly response: void;
  };
  readonly "campaigns.schedule": {
    readonly hasRequiredParams: true;
    readonly method: "PUT";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly localDateTime: string;
      readonly timeZone: string;
    };
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/schedule";
    readonly response: CampaignEncoded;
  };
  readonly "campaigns.send": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/send";
    readonly response: CampaignEncoded;
  };
  readonly "campaigns.update": {
    readonly hasRequiredParams: true;
    readonly method: "PUT";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly abTest?: {
        readonly axis: "subject_preheader" | "content";
        readonly evaluationWindowHours?: number | undefined;
        readonly samplePercent?: number | undefined;
        readonly variants: readonly ({
          readonly document?: Readonly<Record<string, never>> | null | undefined;
          readonly format?: "visual" | "html" | "markdown" | null | undefined;
          readonly html?: string | null | undefined;
          readonly id: "A" | "B" | "C";
          readonly markdown?: string | null | undefined;
          readonly preheader?: string | null | undefined;
          readonly subject: string;
        })[];
        readonly winningMetric?: "verified_human_ctr" | "manual" | undefined;
      } | null | undefined;
      readonly defaultLocale?: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af" | undefined;
      readonly document?: Readonly<Record<string, never>> | null | undefined;
      readonly excludedListIds?: readonly (string)[] | undefined;
      readonly excludedSegmentIds?: readonly (string)[] | undefined;
      readonly expectedRevision?: number | undefined;
      readonly format?: "visual" | "html" | "markdown" | undefined;
      readonly from?: {
        readonly email: string;
        readonly name?: string | null | undefined;
      } | null | undefined;
      readonly html?: string | undefined;
      readonly listIds?: readonly (string)[] | undefined;
      readonly localeVariants?: readonly ({
        readonly html?: string | undefined;
        readonly locale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
        readonly markdown?: string | null | undefined;
        readonly preheader?: string | null | undefined;
        readonly subject: string;
      })[] | undefined;
      readonly markdown?: string | null | undefined;
      readonly preheader?: string | null | undefined;
      readonly providerConnectionId: string | null;
      readonly replyTo?: string | undefined;
      readonly sampleFirst?: boolean | undefined;
      readonly segmentIds?: readonly (string)[] | undefined;
      readonly subject: string;
      readonly trackClicks?: boolean | undefined;
      readonly trackOpens?: boolean | undefined;
      readonly utmConfig?: {
        readonly campaign?: string | null | undefined;
        readonly content?: string | null | undefined;
        readonly enabled: boolean;
        readonly medium?: string | null | undefined;
        readonly overwriteExisting?: boolean | undefined;
        readonly source?: string | null | undefined;
        readonly term?: string | null | undefined;
      } | null | undefined;
      readonly warmupRamp?: {
        readonly dailyLimits?: readonly (number)[] | undefined;
        readonly intervalHours?: number | undefined;
        readonly preset: "conservative" | "standard" | "aggressive" | "custom";
      } | null | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}";
    readonly response: CampaignEncoded;
  };
  readonly "campaigns.updateArchive": {
    readonly hasRequiredParams: true;
    readonly method: "PATCH";
    readonly params: {
    readonly campaignId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly archiveSlug?: string | null | undefined;
      readonly publishedToArchive: boolean;
    };
  };
    readonly path: "/api/organizations/{organizationId}/campaigns/{campaignId}/archive";
    readonly response: CampaignEncoded;
  };
  readonly "contactFields.create": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly key: string;
      readonly name: string;
      readonly type: "text" | "number" | "date" | "boolean";
    };
  };
    readonly path: "/api/organizations/{organizationId}/contact-fields";
    readonly response: ContactFieldEncoded;
  };
  readonly "contactFields.get": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly contactFieldId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contact-fields/{contactFieldId}";
    readonly response: ContactFieldEncoded;
  };
  readonly "contactFields.list": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contact-fields";
    readonly response: readonly (ContactFieldEncoded)[];
  };
  readonly "contactFields.remove": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly contactFieldId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contact-fields/{contactFieldId}";
    readonly response: void;
  };
  readonly "contactFields.update": {
    readonly hasRequiredParams: true;
    readonly method: "PUT";
    readonly params: {
    readonly contactFieldId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly name: string;
    };
  };
    readonly path: "/api/organizations/{organizationId}/contact-fields/{contactFieldId}";
    readonly response: ContactFieldEncoded;
  };
  readonly "contactImports.discard": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly importId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contact-imports/{importId}";
    readonly response: void;
  };
  readonly "contactImports.exportSkippedRows": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly importId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contact-imports/{importId}/skipped-rows/export";
    readonly response: string;
  };
  readonly "contactImports.get": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly importId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contact-imports/{importId}";
    readonly response: ContactImportEncoded;
  };
  readonly "contactImports.list": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly after?: string | undefined;
      readonly before?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contact-imports";
    readonly response: ContactImportPageEncoded;
  };
  readonly "contactImports.skippedRows": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly importId: string;
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly after?: string | undefined;
      readonly before?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contact-imports/{importId}/skipped-rows";
    readonly response: ContactImportSkippedRowPageEncoded;
  };
  readonly "contactImports.start": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly importId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly listIds?: readonly (string)[] | undefined;
      readonly mapping: {
        readonly attributesColumn?: number | null | undefined;
        readonly clickProfilingAllowedColumn?: number | null | undefined;
        readonly consentExpiresAtColumn?: number | null | undefined;
        readonly emailColumn: number;
        readonly fields: Readonly<Record<string, number>>;
        readonly legalBasisColumn?: number | null | undefined;
        readonly localeColumn?: number | null | undefined;
        readonly openPixelAllowedColumn?: number | null | undefined;
        readonly tagsColumn?: number | null | undefined;
      };
      readonly optOutUnsubscribed?: boolean | undefined;
      readonly skipAddressVerification?: boolean | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/contact-imports/{importId}/start";
    readonly response: ContactImportEncoded;
  };
  readonly "contactImports.upload": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly filename?: string | undefined;
      readonly sourcePlatform?: "csv" | "mailchimp" | "klaviyo" | "beehiiv" | "brevo" | "kit" | "substack" | "sendy" | "listmonk" | undefined;
    } | undefined;
    readonly body: BinaryBody;
    readonly contentType: "application/octet-stream" | "application/x-zip-compressed" | "application/zip" | "text/csv" | "text/plain";
  };
    readonly path: "/api/organizations/{organizationId}/contact-imports";
    readonly response: ContactImportEncoded;
  };
  readonly "contactImports.verificationEstimate": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly importId: string;
    readonly organizationId?: string | undefined;
    readonly query: {
      readonly emailColumn: string;
    };
  };
    readonly path: "/api/organizations/{organizationId}/contact-imports/{importId}/verification-estimate";
    readonly response: ContactImportVerificationEstimateEncoded;
  };
  readonly "contacts.addTag": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly contactId: string;
    readonly organizationId?: string | undefined;
    readonly tagId: string;
  };
    readonly path: "/api/organizations/{organizationId}/contacts/{contactId}/tags/{tagId}";
    readonly response: ContactEncoded;
  };
  readonly "contacts.attachTags": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly contactIds: readonly [string, ...(string)[]];
      readonly tagIds: readonly [string, ...(string)[]];
    };
  };
    readonly path: "/api/organizations/{organizationId}/contacts/tags/attach";
    readonly response: ContactsTaggedEncoded;
  };
  readonly "contacts.consentEvents": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly contactId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contacts/{contactId}/consent-events";
    readonly response: readonly (ConsentEventEncoded)[];
  };
  readonly "contacts.create": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly clickProfilingAllowed?: boolean | null | undefined;
      readonly consentExpiresAt?: string | null | undefined;
      readonly consentManagerId?: string | undefined;
      readonly email: string;
      readonly externalRef?: string | undefined;
      readonly fields?: Readonly<Record<string, string | number | boolean | null>> | undefined;
      readonly legalBasis?: "express" | "implied_purchase" | "implied_inquiry" | "legitimate_interest" | undefined;
      readonly listIds?: readonly (string)[] | undefined;
      readonly locale?: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af" | null | undefined;
      readonly openPixelAllowed?: boolean | null | undefined;
      readonly testContact?: boolean | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/contacts";
    readonly response: ContactEncoded;
  };
  readonly "contacts.detachTags": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly contactIds: readonly [string, ...(string)[]];
      readonly tagIds: readonly [string, ...(string)[]];
    };
  };
    readonly path: "/api/organizations/{organizationId}/contacts/tags/detach";
    readonly response: ContactsUntaggedEncoded;
  };
  readonly "contacts.exportContact": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly contactId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contacts/{contactId}/export";
    readonly response: ContactGdprExportEncoded;
  };
  readonly "contacts.get": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly contactId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contacts/{contactId}";
    readonly response: ContactEncoded;
  };
  readonly "contacts.identify": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: SegmentIdentifyPayload;
  };
    readonly path: "/api/organizations/{organizationId}/identify";
    readonly response: ContactEncoded;
  };
  readonly "contacts.list": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly after?: string | undefined;
      readonly before?: string | undefined;
      readonly fieldKey?: string | undefined;
      readonly fieldOp?: "eq" | "contains" | "gt" | "gte" | "lt" | "lte" | "exists" | undefined;
      readonly fieldValue?: string | undefined;
      readonly listId?: string | undefined;
      readonly search?: string | undefined;
      readonly status?: "subscribed" | "pending" | "unsubscribed" | undefined;
      readonly tagId?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contacts";
    readonly response: ContactPageEncoded;
  };
  readonly "contacts.remove": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly contactId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contacts/{contactId}";
    readonly response: void;
  };
  readonly "contacts.removeTag": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly contactId: string;
    readonly organizationId?: string | undefined;
    readonly tagId: string;
  };
    readonly path: "/api/organizations/{organizationId}/contacts/{contactId}/tags/{tagId}";
    readonly response: ContactEncoded;
  };
  readonly "contacts.sendReconfirmation": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly contactId: string;
    readonly listId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contacts/{contactId}/lists/{listId}/reconfirm";
    readonly response: void;
  };
  readonly "contacts.timeline": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly contactId: string;
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly cursor?: string | undefined;
      readonly kind?: "all" | "sends" | "engagement" | "consent" | "events" | undefined;
      readonly limit?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contacts/{contactId}/timeline";
    readonly response: ContactTimelinePageEncoded;
  };
  readonly "contacts.unsubscribe": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly contactId: string;
    readonly listId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contacts/{contactId}/subscriptions/{listId}/unsubscribe";
    readonly response: ContactEncoded;
  };
  readonly "contacts.update": {
    readonly hasRequiredParams: true;
    readonly method: "PUT";
    readonly params: {
    readonly contactId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly clickProfilingAllowed?: boolean | null | undefined;
      readonly email?: string | undefined;
      readonly emailFrequency?: "all" | "weekly" | "monthly" | undefined;
      readonly fields?: Readonly<Record<string, string | number | boolean | null>> | undefined;
      readonly locale?: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af" | null | undefined;
      readonly openPixelAllowed?: boolean | null | undefined;
      readonly snoozedUntil?: string | null | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/contacts/{contactId}";
    readonly response: ContactEncoded;
  };
  readonly "contacts.updateSubscriptionConsent": {
    readonly hasRequiredParams: true;
    readonly method: "PUT";
    readonly params: {
    readonly contactId: string;
    readonly listId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly consentExpiresAt?: string | null | undefined;
      readonly legalBasis: "express" | "implied_purchase" | "implied_inquiry" | "legitimate_interest";
    };
  };
    readonly path: "/api/organizations/{organizationId}/contacts/{contactId}/subscriptions/{listId}/consent";
    readonly response: ContactEncoded;
  };
  readonly "contentBlocks.create": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly category: "header" | "footer" | "cta" | "callout" | "signature" | "custom";
      readonly content: string;
      readonly format: "html" | "markdown" | "visual";
      readonly kind?: "snippet" | "visual_row" | undefined;
      readonly name: string;
      readonly row?: Readonly<Record<string, never>> | null | undefined;
      readonly rowDocumentVersion?: number | null | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/blocks";
    readonly response: ContentBlockEncoded;
  };
  readonly "contentBlocks.get": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly blockId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/blocks/{blockId}";
    readonly response: ContentBlockEncoded;
  };
  readonly "contentBlocks.list": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly category?: "header" | "footer" | "cta" | "callout" | "signature" | "custom" | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/blocks";
    readonly response: readonly (ContentBlockEncoded)[];
  };
  readonly "contentBlocks.remove": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly blockId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/blocks/{blockId}";
    readonly response: void;
  };
  readonly "contentBlocks.sync": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly blockId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly name?: string | undefined;
      readonly row: Readonly<Record<string, never>>;
      readonly rowDocumentVersion: number;
    };
  };
    readonly path: "/api/organizations/{organizationId}/blocks/{blockId}/sync";
    readonly response: SyncContentBlockResultEncoded;
  };
  readonly "contentBlocks.update": {
    readonly hasRequiredParams: true;
    readonly method: "PUT";
    readonly params: {
    readonly blockId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly category: "header" | "footer" | "cta" | "callout" | "signature" | "custom";
      readonly content: string;
      readonly format: "html" | "markdown" | "visual";
      readonly kind?: "snippet" | "visual_row" | undefined;
      readonly name: string;
      readonly row?: Readonly<Record<string, never>> | null | undefined;
      readonly rowDocumentVersion?: number | null | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/blocks/{blockId}";
    readonly response: ContentBlockEncoded;
  };
  readonly "contentBlocks.usage": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly blockId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/blocks/{blockId}/usage";
    readonly response: SyncedBlockUsageEncoded;
  };
  readonly "events.create": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: RecordEventPayload;
  };
    readonly path: "/api/organizations/{organizationId}/events";
    readonly response: ContactEventEncoded;
  };
  readonly "events.listForContact": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly contactId: string;
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly after?: string | undefined;
      readonly before?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/contacts/{contactId}/events";
    readonly response: ContactEventPageEncoded;
  };
  readonly "events.listNames": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/events/names";
    readonly response: readonly (EventNameSummaryEncoded)[];
  };
  readonly "events.track": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: SegmentTrackPayload;
  };
    readonly path: "/api/organizations/{organizationId}/track";
    readonly response: ContactEventEncoded;
  };
  readonly "images.list": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly after?: string | undefined;
      readonly before?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/images";
    readonly response: ImagePageEncoded;
  };
  readonly "images.remove": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly imageId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/images/{imageId}";
    readonly response: void;
  };
  readonly "images.upload": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly filename?: string | undefined;
    } | undefined;
    readonly body: BinaryBody;
    readonly contentType: "application/octet-stream" | "image/gif" | "image/jpeg" | "image/png" | "image/webp";
  };
    readonly path: "/api/organizations/{organizationId}/images";
    readonly response: ImageEncoded;
  };
  readonly "lists.addContacts": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly listId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly consentExpiresAt?: string | null | undefined;
      readonly contactIds: readonly [string, ...(string)[]];
      readonly legalBasis?: "express" | "implied_purchase" | "implied_inquiry" | "legitimate_interest" | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/lists/{listId}/subscriptions";
    readonly response: AddedToListEncoded;
  };
  readonly "lists.create": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly confirmationEmail?: {
        readonly body?: string | undefined;
        readonly buttonLabel?: string | undefined;
        readonly providerConnectionId?: string | null | undefined;
        readonly subject?: string | undefined;
      } | undefined;
      readonly doubleOptIn?: boolean | undefined;
      readonly name: string;
      readonly publicTopicDescription?: string | null | undefined;
      readonly publicTopicEnabled?: boolean | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/lists";
    readonly response: ListEncoded;
  };
  readonly "lists.get": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly listId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/lists/{listId}";
    readonly response: ListEncoded;
  };
  readonly "lists.getSignupForm": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly listId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/lists/{listId}/signup-form";
    readonly response: SignupFormEncoded;
  };
  readonly "lists.list": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/lists";
    readonly response: readonly (ListEncoded)[];
  };
  readonly "lists.remove": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly listId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/lists/{listId}";
    readonly response: void;
  };
  readonly "lists.resendConfirmation": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly contactId: string;
    readonly listId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/lists/{listId}/subscriptions/{contactId}/resend-confirmation";
    readonly response: void;
  };
  readonly "lists.update": {
    readonly hasRequiredParams: true;
    readonly method: "PUT";
    readonly params: {
    readonly listId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly confirmationEmail?: {
        readonly body?: string | undefined;
        readonly buttonLabel?: string | undefined;
        readonly providerConnectionId?: string | null | undefined;
        readonly subject?: string | undefined;
      } | undefined;
      readonly doubleOptIn: boolean;
      readonly name: string;
      readonly publicTopicDescription?: string | null | undefined;
      readonly publicTopicEnabled?: boolean | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/lists/{listId}";
    readonly response: ListEncoded;
  };
  readonly "lists.updateSignupForm": {
    readonly hasRequiredParams: true;
    readonly method: "PUT";
    readonly params: {
    readonly listId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly additionalListIds?: readonly (string)[] | undefined;
      readonly buttonLabel?: string | undefined;
      readonly captureUtm?: boolean | undefined;
      readonly consentText?: string | null | undefined;
      readonly description?: string | null | undefined;
      readonly enabled: boolean;
      readonly fields?: readonly ({
        readonly fieldKey: string;
        readonly label: string | null;
        readonly required: boolean;
      })[] | undefined;
      readonly heading?: string | null | undefined;
      readonly redirectUrl?: string | null | undefined;
      readonly showTrackingOptIn?: boolean | undefined;
      readonly slug: string | null;
      readonly spamProtection?: "none" | "altcha" | "turnstile" | "hcaptcha" | "honeypot" | undefined;
      readonly successMessage?: string | null | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/lists/{listId}/signup-form";
    readonly response: SignupFormEncoded;
  };
  readonly "outboundWebhooks.create": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly description?: string | null | undefined;
      readonly enabled?: boolean | undefined;
      readonly events: readonly ["contact.created" | "contact.unsubscribed" | "contact.opted_out" | "contact.snoozed" | "contact.sunsetted" | "campaign.completed" | "campaign.paused" | "transactional.sent" | "transactional.failed" | "transactional.bounced" | "transactional.complained" | "email.bounced" | "email.complained" | "email.opened" | "email.clicked" | "link_trigger.triggered", ...("contact.created" | "contact.unsubscribed" | "contact.opted_out" | "contact.snoozed" | "contact.sunsetted" | "campaign.completed" | "campaign.paused" | "transactional.sent" | "transactional.failed" | "transactional.bounced" | "transactional.complained" | "email.bounced" | "email.complained" | "email.opened" | "email.clicked" | "link_trigger.triggered")[]];
      readonly url: string;
    };
  };
    readonly path: "/api/organizations/{organizationId}/outbound-webhooks";
    readonly response: CreatedOutboundWebhookEncoded;
  };
  readonly "outboundWebhooks.get": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly outboundWebhookId: string;
  };
    readonly path: "/api/organizations/{organizationId}/outbound-webhooks/{outboundWebhookId}";
    readonly response: OutboundWebhookEncoded;
  };
  readonly "outboundWebhooks.list": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/outbound-webhooks";
    readonly response: readonly (OutboundWebhookEncoded)[];
  };
  readonly "outboundWebhooks.listDeliveries": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly after?: string | undefined;
      readonly before?: string | undefined;
      readonly outboundWebhookId?: string | undefined;
      readonly status?: "pending" | "delivered" | "retrying" | "failed" | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/outbound-webhooks/deliveries";
    readonly response: OutboundWebhookDeliveryPageEncoded;
  };
  readonly "outboundWebhooks.remove": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly outboundWebhookId: string;
  };
    readonly path: "/api/organizations/{organizationId}/outbound-webhooks/{outboundWebhookId}";
    readonly response: void;
  };
  readonly "outboundWebhooks.retryDelivery": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly outboundDeliveryId: string;
  };
    readonly path: "/api/organizations/{organizationId}/outbound-webhooks/deliveries/{outboundDeliveryId}/retry";
    readonly response: OutboundWebhookDeliveryEncoded;
  };
  readonly "outboundWebhooks.rotateSecret": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly outboundWebhookId: string;
  };
    readonly path: "/api/organizations/{organizationId}/outbound-webhooks/{outboundWebhookId}/rotate-secret";
    readonly response: CreatedOutboundWebhookEncoded;
  };
  readonly "outboundWebhooks.test": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly outboundWebhookId: string;
  };
    readonly path: "/api/organizations/{organizationId}/outbound-webhooks/{outboundWebhookId}/test";
    readonly response: OutboundWebhookDeliveryEncoded;
  };
  readonly "outboundWebhooks.update": {
    readonly hasRequiredParams: true;
    readonly method: "PUT";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly outboundWebhookId: string;
    readonly body: {
      readonly description?: string | null | undefined;
      readonly enabled?: boolean | undefined;
      readonly events?: readonly ["contact.created" | "contact.unsubscribed" | "contact.opted_out" | "contact.snoozed" | "contact.sunsetted" | "campaign.completed" | "campaign.paused" | "transactional.sent" | "transactional.failed" | "transactional.bounced" | "transactional.complained" | "email.bounced" | "email.complained" | "email.opened" | "email.clicked" | "link_trigger.triggered", ...("contact.created" | "contact.unsubscribed" | "contact.opted_out" | "contact.snoozed" | "contact.sunsetted" | "campaign.completed" | "campaign.paused" | "transactional.sent" | "transactional.failed" | "transactional.bounced" | "transactional.complained" | "email.bounced" | "email.complained" | "email.opened" | "email.clicked" | "link_trigger.triggered")[]] | undefined;
      readonly url?: string | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/outbound-webhooks/{outboundWebhookId}";
    readonly response: OutboundWebhookEncoded;
  };
  readonly "segments.contacts": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly segmentId: string;
    readonly query?: {
      readonly after?: string | undefined;
      readonly before?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/segments/{segmentId}/contacts";
    readonly response: SegmentContactPageEncoded;
  };
  readonly "segments.create": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: SegmentDraft;
  };
    readonly path: "/api/organizations/{organizationId}/segments";
    readonly response: SegmentEncoded;
  };
  readonly "segments.get": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly segmentId: string;
  };
    readonly path: "/api/organizations/{organizationId}/segments/{segmentId}";
    readonly response: SegmentEncoded;
  };
  readonly "segments.list": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/segments";
    readonly response: readonly (SegmentEncoded)[];
  };
  readonly "segments.preview": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly after?: string | undefined;
      readonly before?: string | undefined;
    } | undefined;
    readonly body: SegmentPreviewRequest;
  };
    readonly path: "/api/organizations/{organizationId}/segments/preview";
    readonly response: SegmentContactPageEncoded;
  };
  readonly "segments.remove": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly segmentId: string;
  };
    readonly path: "/api/organizations/{organizationId}/segments/{segmentId}";
    readonly response: void;
  };
  readonly "segments.update": {
    readonly hasRequiredParams: true;
    readonly method: "PUT";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly segmentId: string;
    readonly body: SegmentDraft;
  };
    readonly path: "/api/organizations/{organizationId}/segments/{segmentId}";
    readonly response: SegmentEncoded;
  };
  readonly "sunsetPolicies.createWinBackAutomation": {
    readonly hasRequiredParams: false;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/sunset-policy/win-back-automation";
    readonly response: CreatedSunsetWinBackAutomationEncoded;
  };
  readonly "sunsetPolicies.get": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/sunset-policy";
    readonly response: SunsetPolicyStateEncoded;
  };
  readonly "sunsetPolicies.preview": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: SunsetPolicyConfigInput;
  };
    readonly path: "/api/organizations/{organizationId}/sunset-policy/preview";
    readonly response: SunsetDryRunPreviewEncoded;
  };
  readonly "sunsetPolicies.update": {
    readonly hasRequiredParams: true;
    readonly method: "PUT";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: UpdateSunsetPolicyInput;
  };
    readonly path: "/api/organizations/{organizationId}/sunset-policy";
    readonly response: SunsetPolicyEncoded;
  };
  readonly "suppressions.add": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly emails: readonly [string, ...(string)[]];
    };
  };
    readonly path: "/api/organizations/{organizationId}/suppressions";
    readonly response: SuppressionsAddedEncoded;
  };
  readonly "suppressions.export": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly reason?: "hard-bounce" | "soft-bounce" | "complaint" | "unsubscribed" | "manual" | undefined;
      readonly search?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/suppressions/export";
    readonly response: string;
  };
  readonly "suppressions.list": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly after?: string | undefined;
      readonly before?: string | undefined;
      readonly reason?: "hard-bounce" | "soft-bounce" | "complaint" | "unsubscribed" | "manual" | undefined;
      readonly search?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/suppressions";
    readonly response: SuppressionPageEncoded;
  };
  readonly "suppressions.remove": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly suppressionId: string;
  };
    readonly path: "/api/organizations/{organizationId}/suppressions/{suppressionId}";
    readonly response: void;
  };
  readonly "tags.create": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly name: string;
    };
  };
    readonly path: "/api/organizations/{organizationId}/tags";
    readonly response: TagEncoded;
  };
  readonly "tags.get": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly tagId: string;
  };
    readonly path: "/api/organizations/{organizationId}/tags/{tagId}";
    readonly response: TagEncoded;
  };
  readonly "tags.list": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/tags";
    readonly response: readonly (TagEncoded)[];
  };
  readonly "tags.remove": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly tagId: string;
  };
    readonly path: "/api/organizations/{organizationId}/tags/{tagId}";
    readonly response: void;
  };
  readonly "tags.update": {
    readonly hasRequiredParams: true;
    readonly method: "PUT";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly tagId: string;
    readonly body: {
      readonly name: string;
    };
  };
    readonly path: "/api/organizations/{organizationId}/tags/{tagId}";
    readonly response: TagEncoded;
  };
  readonly "templates.create": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly defaultLocale?: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af" | undefined;
      readonly document?: Readonly<Record<string, never>> | null | undefined;
      readonly format: "visual" | "html" | "mjml" | "markdown";
      readonly fromStarter?: boolean | undefined;
      readonly html?: string | undefined;
      readonly localeVariants?: readonly ({
        readonly html?: string | undefined;
        readonly locale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
        readonly markdown?: string | null | undefined;
        readonly mjml?: string | null | undefined;
        readonly preheader?: string | null | undefined;
        readonly subject?: string | null | undefined;
        readonly text?: string | null | undefined;
      })[] | undefined;
      readonly markdown?: string | null | undefined;
      readonly mjml?: string | null | undefined;
      readonly name: string;
      readonly requiredVariables?: readonly ({
        readonly description?: string | null | undefined;
        readonly key: string;
        readonly required?: boolean | undefined;
        readonly type?: "string" | "number" | "boolean" | "array" | "object" | undefined;
      })[] | undefined;
      readonly subject?: string | null | undefined;
      readonly text?: string | null | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/templates";
    readonly response: TemplateEncoded;
  };
  readonly "templates.createCampaign": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly templateId: string;
    readonly body: {
      readonly excludedListIds?: readonly (string)[] | undefined;
      readonly excludedSegmentIds?: readonly (string)[] | undefined;
      readonly from: {
        readonly email: string;
        readonly name?: string | null | undefined;
      };
      readonly listIds?: readonly (string)[] | undefined;
      readonly preheader?: string | null | undefined;
      readonly providerConnectionId: string | null;
      readonly replyTo?: string | undefined;
      readonly sampleFirst?: boolean | undefined;
      readonly segmentIds?: readonly (string)[] | undefined;
      readonly subject?: string | undefined;
      readonly trackClicks?: boolean | undefined;
      readonly trackOpens?: boolean | undefined;
      readonly utmConfig?: {
        readonly campaign?: string | null | undefined;
        readonly content?: string | null | undefined;
        readonly enabled: boolean;
        readonly medium?: string | null | undefined;
        readonly overwriteExisting?: boolean | undefined;
        readonly source?: string | null | undefined;
        readonly term?: string | null | undefined;
      } | null | undefined;
      readonly warmupRamp?: {
        readonly dailyLimits?: readonly (number)[] | undefined;
        readonly intervalHours?: number | undefined;
        readonly preset: "conservative" | "standard" | "aggressive" | "custom";
      } | null | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/templates/{templateId}/campaigns";
    readonly response: CampaignEncoded;
  };
  readonly "templates.createProofingComment": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly templateId: string;
    readonly body: CreateTeamProofingCommentInput;
  };
    readonly path: "/api/organizations/{organizationId}/templates/{templateId}/proofing/comments";
    readonly response: ProofingCommentItemEncoded;
  };
  readonly "templates.createProofingLink": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly templateId: string;
    readonly body: CreatePublicShareLinkInput;
  };
    readonly path: "/api/organizations/{organizationId}/templates/{templateId}/proofing/link";
    readonly response: PublicShareLinkSummaryEncoded;
  };
  readonly "templates.deleteProofingComment": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly commentId: string;
    readonly organizationId?: string | undefined;
    readonly templateId: string;
  };
    readonly path: "/api/organizations/{organizationId}/templates/{templateId}/proofing/comments/{commentId}";
    readonly response: void;
  };
  readonly "templates.get": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly templateId: string;
  };
    readonly path: "/api/organizations/{organizationId}/templates/{templateId}";
    readonly response: TemplateEncoded;
  };
  readonly "templates.getProofing": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly templateId: string;
  };
    readonly path: "/api/organizations/{organizationId}/templates/{templateId}/proofing";
    readonly response: ProofingStatusEncoded;
  };
  readonly "templates.getVersion": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly templateId: string;
    readonly versionId: string;
  };
    readonly path: "/api/organizations/{organizationId}/templates/{templateId}/versions/{versionId}";
    readonly response: TemplateVersionEncoded;
  };
  readonly "templates.import": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly compiledHtml?: string | null | undefined;
      readonly dryRun?: boolean | undefined;
      readonly format: "html" | "mjml";
      readonly name?: string | null | undefined;
      readonly platform?: "auto" | "mailchimp" | "klaviyo" | "generic" | undefined;
      readonly source: string;
      readonly subject?: string | null | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/templates/import";
    readonly response: TemplateImportResultEncoded;
  };
  readonly "templates.list": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly after?: string | undefined;
      readonly before?: string | undefined;
      readonly search?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/templates";
    readonly response: TemplatePageEncoded;
  };
  readonly "templates.listVersions": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly templateId: string;
    readonly query?: {
      readonly after?: string | undefined;
      readonly before?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/templates/{templateId}/versions";
    readonly response: TemplateVersionPageEncoded;
  };
  readonly "templates.publish": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly templateId: string;
    readonly body: {
      readonly expectedRevision?: number | undefined;
      readonly note?: string | null | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/templates/{templateId}/publish";
    readonly response: TemplateEncoded;
  };
  readonly "templates.remove": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly templateId: string;
  };
    readonly path: "/api/organizations/{organizationId}/templates/{templateId}";
    readonly response: void;
  };
  readonly "templates.resolveProofingComment": {
    readonly hasRequiredParams: true;
    readonly method: "PATCH";
    readonly params: {
    readonly commentId: string;
    readonly organizationId?: string | undefined;
    readonly templateId: string;
    readonly body: ResolveProofingCommentInput;
  };
    readonly path: "/api/organizations/{organizationId}/templates/{templateId}/proofing/comments/{commentId}";
    readonly response: ProofingCommentItemEncoded;
  };
  readonly "templates.revokeProofingLink": {
    readonly hasRequiredParams: true;
    readonly method: "DELETE";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly templateId: string;
  };
    readonly path: "/api/organizations/{organizationId}/templates/{templateId}/proofing/link";
    readonly response: void;
  };
  readonly "templates.rollback": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly templateId: string;
    readonly versionId: string;
    readonly body: {
      readonly expectedRevision?: number | undefined;
      readonly note?: string | null | undefined;
      readonly publish?: boolean | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/templates/{templateId}/versions/{versionId}/rollback";
    readonly response: TemplateEncoded;
  };
  readonly "templates.update": {
    readonly hasRequiredParams: true;
    readonly method: "PUT";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly templateId: string;
    readonly body: {
      readonly defaultLocale?: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af" | undefined;
      readonly document?: Readonly<Record<string, never>> | null | undefined;
      readonly expectedRevision?: number | undefined;
      readonly format: "visual" | "html" | "mjml" | "markdown";
      readonly fromStarter?: boolean | undefined;
      readonly html?: string | undefined;
      readonly localeVariants?: readonly ({
        readonly html?: string | undefined;
        readonly locale: "en" | "de" | "fr" | "fr-CA" | "es" | "it" | "nl" | "pt" | "pt-BR" | "pl" | "cs" | "sk" | "hu" | "ro" | "ca" | "sv" | "nb" | "da" | "fi" | "is" | "et" | "lv" | "lt" | "el" | "bg" | "hr" | "sl" | "sr" | "uk" | "ru" | "tr" | "ar" | "he" | "fa" | "ur" | "ja" | "ko" | "zh-CN" | "zh-TW" | "vi" | "th" | "id" | "ms" | "fil" | "hi" | "bn" | "ta" | "te" | "mr" | "af";
        readonly markdown?: string | null | undefined;
        readonly mjml?: string | null | undefined;
        readonly preheader?: string | null | undefined;
        readonly subject?: string | null | undefined;
        readonly text?: string | null | undefined;
      })[] | undefined;
      readonly markdown?: string | null | undefined;
      readonly mjml?: string | null | undefined;
      readonly name: string;
      readonly requiredVariables?: readonly ({
        readonly description?: string | null | undefined;
        readonly key: string;
        readonly required?: boolean | undefined;
        readonly type?: "string" | "number" | "boolean" | "array" | "object" | undefined;
      })[] | undefined;
      readonly subject?: string | null | undefined;
      readonly text?: string | null | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/templates/{templateId}";
    readonly response: TemplateEncoded;
  };
  readonly "transactional.cancel": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly messageId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/transactional/{messageId}/cancel";
    readonly response: TransactionalMessageEncoded;
  };
  readonly "transactional.get": {
    readonly hasRequiredParams: true;
    readonly method: "GET";
    readonly params: {
    readonly messageId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/transactional/{messageId}";
    readonly response: TransactionalMessageEncoded;
  };
  readonly "transactional.list": {
    readonly hasRequiredParams: false;
    readonly method: "GET";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly query?: {
      readonly after?: string | undefined;
      readonly before?: string | undefined;
      readonly search?: string | undefined;
      readonly status?: "scheduled" | "queued" | "sending" | "sent" | "failed" | "cancelled" | "sandbox" | undefined;
      readonly templateId?: string | undefined;
    } | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/transactional";
    readonly response: TransactionalMessagePageEncoded;
  };
  readonly "transactional.replay": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly messageId: string;
    readonly organizationId?: string | undefined;
  };
    readonly path: "/api/organizations/{organizationId}/transactional/{messageId}/replay";
    readonly response: TransactionalMessageAcceptedEncoded;
  };
  readonly "transactional.reschedule": {
    readonly hasRequiredParams: true;
    readonly method: "PATCH";
    readonly params: {
    readonly messageId: string;
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly sendAt: string;
    };
  };
    readonly path: "/api/organizations/{organizationId}/transactional/{messageId}/schedule";
    readonly response: TransactionalMessageEncoded;
  };
  readonly "transactional.send": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly headers?: {
      readonly "idempotency-key"?: string | undefined;
    } | undefined;
    readonly body: {
      readonly attachments?: readonly ({
        readonly contentBase64: string;
        readonly contentId?: string | undefined;
        readonly contentType: string;
        readonly disposition?: "attachment" | "inline" | undefined;
        readonly filename: string;
      })[] | undefined;
      readonly bcc?: readonly (string)[] | undefined;
      readonly bodyRetentionDays?: number | undefined;
      readonly cc?: readonly (string)[] | undefined;
      readonly fromEmail?: string | undefined;
      readonly fromName?: string | null | undefined;
      readonly headers?: Readonly<Record<string, string>> | undefined;
      readonly html?: never | undefined;
      readonly providerConnectionId?: string | undefined;
      readonly replyTo?: string | null | undefined;
      readonly sandbox?: boolean | undefined;
      readonly sendAt?: string | undefined;
      readonly subject?: string | undefined;
      readonly templateId: string;
      readonly to: string;
      readonly variables?: Readonly<Record<string, never>> | undefined;
    } | {
      readonly attachments?: readonly ({
        readonly contentBase64: string;
        readonly contentId?: string | undefined;
        readonly contentType: string;
        readonly disposition?: "attachment" | "inline" | undefined;
        readonly filename: string;
      })[] | undefined;
      readonly bcc?: readonly (string)[] | undefined;
      readonly bodyRetentionDays?: number | undefined;
      readonly cc?: readonly (string)[] | undefined;
      readonly fromEmail?: string | undefined;
      readonly fromName?: string | null | undefined;
      readonly headers?: Readonly<Record<string, string>> | undefined;
      readonly html: string;
      readonly providerConnectionId?: string | undefined;
      readonly replyTo?: string | null | undefined;
      readonly sandbox?: boolean | undefined;
      readonly sendAt?: string | undefined;
      readonly subject: string;
      readonly templateId?: never | undefined;
      readonly to: string;
      readonly variables?: Readonly<Record<string, never>> | undefined;
    };
  };
    readonly path: "/api/organizations/{organizationId}/transactional/send";
    readonly response: TransactionalMessageAcceptedEncoded;
  };
  readonly "transactional.sendBatch": {
    readonly hasRequiredParams: true;
    readonly method: "POST";
    readonly params: {
    readonly organizationId?: string | undefined;
    readonly body: {
      readonly messages: readonly ({
        readonly attachments?: readonly ({
          readonly contentBase64: string;
          readonly contentId?: string | undefined;
          readonly contentType: string;
          readonly disposition?: "attachment" | "inline" | undefined;
          readonly filename: string;
        })[] | undefined;
        readonly bcc?: readonly (string)[] | undefined;
        readonly bodyRetentionDays?: number | undefined;
        readonly cc?: readonly (string)[] | undefined;
        readonly fromEmail?: string | undefined;
        readonly fromName?: string | null | undefined;
        readonly headers?: Readonly<Record<string, string>> | undefined;
        readonly html?: never | undefined;
        readonly idempotencyKey?: string | undefined;
        readonly providerConnectionId?: string | undefined;
        readonly replyTo?: string | null | undefined;
        readonly sandbox?: boolean | undefined;
        readonly sendAt?: string | undefined;
        readonly subject?: string | undefined;
        readonly templateId: string;
        readonly to: string;
        readonly variables?: Readonly<Record<string, never>> | undefined;
      } | {
        readonly attachments?: readonly ({
          readonly contentBase64: string;
          readonly contentId?: string | undefined;
          readonly contentType: string;
          readonly disposition?: "attachment" | "inline" | undefined;
          readonly filename: string;
        })[] | undefined;
        readonly bcc?: readonly (string)[] | undefined;
        readonly bodyRetentionDays?: number | undefined;
        readonly cc?: readonly (string)[] | undefined;
        readonly fromEmail?: string | undefined;
        readonly fromName?: string | null | undefined;
        readonly headers?: Readonly<Record<string, string>> | undefined;
        readonly html: string;
        readonly idempotencyKey?: string | undefined;
        readonly providerConnectionId?: string | undefined;
        readonly replyTo?: string | null | undefined;
        readonly sandbox?: boolean | undefined;
        readonly sendAt?: string | undefined;
        readonly subject: string;
        readonly templateId?: never | undefined;
        readonly to: string;
        readonly variables?: Readonly<Record<string, never>> | undefined;
      })[];
    };
  };
    readonly path: "/api/organizations/{organizationId}/transactional/send-batch";
    readonly response: TransactionalBatchAcceptedEncoded;
  };
}

/** Union of all OpenAPI `operationId` strings exposed by Mailquilt. @public */
export type MailquiltOperationId = keyof MailquiltOperations;

/** Parameters object for a given `MailquiltOperationId`. @public */
export type MailquiltOperationParams<TId extends MailquiltOperationId> = MailquiltOperations[TId]["params"];

/** Success response type for a given `MailquiltOperationId`. @public */
export type MailquiltOperationResponse<TId extends MailquiltOperationId> = MailquiltOperations[TId]["response"];
