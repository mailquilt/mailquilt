import { Schema } from "effect";

import { StepIdSchema } from "../automations/automation-definition.ts";
import { ClickClassificationSchema } from "../delivery/nhi-classifier.ts";
import {
  AutomationIdSchema,
  AutomationRunIdSchema,
  CampaignIdSchema,
  ConsentArtifactIdSchema,
  EventIdSchema,
  ListIdSchema,
  TemplateIdSchema,
  TransactionalMessageIdSchema,
} from "../ids.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import { TransactionalMessageStatusSchema } from "../transactional/transactional-message.ts";
import {
  ConsentEventActionSchema,
  ConsentEventSourceSchema,
} from "./consent-event.ts";
import {
  ContactEventSourceSchema,
  EventName,
  EventProperties,
} from "./contact-event.ts";

/** Default number of timeline items returned per page. */
export const DEFAULT_TIMELINE_PAGE_SIZE = 25;

/** Maximum number of timeline items returned per page. */
export const MAX_TIMELINE_PAGE_SIZE = 50;

/** Bounded page size accepted by the Contact Activity Timeline endpoint. */
export const ContactTimelineLimit = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1, {
    message: "Limit must be at least 1.",
  }),
  Schema.isLessThanOrEqualTo(MAX_TIMELINE_PAGE_SIZE, {
    message: `Limit must be at most ${MAX_TIMELINE_PAGE_SIZE}.`,
  })
);

/** Category filter accepted by `GET /contacts/:contactId/timeline?kind=...`. */
export const ContactTimelineCategorySchema = Schema.Literals([
  "all",
  "sends",
  "engagement",
  "consent",
  "events",
]);

export type ContactTimelineCategory = typeof ContactTimelineCategorySchema.Type;

const TIMELINE_CURSOR_PATTERN =
  /^(?<iso>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)~(?<id>[a-z]{2,4}:[A-Za-z0-9_-]{1,80})$/u;

const TIMELINE_CURSOR_MAX_LENGTH = 128;

/** Parsed microsecond-exact composite cursor for the Contact Activity Timeline. */
export interface ParsedTimelineCursor {
  readonly id: string;
  readonly occurredAtIso: string;
}

const isValidUtcIsoTimestamp = (iso: string) => {
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7));
  const day = Number(iso.slice(8, 10));
  const hour = Number(iso.slice(11, 13));
  const minute = Number(iso.slice(14, 16));
  const second = Number(iso.slice(17, 19));

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return false;
  }

  const check = new Date(Date.UTC(year, month - 1, day, hour, minute, second));

  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day &&
    check.getUTCHours() === hour &&
    check.getUTCMinutes() === minute &&
    check.getUTCSeconds() === second
  );
};

/** Parses a composite timeline cursor into its UTC microsecond timestamp and item ID. */
export const parseContactTimelineCursor = (cursor: string) => {
  if (cursor.length === 0 || cursor.length > TIMELINE_CURSOR_MAX_LENGTH) {
    return null;
  }

  const match = TIMELINE_CURSOR_PATTERN.exec(cursor);

  if (match?.groups?.iso === undefined || match.groups.id === undefined) {
    return null;
  }

  if (!isValidUtcIsoTimestamp(match.groups.iso)) {
    return null;
  }

  return {
    id: match.groups.id,
    occurredAtIso: match.groups.iso,
  } satisfies ParsedTimelineCursor;
};

/** Encodes a microsecond-exact UTC ISO timestamp and deterministic item ID into a timeline cursor. */
export const formatContactTimelineCursor = (
  occurredAtIso: string,
  id: string
) => `${occurredAtIso}~${id}`;

/** Opaque composite cursor (`<utc-microsecond-iso>~<source-prefix>:<id>`) for timeline pagination. */
export const ContactTimelineCursor = Schema.String.check(
  Schema.isMaxLength(TIMELINE_CURSOR_MAX_LENGTH, {
    message: "Invalid timeline cursor.",
  }),
  noNulCharacters,
  Schema.makeFilter((value) => parseContactTimelineCursor(value) !== null, {
    message: "Invalid timeline cursor.",
  })
);

const TimelineItemId = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(96),
  noNulCharacters
);

const TimelineTitle = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(200),
  noNulCharacters
);

const TimelineSummary = Schema.NullOr(
  Schema.String.check(Schema.isMaxLength(512), noNulCharacters)
);

const TimelineBounceTypeSchema = Schema.Literals(["hard", "soft"]);

const TimelineBaseFields = {
  id: TimelineItemId,
  occurredAt: Schema.DateTimeUtc,
  summary: TimelineSummary,
  title: TimelineTitle,
};

