import { loadBlocksDocument } from "@mailquilt/core";
import type {
  Automation,
  AutomationDraft,
  AutomationId,
  AutomationRunId,
  AutomationSendStep,
  AutomationSimulationRequest,
  AutomationStep,
  AutomationTestSendRequest,
  AutomationVersionId,
  BrandKit,
  ProviderConnectionId,
  SmtpConnection,
} from "@repo/domain";
import {
  applyUtmParametersToHtml,
  applyUtmParametersToText,
  AutomationArchived,
  automationDraftBytes,
  AutomationInvalidDefinition,
  AutomationNotPublishable,
  CampaignHtml,
  campaignHtmlBytes,
  findUnresolvedAutomationReference,
  hasLiquidSyntax,
  MAX_AUTOMATION_DRAFT_BYTES,
  MAX_AUTOMATION_STEPS,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_TEMPLATE_CONTENT_BYTES,
  normalizePreheaderText,
  normalizeUtmConfig,
  postalAddressLine,
  ProviderConnectionNotFound,
  renderMarkdownEmailHtml,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  renderMergeTagsText,
  resolveEffectiveTrackingConsent,
  SendFailed,
  TemplateDocument,
  templateContentBytes,
  TEST_EMAIL_LIMIT,
  TestEmailSent,
  TrackingDomainRequired,
  validateAutomationDefinition,
  withFooterHtml,
  withFooterText,
  withPreheaderHtml,
} from "@repo/domain";
import {
  Cause,
  DateTime,
  Duration,
  Effect,
  Option,
  Result,
  Schema,
} from "effect";
import type { Types } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import {
  isOrganizationBillingReadOnly,
  recordHostedAcceptedSend,
  requireSoftBufferVolumeAvailable,
} from "../billing/billing.ts";
import {
  BatchDeferred,
  BatchStillSending,
} from "../campaigns/campaign-errors.ts";
import {
  compileAutomationStepTemplate,
  renderCompiledAutomationEmail,
} from "../campaigns/campaign-render.ts";
import { marketingHeaders, unsubscribeUrl } from "../campaigns/unsubscribe.ts";
import {
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
} from "../instance/instance-config.ts";
import {
  newConfirmationClaimId,
  SendConfirmationEmail,
} from "../lists/list-jobs.ts";
import { preferencesUrl } from "../lists/preferences-link.ts";
import type { ApprovalCommitGuard } from "../mcp/mcp-ports.ts";
import { scrubLogText } from "../observability/log-scrub.ts";
import { captureTelemetry } from "../observability/telemetry-port.ts";
import { currentOrganizationId } from "../organizations/current-organization.ts";
import {
  Organizations,
  requireOrganizationNotSuspended,
} from "../organizations/organizations.ts";
import {
  resolvePublicPagesOrigin,
  verifiedPublicPagesDomainOf,
} from "../organizations/public-pages-domain.ts";
import { enqueueOutboundWebhookEvent } from "../outbound-webhooks/outbound-webhooks.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import type { OutgoingEmail } from "../providers/provider-port.ts";
import {
  CREDENTIAL_RELOAD_WAIT_THRESHOLD,
  sendingRateOf,
  sendThrough,
} from "../providers/provider.ts";
import {
  signSmtpFeedbackToken,
  SMTP_FEEDBACK_HEADER,
} from "../providers/smtp/smtp-feedback-token.ts";
import { buildSmtpBounceEnvelope } from "../providers/smtp/smtp-verp.ts";
import { enqueueProviderSuppressionSync } from "../providers/suppression-sync-service.ts";
import { asQueuedFor, Queue, QUEUE_RETRIES } from "../queue/queue.ts";
import { Scheduler } from "../queue/scheduler.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import {
  requireReadySendingDomain,
  requireReadySendingDomainCached,
} from "../sending-domains/sending-domains.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import { plainTextOf } from "../shared/plain-text.ts";
import { AdvanceAutomationRun } from "./advance-automation-run.ts";
import { emitAutomationTrigger } from "./automation-triggers.ts";
import { Automations } from "./automations-port.ts";
import type {
  AutomationRunFilter,
  LoadedAutomationRun,
  SendStepClaimResult,
} from "./automations-port.ts";

export { Automations } from "./automations-port.ts";

export type {
  AutomationDeliveryInteractionSignal,
  AutomationRunFilter,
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
} from "./automations-port.ts";

const MINUTE_MILLIS = 60_000;

const AUTOMATION_TEST_EMAIL_RULE = {
  max: TEST_EMAIL_LIMIT.max,
  window: Duration.minutes(TEST_EMAIL_LIMIT.minutes),
};

const AUTOMATION_UNREADABLE_CREDENTIALS = new SendFailed({
  detail:
    "The provider connection's credentials couldn't be read. Enter them again.",
  reason: "auth",
});

const requireValidDraftDefinition = (
  definition: AutomationDraft["definition"]
) => {
  const result = validateAutomationDefinition(definition);

  if (!result.ok) {
    return Effect.fail(
      new AutomationInvalidDefinition({ message: result.message })
    );
  }

  return Effect.void;
};

const requireValidPublishDefinition = (
  definition: AutomationDraft["definition"]
) => {
  const result = validateAutomationDefinition(definition, {
    requireSteps: true,
  });

  if (!result.ok) {
    return definition.steps.length === 0
      ? Effect.fail(new AutomationNotPublishable({ message: result.message }))
      : Effect.fail(
          new AutomationInvalidDefinition({ message: result.message })
        );
  }

  return Effect.void;
};

const sendStepsOf = (steps: readonly AutomationStep[]) =>
  steps.filter((step): step is AutomationSendStep => step.kind === "send");

/** Lists every Automation in the Organization. */
export const listAutomations = Effect.gen(function* listOrgAutomations() {
  const automations = yield* Automations;

  return yield* automations.list();
});

/** Returns one Automation with its editable draft and latest published version. */
export const getAutomation = (id: AutomationId) =>
  Effect.gen(function* getOrgAutomation() {
    const automations = yield* Automations;

    return yield* automations.get(id);
  });

const decodeTemplateDocument = Schema.decodeUnknownOption(TemplateDocument);

interface AutomationBrandKitState {
  readonly brandKit: BrandKit | null;
  readonly name: string | null;
}

const EMPTY_AUTOMATION_BRAND_KIT_STATE: AutomationBrandKitState = {
  brandKit: null,
  name: null,
};

const loadOptionalAutomationBrandKit = Effect.gen(
  function* readOptionalAutomationBrandKit() {
    const organizations = yield* Effect.serviceOption(Organizations);

    if (
      Option.isNone(organizations) ||
      organizations.value.brandKitState === undefined
    ) {
      return EMPTY_AUTOMATION_BRAND_KIT_STATE;
    }

    const state = yield* organizations.value.brandKitState;

    return Option.match(state, {
      onNone: () => EMPTY_AUTOMATION_BRAND_KIT_STATE,
      onSome: (value) => value,
    });
  }
);

const loadOptionalPublicPagesOrigin = Effect.map(
  Effect.serviceOption(PublicPagesUrl),
  Option.match({
    onNone: () => null,
    onSome: (url) => url.origin,
  })
);

