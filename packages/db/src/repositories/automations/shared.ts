import type {
  AutomationDefinition,
  AutomationDraft,
  AutomationId,
  AutomationStep,
  BranchComparisonOperator,
  OrganizationId,
  StepId,
} from "@repo/domain";
import {
  Automation,
  AutomationDefinitionSchema,
  AutomationDraftSchema,
  AutomationGoalSchema,
  AutomationInvalidDefinition,
  AutomationNotFound,
  AutomationNotPublishable,
  AutomationRun,
  AutomationRunPage,
  AutomationRunStatusSchema,
  AutomationRunStep,
  AutomationSimulationResult,
  AutomationStatusSchema,
  AutomationStepCount,
  AutomationStepSchema,
  AutomationSummary,
  AutomationTriggerContextSchema,
  AutomationTriggerSchema,
  AutomationVersion,
  CampaignHtml,
  collectAutomationReferences,
  ContactFieldNotFound,
  ContactFieldTypeSchema,
  EventPropertyFilterSchema,
  findUnresolvedAutomationReference,
  ListNotFound,
  normalizeUtmConfig,
  PostalAddressRequired,
  ProviderConnectionNotFound,
  renderMarkdownEmailHtml,
  TagNotFound,
  TrackingDomainRequired,
  validateAutomationDefinition,
} from "@repo/domain";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Schema } from "effect";

import { makeJsonbCodec } from "../../helpers/jsonb-codec.ts";
import {
  automations,
  automationStepCounts,
  automationVersions,
  contactFields,
  lists,
  providerConnections,
  tags,
} from "../../schema.ts";

const decodeAutomation = Schema.decodeUnknownEffect(Automation);

export const decodeAutomationSummary =
  Schema.decodeUnknownEffect(AutomationSummary);

const decodeAutomationVersion = Schema.decodeUnknownEffect(AutomationVersion);

const AutomationTriggerJson = makeJsonbCodec(AutomationTriggerSchema);

const AutomationStepsJson = makeJsonbCodec(
  AutomationDraftSchema.fields.definition.fields.steps
);

const AutomationDefinitionJson = makeJsonbCodec(
  AutomationDraftSchema.fields.definition
);

const AutomationTriggerContextJson = makeJsonbCodec(
  AutomationTriggerContextSchema
);

const AutomationGoalJson = makeJsonbCodec(Schema.NullOr(AutomationGoalSchema));

const EventPropertyFilterJson = makeJsonbCodec(
  Schema.NullOr(EventPropertyFilterSchema)
);

export const decodeAutomationTrigger = AutomationTriggerJson.decode;

export const encodeAutomationTriggerJson = AutomationTriggerJson.encode;

export const decodeAutomationGoal = AutomationGoalJson.decode;

export const encodeAutomationGoalJson = AutomationGoalJson.encode;

export const decodeEventPropertyFilter = EventPropertyFilterJson.decode;

export const encodeEventPropertyFilterJson = EventPropertyFilterJson.encode;

export const encodeAutomationStepsJson = AutomationStepsJson.encode;

export const encodeAutomationDefinitionJson = AutomationDefinitionJson.encode;

export const decodeAutomationSteps = AutomationStepsJson.decode;

export const decodeNormalizedSteps = Schema.decodeUnknownEffect(
  Schema.Array(AutomationStepSchema)
);

export const decodeAutomationRun = Schema.decodeUnknownEffect(AutomationRun);

export const decodeAutomationRunPage =
  Schema.decodeUnknownEffect(AutomationRunPage);

export const decodeAutomationRunSteps = Schema.decodeUnknownEffect(
  Schema.Array(AutomationRunStep)
);

export const decodeAutomationStepCounts = Schema.decodeUnknownEffect(
  Schema.Array(AutomationStepCount)
);

export const decodeAutomationSimulationResult = Schema.decodeUnknownEffect(
  AutomationSimulationResult
);

export const decodeAutomationDefinition = AutomationDefinitionJson.decode;

export const decodeNormalizedDefinition = Schema.decodeUnknownEffect(
  AutomationDefinitionSchema
);

export const decodeAutomationStatus = Schema.decodeUnknownEffect(
  AutomationStatusSchema
);

export const decodeAutomationRunStatus = Schema.decodeUnknownEffect(
  AutomationRunStatusSchema
);

export const decodeAutomationTriggerContext =
  AutomationTriggerContextJson.decode;

export const encodeAutomationTriggerContextJson =
  AutomationTriggerContextJson.encode;

export const decodeContactFieldType = Schema.decodeUnknownEffect(
  ContactFieldTypeSchema
);

const isString = Schema.is(Schema.String);
const isNumber = Schema.is(Schema.Number);

