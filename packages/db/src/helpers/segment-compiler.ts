import type {
  ContactFieldType,
  ContactId,
  EmailFrequency,
  ListId,
  OrganizationId,
  SegmentDefinition,
  SegmentPredicate,
  SegmentRuleGroup,
  SegmentRuleItem,
} from "@repo/domain";
import {
  CampaignNotFound,
  collectSegmentReferences,
  ContactFieldTypeSchema,
  findUnresolvedSegmentReference,
  InvalidSegmentDefinition,
  isValidIsoDate,
  TagNotFound,
  validateSegmentFieldPredicate,
} from "@repo/domain";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { Effect, Predicate, Schema } from "effect";

import { campaigns, contactFields, tags } from "../schema.ts";
import { escapeLikePattern } from "./like-pattern.ts";
import { requireLists } from "./require-lists.ts";

const decodeFieldType = Schema.decodeUnknownSync(ContactFieldTypeSchema);

/** A resolved Organization custom field definition used during SQL compilation. */
export interface ResolvedSegmentField {
  readonly id: string;
  readonly key: string;
  readonly type: ContactFieldType;
}

/** Compilation context passed to every Segment predicate compiler. */
export interface SegmentCompileContext {
  /** SQL identifier for the `contacts` table or alias being filtered (e.g. `c` or `"contacts"`). */
  readonly contactAlias: SQL;
  /** Resolved Organization custom fields keyed by `contact_fields.key`. */
  readonly fieldsByKey: ReadonlyMap<string, ResolvedSegmentField>;
  /** Tenant scope enforced on every subquery. */
  readonly organizationId: OrganizationId;
}

type PredicateCompiler<K extends SegmentPredicate["kind"]> = (
  predicate: Extract<SegmentPredicate, { readonly kind: K }>,
  context: SegmentCompileContext
) => SQL;

type PredicateCompilerRegistry = {
  readonly [K in SegmentPredicate["kind"]]: PredicateCompiler<K>;
};

const COMPARISON_SQL = {
  eq: sql.raw("="),
  gt: sql.raw(">"),
  gte: sql.raw(">="),
  lt: sql.raw("<"),
  lte: sql.raw("<="),
  neq: sql.raw("<>"),
} as const;

const ENGAGEMENT_COUNT_COLUMNS = {
  clicked_count: sql.raw("clicked_count"),
  opened_count: sql.raw("opened_count"),
  sent_count: sql.raw("sent_count"),
} as const;

const ENGAGEMENT_TIMESTAMP_COLUMNS = {
  last_clicked_at: sql.raw("last_clicked_at"),
  last_human_clicked_at: sql.raw("last_human_clicked_at"),
  last_human_opened_at: sql.raw("last_human_opened_at"),
  last_opened_at: sql.raw("last_opened_at"),
  last_sent_at: sql.raw("last_sent_at"),
} as const;

const compileLocalePredicate: PredicateCompiler<"locale"> = (
  predicate,
  { contactAlias }
) => {
  if (predicate.operator === "is_set") {
    return sql`${contactAlias}.locale is not null`;
  }

  if (predicate.operator === "is_unset") {
    return sql`${contactAlias}.locale is null`;
  }

  if (predicate.operator === "equals") {
    return sql`(${contactAlias}.locale is not null and lower(${contactAlias}.locale) = lower(${predicate.value}))`;
  }

  if (predicate.operator === "not_equals") {
    return sql`(${contactAlias}.locale is null or lower(${contactAlias}.locale) <> lower(${predicate.value}))`;
  }

  if (predicate.operator === "starts_with") {
    const lowerPrefix = predicate.value.toLowerCase();
    const pattern = `${escapeLikePattern(lowerPrefix)}-%`;

    return sql`(${contactAlias}.locale is not null and (lower(${contactAlias}.locale) = ${lowerPrefix} or lower(${contactAlias}.locale) like ${pattern} escape '\\'))`;
  }

  if (
    predicate.operator === "is_one_of" ||
    predicate.operator === "is_not_one_of"
  ) {
    const lowerValues = predicate.values.map((value) => value.toLowerCase());

    if (predicate.operator === "is_one_of") {
      return sql`(${contactAlias}.locale is not null and lower(${contactAlias}.locale) = any(${sql.param(lowerValues)}::text[]))`;
    }

    return sql`(${contactAlias}.locale is null or not (lower(${contactAlias}.locale) = any(${sql.param(lowerValues)}::text[])))`;
  }

  return sql`false`;
};

const compileEmailPredicate: PredicateCompiler<"email"> = (
  predicate,
  { contactAlias }
) => {
  if (predicate.operator === "eq") {
    return sql`lower(${contactAlias}.email) = lower(${predicate.value})`;
  }

  if (predicate.operator === "neq") {
    return sql`lower(${contactAlias}.email) <> lower(${predicate.value})`;
  }

  if (predicate.operator === "contains") {
    const pattern = `%${escapeLikePattern(predicate.value)}%`;

    return sql`lower(${contactAlias}.email) like lower(${pattern}) escape '\\'`;
  }

  const pattern = `%${escapeLikePattern(predicate.value)}`;

  return sql`lower(${contactAlias}.email) like lower(${pattern}) escape '\\'`;
};

const compileFieldComparisonValue = (
  fieldType: ContactFieldType,
  operator: "eq" | "neq" | "contains" | "gt" | "gte" | "lt" | "lte",
  value: string | number | boolean
) => {
  if (fieldType === "text") {
    if (!Predicate.isString(value)) {
      return;
    }

    if (operator === "contains") {
      const pattern = `%${escapeLikePattern(value)}%`;

      return sql`lower(cfv.value_text) like lower(${pattern}) escape '\\'`;
    }

    if (operator === "eq" || operator === "neq") {
      return sql`lower(cfv.value_text) = lower(${value})`;
    }

    return;
  }

  if (fieldType === "number") {
    if (!Predicate.isNumber(value) || operator === "contains") {
      return;
    }

    const op =
      operator === "neq" ? COMPARISON_SQL.eq : COMPARISON_SQL[operator];

    return sql`cfv.value_number ${op} ${value}`;
  }

  if (fieldType === "date") {
    if (
      !Predicate.isString(value) ||
      operator === "contains" ||
      !isValidIsoDate(value)
    ) {
      return;
    }

    const op =
      operator === "neq" ? COMPARISON_SQL.eq : COMPARISON_SQL[operator];

    return sql`cfv.value_date ${op} ${value}::date`;
  }

  if (
    !Predicate.isBoolean(value) ||
    (operator !== "eq" && operator !== "neq")
  ) {
    return;
  }

  return sql`cfv.value_boolean = ${value}`;
};