const normalizeMarkdownSendStep = (
  step: Extract<
    AutomationDraft["definition"]["steps"][number],
    { readonly kind: "send" }
  >,
  brand: AutomationBrandKitState,
  publicPagesOrigin?: string | null
) => {
  const preheader = step.preheader ?? null;
  const utmConfig = normalizeUtmConfig(step.utmConfig);

  if (
    step.markdown === undefined ||
    step.markdown === null ||
    step.markdown.trim().length === 0
  ) {
    return Effect.fail(
      new AutomationInvalidDefinition({
        message: `Send step "${step.id}" uses Markdown format and requires Markdown content.`,
      })
    );
  }

  if (step.document !== undefined && step.document !== null) {
    return Effect.fail(
      new AutomationInvalidDefinition({
        message: `Send step "${step.id}" cannot combine Markdown content with a visual editor document.`,
      })
    );
  }

  const compiledHtml = renderMarkdownEmailHtml(step.markdown, {
    brandKit: brand.brandKit,
    organizationName: brand.name,
    publicPagesOrigin,
  });

  if (campaignHtmlBytes(compiledHtml) > MAX_CAMPAIGN_HTML_BYTES) {
    return Effect.fail(
      new AutomationInvalidDefinition({
        message: `Send step "${step.id}" rendered Markdown HTML is too large to save. Keep it under 256 KB.`,
      })
    );
  }

  if (
    templateContentBytes({
      html: compiledHtml,
      markdown: step.markdown,
      text: step.text,
    }) > MAX_TEMPLATE_CONTENT_BYTES
  ) {
    return Effect.fail(
      new AutomationInvalidDefinition({
        message: `Send step "${step.id}" email content is too large to save. Keep the combined content under 900 KB.`,
      })
    );
  }

  return Effect.succeed({
    ...step,
    document: null,
    format: "markdown" as const,
    html: CampaignHtml.make(compiledHtml),
    markdown: step.markdown,
    preheader,
    utmConfig,
  } satisfies AutomationSendStep);
};

const normalizeHtmlSendStep = (
  step: Extract<
    AutomationDraft["definition"]["steps"][number],
    { readonly kind: "send" }
  >
) => {
  const preheader = step.preheader ?? null;
  const utmConfig = normalizeUtmConfig(step.utmConfig);

  if (step.html === undefined) {
    return Effect.fail(
      new AutomationInvalidDefinition({
        message: `Send step "${step.id}" requires email HTML content.`,
      })
    );
  }

  if (step.markdown !== undefined && step.markdown !== null) {
    return Effect.fail(
      new AutomationInvalidDefinition({
        message: `Send step "${step.id}" uses HTML format and cannot include Markdown source.`,
      })
    );
  }

  if (step.document === undefined || step.document === null) {
    return Effect.succeed({
      ...step,
      document: null,
      format: "html" as const,
      html: step.html,
      markdown: null,
      preheader,
      utmConfig,
    } satisfies AutomationSendStep);
  }

  const loaded = loadBlocksDocument(step.document);

  if (!loaded.ok) {
    return Effect.fail(
      new AutomationInvalidDefinition({
        message: `Send step "${step.id}" has an invalid Mailquilt editor document: ${loaded.reason}`,
      })
    );
  }

  const decoded = decodeTemplateDocument(loaded.document);

  if (Option.isNone(decoded)) {
    return Effect.fail(
      new AutomationInvalidDefinition({
        message: `Send step "${step.id}" has an invalid Mailquilt editor document.`,
      })
    );
  }

  if (
    templateContentBytes({
      document: decoded.value,
      html: step.html,
      text: step.text,
    }) > MAX_TEMPLATE_CONTENT_BYTES
  ) {
    return Effect.fail(
      new AutomationInvalidDefinition({
        message: `Send step "${step.id}" email content is too large to save. Keep the combined document, HTML, and plain text under 900 KB.`,
      })
    );
  }

  return Effect.succeed({
    ...step,
    document: decoded.value,
    format: "html" as const,
    html: step.html,
    markdown: null,
    preheader,
    utmConfig,
  } satisfies AutomationSendStep);
};

const normalizeAutomationDraft = (draft: AutomationDraft) =>
  Effect.gen(function* normalizeDraftSteps() {
    yield* requireValidDraftDefinition(draft.definition);

    const needsBrandKit = draft.definition.steps.some(
      (step) => step.kind === "send" && step.format === "markdown"
    );

    const brand = needsBrandKit
      ? yield* loadOptionalAutomationBrandKit
      : EMPTY_AUTOMATION_BRAND_KIT_STATE;

    const publicPagesOrigin = needsBrandKit
      ? yield* loadOptionalPublicPagesOrigin
      : null;

    const normalizedSteps: AutomationStep[] = [];

    for (const step of draft.definition.steps) {
      if (step.kind === "wait_for_event") {
        normalizedSteps.push(
          step.condition.kind === "event_recorded"
            ? {
                ...step,
                condition: {
                  ...step.condition,
                  propertyFilter: step.condition.propertyFilter ?? null,
                },
              }
            : {
                ...step,
                condition: step.condition,
              }
        );
        continue;
      }

      if (step.kind !== "send") {
        normalizedSteps.push(step);
        continue;
      }

      const normalizedSend =
        (step.format ?? "html") === "markdown"
          ? yield* normalizeMarkdownSendStep(step, brand, publicPagesOrigin)
          : yield* normalizeHtmlSendStep(step);

      normalizedSteps.push(normalizedSend);
    }

    const normalizedGoal =
      draft.definition.goal === undefined || draft.definition.goal === null
        ? null
        : {
            conditions: draft.definition.goal.conditions.map((condition) => ({
              ...condition,
              propertyFilter: condition.propertyFilter ?? null,
            })),
          };

    const normalizedDraft = {
      ...draft,
      definition: {
        ...draft.definition,
        goal: normalizedGoal,
        steps: normalizedSteps,
      },
    } satisfies AutomationDraft;

    if (automationDraftBytes(normalizedDraft) > MAX_AUTOMATION_DRAFT_BYTES) {
      return yield* new AutomationInvalidDefinition({
        message:
          "The automation draft is too large to save after compiling Markdown email HTML. Keep the combined definition under 4 MB.",
      });
    }

    return normalizedDraft;
  });

/** Creates a new draft Automation after validating its acyclic DAG and references. */
export const createAutomation = (draft: AutomationDraft) =>
  Effect.gen(function* createOrgAutomation() {
    const normalized = yield* normalizeAutomationDraft(draft);
    const automations = yield* Automations;

    return yield* automations.create(normalized);
  });

/**
 * Updates an Automation's editable draft without mutating any published
 * version. In-flight Runs stay pinned to the version they started on (ADR 0026).
 */
export const updateAutomation = (id: AutomationId, draft: AutomationDraft) =>
  Effect.gen(function* updateOrgAutomation() {
    const normalized = yield* normalizeAutomationDraft(draft);
    const automations = yield* Automations;

    return yield* automations.update(id, normalized);
  });

/** Deletes a draft Automation that has never been published. */
export const deleteAutomation = (id: AutomationId) =>
  Effect.gen(function* deleteOrgAutomation() {
    const automations = yield* Automations;

    return yield* automations.remove(id);
  });

const MAX_PUBLISH_ATTEMPTS = 3;

/**
 * Publishes an Automation: validates its DAG, checks Sending Domain DNS
 * (15-min cache per ADR 0025/0026) and Organization postal address / tracking
 * domain requirements when Send Steps exist, freezes a new immutable
 * `automation_versions` row, and sets `status = 'active'`.
 */
