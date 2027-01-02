import type {
  Automation,
  AutomationArchived,
  AutomationDraft,
  AutomationGoal,
  AutomationId,
  AutomationInvalidDefinition,
  AutomationNotActive,
  AutomationNotDraft,
  AutomationNotFound,
  AutomationNotPaused,
  AutomationNotPublishable,
  AutomationRunId,
  AutomationRunNotFound,
  AutomationRunPage,
  AutomationRunStatus,
  AutomationRunStep,
  AutomationRunStepStatus,
  AutomationSimulationRequest,
  AutomationSimulationResult,
  AutomationStep,
  AutomationStepCount,
  AutomationSummary,
  AutomationTrigger,
  AutomationTriggerContext,
  AutomationVersionId,
  AutomationVersionNotFound,
  BrandKit,
  ClickClassification,
  ContactFieldNotFound,
  ContactFields,
  ContactId,
  ContactNotFound,
  RecipientLocale,
  EventId,
  EventPropertiesRecord,
  ListId,
  ListNotFound,
  OrganizationSuspended,
  PostalAddressRequired,
  ProviderConnectionId,
  ProviderConnectionNotFound,
  StepId,
  TagId,
  TagNotFound,
  TrackingPrivacyProfile,
  TrackingDomainRequired,
  WaitForEventCondition,
} from "@repo/domain";
import { Context } from "effect";
import type { DateTime, Effect, Option } from "effect";

import type { ApprovalCommitGuard } from "../mcp/mcp-ports.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";
import type { SyncBounceKind } from "../providers/send-errors.ts";

/** Event payload emitted to evaluate active Automation Triggers for one Contact. */
export type AutomationTriggerSignal =
  | {
      readonly contactId: ContactId;
      readonly kind: "list_joined";
      readonly listId: ListId;
    }
  | {
      readonly contactId: ContactId;
      readonly kind: "tag_added";
      readonly tagId: TagId;
    }
  | {
      readonly contactId: ContactId;
      readonly kind: "tag_removed";
      readonly tagId: TagId;
    }
  | {
      readonly contactId: ContactId;
      readonly fieldKey: string;
      readonly kind: "field_changed";
      readonly value: string | number | boolean | null;
    }
  | {
      readonly contactId: ContactId;
      readonly eventId: EventId;
      readonly eventName: string;
      readonly eventProperties: EventPropertiesRecord;
      readonly kind: "event_recorded";
    }
  | {
      readonly contactId: ContactId;
      readonly kind: "link_clicked";
      readonly url: string;
    }
  | {
      readonly contactId: ContactId;
      readonly kind: "email_opened";
      readonly likelyMachineOpen: boolean;
    };

/** Subset of `AutomationTriggerSignal` for `event_recorded` triggers. */
export type EventRecordedAutomationTriggerSignal = Extract<
  AutomationTriggerSignal,
  { readonly kind: "event_recorded" }
>;

/** Loop-protection metadata passed when a Trigger is emitted by another Automation Step. */
export interface AutomationTriggerOptions {
  readonly hopDepth?: number;
  readonly sourceAutomationId?: AutomationId;
}

/** Filters for paging an Automation's Runs (ADR 0008). */
export interface AutomationRunFilter {
  readonly after?: AutomationRunId | undefined;
  readonly before?: AutomationRunId | undefined;
  readonly email?: string | undefined;
  readonly status?: AutomationRunStatus | undefined;
  readonly stepId?: StepId | undefined;
  readonly versionId?: AutomationVersionId | undefined;
}

/** One newly enrolled Run to be queued onto `send-automation`. */
export interface EnrolledAutomationRun {
  readonly entryStepId: StepId;
  readonly runId: AutomationRunId;
}

/** One Run woken from a `wait_for_event` Step to be queued onto `send-automation`. */
export interface WokenAutomationRun {
  readonly nextStepId: StepId;
  readonly runId: AutomationRunId;
}

/** Delivery-scoped open or click signal used to wake `wait_for_event` Steps on this Run (ADR 0035). */
export type AutomationDeliveryInteractionSignal =
  | {
      readonly automationRunId: AutomationRunId;
      readonly automationStepId: StepId;
      readonly contactId: ContactId;
      readonly deliveryId: string | null;
      readonly kind: "opened_step";
      readonly likelyMachineOpen: boolean;
    }
  | {
      readonly automationRunId: AutomationRunId;
      readonly automationStepId: StepId;
      readonly classification: ClickClassification;
      readonly contactId: ContactId;
      readonly deliveryId: string | null;
      readonly kind: "clicked_step";
      readonly url: string;
    };

