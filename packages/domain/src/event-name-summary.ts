import { Schema } from "effect";

import { EventName } from "./contact-event.ts";

/** Summary of a distinct Event name seen in `contact_events` or mapped on an Incoming Webhook. */
export class EventNameSummary extends Schema.Class<EventNameSummary>(
  "EventNameSummary"
)({
  lastOccurredAt: Schema.NullOr(Schema.DateTimeUtc),
  name: EventName,
  propertyKeys: Schema.Array(Schema.String),
}) {}