export const publishAutomation = <E = never>(
  id: AutomationId,
  approval?: ApprovalCommitGuard<Automation, E>
) =>
  Effect.gen(function* publishOrgAutomation() {
    const automations = yield* Automations;
    const organizations = yield* Organizations;
    const { hosted } = yield* DeploymentMode;
    const maxAttempts = approval === undefined ? MAX_PUBLISH_ATTEMPTS : 1;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const existing = yield* automations.get(id);

      if (existing.status === "archived") {
        return yield* new AutomationArchived();
      }

      if (approval !== undefined) {
        yield* approval.verifyDigest(existing);
      }

      yield* requireValidPublishDefinition(existing.draftDefinition);

      const unresolved = findUnresolvedAutomationReference(
        existing.draftDefinition
      );

      if (unresolved !== null) {
        return yield* new AutomationNotPublishable({ message: unresolved });
      }

      const sends = sendStepsOf(existing.draftDefinition.steps);
      const checkedDomains = new Set<string>();

      if (sends.length > 0) {
        const anyTracking = sends.some(
          (step) => step.trackOpens || step.trackClicks
        );

        if (hosted && anyTracking) {
          const trackingState = yield* organizations.trackingDomain;

          if (
            Option.isNone(trackingState) ||
            trackingState.value.domain === null ||
            trackingState.value.verifiedAt === null
          ) {
            return yield* new TrackingDomainRequired();
          }
        }

        for (const step of sends) {
          if (step.fromEmail === null) {
            return yield* new AutomationNotPublishable({
              message: `Choose a verified from address for send step "${step.id}" before publishing.`,
            });
          }

          const domain = step.fromEmail
            .slice(step.fromEmail.lastIndexOf("@") + 1)
            .toLowerCase();

          if (!checkedDomains.has(domain)) {
            checkedDomains.add(domain);
            yield* requireReadySendingDomainCached(step.fromEmail);
          }
        }
      }

      const published = yield* automations.publish(id, {
        approval,
        checkedDraftUpdatedAt: existing.updatedAt,
        checkedFromDomains: [...checkedDomains],
        hosted,
      });

      if (published._tag === "published") {
        if (existing.status === "draft") {
          const organizationId = yield* currentOrganizationId;
          const user = yield* Effect.serviceOption(CurrentUser);

          yield* captureTelemetry({
            event: "automation_activated",
            organizationId,
            properties: { via: "publish" },
            userId: hosted && Option.isSome(user) ? user.value.id : undefined,
          });
        }

        return published.automation;
      }

      if (approval !== undefined) {
        return yield* approval.onTargetChanged;
      }
    }

    return yield* new AutomationNotPublishable({
      message:
        "This automation was edited while publishing. Review your changes and publish again.",
    });
  });

/** Pauses an active Automation: halts new Triggers and freezes waiting Runs. */
export const pauseAutomation = (id: AutomationId) =>
  Effect.gen(function* pauseOrgAutomation() {
    const automations = yield* Automations;

    return yield* automations.pause(id);
  });

/** Resumes a paused Automation: re-activates Triggers and reschedules or catches up paused Runs. */
export const resumeAutomation = (id: AutomationId) =>
  Effect.gen(function* resumeOrgAutomation() {
    const automations = yield* Automations;
    const queue = yield* Queue;
    const scheduler = yield* Scheduler;
    const organizationId = yield* currentOrganizationId;
    const now = yield* DateTime.now;

    const resumed = yield* automations.resume(id, now, (resumedRuns) =>
      Effect.gen(function* scheduleResumedRuns() {
        const immediate: AdvanceAutomationRun[] = [];

        const scheduled: {
          readonly at: DateTime.Utc;
          readonly message: AdvanceAutomationRun;
        }[] = [];

        for (const run of resumedRuns) {
          const msg = new AdvanceAutomationRun({
            expectedStepId: run.currentStepId,
            expectedWakeAt: run.wakeAt,
            organizationId,
            runId: run.runId,
          });

          if (run.wakeAt !== null && DateTime.isGreaterThan(run.wakeAt, now)) {
            scheduled.push({ at: run.wakeAt, message: msg });
          } else {
            immediate.push(msg);
          }
        }

        if (scheduled.length > 0) {
          if (
            Object.hasOwn(scheduler, "scheduleMany") &&
            scheduler.scheduleMany !== undefined
          ) {
            yield* scheduler.scheduleMany(scheduled);
          } else {
            for (const entry of scheduled) {
              yield* scheduler.schedule(entry.message, entry.at);
            }
          }
        }

        if (immediate.length > 0) {
          yield* queue.enqueue(immediate);
        }
      })
    );

    if (resumed.transitioned) {
      const deployment = yield* Effect.serviceOption(DeploymentMode);
      const user = yield* Effect.serviceOption(CurrentUser);

      yield* captureTelemetry({
        event: "automation_activated",
        organizationId,
        properties: { via: "resume" },
        userId:
          Option.isSome(deployment) &&
          deployment.value.hosted &&
          Option.isSome(user)
            ? user.value.id
            : undefined,
      });
    }

    return resumed.automation;
  });

/** Archives an Automation: stops Triggers permanently and exits waiting/paused Runs cleanly. */
export const archiveAutomation = (id: AutomationId) =>
  Effect.gen(function* archiveOrgAutomation() {
    const automations = yield* Automations;

    return yield* automations.archive(id);
  });

/** Returns one cursor-paged page of Runs for an Automation, newest first (ADR 0008). */
export const listAutomationRuns = (
  automationId: AutomationId,
  filter: AutomationRunFilter
) =>
  Effect.gen(function* listOrgAutomationRuns() {
    const automations = yield* Automations;

    return yield* automations.listRuns(automationId, filter);
  });

/** Returns the executed Step history of one Automation Run. */
export const getAutomationRunSteps = (
  automationId: AutomationId,
  runId: AutomationRunId
) =>
  Effect.gen(function* getOrgAutomationRunSteps() {
    const automations = yield* Automations;

    return yield* automations.getRunSteps(automationId, runId);
  });

/** Returns per-step aggregate counts for one published version of an Automation. */
export const getAutomationStepCounts = (
  automationId: AutomationId,
  versionId?: AutomationVersionId
) =>
  Effect.gen(function* getOrgAutomationStepCounts() {
    const automations = yield* Automations;

    return yield* automations.getStepCounts(automationId, versionId);
  });

/** Runs a read-only dry-run trace of an Automation for one Contact. */
export const simulateAutomation = (
  automationId: AutomationId,
  request: typeof AutomationSimulationRequest.Type
) =>
  Effect.gen(function* simulateOrgAutomation() {
    const automations = yield* Automations;

    return yield* automations.simulate(automationId, request);
  });

const pickOptionalField = <T>(
  override: T | null | undefined,
  saved: T | null | undefined
) => (override === undefined ? (saved ?? null) : override);

const resolveEffectiveTestFormat = (
  request: typeof AutomationTestSendRequest.Type,
  step: AutomationSendStep | undefined
) => {
  if (request.format !== undefined) {
    return request.format;
  }

  if (request.markdown !== undefined && request.markdown !== null) {
    return "markdown" as const;
  }

  if (request.html !== undefined) {
    return "html" as const;
  }

  return step?.format ?? "html";
};

const resolveTestSendHtml = (
  request: typeof AutomationTestSendRequest.Type,
  step: AutomationSendStep | undefined,
  organization: {
    readonly brandKit: BrandKit | null;
    readonly name: string;
  }
) => {
  if (
    request.format === "html" &&
    request.markdown !== undefined &&
    request.markdown !== null
  ) {
    return Effect.fail(
      new AutomationInvalidDefinition({
        message: "HTML test sends cannot include Markdown source.",
      })
    );
  }

  if (resolveEffectiveTestFormat(request, step) !== "markdown") {
    return Effect.succeed(request.html ?? step?.html);
  }

  const effectiveMarkdown =
    request.markdown === undefined
      ? (step?.markdown ?? null)
      : request.markdown;

  if (effectiveMarkdown === null || effectiveMarkdown.trim().length === 0) {
    return Effect.fail(
      new AutomationInvalidDefinition({
        message:
          "Save this Send email step or provide Markdown content to send a test.",
      })
    );
  }

  return loadOptionalPublicPagesOrigin.pipe(
    Effect.flatMap((publicPagesOrigin) => {
      const compiledHtml = renderMarkdownEmailHtml(effectiveMarkdown, {
        brandKit: organization.brandKit,
        organizationName: organization.name,
        publicPagesOrigin,
      });

      if (campaignHtmlBytes(compiledHtml) > MAX_CAMPAIGN_HTML_BYTES) {
        return Effect.fail(
          new AutomationInvalidDefinition({
            message:
              "The rendered Markdown HTML is too large to send. Keep it under 256 KB.",
          })
        );
      }

      return Effect.succeed(compiledHtml);
    })
  );
};

