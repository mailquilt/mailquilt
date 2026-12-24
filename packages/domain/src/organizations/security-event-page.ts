import { Schema } from "effect";

import { SecurityEventIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import { SecurityEvent } from "./security-event.ts";

/**
 * One page of an Organization's security events, newest first (ADR 0008).
 * `total` counts every matching event, and `start` is how many come before
 * this page. `previous` and `next` are the cursors for the pages either side,
 * or null at either end.
 */
export class SecurityEventPage extends Schema.Class<SecurityEventPage>(
  "SecurityEventPage"
)({
  events: Schema.Array(SecurityEvent),
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
  start: Count,
  previous: Schema.NullOr(SecurityEventIdSchema),
  next: Schema.NullOr(SecurityEventIdSchema),
}) {}