const MessageOriginFields = {
  automationId: Schema.NullOr(AutomationIdSchema),
  automationName: Schema.NullOr(Schema.String),
  automationRunId: Schema.NullOr(AutomationRunIdSchema),
  automationStepId: Schema.NullOr(StepIdSchema),
  campaignId: Schema.NullOr(CampaignIdSchema),
  campaignSubject: Schema.NullOr(Schema.String),
};

const CampaignSentTimelineItem = Schema.Struct({
  ...TimelineBaseFields,
  campaignId: Schema.NullOr(CampaignIdSchema),
  campaignSubject: Schema.NullOr(Schema.String),
  kind: Schema.Literal("campaign_sent"),
});

const AutomationSentTimelineItem = Schema.Struct({
  ...TimelineBaseFields,
  automationId: Schema.NullOr(AutomationIdSchema),
  automationName: Schema.NullOr(Schema.String),
  automationRunId: Schema.NullOr(AutomationRunIdSchema),
  automationStepId: Schema.NullOr(StepIdSchema),
  kind: Schema.Literal("automation_sent"),
});

const TransactionalSentTimelineItem = Schema.Struct({
  ...TimelineBaseFields,
  kind: Schema.Literal("transactional_sent"),
  status: TransactionalMessageStatusSchema,
  subject: Schema.String,
  templateId: Schema.NullOr(TemplateIdSchema),
  transactionalMessageId: TransactionalMessageIdSchema,
});

const EmailOpenedTimelineItem = Schema.Struct({
  ...TimelineBaseFields,
  ...MessageOriginFields,
  kind: Schema.Literal("email_opened"),
  likelyMachineOpen: Schema.NullOr(Schema.Boolean),
});

const LinkClickedTimelineItem = Schema.Struct({
  ...TimelineBaseFields,
  ...MessageOriginFields,
  botScore: Schema.NullOr(Schema.Int),
  clickClassification: Schema.NullOr(ClickClassificationSchema),
  kind: Schema.Literal("link_clicked"),
  url: Schema.NullOr(Schema.String),
});

const BouncedTimelineItem = Schema.Struct({
  ...TimelineBaseFields,
  ...MessageOriginFields,
  bounceType: TimelineBounceTypeSchema,
  kind: Schema.Literal("bounced"),
  transactionalMessageId: Schema.NullOr(TransactionalMessageIdSchema),
  transactionalSubject: Schema.NullOr(Schema.String),
});

const ComplainedTimelineItem = Schema.Struct({
  ...TimelineBaseFields,
  ...MessageOriginFields,
  kind: Schema.Literal("complained"),
  transactionalMessageId: Schema.NullOr(TransactionalMessageIdSchema),
  transactionalSubject: Schema.NullOr(Schema.String),
});

const UnsubscribedTimelineItem = Schema.Struct({
  ...TimelineBaseFields,
  ...MessageOriginFields,
  kind: Schema.Literal("unsubscribed"),
});

const ConsentEventTimelineItem = Schema.Struct({
  ...TimelineBaseFields,
  action: ConsentEventActionSchema,
  consentArtifactId: Schema.NullOr(ConsentArtifactIdSchema),
  kind: Schema.Literal("consent_event"),
  listId: Schema.NullOr(ListIdSchema),
  listName: Schema.NullOr(Schema.String),
  source: ConsentEventSourceSchema,
});

const ContactEventTimelineItem = Schema.Struct({
  ...TimelineBaseFields,
  eventId: EventIdSchema,
  eventName: EventName,
  kind: Schema.Literal("contact_event"),
  properties: EventProperties,
  source: ContactEventSourceSchema,
});

const ContactTimelineItemSchema = Schema.Union([
  CampaignSentTimelineItem,
  AutomationSentTimelineItem,
  TransactionalSentTimelineItem,
  EmailOpenedTimelineItem,
  LinkClickedTimelineItem,
  BouncedTimelineItem,
  ComplainedTimelineItem,
  UnsubscribedTimelineItem,
  ConsentEventTimelineItem,
  ContactEventTimelineItem,
]);

export type ContactTimelineItem = typeof ContactTimelineItemSchema.Type;

/** One cursor-paged page of a Contact's chronological Activity Timeline, newest first. */
export class ContactTimelinePage extends Schema.Class<ContactTimelinePage>(
  "ContactTimelinePage"
)({
  items: Schema.Array(ContactTimelineItemSchema),
  nextCursor: Schema.NullOr(ContactTimelineCursor),
}) {}