const resolveTestSendInput = (
  steps: readonly AutomationStep[],
  request: typeof AutomationTestSendRequest.Type,
  organization: {
    readonly brandKit: BrandKit | null;
    readonly name: string;
  }
) =>
  Effect.gen(function* buildTestSendInput() {
    const step = steps.find((candidate) => candidate.id === request.stepId);

    if (step !== undefined && step.kind !== "send") {
      return yield* new AutomationInvalidDefinition({
        message: "Select a Send email step to send a test.",
      });
    }

    const rawHtml = yield* resolveTestSendHtml(request, step, organization);
    const fromEmail = request.fromEmail ?? step?.fromEmail ?? undefined;
    const rawSubject = request.subject ?? step?.subject;

    if (
      fromEmail === undefined ||
      rawSubject === undefined ||
      rawHtml === undefined
    ) {
      return yield* new AutomationInvalidDefinition({
        message:
          "Save this Send email step or provide fromEmail, subject, and html to send a test.",
      });
    }

    return {
      fromEmail,
      fromName: pickOptionalField(request.fromName, step?.fromName),
      rawHtml,
      rawPreheader: pickOptionalField(request.preheader, step?.preheader),
      rawSubject,
      rawText: pickOptionalField(request.text, step?.text),
      replyTo: pickOptionalField(request.replyTo, step?.replyTo),
      requestedConnectionId: pickOptionalField(
        request.providerConnectionId,
        step?.providerConnectionId
      ),
      utmConfig: step?.utmConfig ?? null,
    };
  });

/**
 * Sends a test copy of an Automation `send` step through its configured
 * Provider Connection (or the Organization's default for Campaigns). Defaults
 * the recipient to the signed-in user's email when called over a session, and
 * allows optional content/sender overrides for unsaved builder edits.
 */
export const sendAutomationStepTest = (
  automationId: AutomationId,
  request: typeof AutomationTestSendRequest.Type
) =>
  Effect.gen(function* sendTestForAutomationStep() {
    yield* requireOrganizationNotSuspended;

    const organizations = yield* Organizations;
    const organization = yield* organizations.current;
    const userOption = yield* Effect.serviceOption(CurrentUser);

    const rateKey = Option.isSome(userOption)
      ? `test-email:user:${userOption.value.id}`
      : `test-email:org:${organization.id}`;

    yield* consumeRateLimit(rateKey, AUTOMATION_TEST_EMAIL_RULE);

    const recipient =
      request.to ?? (Option.isSome(userOption) ? userOption.value.email : null);

    if (recipient === null) {
      return yield* new AutomationInvalidDefinition({
        message: "Provide a recipient email address to send a test email.",
      });
    }

    const automations = yield* Automations;
    const connections = yield* ProviderConnections;
    const automation = yield* automations.get(automationId);

    const {
      fromEmail,
      fromName,
      rawHtml,
      rawPreheader,
      rawSubject,
      rawText,
      replyTo,
      requestedConnectionId,
      utmConfig,
    } = yield* resolveTestSendInput(
      automation.draftDefinition.steps,
      request,
      organization
    );

    yield* requireReadySendingDomain(fromEmail);

    const connectionId = yield* resolveProviderConnectionId(
      requestedConnectionId,
      automation.providerConnectionId
    );

    if (connectionId === null) {
      return yield* new ProviderConnectionNotFound();
    }

    const opened = yield* connections
      .withCredentials(connectionId)
      .pipe(
        Effect.catchTag("CredentialsUnreadable", () =>
          Effect.fail(AUTOMATION_UNREADABLE_CREDENTIALS)
        )
      );

    const mergeContext = {
      email: recipient,
      event: request.eventProperties,
      fields: {},
    };

    const verifiedCustomPublicPages = verifiedPublicPagesDomainOf(organization);
    const publicUrlOpt = yield* Effect.serviceOption(PublicUrl);
    const publicPagesUrlOpt = yield* Effect.serviceOption(PublicPagesUrl);
    const testSendInternalOrigins = new Set<string>();

    if (Option.isSome(publicUrlOpt)) {
      testSendInternalOrigins.add(publicUrlOpt.value.origin);
    }

    if (Option.isSome(publicPagesUrlOpt)) {
      testSendInternalOrigins.add(publicPagesUrlOpt.value.origin);
    }

    if (
      organization.trackingDomain !== null &&
      organization.trackingDomainVerifiedAt !== null
    ) {
      testSendInternalOrigins.add(`https://${organization.trackingDomain}`);
    }

    if (verifiedCustomPublicPages !== null) {
      testSendInternalOrigins.add(`https://${verifiedCustomPublicPages}`);
    }

    const renderedBody = applyUtmParametersToHtml(
      renderMergeTagsHtml(rawHtml, mergeContext),
      utmConfig,
      testSendInternalOrigins.size === 0
        ? undefined
        : { internalOrigins: testSendInternalOrigins }
    );

    const renderedSubject = renderMergeTagsSubject(rawSubject, mergeContext);

    const renderedPreheader =
      rawPreheader === null
        ? null
        : normalizePreheaderText(
            renderMergeTagsSubject(rawPreheader, mergeContext)
          );

    const subject = renderedSubject.startsWith("[Test]")
      ? renderedSubject
      : `[Test] ${renderedSubject}`;

    const footer = {
      addressLine:
        organization.postalAddress === null
          ? null
          : postalAddressLine(organization.name, organization.postalAddress),
      legalFooter: organization.legalFooter,
      locale: organization.recipientLocale,
      preferencesUrl: "#preferences-preview",
      unsubscribeUrl: "#unsubscribe-preview",
    };

    const plainBody =
      rawText === null
        ? plainTextOf(renderedBody)
        : applyUtmParametersToText(
            renderMergeTagsText(rawText, mergeContext),
            utmConfig,
            testSendInternalOrigins === undefined
              ? undefined
              : { internalOrigins: testSendInternalOrigins }
          );

    const email: Types.Mutable<OutgoingEmail> = {
      from: {
        email: fromEmail,
        name: fromName,
      },
      html: withPreheaderHtml(
        withFooterHtml(renderedBody, footer),
        renderedPreheader
      ),
      stream: "broadcast",
      subject,
      text: withFooterText(plainBody, footer),
      to: recipient,
    };

    if (replyTo !== null) {
      email.replyTo = replyTo;
    }

    const sent = yield* sendThrough(opened, email).pipe(
      Effect.catchTags({
        SendBounced: ({ failed }) => Effect.fail(failed),
        SendDeferred: ({ failed }) => Effect.fail(failed),
      })
    );

    return new TestEmailSent({ messageId: sent.messageId });
  });