const compileFieldPredicate: PredicateCompiler<"field"> = (
  predicate,
  { contactAlias, fieldsByKey, organizationId }
) => {
  if (predicate.fieldKey === null) {
    return sql`false`;
  }

  const field = fieldsByKey.get(predicate.fieldKey);

  if (field === undefined) {
    return predicate.operator === "is_empty" || predicate.operator === "neq"
      ? sql`true`
      : sql`false`;
  }

  if (predicate.operator === "is_set") {
    return sql`exists (
      select 1 from contact_field_values cfv
      where cfv.organization_id = ${organizationId}
        and cfv.contact_id = ${contactAlias}.id
        and cfv.field_id = ${field.id}
    )`;
  }

  if (predicate.operator === "is_empty") {
    return sql`not exists (
      select 1 from contact_field_values cfv
      where cfv.organization_id = ${organizationId}
        and cfv.contact_id = ${contactAlias}.id
        and cfv.field_id = ${field.id}
    )`;
  }

  if (!("value" in predicate)) {
    return sql`false`;
  }

  const valueClause = compileFieldComparisonValue(
    field.type,
    predicate.operator,
    predicate.value
  );

  if (valueClause === undefined) {
    return predicate.operator === "neq" ? sql`true` : sql`false`;
  }

  const subquery = sql`(
    select 1 from contact_field_values cfv
    where cfv.organization_id = ${organizationId}
      and cfv.contact_id = ${contactAlias}.id
      and cfv.field_id = ${field.id}
      and ${valueClause}
  )`;

  return predicate.operator === "neq"
    ? sql`not exists ${subquery}`
    : sql`exists ${subquery}`;
};

const compileTagPredicate: PredicateCompiler<"tag"> = (
  predicate,
  { contactAlias, organizationId }
) => {
  if (predicate.tagId === null) {
    return sql`false`;
  }

  const subquery = sql`(
    select 1 from contact_tags ct
    where ct.organization_id = ${organizationId}
      and ct.contact_id = ${contactAlias}.id
      and ct.tag_id = ${predicate.tagId}
  )`;

  return predicate.operator === "has"
    ? sql`exists ${subquery}`
    : sql`not exists ${subquery}`;
};

const compileListSubscriptionPredicate: PredicateCompiler<
  "list_subscription"
> = (predicate, { contactAlias, organizationId }) => {
  if (predicate.listId === null) {
    return sql`false`;
  }

  if (predicate.operator === "not_in") {
    return sql`not exists (
      select 1 from subscriptions s
      where s.organization_id = ${organizationId}
        and s.contact_id = ${contactAlias}.id
        and s.list_id = ${predicate.listId}
    )`;
  }

  return sql`exists (
    select 1 from subscriptions s
    where s.organization_id = ${organizationId}
      and s.contact_id = ${contactAlias}.id
      and s.list_id = ${predicate.listId}
      and ${
        predicate.operator === "subscribed"
          ? activeSubscriptionCondition()
          : sql`s.status = ${predicate.operator}`
      }
  )`;
};

const compileOptedOutPredicate: PredicateCompiler<"opted_out"> = (
  predicate,
  { contactAlias }
) =>
  predicate.value
    ? sql`${contactAlias}.opted_out_at is not null`
    : sql`${contactAlias}.opted_out_at is null`;

const compileSnoozedPredicate: PredicateCompiler<"snoozed"> = (
  predicate,
  { contactAlias }
) =>
  predicate.value
    ? sql`(${contactAlias}.snoozed_until is not null and ${contactAlias}.snoozed_until > now())`
    : sql`(${contactAlias}.snoozed_until is null or ${contactAlias}.snoozed_until <= now())`;

const compileEmailFrequencyPredicate: PredicateCompiler<"email_frequency"> = (
  predicate,
  { contactAlias }
) =>
  predicate.operator === "eq"
    ? sql`${contactAlias}.email_frequency = ${predicate.value}`
    : sql`${contactAlias}.email_frequency <> ${predicate.value}`;

const compileOpenPixelAllowedPredicate: PredicateCompiler<
  "open_pixel_allowed"
> = (predicate, { contactAlias, organizationId }) =>
  sql`exists (
    select 1 from organizations o_tp
    where o_tp.id = ${organizationId}
      and coalesce(${contactAlias}.open_pixel_allowed, o_tp.tracking_privacy_profile <> 'strict_default_off') = ${predicate.value}
  )`;

const activeSubscriptionCondition = (alias: SQL = sql.raw("s")) =>
  sql`${alias}.status = 'subscribed' and (${alias}.consent_expires_at is null or ${alias}.consent_expires_at > now())`;

const compileClickProfilingAllowedPredicate: PredicateCompiler<
  "click_profiling_allowed"
> = (predicate, { contactAlias, organizationId }) =>
  sql`exists (
    select 1 from organizations o_tp
    where o_tp.id = ${organizationId}
      and coalesce(${contactAlias}.click_profiling_allowed, o_tp.tracking_privacy_profile <> 'strict_default_off') = ${predicate.value}
  )`;

const compileLegalBasisPredicate: PredicateCompiler<"legal_basis"> = (
  predicate,
  { contactAlias, organizationId }
) => {
  const subquery = sql`(
    select 1 from subscriptions s
    where s.organization_id = ${organizationId}
      and s.contact_id = ${contactAlias}.id
      and ${activeSubscriptionCondition()}
      and s.legal_basis = ${predicate.value}
  )`;

  return predicate.operator === "eq"
    ? sql`exists ${subquery}`
    : sql`not exists ${subquery}`;
};

const compileConsentExpiresWithinDaysPredicate: PredicateCompiler<
  "consent_expires_within_days"