/** Outcome of entering a `wait_for_event` Step. */
export type EnterWaitForEventResult =
  | { readonly _tag: "waiting" }
  | { readonly _tag: "matched"; readonly nextStepId: StepId | null }
  | { readonly _tag: "missing_delivery"; readonly nextStepId: StepId | null }
  | { readonly _tag: "noop" };

/** Outcome of executing an `add_to_list` or `remove_from_list` Step. */
export type ListStepOutcome =
  | { readonly _tag: "already_executed" }
  | {
      readonly _tag: "applied";
      readonly changed: boolean;
      readonly contactEmail?: string | undefined;
      readonly pendingConfirmation?: boolean;
    }
  | { readonly _tag: "skipped"; readonly detail: string };

/** One paused Run that needs re-scheduling or immediate catch-up on resume. */
export interface ResumedAutomationRun {
  readonly currentStepId: StepId | null;
  readonly runId: AutomationRunId;
  readonly wakeAt: DateTime.Utc | null;
}

/** Full state loaded for executing one Automation Run in a background worker. */
export interface LoadedAutomationRun {
  readonly automationId: AutomationId;
  readonly automationProviderConnectionId: ProviderConnectionId | null;
  readonly automationStatus: "draft" | "active" | "paused" | "archived";
  readonly contactId: ContactId;
  readonly currentStepId: StepId | null;
  readonly goal: AutomationGoal | null;
  readonly hopDepth: number;
  readonly organizationName: string;
  readonly postalAddress: string | null;
  readonly runId: AutomationRunId;
  readonly status: AutomationRunStatus;
  readonly steps: readonly AutomationStep[];
  readonly trackingDomain: string | null;
  readonly trigger: AutomationTrigger;
  readonly triggerContext: AutomationTriggerContext;
  readonly versionId: AutomationVersionId;
  readonly wakeAt: DateTime.Utc | null;
}

/** Outcome of preflighting a Send Step before DNS, volume checks, or rate-limit waits (ADR 0018, ADR 0026). */
export type SendStepPreflightResult =
  | { readonly _tag: "ready" }
  | { readonly _tag: "already_executed" }
  | { readonly _tag: "in_flight" }
  | { readonly _tag: "blocked_consent" }
  | { readonly _tag: "not_runnable" }
  | { readonly _tag: "suspended" };

/** Outcome of atomically claiming a Send Step and verifying send-time consent (ADR 0026). */
export type SendStepClaimResult =
  | {
      readonly _tag: "claimed";
      readonly brandKit?: BrandKit | null | undefined;
      readonly clickProfilingAllowed?: boolean | null | undefined;
      readonly contactEmail: string;
      readonly contactFields: ContactFields;
      readonly legalFooter?: string | null | undefined;
      readonly openPixelAllowed?: boolean | null | undefined;
      readonly organizationName: string;
      readonly postalAddress: string | null;
      readonly publicPagesDomain?: string | null | undefined;
      readonly publicPagesDomainVerifiedAt?: DateTime.Utc | null | undefined;
      readonly recipientLocale?: RecipientLocale | undefined;
      readonly trackingDomain: string | null;
      readonly trackingDomainVerifiedAt: DateTime.Utc | null;
      readonly trackingPrivacyProfile?: TrackingPrivacyProfile | undefined;
    }
  | { readonly _tag: "already_executed" }
  | { readonly _tag: "in_flight" }
  | { readonly _tag: "blocked_consent" }
  | { readonly _tag: "not_runnable" }
  | { readonly _tag: "suspended" };

/** Outcome of atomically publishing an Automation against a pre-validated draft snapshot. */
export type PublishAutomationResult =
  | { readonly _tag: "published"; readonly automation: Automation }
  | { readonly _tag: "draft_changed" };

/** Outcome of executing a Tag or Field mutation Step inside an Automation Run. */
export type MutationStepOutcome =
  | { readonly _tag: "already_executed" }
  | { readonly _tag: "applied"; readonly changed: boolean }
  | { readonly _tag: "skipped"; readonly detail: string };

/**
 * Port: Core Automations persistence, immutable versioning, Trigger
 * enrollment, and step-level execution primitives in Postgres (ADR 0026).
 */