const computeWakeAt = (
  now: DateTime.Utc,
  schedule: Extract<AutomationStep, { readonly kind: "wait" }>["schedule"]
) => {
  if (schedule.kind === "until") {
    return schedule.until;
  }

  if (schedule.unit === "minutes") {
    return DateTime.addDuration(now, Duration.minutes(schedule.amount));
  }

  if (schedule.unit === "hours") {
    return DateTime.addDuration(now, Duration.hours(schedule.amount));
  }

  return DateTime.addDuration(now, Duration.days(schedule.amount));
};

const resolveProviderConnectionId = (
  stepConnectionId: ProviderConnectionId | null,
  automationConnectionId: ProviderConnectionId | null
) =>
  Effect.gen(function* resolveConnection() {
    const preferred = stepConnectionId ?? automationConnectionId;

    if (preferred !== null) {
      return preferred;
    }

    const connections = yield* ProviderConnections;
    const all = yield* connections.all;
    const campaignDefault = all.find((item) => item.defaultForCampaigns);

    return campaignDefault?.id ?? null;
  });

const verifySendingDomainForStep = (
  run: LoadedAutomationRun,
  step: AutomationSendStep,
  attempt: number
) =>
  Effect.gen(function* checkStepDomain() {
    const automations = yield* Automations;

    if (step.fromEmail === null) {
      yield* automations.recordSendStepFailed({
        claimedByCaller: false,
        detail: "Send step has no configured sender address.",
        automationId: run.automationId,
        runId: run.runId,
        stepId: step.id,
        versionId: run.versionId,
      });

      return false;
    }

    const domainCheck = yield* requireReadySendingDomainCached(
      step.fromEmail
    ).pipe(
      Effect.as({ _tag: "ok" as const }),
      Effect.catchTags({
        DnsLookupFailed: () =>
          Effect.succeed({
            _tag: "dns_error" as const,
            detail: "DNS lookup failed.",
          }),
        SendingDomainNotReady: (error) =>
          Effect.succeed({
            _tag: "domain_blocked" as const,
            detail: `Sending domain "${error.domain}" failed DKIM or DMARC verification.`,
          }),
        SendingDomainRequired: (error) =>
          Effect.succeed({
            _tag: "domain_blocked" as const,
            detail: `Sending domain "${error.domain}" is not configured for this organization.`,
          }),
      })
    );

    if (domainCheck._tag === "dns_error") {
      if (attempt <= QUEUE_RETRIES) {
        return yield* new BatchDeferred();
      }

      yield* automations.recordSendStepFailed({
        automationId: run.automationId,
        claimedByCaller: false,
        detail: `Sending domain DNS lookup failed: ${domainCheck.detail}`,
        runId: run.runId,
        stepId: step.id,
        versionId: run.versionId,
      });

      return false;
    }

    if (domainCheck._tag === "domain_blocked") {
      yield* automations.recordSendStepFailed({
        automationId: run.automationId,
        claimedByCaller: false,
        detail: domainCheck.detail,
        runId: run.runId,
        stepId: step.id,
        versionId: run.versionId,
      });

      return false;
    }

    return true;
  });

const buildAutomationStepEmail = (
  run: LoadedAutomationRun,
  step: AutomationSendStep,
  claim: Extract<SendStepClaimResult, { readonly _tag: "claimed" }>,
  hosted: boolean,
  smtpConnection: SmtpConnection | null
) =>
  Effect.gen(function* renderAutomationStepEmail() {
    const organizationId = yield* currentOrganizationId;
    const defaultPublicOrigin = (yield* PublicPagesUrl).origin;

    const recipientPublicOrigin = resolvePublicPagesOrigin(
      defaultPublicOrigin,
      claim
    );

    const unsubscribe = yield* unsubscribeUrl(
      {
        automationRunId: run.runId,
        automationStepId: step.id,
        contactId: run.contactId,
        organizationId,
      },
      recipientPublicOrigin
    );

    const preferences = yield* preferencesUrl(
      {
        contactId: run.contactId,
        organizationId,
      },
      recipientPublicOrigin
    );

    const addressLine =
      claim.postalAddress === null
        ? null
        : postalAddressLine(claim.organizationName, claim.postalAddress);

    const canTrack =
      !hosted ||
      (claim.trackingDomain !== null &&
        claim.trackingDomainVerifiedAt !== null);

    let effectiveHtml = step.html;
    let cacheKey = `${organizationId}:${run.versionId}:${step.id}`;

    if (
      step.format === "markdown" &&
      step.markdown !== undefined &&
      step.markdown !== null
    ) {
      const brandKit =
        claim.brandKit === undefined
          ? (yield* loadOptionalAutomationBrandKit).brandKit
          : claim.brandKit;

      effectiveHtml = renderMarkdownEmailHtml(step.markdown, {
        brandKit,
        organizationName: claim.organizationName,
        publicPagesOrigin: defaultPublicOrigin,
      });

      const brandKey = JSON.stringify({
        brandKit,
        organizationName: claim.organizationName,
        publicPagesOrigin: defaultPublicOrigin,
      });

      cacheKey = `${organizationId}:${run.versionId}:${step.id}:${brandKey}`;
    }

    const compiledTemplate = yield* compileAutomationStepTemplate({
      cacheKey,
      canTrack,
      html: effectiveHtml,
      preheader: step.preheader,
      publicPagesDomain: verifiedPublicPagesDomainOf(claim),
      subject: step.subject,
      text: step.text,
      trackClicks: step.trackClicks,
      trackingDomain: claim.trackingDomain,
      trackOpens: step.trackOpens,
      utmConfig: step.utmConfig ?? null,
    });

    const effectiveTracking = resolveEffectiveTrackingConsent({
      clickProfilingAllowed: claim.clickProfilingAllowed,
      openPixelAllowed: claim.openPixelAllowed,
      trackingPrivacyProfile: claim.trackingPrivacyProfile,
    });

    const rendered = yield* renderCompiledAutomationEmail(compiledTemplate, {
      addressLine,
      automationRunId: run.runId,
      automationStepId: step.id,
      clickAllowed: effectiveTracking.clickAllowed,
      contactId: run.contactId,
      email: claim.contactEmail,
      event: run.triggerContext.eventProperties,
      fields: claim.contactFields,
      legalFooter: claim.legalFooter,
      locale: claim.recipientLocale,
      openAllowed: effectiveTracking.openAllowed,
      organizationId,
      preferencesUrl: preferences,
      unsubscribeUrl: unsubscribe,
    });

    const listIdScope =
      run.trigger.kind === "list_joined" && run.trigger.listId !== null
        ? run.trigger.listId
        : run.automationId;

    const { fromEmail } = step;

    if (fromEmail === null) {
      return yield* Effect.die(
        new Error(`Published send step "${step.id}" is missing fromEmail`)
      );
    }

    const baseHeaders = marketingHeaders({
      displayName: claim.organizationName,
      fromEmail,
      organizationId,
      scopeId: listIdScope,
      unsubscribeUrl: unsubscribe,
    });

    const target = {
      automationRunId: run.runId,
      automationStepId: step.id,
      contactId: run.contactId,
      kind: "automation" as const,
    };

    const headers =
      smtpConnection === null
        ? baseHeaders
        : {
            ...baseHeaders,
            [SMTP_FEEDBACK_HEADER]: yield* signSmtpFeedbackToken(
              organizationId,
              target
            ),
          };

    const email: Types.Mutable<OutgoingEmail> = {
      from: {
        email: fromEmail,
        name: step.fromName,
      },
      headers,
      html: rendered.html,
      stream: "broadcast",
      subject: rendered.subject,
      text: rendered.text,
      to: claim.contactEmail,
    };

    if (smtpConnection !== null) {
      const envelopeFrom = yield* buildSmtpBounceEnvelope(
        organizationId,
        smtpConnection,
        target
      );

      if (envelopeFrom !== undefined) {
        email.envelopeFrom = envelopeFrom;
      }
    }

    if (step.replyTo !== null) {
      email.replyTo = step.replyTo;
    }

    return email;
  });