> = (predicate, { contactAlias, organizationId }) => sql`exists (
    select 1 from subscriptions s
    where s.organization_id = ${organizationId}
      and s.contact_id = ${contactAlias}.id
      and s.status = 'subscribed'
      and s.consent_expires_at is not null
      and s.consent_expires_at > now()
      and s.consent_expires_at <= now() + make_interval(days => ${predicate.days})
  )`;

const compileEngagementCountCondition = (
  column: SQL,
  operator: "eq" | "neq" | "gt" | "gte" | "lt" | "lte",
  value: number
) => {
  if (operator === "gt") {
    return value < 0
      ? ({ kind: "constant", value: true } as const)
      : ({ condition: sql`ce.${column} > ${value}`, kind: "exists" } as const);
  }

  if (operator === "gte") {
    return value <= 0
      ? ({ kind: "constant", value: true } as const)
      : ({
          condition: sql`ce.${column} >= ${value}`,
          kind: "exists",
        } as const);
  }

  if (operator === "eq") {
    if (value < 0) {
      return { kind: "constant", value: false } as const;
    }

    return value === 0
      ? ({ condition: sql`ce.${column} > 0`, kind: "not_exists" } as const)
      : ({ condition: sql`ce.${column} = ${value}`, kind: "exists" } as const);
  }

  if (operator === "neq") {
    if (value < 0) {
      return { kind: "constant", value: true } as const;
    }

    return value === 0
      ? ({ condition: sql`ce.${column} > 0`, kind: "exists" } as const)
      : ({
          condition: sql`ce.${column} = ${value}`,
          kind: "not_exists",
        } as const);
  }

  if (operator === "lt") {
    return value <= 0
      ? ({ kind: "constant", value: false } as const)
      : ({
          condition: sql`ce.${column} >= ${value}`,
          kind: "not_exists",
        } as const);
  }

  return value < 0
    ? ({ kind: "constant", value: false } as const)
    : ({
        condition: sql`ce.${column} > ${value}`,
        kind: "not_exists",
      } as const);
};

type TimestampWindowPredicate =
  | {
      readonly days: number;
      readonly operator: "within_last_days" | "more_than_days_ago";
    }
  | {
      readonly date: string;
      readonly operator: "before" | "after" | "on";
    };

const compileTimestampWindowCondition = (
  column: SQL,
  predicate: TimestampWindowPredicate
) => {
  if ("days" in predicate) {
    return predicate.operator === "within_last_days"
      ? sql`${column} >= now() - make_interval(days => ${predicate.days})`
      : sql`${column} < now() - make_interval(days => ${predicate.days})`;
  }

  if (!isValidIsoDate(predicate.date)) {
    return;
  }

  if (predicate.operator === "before") {
    return sql`${column} < (${predicate.date}::timestamp at time zone 'UTC')`;
  }

  if (predicate.operator === "after") {
    return sql`${column} >= ((${predicate.date}::date + 1)::timestamp at time zone 'UTC')`;
  }

  return sql`${column} >= (${predicate.date}::timestamp at time zone 'UTC') and ${column} < ((${predicate.date}::date + 1)::timestamp at time zone 'UTC')`;
};

const compileEngagementTimestampCondition = (
  predicate: Extract<
    SegmentPredicate,
    {
      readonly kind: "engagement";
      readonly metric:
        | "last_clicked_at"
        | "last_human_clicked_at"
        | "last_human_opened_at"
        | "last_opened_at"
        | "last_sent_at";
    }
  >,
  column: SQL
) => {
  if (!("days" in predicate) && !("date" in predicate)) {
    return {
      condition: sql`ce.${column} is not null`,
      kind:
        predicate.operator === "is_set"
          ? ("exists" as const)
          : ("not_exists" as const),
    };
  }

  const windowCondition = compileTimestampWindowCondition(
    sql`ce.${column}`,
    predicate
  );

  if (windowCondition === undefined) {
    return { kind: "constant" as const, value: false };
  }

  return {
    condition: sql`ce.${column} is not null and ${windowCondition}`,
    kind: "exists" as const,
  };
};

const resolveEngagementPlan = (
  predicate: Extract<SegmentPredicate, { readonly kind: "engagement" }>
) => {
  if ("value" in predicate) {
    return compileEngagementCountCondition(
      ENGAGEMENT_COUNT_COLUMNS[predicate.metric],
      predicate.operator,
      predicate.value
    );
  }

  return compileEngagementTimestampCondition(
    predicate,
    ENGAGEMENT_TIMESTAMP_COLUMNS[predicate.metric]
  );
};

const compileEngagementPredicate: PredicateCompiler<"engagement"> = (
  predicate,
  { contactAlias, organizationId }
) => {
  const plan = resolveEngagementPlan(predicate);

  if (plan.kind === "constant") {
    return plan.value ? sql`true` : sql`false`;
  }

  const subquery = sql`(
    select 1 from contact_engagement ce
    where ce.organization_id = ${organizationId}
      and ce.contact_id = ${contactAlias}.id
      and ${plan.condition}
  )`;

  return plan.kind === "exists"
    ? sql`exists ${subquery}`
    : sql`not exists ${subquery}`;
};

const compileAddressFlagPredicate: PredicateCompiler<"address_flag"> = (
  predicate,
  { contactAlias }
) => {
  if (predicate.operator === "has") {
    return sql`(cardinality(${contactAlias}.address_flags) > 0 and ${contactAlias}.address_flags @> array[${predicate.flag}]::text[])`;
  }

  if (predicate.operator === "not_has") {
    return sql`not (cardinality(${contactAlias}.address_flags) > 0 and ${contactAlias}.address_flags @> array[${predicate.flag}]::text[])`;
  }

  if (predicate.operator === "any_flag") {
    return sql`cardinality(${contactAlias}.address_flags) > 0`;
  }

  return sql`cardinality(${contactAlias}.address_flags) = 0`;
};

const compileEventConditions = (
  predicate: Extract<SegmentPredicate, { readonly kind: "event" }>,
  organizationId: OrganizationId
) => {
  const conditions: SQL[] = [
    sql`ce.organization_id = ${organizationId}`,
    sql`ce.name = ${predicate.eventName}`,
  ];

  if (predicate.withinDays !== undefined) {
    conditions.push(
      sql`ce.occurred_at >= now() - make_interval(days => ${predicate.withinDays})`
    );
  }

  if (predicate.property !== undefined) {
    conditions.push(
      sql`ce.properties @> jsonb_build_object(${predicate.property.key}::text, ${JSON.stringify(predicate.property.value)}::jsonb)`
    );
  }

  return conditions;
};