export const normalizeDraftSteps = (
  steps: AutomationDraft["definition"]["steps"]
) =>
  steps.map((step) => {
    if (step.kind === "send") {
      const format = step.format ?? "html";

      if (format === "markdown") {
        const markdown = step.markdown ?? null;
        let { html } = step;

        if (html === undefined) {
          if (markdown === null) {
            throw new Error(
              "Markdown send step is missing both markdown and html content."
            );
          }

          html = CampaignHtml.make(renderMarkdownEmailHtml(markdown));
        }

        return {
          ...step,
          document: null,
          format: "markdown" as const,
          html,
          markdown,
          preheader: step.preheader ?? null,
          utmConfig: normalizeUtmConfig(step.utmConfig),
        };
      }

      if (step.html === undefined) {
        throw new Error("HTML send step is missing html content.");
      }

      return {
        ...step,
        document: step.document ?? null,
        format: "html" as const,
        html: step.html,
        markdown: null,
        preheader: step.preheader ?? null,
        utmConfig: normalizeUtmConfig(step.utmConfig),
      };
    }

    if (step.kind === "wait_for_event") {
      return step.condition.kind === "event_recorded"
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
          };
    }

    return step;
  }) satisfies AutomationStep[];

const normalizeDraftGoal = (goal: AutomationDraft["definition"]["goal"]) => {
  if (goal === undefined || goal === null) {
    return null;
  }

  return {
    conditions: goal.conditions.map((condition) => ({
      ...condition,
      propertyFilter: condition.propertyFilter ?? null,
    })),
  };
};

export const normalizeDraftDefinition = (
  definition: AutomationDraft["definition"]
) =>
  ({
    ...definition,
    goal: normalizeDraftGoal(definition.goal),
    steps: normalizeDraftSteps(definition.steps),
  }) satisfies AutomationDefinition;

export const toNullableUtc = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

export type ScalarValue = string | number | boolean | null | undefined;

export const equalScalars = (left: ScalarValue, right: ScalarValue) => {
  if (isString(left) && isString(right)) {
    return left.toLowerCase() === right.toLowerCase();
  }

  return left === right;
};