const hasLiquidTag = (value: string | null | undefined) =>
  value !== undefined && value !== null && hasLiquidSyntax(value);

const sendStepNeedsContactFields = (step: AutomationSendStep) =>
  hasLiquidTag(step.html) ||
  hasLiquidTag(step.markdown) ||
  hasLiquidTag(step.subject) ||
  hasLiquidTag(step.preheader) ||
  hasLiquidTag(step.text);

const executeSendStep = (
  run: LoadedAutomationRun,
  step: AutomationSendStep,
  attempt: number
) =>
  Effect.gen(function* runSendStep() {
    const automations = yield* Automations;
    const connections = yield* ProviderConnections;
    const { hosted } = yield* DeploymentMode;

    const preflight = yield* automations.preflightSendStep({
      automationId: run.automationId,
      contactId: run.contactId,
      runId: run.runId,
      stepId: step.id,
      trigger: run.trigger,
      versionId: run.versionId,
    });

    if (preflight._tag === "already_executed") {
      yield* automations.advancePastExecutedStep({
        nextStepId: step.nextStepId,
        runId: run.runId,
        stepId: step.id,
      });

      return step.nextStepId !== null;
    }

    if (preflight._tag === "in_flight") {
      return yield* new BatchStillSending();
    }

    if (preflight._tag !== "ready") {
      return false;
    }

    const domainReady = yield* verifySendingDomainForStep(run, step, attempt);

    if (!domainReady) {
      return false;
    }

    const ensureSendStepVolumeAvailable = requireSoftBufferVolumeAvailable.pipe(
      Effect.as(true),
      Effect.catchTag("PlanVolumeLimitReached", (failure) =>
        automations
          .recordSendStepFailed({
            automationId: run.automationId,
            claimedByCaller: false,
            detail:
              failure.scope === "organization" &&
              failure.limit !== null &&
              failure.limit === failure.allowance
                ? "This organization's monthly hard send cap was reached. Ask the billing account owner to adjust the cap in Billing, or wait for the next billing period."
                : "Monthly plan send volume soft buffer (110%) reached. Upgrade your plan or wait for the next billing period.",
            runId: run.runId,
            stepId: step.id,
            versionId: run.versionId,
          })
          .pipe(Effect.as(false))
      )
    );

    const volumeAllowed = yield* ensureSendStepVolumeAvailable;

    if (!volumeAllowed) {
      return false;
    }

    const connectionId = yield* resolveProviderConnectionId(
      step.providerConnectionId,
      run.automationProviderConnectionId
    );

    if (connectionId === null) {
      yield* automations.recordSendStepFailed({
        automationId: run.automationId,
        claimedByCaller: false,
        detail: "No provider connection is configured for this send step.",
        runId: run.runId,
        stepId: step.id,
        versionId: run.versionId,
      });

      return false;
    }

    const loadConnection = (id: ProviderConnectionId) =>
      connections.withCredentials(id).pipe(
        Effect.map((opened) => ({ _tag: "ready" as const, opened })),
        Effect.catchTags({
          CredentialsUnreadable: () =>
            Effect.succeed({
              _tag: "unavailable" as const,
              detail: "The provider connection's credentials couldn't be read.",
            }),
          ProviderConnectionNotFound: () =>
            Effect.succeed({
              _tag: "unavailable" as const,
              detail: "The provider connection was removed.",
            }),
        })
      );

    const initial = yield* loadConnection(connectionId);

    if (initial._tag === "unavailable") {
      yield* automations.recordSendStepFailed({
        automationId: run.automationId,
        claimedByCaller: false,
        detail: initial.detail,
        runId: run.runId,
        stepId: step.id,
        versionId: run.versionId,
      });

      return false;
    }

    const rate = yield* sendingRateOf(initial.opened);
    let waited = false;
    let shouldReloadCredentials = false;

    if (Option.isSome(rate)) {
      const interval = Duration.millis(MINUTE_MILLIS / rate.value);
      const now = yield* DateTime.now;

      const slot = yield* connections.takeSendSlot(
        initial.opened.connection.id,
        interval,
        now
      );

      if (Option.isNone(slot)) {
        yield* automations.recordSendStepFailed({
          automationId: run.automationId,
          claimedByCaller: false,
          detail: "The provider connection was removed.",
          runId: run.runId,
          stepId: step.id,
          versionId: run.versionId,
        });

        return false;
      }

      const reserved = yield* DateTime.now;

      if (DateTime.isGreaterThan(slot.value, reserved)) {
        const waitDuration = DateTime.distance(reserved, slot.value);

        if (Duration.toMillis(waitDuration) > 0) {
          yield* Effect.sleep(waitDuration);
          waited = true;
          shouldReloadCredentials = Duration.isGreaterThanOrEqualTo(
            waitDuration,
            CREDENTIAL_RELOAD_WAIT_THRESHOLD
          );
        }
      }
    }

    if (waited) {
      if (yield* isOrganizationBillingReadOnly) {
        return false;
      }

      if (!(yield* ensureSendStepVolumeAvailable)) {
        return false;
      }
    }

    let active = initial.opened;

    if (shouldReloadCredentials) {
      const reloaded = yield* loadConnection(connectionId);

      if (reloaded._tag === "unavailable") {
        yield* automations.recordSendStepFailed({
          automationId: run.automationId,
          claimedByCaller: false,
          detail: reloaded.detail,
          runId: run.runId,
          stepId: step.id,
          versionId: run.versionId,
        });

        return false;
      }

      active = reloaded.opened;
    }

    // WARNING: Claim only after rate-limit sleeping (ADR 0018) and keep the release guard attached until sendThrough starts so interrupts/defects during render never leak a waiting claim.
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* claimBuildAndSend() {
        const claim = yield* automations.claimSendStep({
          automationId: run.automationId,
          contactId: run.contactId,
          loadContactFields: sendStepNeedsContactFields(step),
          runId: run.runId,
          stepId: step.id,
          trigger: run.trigger,
          versionId: run.versionId,
        });

        if (claim._tag === "already_executed") {
          yield* automations.advancePastExecutedStep({
            nextStepId: step.nextStepId,
            runId: run.runId,
            stepId: step.id,
          });

          return step.nextStepId !== null;
        }

        if (claim._tag === "in_flight") {
          return yield* new BatchStillSending();
        }

        if (claim._tag !== "claimed") {
          return false;
        }

        let sendStarted = false;

        const sendOutcome = yield* restore(
          Effect.gen(function* buildAndSend() {
            const email = yield* buildAutomationStepEmail(
              run,
              step,
              claim,
              hosted,
              active.provider === "smtp" ? active.connection : null
            );

            sendStarted = true;

            return yield* Effect.result(sendThrough(active, email));
          })
        ).pipe(
          Effect.onError(() =>
            sendStarted
              ? Effect.void
              : automations.releaseSendStepClaim({
                  runId: run.runId,
                  stepId: step.id,
                })
          )
        );

        if (Result.isFailure(sendOutcome)) {
          const error = sendOutcome.failure;

          if (error._tag === "SendDeferred") {
            if (attempt <= QUEUE_RETRIES) {
              return yield* automations
                .releaseSendStepClaim({
                  runId: run.runId,
                  stepId: step.id,
                })
                .pipe(Effect.andThen(Effect.fail(new BatchDeferred())));
            }

            return yield* automations
              .recordSendStepFailed({
                automationId: run.automationId,
                claimedByCaller: true,
                detail: error.failed.detail,
                runId: run.runId,
                stepId: step.id,
                versionId: run.versionId,
              })
              .pipe(Effect.as(false));
          }

          if (error._tag === "SendBounced") {
            return yield* automations
              .recordSendStepFailed({
                automationId: run.automationId,
                claimedByCaller: true,
                detail: error.failed.detail,
                runId: run.runId,
                stepId: step.id,
                syncBounce: {
                  contactEmail: claim.contactEmail,
                  contactId: run.contactId,
                  kind: error.kind,
                },
                versionId: run.versionId,
              })
              .pipe(
                Effect.andThen(
                  enqueueOutboundWebhookEvent("email.bounced", {
                    automationRunId: run.runId,
                    automationStepId: step.id,
                    contactId: run.contactId,
                    kind: error.kind,
                    recipient: claim.contactEmail,
                    source: "automation",
                  })
                ),
                Effect.andThen(
                  error.kind === "hard-bounce"
                    ? currentOrganizationId.pipe(
                        Effect.flatMap((organizationId) =>
                          enqueueProviderSuppressionSync(
                            organizationId,
                            "hard-bounce",
                            [claim.contactEmail]
                          )
                        )
                      )
                    : Effect.void
                ),
                Effect.as(false)
              );
          }

          return yield* automations
            .recordSendStepFailed({
              automationId: run.automationId,
              claimedByCaller: true,
              detail: error.detail,
              runId: run.runId,
              stepId: step.id,
              versionId: run.versionId,
            })
            .pipe(Effect.as(false));
        }

        const sent = sendOutcome.success;
        const sentAt = yield* DateTime.now;

        const advanced = yield* automations.recordSendStepSent({
          automationId: run.automationId,
          contactEmail: claim.contactEmail,
          contactId: run.contactId,
          nextStepId: step.nextStepId,
          providerMessageId: sent.messageId,
          runId: run.runId,
          sentAt,
          stepId: step.id,
          versionId: run.versionId,
        });

        const organizationId = yield* currentOrganizationId;

        yield* recordHostedAcceptedSend.pipe(
          catchNonInterruptCause((cause) =>
            Effect.logWarning(
              "Failed to record hosted send usage after automation send committed",
              {
                automationId: run.automationId,
                cause: scrubLogText(Cause.pretty(cause)),
                organizationId,
                runId: run.runId,
                stepId: step.id,
              }
            )
          )
        );

        return advanced;
      })
    );
  });