const compileCampaignActivityRowCondition = (
  operator: Extract<
    SegmentPredicate,
    { readonly kind: "campaign_activity" }
  >["operator"]
) => {
  if (operator === "opened") {
    return sql`cr.status = 'sent' and cr.opened_at is not null`;
  }

  if (operator === "not_opened") {
    return sql`cr.status = 'sent' and cr.opened_at is null`;
  }

  if (operator === "clicked") {
    return sql`cr.status = 'sent' and cr.human_clicked_at is not null`;
  }

  if (operator === "not_clicked") {
    return sql`cr.status = 'sent' and cr.human_clicked_at is null`;
  }

  return sql`cr.status = 'sent'`;
};

const compileCampaignActivityPredicate: PredicateCompiler<
  "campaign_activity"
> = (predicate, { contactAlias, organizationId }) => {
  if (predicate.campaignId === null) {
    return sql`false`;
  }

  const rowCondition = compileCampaignActivityRowCondition(predicate.operator);

  const subquery = sql`(
    select 1 from campaign_recipients cr
    where cr.organization_id = ${organizationId}
      and cr.campaign_id = ${predicate.campaignId}
      and cr.contact_id = ${contactAlias}.id
      and ${rowCondition}
  )`;

  if (predicate.operator === "not_received") {
    return sql`(exists (
      select 1 from campaigns cmp
      where cmp.organization_id = ${organizationId}
        and cmp.id = ${predicate.campaignId}
        and cmp.recipients_pruning_started_at is null
        and cmp.recipients_pruned_at is null
    ) and not exists ${subquery})`;
  }

  return sql`exists ${subquery}`;
};

const compileContactDatePredicate: PredicateCompiler<"contact_date"> = (
  predicate,
  { contactAlias, organizationId }
) => {
  if (predicate.field === "created_at") {
    const condition = compileTimestampWindowCondition(
      sql`${contactAlias}.created_at`,
      predicate
    );

    return condition ?? sql`false`;
  }

  const condition = compileTimestampWindowCondition(
    sql`min(coalesce(s.consented_at, s.created_at))`,
    predicate
  );

  if (condition === undefined) {
    return sql`false`;
  }

  return sql`exists (
    select 1 from subscriptions s
    where s.organization_id = ${organizationId}
      and s.contact_id = ${contactAlias}.id
      and ${activeSubscriptionCondition()}
    group by s.contact_id
    having ${condition}
  )`;
};

const compileEventPredicate: PredicateCompiler<"event"> = (
  predicate,
  { contactAlias, organizationId }
) => {
  const conditions = [
    ...compileEventConditions(predicate, organizationId),
    sql`ce.contact_id = ${contactAlias}.id`,
  ];

  const subquery = sql`(
    select 1 from contact_events ce
    where ${sql.join(conditions, sql` and `)}
  )`;

  return predicate.operator === "occurred"
    ? sql`exists ${subquery}`
    : sql`not exists ${subquery}`;
};

const compilePositiveFieldContactIdSelect = (
  predicate: Extract<SegmentPredicate, { readonly kind: "field" }>,
  { fieldsByKey, organizationId }: SegmentCompileContext
) => {
  if (predicate.fieldKey === null) {
    return;
  }

  const field = fieldsByKey.get(predicate.fieldKey);

  if (field === undefined) {
    return;
  }

  if (predicate.operator === "is_set") {
    return sql`select cfv.contact_id from contact_field_values cfv where cfv.organization_id = ${organizationId} and cfv.field_id = ${field.id}`;
  }

  if (
    predicate.operator === "is_empty" ||
    predicate.operator === "neq" ||
    !("value" in predicate)
  ) {
    return;
  }

  const valueClause = compileFieldComparisonValue(
    field.type,
    predicate.operator,
    predicate.value
  );

  if (valueClause === undefined) {
    return;
  }

  return sql`select cfv.contact_id from contact_field_values cfv where cfv.organization_id = ${organizationId} and cfv.field_id = ${field.id} and ${valueClause}`;
};

const compilePositiveContactDateSelect = (
  predicate: Extract<SegmentPredicate, { readonly kind: "contact_date" }>,
  organizationId: OrganizationId
) => {
  if (predicate.field === "created_at") {
    const condition = compileTimestampWindowCondition(
      sql`c_dt.created_at`,
      predicate
    );

    if (condition === undefined) {
      return;
    }

    return sql`select c_dt.id as contact_id from contacts c_dt where c_dt.organization_id = ${organizationId} and ${condition}`;
  }

  const condition = compileTimestampWindowCondition(
    sql`min(coalesce(s.consented_at, s.created_at))`,
    predicate
  );

  if (condition === undefined) {
    return;
  }

  return sql`select s.contact_id from subscriptions s where s.organization_id = ${organizationId} and ${activeSubscriptionCondition()} group by s.contact_id having ${condition}`;
};

const compilePositiveAddressFlagOrEmailSelect = (
  predicate: Extract<
    SegmentPredicate,
    { readonly kind: "address_flag" | "email" }
  >,
  context: SegmentCompileContext
) => {
  const { organizationId } = context;

  if (
    predicate.kind === "address_flag" &&
    (predicate.operator === "has" || predicate.operator === "any_flag")
  ) {
    const flagCondition =
      predicate.operator === "has"
        ? sql`cardinality(c_af.address_flags) > 0 and c_af.address_flags @> array[${predicate.flag}]::text[]`
        : sql`cardinality(c_af.address_flags) > 0`;

    return sql`select c_af.id as contact_id from contacts c_af where c_af.organization_id = ${organizationId} and ${flagCondition}`;
  }

  if (
    predicate.kind === "email" &&
    (predicate.operator === "eq" ||
      predicate.operator === "contains" ||
      predicate.operator === "ends_with")
  ) {
    const emailCondition = compileEmailPredicate(predicate, {
      ...context,
      contactAlias: sql.raw("c_em"),
    });

    return sql`select c_em.id as contact_id from contacts c_em where c_em.organization_id = ${organizationId} and ${emailCondition}`;
  }
};

