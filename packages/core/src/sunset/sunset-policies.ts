import type {
  ContactId,
  EventId,
  EventPropertiesRecord,
  ListNotFound,
  OrganizationId,
  SunsetAction,
  SunsetDryRunPreview,
  SunsetPolicy,
  SunsetPolicyConfigInputValue,
  SunsetPolicyId,
  SunsetPolicyRun,
  SunsetPolicyRunId,
  SunsetPolicyState,
  TagId,
  TagNotFound,
  UpdateSunsetPolicyInputValue,
  SunsetBlastRadiusConfirmationRequired,
} from "@repo/domain";
import {
  AutomationDraftSchema,
  CreatedSunsetWinBackAutomation,
  SUNSET_WARNING_EVENT_NAME,
  SunsetTagRequired,
} from "@repo/domain";
import { Context, DateTime, Effect, Option, Schema } from "effect";

import { emitEventRecordedAutomationTriggersBatch } from "../automations/automation-triggers.ts";
import { Automations } from "../automations/automations-port.ts";
import { createAutomation } from "../automations/automations.ts";
import { isOrganizationIdBillingReadOnly } from "../billing/billing.ts";
import { scrubLogText } from "../observability/log-scrub.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import {
  enqueueOutboundWebhookEvents,
  OutboundWebhooks,
} from "../outbound-webhooks/outbound-webhooks.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { enqueueProviderSuppressionSync } from "../providers/suppression-sync-service.ts";
import { Queue } from "../queue/queue.ts";
import { RunSunsetPolicyForOrganization } from "./run-sunset-policy-job.ts";

/** One newly warned Contact ready for post-commit Automation trigger dispatch. */
export interface SunsetWarningEmitted {
  readonly contactId: ContactId;
  readonly eventId: EventId;
  readonly eventProperties: EventPropertiesRecord;
}

/** One sunsetted Contact ready for post-commit Outbound Webhook dispatch. */
export interface ContactSunsettedNotification {
  readonly action: SunsetAction;
  readonly contactId: ContactId;
  readonly email: string;
  readonly inactivityDays: number;
  readonly policyId: SunsetPolicyId;
  readonly runId: SunsetPolicyRunId;
  readonly sunsettedAt: DateTime.Utc;
  readonly tagId: TagId | null;
}

/**
 * Post-commit side-effect hooks invoked after each bounded sunset batch
 * transaction commits so external triggers and webhooks never fire on rolled-back
 * writes.
 */
export interface SunsetExecutionCallbacks {
  readonly onBatchCommitted?: (batch: {
    readonly sunsetted: readonly ContactSunsettedNotification[];
    readonly warned: readonly SunsetWarningEmitted[];
  }) => Effect.Effect<void>;
}

/** Port: per-Organization Automated Sunset Policy storage, dry-run preview, and execution. */
export class SunsetPolicies extends Context.Service<
  SunsetPolicies,
  {
    /** Returns the Organization's Sunset Policy (or safe disabled defaults) plus recent runs. */
    readonly getState: () => Effect.Effect<
      SunsetPolicyState,
      never,
      CurrentOrganization
    >;
    /** Runs a read-only dry-run preview for the given rule configuration without scanning `delivery_events`. */
    readonly preview: (
      input: SunsetPolicyConfigInputValue
    ) => Effect.Effect<
      SunsetDryRunPreview,
      ListNotFound | TagNotFound,
      CurrentOrganization
    >;
    /**
     * Upserts the Organization's Sunset Policy, validating same-Organization
     * Tag/List ownership and enforcing the `>50%` blast-radius confirmation
     * guard when enabling.
     */
    readonly upsert: (
      input: UpdateSunsetPolicyInputValue
    ) => Effect.Effect<
      SunsetPolicy,
      | ListNotFound
      | SunsetBlastRadiusConfirmationRequired
      | SunsetTagRequired
      | TagNotFound,
      CurrentOrganization
    >;
    /**
     * Lists non-suspended, writable Organization IDs with an enabled Sunset
     * Policy in ascending `organization_id` order, supporting keyset paging.
     */
    readonly listEnabledOrganizationIds: (options?: {
      readonly after?: OrganizationId;
      readonly limit?: number;
    }) => Effect.Effect<readonly OrganizationId[]>;
    /**
     * Evaluates and applies the enabled Sunset Policy for one Organization in
     * bounded ascending `contact_id` batches with per-Organization overlap
     * protection. Returns `null` when disabled, suspended, or already running.
     */
    readonly executeForOrganization: (
      organizationId: OrganizationId,
      callbacks?: SunsetExecutionCallbacks
    ) => Effect.Effect<SunsetPolicyRun | null>;
  }