const advanceWaitingRun = (
  run: LoadedAutomationRun,
  step: AutomationStep,
  message: AdvanceAutomationRun,
  iteration: number
) =>
  Effect.gen(function* resumeWaitingRun() {
    const automations = yield* Automations;
    const now = yield* DateTime.now;

    if (iteration === 0 && message.expectedWakeAt !== null) {
      if (
        run.wakeAt === null ||
        DateTime.toEpochMillis(run.wakeAt) !==
          DateTime.toEpochMillis(message.expectedWakeAt)
      ) {
        return false;
      }
    } else if (run.wakeAt !== null && DateTime.isGreaterThan(run.wakeAt, now)) {
      return false;
    }

    if (step.kind === "wait_for_event") {
      if (automations.completeWaitForEventTimeout === undefined) {
        return false;
      }

      const transitioned = yield* automations.completeWaitForEventTimeout({
        expectedWakeAt: run.wakeAt,
        runId: run.runId,
        stepId: step.id,
        timeoutStepId: step.timeoutStepId,
        versionId: run.versionId,
      });

      return transitioned && step.timeoutStepId !== null;
    }

    const nextStepId = step.kind === "wait" ? step.nextStepId : null;

    const transitioned = yield* automations.completeWaitStep({
      expectedWakeAt: run.wakeAt,
      nextStepId,
      runId: run.runId,
      stepId: step.id,
      versionId: run.versionId,
    });

    return transitioned && nextStepId !== null;
  });

const executeWaitForEventStep = (
  run: LoadedAutomationRun,
  step: Extract<AutomationStep, { readonly kind: "wait_for_event" }>,
  organizationId: AdvanceAutomationRun["organizationId"]
) =>
  Effect.gen(function* runWaitForEventStep() {
    const automations = yield* Automations;

    if (automations.enterWaitForEventStep === undefined) {
      return false;
    }

    const scheduler = yield* Scheduler;
    const now = yield* DateTime.now;
    const timeoutAt = computeWakeAt(now, step.timeout);

    const entered = yield* automations.enterWaitForEventStep(
      {
        automationId: run.automationId,
        condition: step.condition,
        contactId: run.contactId,
        matchedStepId: step.matchedStepId,
        runId: run.runId,
        stepId: step.id,
        timeoutAt,
        timeoutStepId: step.timeoutStepId,
        versionId: run.versionId,
      },
      () =>
        scheduler.schedule(
          new AdvanceAutomationRun({
            expectedStepId: step.id,
            expectedWakeAt: timeoutAt,
            organizationId,
            runId: run.runId,
          }),
          timeoutAt
        )
    );

    if (entered._tag === "matched" || entered._tag === "missing_delivery") {
      return entered.nextStepId !== null;
    }

    return false;
  });

const executeListStep = (
  run: LoadedAutomationRun,
  step: Extract<
    AutomationStep,
    { readonly kind: "add_to_list" } | { readonly kind: "remove_from_list" }
  >
) =>
  Effect.gen(function* runListStep() {
    const automations = yield* Automations;

    if (automations.executeListStep === undefined || step.listId === null) {
      return false;
    }

    const { listId } = step;
    const queueOption = yield* Effect.serviceOption(Queue);
    const organizationId = yield* currentOrganizationId;

    const outcome = yield* automations.executeListStep(
      {
        action: step.kind === "add_to_list" ? "add" : "remove",
        automationId: run.automationId,
        contactId: run.contactId,
        listId,
        nextStepId: step.nextStepId,
        runId: run.runId,
        stepId: step.id,
        versionId: run.versionId,
      },
      step.kind === "add_to_list" && Option.isSome(queueOption)
        ? () =>
            Effect.gen(function* enqueueAutoConfirmation() {
              const claimId = yield* newConfirmationClaimId;

              yield* queueOption.value.enqueue([
                new SendConfirmationEmail({
                  claimId,
                  contactId: run.contactId,
                  listId,
                  organizationId,
                }),
              ]);
            })
        : undefined
    );

    if (
      step.kind === "add_to_list" &&
      outcome._tag === "applied" &&
      outcome.changed &&
      outcome.pendingConfirmation !== true
    ) {
      yield* emitAutomationTrigger(
        {
          contactId: run.contactId,
          kind: "list_joined",
          listId,
        },
        {
          hopDepth: run.hopDepth + 1,
          sourceAutomationId: run.automationId,
        }
      );
    }

    if (
      step.kind === "remove_from_list" &&
      outcome._tag === "applied" &&
      outcome.changed &&
      outcome.contactEmail !== undefined
    ) {
      yield* enqueueOutboundWebhookEvent("contact.unsubscribed", {
        contactId: run.contactId,
        email: outcome.contactEmail,
        listId,
      });
    }

    return step.nextStepId !== null;
  });

const executeAbSplitStep = (
  run: LoadedAutomationRun,
  step: Extract<AutomationStep, { readonly kind: "ab_split" }>
) =>
  Effect.gen(function* runAbSplitStep() {
    const automations = yield* Automations;

    if (automations.executeAbSplitStep === undefined) {
      return false;
    }

    const outcome = yield* automations.executeAbSplitStep({
      automationId: run.automationId,
      pathAStepId: step.pathAStepId,
      pathBStepId: step.pathBStepId,
      percentageA: step.percentageA,
      runId: run.runId,
      stepId: step.id,
      versionId: run.versionId,
    });

    return outcome.transitioned && outcome.nextStepId !== null;
  });