const POSITIVE_LOCALE_OPERATORS = new Set([
  "equals",
  "is_one_of",
  "is_set",
  "starts_with",
]);

const compilePositiveLocaleSelect = (
  predicate: Extract<SegmentPredicate, { readonly kind: "locale" }>,
  context: SegmentCompileContext
) => {
  if (!POSITIVE_LOCALE_OPERATORS.has(predicate.operator)) {
    return;
  }

  const localeCondition = compileLocalePredicate(predicate, {
    ...context,
    contactAlias: sql.raw("c_loc"),
  });

  return sql`select c_loc.id as contact_id from contacts c_loc where c_loc.organization_id = ${context.organizationId} and ${localeCondition}`;
};

const compilePositiveConsentSelect = (
  predicate: SegmentPredicate,
  organizationId: OrganizationId
) => {
  if (predicate.kind === "legal_basis" && predicate.operator === "eq") {
    return sql`select s.contact_id from subscriptions s where s.organization_id = ${organizationId} and ${activeSubscriptionCondition()} and s.legal_basis = ${predicate.value}`;
  }

  if (predicate.kind === "consent_expires_within_days") {
    return sql`select s.contact_id from subscriptions s where s.organization_id = ${organizationId} and s.status = 'subscribed' and s.consent_expires_at is not null and s.consent_expires_at > now() and s.consent_expires_at <= now() + make_interval(days => ${predicate.days})`;
  }
};

const listSubscriptionStatusCondition = (operator: string) =>
  operator === "subscribed"
    ? activeSubscriptionCondition()
    : sql`s.status = ${operator}`;

const compilePositivePreferenceSelect = (
  predicate: SegmentPredicate,
  organizationId: OrganizationId
) => {
  if (predicate.kind === "snoozed" && predicate.value) {
    return sql`select c_sn.id as contact_id from contacts c_sn where c_sn.organization_id = ${organizationId} and c_sn.snoozed_until is not null and c_sn.snoozed_until > now()`;
  }

  if (
    predicate.kind === "email_frequency" &&
    predicate.operator === "eq" &&
    predicate.value !== "all"
  ) {
    return sql`select c_ef.id as contact_id from contacts c_ef where c_ef.organization_id = ${organizationId} and c_ef.email_frequency = ${predicate.value}`;
  }
};

const compilePositiveContactIdSelect = (
  predicate: SegmentPredicate,
  context: SegmentCompileContext
) => {
  const { organizationId } = context;

  if (
    predicate.kind === "tag" &&
    predicate.operator === "has" &&
    predicate.tagId !== null
  ) {
    return sql`select ct.contact_id from contact_tags ct where ct.organization_id = ${organizationId} and ct.tag_id = ${predicate.tagId}`;
  }

  if (
    predicate.kind === "campaign_activity" &&
    predicate.operator !== "not_received" &&
    predicate.campaignId !== null
  ) {
    const rowCondition = compileCampaignActivityRowCondition(
      predicate.operator
    );

    return sql`select cr.contact_id from campaign_recipients cr where cr.organization_id = ${organizationId} and cr.campaign_id = ${predicate.campaignId} and ${rowCondition}`;
  }

  if (predicate.kind === "contact_date") {
    return compilePositiveContactDateSelect(predicate, organizationId);
  }

  if (
    predicate.kind === "list_subscription" &&
    predicate.operator !== "not_in" &&
    predicate.listId !== null
  ) {
    return sql`select s.contact_id from subscriptions s where s.organization_id = ${organizationId} and s.list_id = ${predicate.listId} and ${listSubscriptionStatusCondition(predicate.operator)}`;
  }

  if (predicate.kind === "field") {
    return compilePositiveFieldContactIdSelect(predicate, context);
  }

  if (predicate.kind === "engagement") {
    const plan = resolveEngagementPlan(predicate);

    if (plan.kind !== "exists") {
      return;
    }

    return sql`select ce.contact_id from contact_engagement ce where ce.organization_id = ${organizationId} and ${plan.condition}`;
  }

  if (predicate.kind === "event" && predicate.operator === "occurred") {
    const conditions = compileEventConditions(predicate, organizationId);

    return sql`select ce.contact_id from contact_events ce where ${sql.join(conditions, sql` and `)}`;
  }

  if (predicate.kind === "locale") {
    return compilePositiveLocaleSelect(predicate, context);
  }

  const consentSelect = compilePositiveConsentSelect(predicate, organizationId);

  if (consentSelect !== undefined) {
    return consentSelect;
  }

  if (predicate.kind === "address_flag" || predicate.kind === "email") {
    return compilePositiveAddressFlagOrEmailSelect(predicate, context);
  }

  return compilePositivePreferenceSelect(predicate, organizationId);
};

const PREDICATE_COMPILERS: PredicateCompilerRegistry = {
  address_flag: compileAddressFlagPredicate,
  campaign_activity: compileCampaignActivityPredicate,
  consent_expires_within_days: compileConsentExpiresWithinDaysPredicate,
  contact_date: compileContactDatePredicate,
  email: compileEmailPredicate,
  email_frequency: compileEmailFrequencyPredicate,
  engagement: compileEngagementPredicate,
  event: compileEventPredicate,
  field: compileFieldPredicate,
  legal_basis: compileLegalBasisPredicate,
  list_subscription: compileListSubscriptionPredicate,
  locale: compileLocalePredicate,
  click_profiling_allowed: compileClickProfilingAllowedPredicate,
  open_pixel_allowed: compileOpenPixelAllowedPredicate,
  opted_out: compileOptedOutPredicate,
  snoozed: compileSnoozedPredicate,
  tag: compileTagPredicate,
};

const compilePredicate = <K extends SegmentPredicate["kind"]>(
  predicate: Extract<SegmentPredicate, { readonly kind: K }>,
  context: SegmentCompileContext
) => PREDICATE_COMPILERS[predicate.kind](predicate, context);

