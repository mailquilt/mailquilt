import { Schema } from "effect";

import {
  AutomationIdSchema,
  AutomationVersionIdSchema,
  ProviderConnectionIdSchema,
} from "../ids.ts";
import {
  AutomationName,
  AutomationStatusSchema,
} from "./automation-definition.ts";

/** Summary view of an Automation returned by `GET /automations`. */
export class AutomationSummary extends Schema.Class<AutomationSummary>(
  "AutomationSummary"
)({
  createdAt: Schema.DateTimeUtc,
  id: AutomationIdSchema,
  name: AutomationName,
  providerConnectionId: Schema.NullOr(ProviderConnectionIdSchema),
  publishedVersionId: Schema.NullOr(AutomationVersionIdSchema),
  publishedVersionNumber: Schema.NullOr(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
  ),
  status: AutomationStatusSchema,
  triggerKind: Schema.Literals([
    "list_joined",
    "tag_added",
    "tag_removed",
    "field_changed",
    "event_recorded",
    "link_clicked",
    "email_opened",
  ]),
  updatedAt: Schema.DateTimeUtc,
}) {}