>()("@repo/core/SunsetPolicies") {}

/** Returns the current Organization's Sunset Policy and recent run history. */
export const getSunsetPolicyState = Effect.gen(
  function* readSunsetPolicyState() {
    const policies = yield* SunsetPolicies;

    return yield* policies.getState();
  }
);

/** Computes a live dry-run preview for candidate Sunset Policy rules. */
export const previewSunsetPolicy = (input: SunsetPolicyConfigInputValue) =>
  Effect.gen(function* runSunsetPolicyPreview() {
    const policies = yield* SunsetPolicies;

    return yield* policies.preview(input);
  });

/** Saves the Organization's Sunset Policy configuration. */
export const updateSunsetPolicy = (input: UpdateSunsetPolicyInputValue) =>
  Effect.gen(function* saveSunsetPolicy() {
    if (input.enabled && input.action === "tag_only" && input.tagId === null) {
      return yield* new SunsetTagRequired();
    }

    const policies = yield* SunsetPolicies;

    return yield* policies.upsert(input);
  });

const WIN_BACK_STARTER_MARKDOWN = [
  "Hi there,",
  "",
  "It looks like you haven't clicked any of our recent emails. To keep your inbox clutter-free, we automatically remove inactive subscribers.",
  "",
  "If you still want to hear from us, click the button below to stay subscribed:",
  "",
  "[Keep me subscribed](https://example.com/stay-subscribed)",
  "",
  "If you do nothing, you don't need to take any action — we'll stop emailing you automatically.",
].join("\n");

const buildWinBackAutomationDraft = (sender: {
  readonly connectionId: string | null;
  readonly fromEmail: string | null;
  readonly fromName: string | null;
}) =>
  Schema.decodeUnknownEffect(AutomationDraftSchema)({
    definition: {
      entryStepId: "send_win_back",
      goal: null,
      steps: [
        {
          format: "markdown",
          fromEmail: sender.fromEmail,
          fromName: sender.fromName,
          id: "send_win_back",
          kind: "send",
          markdown: WIN_BACK_STARTER_MARKDOWN,
          nextStepId: null,
          preheader:
            "Click to stay subscribed, or do nothing to be removed automatically.",
          providerConnectionId: sender.connectionId,
          replyTo: null,
          subject: "Still want to hear from us?",
          text: null,
          trackClicks: true,
          trackOpens: false,
        },
      ],
      trigger: {
        eventName: SUNSET_WARNING_EVENT_NAME,
        kind: "event_recorded",
        reEntry: "when_not_active",
      },
    },
    name: "Sunset win-back",
    providerConnectionId: sender.connectionId,
  }).pipe(Effect.orDie);

/**
 * 1-click starter creating a draft Automation triggered by
 * `mailquilt.sunset_warning` with a starter win-back email step.
 */
export const createSunsetWinBackAutomation = Effect.gen(
  function* createStarterWinBackAutomation() {
    const providersOpt = yield* Effect.serviceOption(ProviderConnections);

    let defaultConnectionId: string | null = null;
    let defaultFromEmail: string | null = null;
    let defaultFromName: string | null = null;

    if (Option.isSome(providersOpt)) {
      const connections = yield* providersOpt.value.all;

      const preferred =
        connections.find((connection) => connection.defaultForCampaigns) ??
        connections[0];

      if (preferred !== undefined) {
        defaultConnectionId = preferred.id;
        defaultFromEmail = preferred.from.email;
        defaultFromName = preferred.from.name;
      }
    }

    const draft = yield* buildWinBackAutomationDraft({
      connectionId: defaultConnectionId,
      fromEmail: defaultFromEmail,
      fromName: defaultFromName,
    });

    const created = yield* createAutomation(draft).pipe(
      Effect.catchTag("ProviderConnectionNotFound", () =>
        buildWinBackAutomationDraft({
          connectionId: null,
          fromEmail: null,
          fromName: null,
        }).pipe(
          Effect.flatMap((fallbackDraft) => createAutomation(fallbackDraft))
        )
      ),
      Effect.orDie
    );

    return new CreatedSunsetWinBackAutomation({
      automationId: created.id,
      name: created.name,
    });
  }
);

interface OrgPostCommitDispatchTargets {
  readonly shouldEmitAutomationTriggers: boolean;
  readonly shouldEmitSunsetWebhooks: boolean;
}