const compileGroup = (
  match: "all" | "any",
  items: readonly (SegmentPredicate | SegmentRuleGroup)[],
  context: SegmentCompileContext
) => {
  if (match === "any" && items.length >= 2) {
    const unionBranches: SQL[] = [];
    const otherBranches: SQL[] = [];

    for (const item of items) {
      if (item.kind !== "group") {
        const idSelect = compilePositiveContactIdSelect(item, context);

        if (idSelect !== undefined) {
          unionBranches.push(idSelect);
          continue;
        }
      }

      otherBranches.push(
        item.kind === "group"
          ? compileGroup(item.match, item.rules, context)
          : compilePredicate(item, context)
      );
    }

    if (unionBranches.length >= 2) {
      const unionClause = sql`${context.contactAlias}.id in (${sql.join(unionBranches, sql` union `)})`;

      if (otherBranches.length === 0) {
        return unionClause;
      }

      return sql`(${sql.join([unionClause, ...otherBranches], sql` or `)})`;
    }
  }

  const compiled: SQL[] = items.map((item) =>
    item.kind === "group"
      ? compileGroup(item.match, item.rules, context)
      : compilePredicate(item, context)
  );

  const combinator = match === "all" ? sql` and ` : sql` or `;

  return sql`(${sql.join(compiled, combinator)})`;
};

/**
 * Compiles a validated two-level `SegmentDefinition` into one parameterized
 * Postgres boolean SQL expression scoped to `context.organizationId`.
 */
export const compileSegmentDefinition = (
  definition: SegmentDefinition,
  context: SegmentCompileContext
) => compileGroup(definition.match, definition.rules, context);

const loadSegmentFieldDefinitions = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  fieldKeys: readonly string[],
  options?: { readonly lock?: boolean }
) => {
  const unique = [...new Set(fieldKeys)].toSorted();

  if (unique.length === 0) {
    return Effect.succeed(new Map<string, ResolvedSegmentField>());
  }

  const base = db
    .select({
      id: contactFields.id,
      key: contactFields.key,
      type: contactFields.type,
    })
    .from(contactFields)
    .where(
      and(
        eq(contactFields.organizationId, organizationId),
        inArray(contactFields.key, unique)
      )
    )
    .orderBy(asc(contactFields.id));

  const query = options?.lock === true ? base.for("key share") : base;

  return query.pipe(
    Effect.orDie,
    Effect.map(
      (rows) =>
        new Map<string, ResolvedSegmentField>(
          rows.map((row) => [
            row.key,
            {
              id: row.id,
              key: row.key,
              type: decodeFieldType(row.type),
            },
          ])
        )
    )
  );
};

/**
 * Collects all field keys referenced across multiple Segment definitions and
 * loads their Organization custom field definitions in one query.
 */
export const loadFieldsForSegments = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  definitions: readonly SegmentDefinition[]
) => {
  const keys = new Set<string>();

  for (const definition of definitions) {
    for (const key of collectSegmentReferences(definition).fieldKeys) {
      keys.add(key);
    }
  }

  return loadSegmentFieldDefinitions(db, organizationId, [...keys]);
};

const collectFieldPredicates = (definition: SegmentDefinition) => {
  const fieldPredicates: Extract<
    SegmentPredicate,
    { readonly kind: "field" }
  >[] = [];

  const visit = (item: SegmentRuleItem) => {
    if (item.kind === "group") {
      for (const child of item.rules) {
        if (child.kind === "field") {
          fieldPredicates.push(child);
        }
      }
    } else if (item.kind === "field") {
      fieldPredicates.push(item);
    }
  };

  for (const item of definition.rules) {
    visit(item);
  }

  return fieldPredicates;
};

/**
 * Verifies every List, Tag, custom field, and Campaign referenced by
 * `definition` belongs to `organizationId` and that each custom field
 * predicate matches its field's type. Locks Lists, Tags, custom fields, and
 * Campaigns `FOR KEY SHARE` when `options.lock` is true (preserving global
 * lock order: lists -> tags -> fields -> campaigns).
 */
export const validateSegmentReferences = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  definition: SegmentDefinition,
  options?: {
    readonly allowUnresolved?: boolean | undefined;
    readonly lock?: boolean | undefined;
  }
) =>
  Effect.gen(function* verifySegmentReferences() {
    if (options?.allowUnresolved !== true) {
      const unresolved = findUnresolvedSegmentReference(definition);

      if (unresolved !== null) {
        return yield* new InvalidSegmentDefinition({ detail: unresolved });
      }
    }

    const references = collectSegmentReferences(definition);

    const lockOption =
      options?.lock === undefined ? undefined : { lock: options.lock };

    yield* requireLists(db, organizationId, references.listIds, lockOption);

    if (references.tagIds.length > 0) {
      const baseTags = db
        .select({ id: tags.id })
        .from(tags)
        .where(
          and(
            eq(tags.organizationId, organizationId),
            inArray(tags.id, [...references.tagIds])
          )
        )
        .orderBy(asc(tags.id));

      const foundTags = yield* (
        options?.lock === true ? baseTags.for("key share") : baseTags
      ).pipe(Effect.orDie);

      if (foundTags.length !== references.tagIds.length) {
        return yield* new TagNotFound();
      }
    }

    const fieldsByKey = yield* loadSegmentFieldDefinitions(
      db,
      organizationId,
      references.fieldKeys,
      lockOption
    );

    if (references.campaignIds.length > 0) {
      const baseCampaigns = db
        .select({ id: campaigns.id })
        .from(campaigns)
        .where(
          and(
            eq(campaigns.organizationId, organizationId),
            inArray(campaigns.id, [...references.campaignIds])
          )
        )
        .orderBy(asc(campaigns.id));

      const foundCampaigns = yield* (
        options?.lock === true ? baseCampaigns.for("key share") : baseCampaigns
      ).pipe(Effect.orDie);

      if (foundCampaigns.length !== references.campaignIds.length) {
        return yield* new CampaignNotFound();
      }
    }

    for (const predicate of collectFieldPredicates(definition)) {
      if (predicate.fieldKey === null) {
        continue;
      }

      const field = fieldsByKey.get(predicate.fieldKey);

      if (field === undefined) {
        return yield* new InvalidSegmentDefinition({
          detail: `No custom field with key "${predicate.fieldKey}" exists.`,
        });
      }

      const checked = validateSegmentFieldPredicate(field.type, predicate);

      if (!checked.ok) {
        return yield* new InvalidSegmentDefinition({
          detail: checked.detail,
        });
      }
    }

    return fieldsByKey;
  });