export class Automations extends Context.Service<
  Automations,
  {
    readonly list: () => Effect.Effect<
      readonly AutomationSummary[],
      never,
      CurrentOrganization
    >;
    readonly get: (
      id: AutomationId
    ) => Effect.Effect<Automation, AutomationNotFound, CurrentOrganization>;
    readonly create: (
      draft: AutomationDraft
    ) => Effect.Effect<
      Automation,
      | AutomationInvalidDefinition
      | ListNotFound
      | TagNotFound
      | ContactFieldNotFound
      | ProviderConnectionNotFound,
      CurrentOrganization
    >;
    readonly update: (
      id: AutomationId,
      draft: AutomationDraft
    ) => Effect.Effect<
      Automation,
      | AutomationNotFound
      | AutomationArchived
      | AutomationInvalidDefinition
      | ListNotFound
      | TagNotFound
      | ContactFieldNotFound
      | ProviderConnectionNotFound,
      CurrentOrganization
    >;
    readonly remove: (
      id: AutomationId
    ) => Effect.Effect<
      void,
      AutomationNotFound | AutomationNotDraft,
      CurrentOrganization
    >;
    readonly publish: <E = never>(
      id: AutomationId,
      options: {
        readonly approval?: ApprovalCommitGuard<Automation, E> | undefined;
        readonly checkedDraftUpdatedAt: DateTime.Utc;
        readonly checkedFromDomains: readonly string[];
        readonly hosted: boolean;
      }
    ) => Effect.Effect<
      PublishAutomationResult,
      | AutomationNotFound
      | AutomationArchived
      | AutomationInvalidDefinition
      | AutomationNotPublishable
      | OrganizationSuspended
      | PostalAddressRequired
      | TrackingDomainRequired
      | ListNotFound
      | TagNotFound
      | ContactFieldNotFound
      | ProviderConnectionNotFound
      | E,
      CurrentOrganization
    >;
    readonly pause: (
      id: AutomationId
    ) => Effect.Effect<
      Automation,
      AutomationNotFound | AutomationArchived | AutomationNotActive,
      CurrentOrganization
    >;
    readonly resume: (
      id: AutomationId,
      now: DateTime.Utc,
      onResumedRuns: (
        runs: readonly ResumedAutomationRun[]
      ) => Effect.Effect<void>
    ) => Effect.Effect<
      {
        readonly automation: Automation;
        readonly transitioned: boolean;
      },
      | AutomationNotFound
      | AutomationArchived
      | AutomationNotPaused
      | OrganizationSuspended,
      CurrentOrganization
    >;
    readonly archive: (
      id: AutomationId
    ) => Effect.Effect<Automation, AutomationNotFound, CurrentOrganization>;
    readonly listRuns: (
      automationId: AutomationId,
      filter: AutomationRunFilter
    ) => Effect.Effect<
      AutomationRunPage,
      AutomationNotFound,
      CurrentOrganization
    >;
    readonly getRunSteps: (
      automationId: AutomationId,
      runId: AutomationRunId
    ) => Effect.Effect<
      readonly AutomationRunStep[],
      AutomationNotFound | AutomationRunNotFound,
      CurrentOrganization
    >;
    readonly getStepCounts: (
      automationId: AutomationId,
      versionId?: AutomationVersionId
    ) => Effect.Effect<
      readonly AutomationStepCount[],
      AutomationNotFound | AutomationVersionNotFound,
      CurrentOrganization
    >;
    readonly simulate: (
      automationId: AutomationId,
      request: typeof AutomationSimulationRequest.Type
    ) => Effect.Effect<
      AutomationSimulationResult,
      AutomationNotFound | AutomationVersionNotFound | ContactNotFound,
      CurrentOrganization
    >;
    /**
     * Returns the subset of `kinds` that currently have at least one active
     * Automation in the Organization, using a lightweight unlocked read so
     * high-frequency callers (such as batched tracking flushes) can skip
     * per-event trigger evaluation when no matching Automation is active.
     */
    readonly activeTriggerKinds?: (
      kinds: readonly AutomationTrigger["kind"][]
    ) => Effect.Effect<
      ReadonlySet<AutomationTrigger["kind"]>,
      never,
      CurrentOrganization
    >;
    /**
     * Evaluates all active Automations matching `signal` under per-Contact
     * advisory locks, enforces re-entry policies (`once`, `when_not_active`,
     * `always` max 10 concurrent) and `hop_depth` (<= 5, excluding
     * `sourceAutomationId`), creates `automation_runs` rows, and invokes
     * `onEnrolled` inside the same database transaction.
     */
    readonly enrollMatching: (
      signal: AutomationTriggerSignal,
      options: AutomationTriggerOptions,
      onEnrolled: (
        runs: readonly EnrolledAutomationRun[]
      ) => Effect.Effect<void>
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Set-based batch counterpart to `enrollMatching` for `event_recorded`
     * signals (e.g. 500-contact sunset warning batches), evaluating active
     * triggers, enforcing re-entry policies, inserting `automation_runs`, and
     * invoking `onEnrolled` once in a single transaction.
     */
    readonly enrollMatchingEventBatch?: (
      signals: readonly EventRecordedAutomationTriggerSignal[],
      options: AutomationTriggerOptions,
      onEnrolled: (
        runs: readonly EnrolledAutomationRun[]
      ) => Effect.Effect<void>
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Deterministically exits active or waiting Runs whose published version
     * declares an Exit-on-Event Goal matching `signal` (ADR 0035).
     */
    readonly exitRunsMatchingGoal?: (
      signal: EventRecordedAutomationTriggerSignal
    ) => Effect.Effect<number, never, CurrentOrganization>;
    /**
     * Set-based batch counterpart to `exitRunsMatchingGoal` for a batch of
     * `event_recorded` signals.
     */
    readonly exitRunsMatchingGoalBatch?: (
      signals: readonly EventRecordedAutomationTriggerSignal[]
    ) => Effect.Effect<number, never, CurrentOrganization>;
    /**
     * Atomically wakes active `waiting` Runs parked on a `wait_for_event` Step
     * whose `event_recorded` condition matches `signal` (ADR 0035).
     */
    readonly wakeWaitingRunsForEvent?: (
      signal: EventRecordedAutomationTriggerSignal,
      onWoken: (runs: readonly WokenAutomationRun[]) => Effect.Effect<void>
    ) => Effect.Effect<number, never, CurrentOrganization>;
    /**
     * Set-based batch counterpart to `wakeWaitingRunsForEvent` for a batch of
     * `event_recorded` signals.
     */
    readonly wakeWaitingRunsForEventBatch?: (
      signals: readonly EventRecordedAutomationTriggerSignal[],
      onWoken: (runs: readonly WokenAutomationRun[]) => Effect.Effect<void>
    ) => Effect.Effect<number, never, CurrentOrganization>;
    /**
     * Atomically wakes one active `waiting` Run parked on a `wait_for_event`
     * Step waiting for an open or verified-human click on a specific prior
     * `send` Step of THIS Run, strictly correlated on
     * `(contact_id, automation_run_id, delivery_id)` (ADR 0035).
     */
    readonly wakeWaitingRunForDeliveryInteraction?: (
      signal: AutomationDeliveryInteractionSignal,
      onWoken: (runs: readonly WokenAutomationRun[]) => Effect.Effect<void>
    ) => Effect.Effect<boolean, never, CurrentOrganization>;
    /** Loads one Run, its Automation state, and its pinned immutable version. */
    readonly loadRun: (
      runId: AutomationRunId
    ) => Effect.Effect<
      Option.Option<LoadedAutomationRun>,
      never,
      CurrentOrganization
    >;
    /**
     * Completes a due `wait` Step (when its Run is still `waiting` on `stepId`
     * with matching `wakeAt`) and advances the Run to `nextStepId` (or
     * `completed`). Returns `true` when transitioned.
     */
    readonly completeWaitStep: (input: {
      readonly expectedWakeAt: DateTime.Utc | null;
      readonly nextStepId: StepId | null;
      readonly runId: AutomationRunId;
      readonly stepId: StepId;
      readonly versionId: AutomationVersionId;
    }) => Effect.Effect<boolean, never, CurrentOrganization>;
    /**
     * Enters a `wait` Step, marking the Run `waiting` until `wakeAt`,
     * recording `(run_id, step_id)` in `automation_run_steps`, incrementing
     * `entered`/`waiting` counts, and calling `onSchedule` in the same
     * transaction. Returns `false` if the step was already claimed.
     */
    readonly enterWaitStep: (
      input: {
        readonly automationId: AutomationId;
        readonly runId: AutomationRunId;
        readonly stepId: StepId;
        readonly versionId: AutomationVersionId;
        readonly wakeAt: DateTime.Utc;
      },
      onSchedule: () => Effect.Effect<void>
    ) => Effect.Effect<boolean, never, CurrentOrganization>;
    /**
     * Registers a `wait_for_event` Step in `automation_run_waits`, marking the
     * Run `waiting` until `timeoutAt` and scheduling the timeout job in the
     * same transaction (or advancing immediately if a correlated prior delivery
     * already received the qualifying open/verified-human click or is missing).
     */
    readonly enterWaitForEventStep?: (
      input: {
        readonly automationId: AutomationId;
        readonly condition: WaitForEventCondition;
        readonly contactId: ContactId;
        readonly matchedStepId: StepId | null;
        readonly runId: AutomationRunId;
        readonly stepId: StepId;
        readonly timeoutAt: DateTime.Utc;
        readonly timeoutStepId: StepId | null;
        readonly versionId: AutomationVersionId;
      },
      onSchedule: () => Effect.Effect<void>
    ) => Effect.Effect<EnterWaitForEventResult, never, CurrentOrganization>;
    /**
     * Atomically resolves a due `wait_for_event` timeout (only if the active
     * `automation_run_waits` row has not already been claimed by an event,
     * Goal exit, or archive) and advances to `timeoutStepId` (or `completed`).
     */
    readonly completeWaitForEventTimeout?: (input: {
      readonly expectedWakeAt: DateTime.Utc | null;
      readonly runId: AutomationRunId;
      readonly stepId: StepId;
      readonly timeoutStepId: StepId | null;
      readonly versionId: AutomationVersionId;
    }) => Effect.Effect<boolean, never, CurrentOrganization>;
    /**
     * Atomically executes an `add_to_list` or `remove_from_list` Step while
     * upholding monotonic consent and opt-out invariants (ADR 0035).
     */
    readonly executeListStep?: (
      input: {
        readonly action: "add" | "remove";
        readonly automationId: AutomationId;
        readonly contactId: ContactId;
        readonly listId: ListId;
        readonly nextStepId: StepId | null;
        readonly runId: AutomationRunId;
        readonly stepId: StepId;
        readonly versionId: AutomationVersionId;
      },
      onPending?: () => Effect.Effect<void>
    ) => Effect.Effect<ListStepOutcome, never, CurrentOrganization>;
    /**
     * Atomically executes a `ab_split` Step with unbiased random selection
     * recorded in `automation_run_steps` and advances to the chosen branch.
     */
    readonly executeAbSplitStep?: (input: {
      readonly automationId: AutomationId;
      readonly pathAStepId: StepId | null;
      readonly pathBStepId: StepId | null;
      readonly percentageA: number;
      readonly runId: AutomationRunId;
      readonly stepId: StepId;
      readonly versionId: AutomationVersionId;
    }) => Effect.Effect<
      {
        readonly nextStepId: StepId | null;
        readonly transitioned: boolean;
      },
      never,
      CurrentOrganization
    >;
    /**
     * Records a completed/skipped non-send Step (`wait` already elapsed,
     * `branch`, or already-executed skip) and advances the Run to `nextStepId`
     * (or `completed`).
     */
    readonly completeStepAndAdvance: (input: {
      readonly automationId: AutomationId;
      readonly detail: string | null;
      readonly nextStepId: StepId | null;
      readonly runId: AutomationRunId;
      readonly status: AutomationRunStepStatus;
      readonly stepId: StepId;
      readonly versionId: AutomationVersionId;
    }) => Effect.Effect<boolean, never, CurrentOrganization>;
    /** Records an `exit` Step and transitions the Run cleanly to `exited`. */
    readonly completeExitStep: (input: {
      readonly automationId: AutomationId;
      readonly runId: AutomationRunId;
      readonly stepId: StepId;
      readonly versionId: AutomationVersionId;
    }) => Effect.Effect<boolean, never, CurrentOrganization>;
    /** Atomically executes an `add_tag` or `remove_tag` Step and advances the Run. */
    readonly executeTagStep: (input: {
      readonly action: "add" | "remove";
      readonly automationId: AutomationId;
      readonly contactId: ContactId;
      readonly nextStepId: StepId | null;
      readonly runId: AutomationRunId;
      readonly stepId: StepId;
      readonly tagId: TagId;
      readonly versionId: AutomationVersionId;
    }) => Effect.Effect<MutationStepOutcome, never, CurrentOrganization>;
    /** Atomically executes an `update_field` Step and advances the Run. */
    readonly executeUpdateFieldStep: (input: {
      readonly automationId: AutomationId;
      readonly contactId: ContactId;
      readonly fieldKey: string;
      readonly nextStepId: StepId | null;
      readonly runId: AutomationRunId;
      readonly stepId: StepId;
      readonly value: string | number | boolean | null;
      readonly versionId: AutomationVersionId;
    }) => Effect.Effect<MutationStepOutcome, never, CurrentOrganization>;
    /** Evaluates a `branch` Step's condition against Postgres state and `triggerContext`. */
    readonly evaluateBranchCondition: (input: {
      readonly condition: Extract<
        AutomationStep,
        { readonly kind: "branch" }
      >["condition"];
      readonly contactId: ContactId;
      readonly runId: AutomationRunId;
      readonly triggerContext: AutomationTriggerContext;
    }) => Effect.Effect<boolean, never, CurrentOrganization>;
    /**
     * Checks Organization active state, Run runnable state, existing step
     * status, and ADR 0026 consent without inserting a `'waiting'` claim row,
     * committing `blocked_consent` or stale-claim failure immediately so callers
     * can skip DNS, volume, credential, and send-slot work.
     */
    readonly preflightSendStep: (input: {
      readonly automationId: AutomationId;
      readonly contactId: ContactId;
      readonly runId: AutomationRunId;
      readonly stepId: StepId;
      readonly trigger: AutomationTrigger;
      readonly versionId: AutomationVersionId;
    }) => Effect.Effect<SendStepPreflightResult, never, CurrentOrganization>;
    /**
     * Atomically verifies Organization active state, Run runnable state, and
     * ADR 0026 send-time consent boundary, then claims `(run_id, step_id)` via
     * PK insert so a Send Step can never execute twice in one Run.
     */
    readonly claimSendStep: (input: {
      readonly automationId: AutomationId;
      readonly contactId: ContactId;
      readonly loadContactFields?: boolean;
      readonly runId: AutomationRunId;
      readonly stepId: StepId;
      readonly trigger: AutomationTrigger;
      readonly versionId: AutomationVersionId;
    }) => Effect.Effect<SendStepClaimResult, never, CurrentOrganization>;
    /**
     * Releases a transient `'waiting'` send-step claim when the Provider
     * deferred the email (`SendDeferred`) so pg-boss can retry without
     * losing idempotency.
     */
    readonly releaseSendStepClaim: (input: {
      readonly runId: AutomationRunId;
      readonly stepId: StepId;
    }) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Records a delivered Send Step atomically: marks `automation_run_steps`
     * `completed`, inserts `automation_deliveries` and `delivery_events`,
     * updates `contact_engagement` and `automation_step_counts`, and advances
     * the Run to `nextStepId` (or `completed`).
     */
    readonly recordSendStepSent: (input: {
      readonly automationId: AutomationId;
      readonly contactEmail: string;
      readonly contactId: ContactId;
      readonly nextStepId: StepId | null;
      readonly providerMessageId: string;
      readonly runId: AutomationRunId;
      readonly sentAt: DateTime.Utc;
      readonly stepId: StepId;
      readonly versionId: AutomationVersionId;
    }) => Effect.Effect<boolean, never, CurrentOrganization>;
    /**
     * Records a permanent Send Step failure (invalid/missing Sending Domain,
     * deleted Provider Connection, or Provider refusal) and marks the Run
     * `failed`.
     */
    readonly recordSendStepFailed: (input: {
      readonly automationId: AutomationId;
      readonly claimedByCaller?: boolean;
      readonly detail: string;
      readonly runId: AutomationRunId;
      readonly stepId: StepId;
      readonly syncBounce?: {
        readonly contactEmail: string;
        readonly contactId: ContactId;
        readonly kind: SyncBounceKind;
      };
      readonly versionId: AutomationVersionId;
    }) => Effect.Effect<void, never, CurrentOrganization>;
    /** Advances a Run past a Step that was already recorded in `automation_run_steps`. */
    readonly advancePastExecutedStep: (input: {
      readonly nextStepId: StepId | null;
      readonly runId: AutomationRunId;
      readonly stepId: StepId;
    }) => Effect.Effect<void, never, CurrentOrganization>;
    /** Drains any buffered `automation_step_counts` deltas to Postgres. No-op when unbatched. */
    readonly flushStepCounts?: Effect.Effect<void>;
  }
>()("@repo/core/Automations") {}