const resolveOrgPostCommitDispatchTargets = (organizationId: OrganizationId) =>
  Effect.gen(function* preflightOrgEffects() {
    const automations = yield* Effect.serviceOption(Automations);
    const webhooks = yield* Effect.serviceOption(OutboundWebhooks);

    let shouldEmitAutomationTriggers = false;

    if (Option.isSome(automations)) {
      const summaries = yield* automations.value.list();

      shouldEmitAutomationTriggers = summaries.some(
        (item) => item.status === "active" || item.status === "paused"
      );
    }

    let shouldEmitSunsetWebhooks = false;

    if (Option.isSome(webhooks)) {
      if (
        !Object.hasOwn(webhooks.value, "activeSubscribedEvents") ||
        webhooks.value.activeSubscribedEvents === undefined
      ) {
        shouldEmitSunsetWebhooks = true;
      } else {
        const subscribed = yield* webhooks.value.activeSubscribedEvents([
          "contact.sunsetted",
        ]);

        shouldEmitSunsetWebhooks = subscribed.has("contact.sunsetted");
      }
    }

    return {
      shouldEmitAutomationTriggers,
      shouldEmitSunsetWebhooks,
    } satisfies OrgPostCommitDispatchTargets;
  }).pipe(
    Effect.provideService(CurrentOrganization, {
      billingReadOnly: false,
      id: organizationId,
      suspended: false,
    })
  );

const dispatchBatchPostCommitEffects = (
  organizationId: OrganizationId,
  targets: OrgPostCommitDispatchTargets,
  batch: {
    readonly sunsetted: readonly ContactSunsettedNotification[];
    readonly warned: readonly SunsetWarningEmitted[];
  }
) =>
  Effect.gen(function* runPostCommitEffects() {
    if (targets.shouldEmitAutomationTriggers && batch.warned.length > 0) {
      yield* emitEventRecordedAutomationTriggersBatch(
        batch.warned.map((warning) => ({
          contactId: warning.contactId,
          eventId: warning.eventId,
          eventName: SUNSET_WARNING_EVENT_NAME,
          eventProperties: warning.eventProperties,
          kind: "event_recorded" as const,
        }))
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning(
            "Sunset warning automation trigger batch dispatch failed"
          ).pipe(
            Effect.annotateLogs({
              count: batch.warned.length,
              detail: scrubLogText(String(cause)),
              organizationId,
            })
          )
        )
      );
    }

    if (targets.shouldEmitSunsetWebhooks && batch.sunsetted.length > 0) {
      yield* enqueueOutboundWebhookEvents(
        "contact.sunsetted",
        batch.sunsetted.map((item) => ({
          action: item.action,
          contactId: item.contactId,
          email: item.email,
          inactivityDays: item.inactivityDays,
          policyId: item.policyId,
          runId: item.runId,
          sunsettedAt: DateTime.formatIso(item.sunsettedAt),
          tagId: item.tagId,
        }))
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning(
            "Sunset outbound webhook batch enqueue failed"
          ).pipe(
            Effect.annotateLogs({
              count: batch.sunsetted.length,
              detail: scrubLogText(String(cause)),
              organizationId,
            })
          )
        )
      );
    }

    const optedOutEmails = batch.sunsetted
      .filter((item) => item.action === "opt_out")
      .map((item) => item.email);

    if (optedOutEmails.length > 0) {
      yield* enqueueProviderSuppressionSync(
        organizationId,
        "unsubscribe",
        optedOutEmails
      );
    }
  }).pipe(
    Effect.provideService(CurrentOrganization, {
      billingReadOnly: false,
      id: organizationId,
      suspended: false,
    })
  );

/**
 * Evaluates and applies the enabled Automated Sunset Policy for one
 * Organization, checking hosted billing read-only status first and propagating
 * any execution failure so `pg-boss` retries with backoff and metrics record
 * `outcome: "failed"`.
 */
export const runSunsetPolicyForOrganization = (
  organizationId: OrganizationId
) =>
  Effect.gen(function* executeSunsetPolicyForOrg() {
    if (yield* isOrganizationIdBillingReadOnly(organizationId)) {
      return null;
    }

    const policies = yield* SunsetPolicies;

    const targets = yield* resolveOrgPostCommitDispatchTargets(
      organizationId
    ).pipe(
      Effect.catchCause(() =>
        Effect.succeed({
          shouldEmitAutomationTriggers: true,
          shouldEmitSunsetWebhooks: true,
        } satisfies OrgPostCommitDispatchTargets)
      )
    );

    return yield* policies.executeForOrganization(organizationId, {
      onBatchCommitted: (batch) =>
        dispatchBatchPostCommitEffects(organizationId, targets, batch),
    });
  });