const notSuppressedContactSql = (orgExpr: SQL, alias: SQL) =>
  sql`and not exists (select 1 from suppressions x where x.organization_id = ${orgExpr} and lower(x.email) = lower(${alias}.email)) and (${alias}.email_hash is null or not exists (select 1 from suppressions x where x.organization_id = ${orgExpr} and x.email_hash is not null and x.email_hash = ${alias}.email_hash))`;

const activeNotSnoozedCondition = (alias: SQL) =>
  sql`(${alias}.snoozed_until is null or ${alias}.snoozed_until <= now())`;

/**
 * Shared consent & deliverability gate for an emailable Contact: at least one
 * `subscribed` Subscription, no Opt-out, not actively snoozed, and no Suppression.
 */
export const emailableContactCondition = (
  organizationId: OrganizationId,
  contactAlias: SQL
) => sql`
  ${contactAlias}.opted_out_at is null
  and ${activeNotSnoozedCondition(contactAlias)}
  and exists (
    select 1 from subscriptions s
    where s.organization_id = ${organizationId}
      and s.contact_id = ${contactAlias}.id
      and ${activeSubscriptionCondition()}
  )
  ${notSuppressedContactSql(sql`${organizationId}`, contactAlias)}
`;

const compileCampaignTargetClause = ({
  candidateIdsParam,
  compileContext,
  fieldsByKey,
  listIds,
  organizationId,
  targetSegments,
}: {
  readonly candidateIdsParam: SQL | null;
  readonly compileContext: SegmentCompileContext;
  readonly fieldsByKey: ReadonlyMap<string, ResolvedSegmentField>;
  readonly listIds: readonly ListId[];
  readonly organizationId: OrganizationId;
  readonly targetSegments: readonly SegmentDefinition[];
}) => {
  const targetCount = (listIds.length > 0 ? 1 : 0) + targetSegments.length;

  if (targetCount === 0) {
    return sql`false`;
  }

  if (listIds.length > 0 && targetSegments.length === 0) {
    if (candidateIdsParam === null) {
      const listParams = sql.join(
        listIds.map((id) => sql`${id}`),
        sql`, `
      );

      return sql`exists (
        select 1 from subscriptions s
        where s.organization_id = c.organization_id
          and s.contact_id = c.id
          and ${activeSubscriptionCondition()}
          and s.list_id in (${listParams})
      )`;
    }

    // WARNING: `offset 0` plus `coalesce(s.list_id, '') = any(...)` fences semi-join pullup and prevents `subscriptions_org_list_created_at_idx` from winning tie-breaks on unanalyzed tables, forcing `subscriptions_organization_id_contact_id_idx` point lookups per claimed Contact.
    return sql`exists (
      select 1 from subscriptions s
      where s.organization_id = c.organization_id
        and s.contact_id = c.id
        and ${activeSubscriptionCondition()}
        and coalesce(s.list_id, '') = any(${sql.param([...listIds])}::text[])
      offset 0
    )`;
  }

  if (listIds.length === 0 && targetSegments.length === 1) {
    const [singleSegment] = targetSegments;

    if (singleSegment === undefined) {
      return sql`false`;
    }

    const subscriptionFence =
      candidateIdsParam === null ? sql`` : sql`offset 0`;

    return sql`(${compileSegmentDefinition(singleSegment, compileContext)} and exists (
      select 1 from subscriptions s
      where s.organization_id = c.organization_id
        and s.contact_id = c.id
        and ${activeSubscriptionCondition()}
      ${subscriptionFence}
    ))`;
  }

  const unionBranches: SQL[] = [];

  if (listIds.length > 0) {
    if (candidateIdsParam === null) {
      const listParams = sql.join(
        listIds.map((id) => sql`${id}`),
        sql`, `
      );

      unionBranches.push(sql`
        select s.contact_id
        from subscriptions s
        where s.organization_id = ${organizationId}
          and ${activeSubscriptionCondition()}
          and s.list_id in (${listParams})
      `);
    } else {
      unionBranches.push(sql`
        select s.contact_id
        from subscriptions s
        where s.organization_id = ${organizationId}
          and s.contact_id = any(${candidateIdsParam})
          and ${activeSubscriptionCondition()}
          and coalesce(s.list_id, '') = any(${sql.param([...listIds])}::text[])
      `);
    }
  }

  const segmentAlias = sql.raw("tc");

  const segmentContext: SegmentCompileContext = {
    contactAlias: segmentAlias,
    fieldsByKey,
    organizationId,
  };

  // WARNING: consent gate — even for Segment-only Campaigns, every matched Contact must hold at least one `subscribed` Subscription.
  for (const definition of targetSegments) {
    if (candidateIdsParam === null) {
      unionBranches.push(sql`
        select tc.id as contact_id
        from contacts tc
        where tc.organization_id = ${organizationId}
          and tc.opted_out_at is null
          and ${compileSegmentDefinition(definition, segmentContext)}
          and exists (
            select 1 from subscriptions s
            where s.organization_id = tc.organization_id
              and s.contact_id = tc.id
              and ${activeSubscriptionCondition()}
          )
      `);
    } else {
      unionBranches.push(sql`
        select tc.id as contact_id
        from contacts tc
        where tc.id = any(${candidateIdsParam})
          and coalesce(tc.organization_id, '') = ${organizationId}
          and tc.opted_out_at is null
          and ${compileSegmentDefinition(definition, segmentContext)}
          and exists (
            select 1 from subscriptions s
            where s.organization_id = tc.organization_id
              and s.contact_id = tc.id
              and ${activeSubscriptionCondition()}
            offset 0
          )
      `);
    }
  }

  return sql`exists (
    select 1
    from (${sql.join(unionBranches, sql` union `)}) as _campaign_targets
    where _campaign_targets.contact_id = c.id
  )`;
};

/**
 * The single parameterized SQL recipient resolver shared across Campaign
 * recipient counts, recipient snapshots (`startSending` / `schedule`), and
 * pre-send per-recipient consent re-checks (`claim`).
 *
 * Every matched Contact must have no Opt-out, no active Contact Snooze
 * (`snoozed_until > now()`), and no Suppression. Contacts matched via a
 * Segment must ALSO hold at least one `subscribed` Subscription (even when
 * the Campaign targets zero explicit Lists).
 */