const toComparableNumber = (value: string | number | boolean) => {
  if (isNumber(value)) {
    return Number.isFinite(value) ? value : null;
  }

  if (isString(value)) {
    const trimmed = value.trim();

    if (trimmed.length === 0) {
      return null;
    }

    const parsed = Number(trimmed);

    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
};

const applyOrderedOperator = <T extends string | number>(
  left: T,
  operator: "gt" | "gte" | "lt" | "lte",
  right: T
) => {
  if (operator === "gt") {
    return left > right;
  }

  if (operator === "gte") {
    return left >= right;
  }

  if (operator === "lt") {
    return left < right;
  }

  return left <= right;
};

export const compareOrdered = (
  actual: string | number | boolean,
  operator: "gt" | "gte" | "lt" | "lte",
  expected: string | number | boolean
) => {
  if (isNumber(actual) || isNumber(expected)) {
    const left = toComparableNumber(actual);
    const right = toComparableNumber(expected);

    if (left === null || right === null) {
      return false;
    }

    return applyOrderedOperator(left, operator, right);
  }

  if (isString(actual) && isString(expected)) {
    return applyOrderedOperator(actual, operator, expected);
  }

  return false;
};

export const compareScalar = (
  actual: ScalarValue,
  operator: BranchComparisonOperator,
  expected: string | number | boolean | null
) => {
  if (operator === "is_set") {
    return actual !== null && actual !== undefined && actual !== "";
  }

  if (operator === "is_empty") {
    return actual === null || actual === undefined || actual === "";
  }

  if (actual === null || actual === undefined || expected === null) {
    return false;
  }

  if (operator === "eq") {
    return equalScalars(actual, expected);
  }

  if (operator === "neq") {
    return !equalScalars(actual, expected);
  }

  if (operator === "contains") {
    return String(actual)
      .toLowerCase()
      .includes(String(expected).toLowerCase());
  }

  return compareOrdered(actual, operator, expected);
};

export const validatePublishDraftForOrg = (
  draft: AutomationDefinition,
  org: {
    readonly postalAddress: string | null;
    readonly trackingDomain: string | null;
    readonly trackingDomainVerifiedAt: Date | null;
  },
  options: {
    readonly checkedFromDomains: readonly string[];
    readonly hosted: boolean;
  }
) =>
  Effect.gen(function* checkPublishDraft() {
    const validation = validateAutomationDefinition(draft, {
      requireSteps: true,
    });

    if (!validation.ok) {
      if (draft.steps.length === 0) {
        return yield* new AutomationNotPublishable({
          message: validation.message,
        });
      }

      return yield* new AutomationInvalidDefinition({
        message: validation.message,
      });
    }

    if (draft.entryStepId === null) {
      return yield* new AutomationNotPublishable({
        message: "Choose an entry step before publishing this automation.",
      });
    }

    const unresolved = findUnresolvedAutomationReference(draft);

    if (unresolved !== null) {
      return yield* new AutomationNotPublishable({
        message: unresolved,
      });
    }

    const sendSteps = draft.steps.filter((step) => step.kind === "send");
    const checkedDomains = new Set(options.checkedFromDomains);

    for (const step of sendSteps) {
      if (step.fromEmail === null) {
        return yield* new AutomationNotPublishable({
          message: `Choose a verified from address for send step "${step.id}" before publishing.`,
        });
      }

      const domain = step.fromEmail
        .slice(step.fromEmail.lastIndexOf("@") + 1)
        .toLowerCase();

      if (!checkedDomains.has(domain)) {
        return { _tag: "draft_changed" as const };
      }
    }

    if (sendSteps.length > 0 && org.postalAddress === null) {
      return yield* new PostalAddressRequired();
    }

    const anyTracking = sendSteps.some(
      (step) => step.trackOpens || step.trackClicks
    );

    if (
      options.hosted &&
      anyTracking &&
      (org.trackingDomain === null || org.trackingDomainVerifiedAt === null)
    ) {
      return yield* new TrackingDomainRequired();
    }

    return { _tag: "ok" as const, entryStepId: draft.entryStepId };
  });

export const persistPublishedVersion = (
  db: EffectPgDatabase,
  input: {
    readonly automationId: AutomationId;
    readonly draft: AutomationDefinition;
    readonly entryStepId: StepId;
    readonly organization: OrganizationId;
    readonly versionId: string;
  }
) =>
  Effect.gen(function* writePublishedVersion() {
    const { rows: maxRows } = yield* db
      .execute<{ readonly max_version: number }>(sql`
        select coalesce(max(version_number), 0)::int as max_version
        from automation_versions
        where organization_id = ${input.organization}
          and automation_id = ${input.automationId}
      `)
      .pipe(Effect.orDie);

    const versionNumber = (maxRows[0]?.max_version ?? 0) + 1;

    const encodedSteps = yield* encodeAutomationStepsJson(
      input.draft.steps
    ).pipe(Effect.orDie);

    const encodedTrigger = yield* encodeAutomationTriggerJson(
      input.draft.trigger
    ).pipe(Effect.orDie);

    const normalizedGoal = normalizeDraftGoal(input.draft.goal);

    const encodedGoal =
      normalizedGoal === null
        ? null
        : yield* encodeAutomationGoalJson(normalizedGoal).pipe(Effect.orDie);

    yield* db
      .insert(automationVersions)
      .values({
        automationId: input.automationId,
        entryStepId: input.entryStepId,
        goal: encodedGoal,
        id: input.versionId,
        organizationId: input.organization,
        steps: encodedSteps,
        trigger: encodedTrigger,
        versionNumber,
      })
      .pipe(Effect.orDie);

    if (input.draft.steps.length > 0) {
      yield* db
        .insert(automationStepCounts)
        .values(
          input.draft.steps.map((step) => ({
            automationId: input.automationId,
            entered: 0,
            exited: 0,
            failed: 0,
            organizationId: input.organization,
            sent: 0,
            stepId: step.id,
            versionId: input.versionId,
            waiting: 0,
          }))
        )
        .pipe(Effect.orDie);
    }

    yield* db
      .update(automations)
      .set({
        publishedVersionId: input.versionId,
        status: sql`case when ${automations.status} = 'paused' then 'paused' else 'active' end`,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(automations.organizationId, input.organization),
          eq(automations.id, input.automationId)
        )
      )
      .pipe(Effect.orDie);
  });

export const verifyReferences = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  definition: AutomationDefinition,
  automationProviderConnectionId: string | null,
  requireSendProvider: boolean
) =>
  Effect.gen(function* checkAutomationRefs() {
    const refs = collectAutomationReferences(definition);

    if (refs.listIds.length > 0) {
      const sortedListIds = [...refs.listIds].toSorted();

      const foundLists = yield* db
        .select({ id: lists.id })
        .from(lists)
        .where(
          and(
            eq(lists.organizationId, organization),
            inArray(lists.id, sortedListIds)
          )
        )
        .orderBy(asc(lists.id))
        .for("key share")
        .pipe(Effect.orDie);

      if (foundLists.length !== sortedListIds.length) {
        return yield* new ListNotFound();
      }
    }

    if (refs.tagIds.length > 0) {
      const sortedTagIds = [...refs.tagIds].toSorted();

      const foundTags = yield* db
        .select({ id: tags.id })
        .from(tags)
        .where(
          and(
            eq(tags.organizationId, organization),
            inArray(tags.id, sortedTagIds)
          )
        )
        .orderBy(asc(tags.id))
        .for("key share")
        .pipe(Effect.orDie);

      if (foundTags.length !== sortedTagIds.length) {
        return yield* new TagNotFound();
      }
    }

    if (refs.fieldKeys.length > 0) {
      const sortedFieldKeys = [...refs.fieldKeys].toSorted();

      const foundFields = yield* db
        .select({ key: contactFields.key })
        .from(contactFields)
        .where(
          and(
            eq(contactFields.organizationId, organization),
            inArray(contactFields.key, sortedFieldKeys)
          )
        )
        .orderBy(asc(contactFields.key))
        .for("key share")
        .pipe(Effect.orDie);

      if (foundFields.length !== sortedFieldKeys.length) {
        return yield* new ContactFieldNotFound();
      }
    }

    const connectionIds = new Set(refs.providerConnectionIds);

    if (automationProviderConnectionId !== null) {
      connectionIds.add(automationProviderConnectionId);
    }

    if (connectionIds.size > 0) {
      const idArray = [...connectionIds].toSorted();

      const foundConnections = yield* db
        .select({ id: providerConnections.id })
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.organizationId, organization),
            inArray(providerConnections.id, idArray)
          )
        )
        .orderBy(asc(providerConnections.id))
        .for("key share")
        .pipe(Effect.orDie);

      if (foundConnections.length !== idArray.length) {
        return yield* new ProviderConnectionNotFound();
      }
    }

    if (requireSendProvider && refs.sendSteps.length > 0) {
      const needsDefault = refs.sendSteps.some(
        (step) =>
          step.providerConnectionId === null &&
          automationProviderConnectionId === null
      );

      if (needsDefault) {
        const [defaultConnection] = yield* db
          .select({ id: providerConnections.id })
          .from(providerConnections)
          .where(
            and(
              eq(providerConnections.organizationId, organization),
              eq(providerConnections.defaultForCampaigns, true)
            )
          )
          .pipe(Effect.orDie);

        if (defaultConnection === undefined) {
          return yield* new ProviderConnectionNotFound();
        }
      }
    }
  });