const SUNSET_DISPATCH_PAGE_SIZE = 100;

const collectEnabledSunsetOrganizationIds = (
  policies: SunsetPolicies["Service"]
) =>
  Effect.gen(function* pageEnabledSunsetOrgs() {
    const all: OrganizationId[] = [];
    const seen = new Set<OrganizationId>();
    let after: OrganizationId | undefined;

    for (;;) {
      const page = yield* policies.listEnabledOrganizationIds(
        after === undefined
          ? { limit: SUNSET_DISPATCH_PAGE_SIZE }
          : { after, limit: SUNSET_DISPATCH_PAGE_SIZE }
      );

      if (page.length === 0) {
        break;
      }

      let added = 0;

      for (const organizationId of page) {
        if (!seen.has(organizationId)) {
          seen.add(organizationId);
          all.push(organizationId);
          added += 1;
        }
      }

      if (added === 0 || page.length < SUNSET_DISPATCH_PAGE_SIZE) {
        break;
      }

      after = page.at(-1);
    }

    return all;
  });

/**
 * Lightweight daily scheduler coordinator: lists enabled Organizations in
 * bounded keyset pages and fans out one `RunSunsetPolicyForOrganization` job
 * per Organization onto the concurrent `run-sunset-policy-org` queue. Any
 * listing or enqueue failure propagates cleanly so `pg-boss` retries the
 * scheduler tick.
 */
export const dispatchDueSunsetPolicies = Effect.gen(
  function* fanOutDueSunsetPolicies() {
    const policies = yield* SunsetPolicies;
    const queue = yield* Queue;
    const seen = new Set<OrganizationId>();
    let after: OrganizationId | undefined;
    let organizationsDispatched = 0;

    for (;;) {
      const page = yield* policies.listEnabledOrganizationIds(
        after === undefined
          ? { limit: SUNSET_DISPATCH_PAGE_SIZE }
          : { after, limit: SUNSET_DISPATCH_PAGE_SIZE }
      );

      if (page.length === 0) {
        break;
      }

      const fresh: OrganizationId[] = [];

      for (const organizationId of page) {
        if (!seen.has(organizationId)) {
          seen.add(organizationId);
          fresh.push(organizationId);
        }
      }

      if (fresh.length === 0) {
        break;
      }

      yield* queue.enqueue(
        fresh.map(
          (organizationId) =>
            new RunSunsetPolicyForOrganization({ organizationId })
        )
      );

      organizationsDispatched += fresh.length;

      if (page.length < SUNSET_DISPATCH_PAGE_SIZE) {
        break;
      }

      after = page.at(-1);
    }

    return {
      organizationsDispatched,
    };
  }
);

/**
 * Executes enabled Automated Sunset Policies across every active Organization
 * in-process (used by direct callers/tests). One Organization's failure is
 * logged and isolated so remaining Organizations still run.
 */
export const runDueSunsetPolicies = Effect.gen(
  function* executeAllEnabledSunsetPolicies() {
    const policies = yield* SunsetPolicies;

    const organizationIds =
      yield* collectEnabledSunsetOrganizationIds(policies);

    let runsExecuted = 0;
    let totalWarned = 0;
    let totalSunsetted = 0;
    let failedOrganizations = 0;

    for (const organizationId of organizationIds) {
      const outcome = yield* runSunsetPolicyForOrganization(
        organizationId
      ).pipe(
        Effect.map((run) => ({ failed: false as const, run })),
        Effect.catchCause((cause) =>
          Effect.logError("Sunset policy run failed for organization").pipe(
            Effect.annotateLogs({
              detail: scrubLogText(String(cause)),
              organizationId,
            }),
            Effect.as({ failed: true as const, run: null })
          )
        )
      );

      if (outcome.failed) {
        failedOrganizations += 1;
      } else if (outcome.run !== null) {
        runsExecuted += 1;
        totalWarned += outcome.run.warnedCount;
        totalSunsetted += outcome.run.sunsettedCount;
      }
    }

    return {
      failedOrganizations,
      organizationsChecked: organizationIds.length,
      runsExecuted,
      totalSunsetted,
      totalWarned,
    };
  }
);