const executeWaitStep = (
  run: LoadedAutomationRun,
  step: Extract<AutomationStep, { readonly kind: "wait" }>,
  organizationId: AdvanceAutomationRun["organizationId"]
) =>
  Effect.gen(function* runWaitStep() {
    const automations = yield* Automations;
    const scheduler = yield* Scheduler;
    const now = yield* DateTime.now;
    const wakeAt = computeWakeAt(now, step.schedule);

    if (!DateTime.isGreaterThan(wakeAt, now)) {
      const advanced = yield* automations.completeStepAndAdvance({
        automationId: run.automationId,
        detail: "Wait time already elapsed.",
        nextStepId: step.nextStepId,
        runId: run.runId,
        status: "completed",
        stepId: step.id,
        versionId: run.versionId,
      });

      return advanced && step.nextStepId !== null;
    }

    yield* automations.enterWaitStep(
      {
        automationId: run.automationId,
        runId: run.runId,
        stepId: step.id,
        versionId: run.versionId,
        wakeAt,
      },
      () =>
        scheduler.schedule(
          new AdvanceAutomationRun({
            expectedStepId: step.id,
            expectedWakeAt: wakeAt,
            organizationId,
            runId: run.runId,
          }),
          wakeAt
        )
    );

    return false;
  });

const executeBranchStep = (
  run: LoadedAutomationRun,
  step: Extract<AutomationStep, { readonly kind: "branch" }>
) =>
  Effect.gen(function* runBranchStep() {
    const automations = yield* Automations;

    const matched = yield* automations.evaluateBranchCondition({
      condition: step.condition,
      contactId: run.contactId,
      runId: run.runId,
      triggerContext: run.triggerContext,
    });

    const nextStepId = matched ? step.yesStepId : step.noStepId;

    const advanced = yield* automations.completeStepAndAdvance({
      automationId: run.automationId,
      detail: matched ? "yes" : "no",
      nextStepId,
      runId: run.runId,
      status: "completed",
      stepId: step.id,
      versionId: run.versionId,
    });

    return advanced && nextStepId !== null;
  });

const executeTagStep = (
  run: LoadedAutomationRun,
  step: Extract<
    AutomationStep,
    { readonly kind: "add_tag" } | { readonly kind: "remove_tag" }
  >
) =>
  Effect.gen(function* runTagStep() {
    if (step.tagId === null) {
      return false;
    }

    const { tagId } = step;
    const automations = yield* Automations;

    const outcome = yield* automations.executeTagStep({
      action: step.kind === "add_tag" ? "add" : "remove",
      automationId: run.automationId,
      contactId: run.contactId,
      nextStepId: step.nextStepId,
      runId: run.runId,
      stepId: step.id,
      tagId,
      versionId: run.versionId,
    });

    if (outcome._tag === "applied" && outcome.changed) {
      yield* emitAutomationTrigger(
        {
          contactId: run.contactId,
          kind: step.kind === "add_tag" ? "tag_added" : "tag_removed",
          tagId,
        },
        {
          hopDepth: run.hopDepth + 1,
          sourceAutomationId: run.automationId,
        }
      );
    }

    return step.nextStepId !== null;
  });

const executeUpdateFieldStep = (
  run: LoadedAutomationRun,
  step: Extract<AutomationStep, { readonly kind: "update_field" }>
) =>
  Effect.gen(function* runUpdateFieldStep() {
    if (step.fieldKey === null) {
      return false;
    }

    const { fieldKey } = step;
    const automations = yield* Automations;

    const outcome = yield* automations.executeUpdateFieldStep({
      automationId: run.automationId,
      contactId: run.contactId,
      fieldKey,
      nextStepId: step.nextStepId,
      runId: run.runId,
      stepId: step.id,
      value: step.value,
      versionId: run.versionId,
    });

    if (outcome._tag === "applied" && outcome.changed) {
      yield* emitAutomationTrigger(
        {
          contactId: run.contactId,
          fieldKey,
          kind: "field_changed",
          value: step.value,
        },
        {
          hopDepth: run.hopDepth + 1,
          sourceAutomationId: run.automationId,
        }
      );
    }

    return step.nextStepId !== null;
  });

const executeRunningStep = (
  run: LoadedAutomationRun,
  step: AutomationStep,
  message: AdvanceAutomationRun,
  attempt: number
) => {
  if (step.kind === "exit") {
    return Effect.gen(function* runExitStep() {
      const automations = yield* Automations;

      yield* automations.completeExitStep({
        automationId: run.automationId,
        runId: run.runId,
        stepId: step.id,
        versionId: run.versionId,
      });

      return false;
    });
  }

  if (step.kind === "wait") {
    return executeWaitStep(run, step, message.organizationId);
  }

  if (step.kind === "wait_for_event") {
    return executeWaitForEventStep(run, step, message.organizationId);
  }

  if (step.kind === "branch") {
    return executeBranchStep(run, step);
  }

  if (step.kind === "ab_split") {
    return executeAbSplitStep(run, step);
  }

  if (step.kind === "add_tag" || step.kind === "remove_tag") {
    return executeTagStep(run, step);
  }

  if (step.kind === "add_to_list" || step.kind === "remove_from_list") {
    return executeListStep(run, step);
  }

  if (step.kind === "update_field") {
    return executeUpdateFieldStep(run, step);
  }

  return executeSendStep(run, step, attempt);
};

const isRunnableStatus = (status: LoadedAutomationRun["status"]) =>
  status === "running" || status === "waiting";

/**
 * Advances one Automation Run (`aur_…`) from its current Step, executing
 * synchronous Steps in a bounded loop until the Run hits a `wait` Step
 * (scheduled via `pg-boss` `startAfter`), an `exit` Step, completion, pause,
 * or failure (ADR 0026).
 */
export const advanceAutomationRun = (
  message: AdvanceAutomationRun,
  attempt: number
) =>
  Effect.gen(function* advanceRun() {
    const organizations = yield* Organizations;

    if (
      (yield* organizations.isSuspended) ||
      (yield* isOrganizationBillingReadOnly)
    ) {
      return;
    }

    const automations = yield* Automations;

    for (let iteration = 0; iteration <= MAX_AUTOMATION_STEPS; iteration += 1) {
      const loaded = yield* automations.loadRun(message.runId);

      if (Option.isNone(loaded)) {
        return;
      }

      const run = loaded.value;

      if (
        run.automationStatus !== "active" ||
        !isRunnableStatus(run.status) ||
        run.currentStepId === null
      ) {
        return;
      }

      // WARNING: on retries (`attempt > 1`), a prior attempt may have advanced a running Run into a Send Step before failing with BatchDeferred or BatchStillSending, so only enforce expectedStepId for waiting Runs or fresh first attempts.
      if (
        iteration === 0 &&
        message.expectedStepId !== null &&
        (run.status === "waiting" || attempt <= 1) &&
        run.currentStepId !== message.expectedStepId
      ) {
        return;
      }

      const step = run.steps.find(
        (candidate) => candidate.id === run.currentStepId
      );

      if (step === undefined) {
        return;
      }

      const shouldContinue =
        run.status === "waiting"
          ? yield* advanceWaitingRun(run, step, message, iteration)
          : yield* executeRunningStep(run, step, message, attempt);

      if (!shouldContinue) {
        return;
      }
    }
  }).pipe(asQueuedFor(message));