export const loadAutomationById = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  id: AutomationId
) =>
  Effect.gen(function* loadAutomation() {
    const [row] = yield* db
      .select({
        createdAt: automations.createdAt,
        draftDefinition: automations.draftDefinition,
        id: automations.id,
        name: automations.name,
        providerConnectionId: automations.providerConnectionId,
        publishedVersionId: automations.publishedVersionId,
        status: automations.status,
        updatedAt: automations.updatedAt,
      })
      .from(automations)
      .where(
        and(
          eq(automations.organizationId, organization),
          eq(automations.id, id)
        )
      )
      .pipe(Effect.orDie);

    if (row === undefined) {
      return yield* new AutomationNotFound();
    }

    let publishedVersion = null;

    if (row.publishedVersionId !== null) {
      const [ver] = yield* db
        .select({
          automationId: automationVersions.automationId,
          createdAt: automationVersions.createdAt,
          entryStepId: automationVersions.entryStepId,
          goal: automationVersions.goal,
          id: automationVersions.id,
          steps: automationVersions.steps,
          trigger: automationVersions.trigger,
          versionNumber: automationVersions.versionNumber,
        })
        .from(automationVersions)
        .where(
          and(
            eq(automationVersions.organizationId, organization),
            eq(automationVersions.id, row.publishedVersionId)
          )
        )
        .pipe(Effect.orDie);

      if (ver !== undefined) {
        const versionSteps = yield* decodeAutomationSteps(ver.steps).pipe(
          Effect.map(normalizeDraftSteps),
          Effect.orDie
        );

        const versionGoal =
          ver.goal === null || ver.goal === undefined
            ? null
            : yield* decodeAutomationGoal(ver.goal).pipe(Effect.orDie);

        publishedVersion = yield* decodeAutomationVersion({
          automationId: ver.automationId,
          createdAt: DateTime.fromDateUnsafe(ver.createdAt),
          entryStepId: ver.entryStepId,
          goal: versionGoal,
          id: ver.id,
          steps: versionSteps,
          trigger: ver.trigger,
          versionNumber: ver.versionNumber,
        }).pipe(Effect.orDie);
      }
    }

    const draftDefinition = yield* decodeAutomationDefinition(
      row.draftDefinition
    ).pipe(Effect.map(normalizeDraftDefinition), Effect.orDie);

    return yield* decodeAutomation({
      createdAt: DateTime.fromDateUnsafe(row.createdAt),
      draftDefinition,
      id: row.id,
      name: row.name,
      providerConnectionId: row.providerConnectionId,
      publishedVersion,
      publishedVersionId: row.publishedVersionId,
      status: row.status,
      updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
    }).pipe(Effect.orDie);
  });