export const campaignRecipientsSql = ({
  applyExclusions,
  candidateContactIds,
  emailFrequency,
  excludedListIds,
  excludedSegments,
  fieldsByKey,
  listIds,
  organizationId,
  targetSegments,
}: {
  readonly applyExclusions: boolean;
  readonly candidateContactIds?: readonly ContactId[] | undefined;
  readonly emailFrequency?: EmailFrequency | undefined;
  readonly excludedListIds: readonly ListId[];
  readonly excludedSegments: readonly SegmentDefinition[];
  readonly fieldsByKey: ReadonlyMap<string, ResolvedSegmentField>;
  readonly listIds: readonly ListId[];
  readonly organizationId: OrganizationId;
  readonly targetSegments: readonly SegmentDefinition[];
}) => {
  const contactAlias = sql.raw("c");

  const compileContext: SegmentCompileContext = {
    contactAlias,
    fieldsByKey,
    organizationId,
  };

  const candidateIdsParam =
    candidateContactIds === undefined
      ? null
      : sql`${sql.param([...candidateContactIds])}::text[]`;

  const targetClause = compileCampaignTargetClause({
    candidateIdsParam,
    compileContext,
    fieldsByKey,
    listIds,
    organizationId,
    targetSegments,
  });

  const exclusionClauses: SQL[] = [];

  if (applyExclusions && excludedListIds.length > 0) {
    const excludedListParams = sql.join(
      excludedListIds.map((id) => sql`${id}`),
      sql`, `
    );

    exclusionClauses.push(sql`not exists (
      select 1 from subscriptions s
      where s.organization_id = c.organization_id
        and s.contact_id = c.id
        and s.list_id in (${excludedListParams})
    )`);
  }

  if (applyExclusions && excludedSegments.length > 0) {
    for (const definition of excludedSegments) {
      exclusionClauses.push(
        findUnresolvedSegmentReference(definition) === null
          ? sql`not coalesce(${compileSegmentDefinition(definition, compileContext)}, false)`
          : sql`false`
      );
    }
  }

  const exclusionSql =
    exclusionClauses.length === 0
      ? sql``
      : sql`and ${sql.join(exclusionClauses, sql` and `)}`;

  const frequencySql =
    emailFrequency === undefined
      ? sql``
      : sql`and c.email_frequency = ${emailFrequency}`;

  if (candidateIdsParam === null) {
    return sql`
    select c.id, c.email, c.email_hash
    from contacts c
    where c.organization_id = ${organizationId}
      and c.opted_out_at is null
      and ${activeNotSnoozedCondition(contactAlias)}
      and ${targetClause}
      ${exclusionSql}
      ${frequencySql}
      ${notSuppressedContactSql(sql`c.organization_id`, sql`c`)}
  `;
  }

  // WARNING: `coalesce(c.organization_id, '')` prevents `contacts_org_created_at_idx` from beating `contacts_pkey` on unanalyzed tables when checking a small micro-batch of candidate Contact IDs.
  return sql`
    select c.id, c.email, c.email_hash
    from contacts c
    where c.id = any(${candidateIdsParam})
      and coalesce(c.organization_id, '') = ${organizationId}
      and c.opted_out_at is null
      and ${activeNotSnoozedCondition(contactAlias)}
      and ${targetClause}
      ${exclusionSql}
      ${frequencySql}
      ${notSuppressedContactSql(sql`c.organization_id`, sql`c`)}
  `;
};

/**
 * Counts eligible Campaign recipients alongside otherwise-eligible Contacts
 * currently excluded by an active Snooze (`snoozed_until > now()`) in a single
 * pass using the exact same targeting, exclusion, frequency, and suppression
 * predicates as `campaignRecipientsSql`.
 */
export const campaignRecipientSummarySql = ({
  applyExclusions,
  emailFrequency,
  excludedListIds,
  excludedSegments,
  fieldsByKey,
  listIds,
  organizationId,
  targetSegments,
}: {
  readonly applyExclusions: boolean;
  readonly emailFrequency?: EmailFrequency | undefined;
  readonly excludedListIds: readonly ListId[];
  readonly excludedSegments: readonly SegmentDefinition[];
  readonly fieldsByKey: ReadonlyMap<string, ResolvedSegmentField>;
  readonly listIds: readonly ListId[];
  readonly organizationId: OrganizationId;
  readonly targetSegments: readonly SegmentDefinition[];
}) => {
  const contactAlias = sql.raw("c");

  const compileContext: SegmentCompileContext = {
    contactAlias,
    fieldsByKey,
    organizationId,
  };

  const targetClause = compileCampaignTargetClause({
    candidateIdsParam: null,
    compileContext,
    fieldsByKey,
    listIds,
    organizationId,
    targetSegments,
  });

  const exclusionClauses: SQL[] = [];

  if (applyExclusions && excludedListIds.length > 0) {
    const excludedListParams = sql.join(
      excludedListIds.map((id) => sql`${id}`),
      sql`, `
    );

    exclusionClauses.push(sql`not exists (
      select 1 from subscriptions s
      where s.organization_id = c.organization_id
        and s.contact_id = c.id
        and s.list_id in (${excludedListParams})
    )`);
  }

  if (applyExclusions && excludedSegments.length > 0) {
    for (const definition of excludedSegments) {
      exclusionClauses.push(
        findUnresolvedSegmentReference(definition) === null
          ? sql`not coalesce(${compileSegmentDefinition(definition, compileContext)}, false)`
          : sql`false`
      );
    }
  }

  const exclusionSql =
    exclusionClauses.length === 0
      ? sql``
      : sql`and ${sql.join(exclusionClauses, sql` and `)}`;

  const frequencySql =
    emailFrequency === undefined
      ? sql``
      : sql`and c.email_frequency = ${emailFrequency}`;

  return sql`
    select
      (count(*) filter (where ${activeNotSnoozedCondition(contactAlias)}))::int as recipients,
      (count(*) filter (where c.snoozed_until is not null and c.snoozed_until > now()))::int as snoozed_excluded
    from contacts c
    where c.organization_id = ${organizationId}
      and c.opted_out_at is null
      and ${targetClause}
      ${exclusionSql}
      ${frequencySql}
      ${notSuppressedContactSql(sql`c.organization_id`, sql`c`)}
  `;
};
