import { Schema } from "effect";

import { AutomationName } from "../automations/automation-definition.ts";
import { CampaignSubject } from "../campaigns/campaign-content.ts";
import {
  AutomationIdSchema,
  CampaignIdSchema,
  IncomingWebhookIdSchema,
  SegmentIdSchema,
} from "../ids.ts";
import { IncomingWebhookName } from "../incoming-webhooks/incoming-webhook.ts";
import { SegmentName } from "../segments/segment.ts";

const BlockingCampaignStatusSchema = Schema.Literals([
  "scheduled",
  "preparing",
  "sending",
  "paused",
]);

const BlockingAutomationStatusSchema = Schema.Literals(["active", "paused"]);

/** Active or paused Automation statuses that block deleting a Trigger List. */
export type BlockingAutomationStatus =
  typeof BlockingAutomationStatusSchema.Type;

/** Active Campaign statuses that block deleting a List or Segment they reference. */
export type BlockingCampaignStatus = typeof BlockingCampaignStatusSchema.Type;

/** An active Campaign that currently blocks deleting a List or Segment. */
export const ListInUseCampaignSchema = Schema.Struct({
  id: CampaignIdSchema,
  status: BlockingCampaignStatusSchema,
  subject: CampaignSubject,
}).annotate({ identifier: "ListInUseCampaign" });

export type ListInUseCampaign = typeof ListInUseCampaignSchema.Type;

/** A Segment whose rules reference a List and therefore block deleting it. */
export const ListInUseSegmentSchema = Schema.Struct({
  id: SegmentIdSchema,
  name: SegmentName,
}).annotate({ identifier: "ListInUseSegment" });

export type ListInUseSegment = typeof ListInUseSegmentSchema.Type;

/** An active or paused Automation whose Trigger references a List and blocks deleting it. */
export const ListInUseAutomationSchema = Schema.Struct({
  id: AutomationIdSchema,
  name: AutomationName,
  status: BlockingAutomationStatusSchema,
}).annotate({ identifier: "ListInUseAutomation" });

export type ListInUseAutomation = typeof ListInUseAutomationSchema.Type;

/** An Incoming Webhook whose mapping references a List or Tag and blocks deleting it. */
export const ListInUseIncomingWebhookSchema = Schema.Struct({
  id: IncomingWebhookIdSchema,
  name: IncomingWebhookName,
}).annotate({ identifier: "ListInUseIncomingWebhook" });

export type ListInUseIncomingWebhook =
  typeof ListInUseIncomingWebhookSchema.Type;

/**
 * The List cannot be deleted because active Campaigns (`scheduled`,
 * `preparing`, `sending`, or `paused`), saved Segments, active/paused
 * Automations, or Incoming Webhook mappings still depend on it.
 */
export class ListInUse extends Schema.TaggedError<ListInUse>()("ListInUse", {
  automations: Schema.Array(ListInUseAutomationSchema),
  campaigns: Schema.Array(ListInUseCampaignSchema),
  incomingWebhooks: Schema.Array(ListInUseIncomingWebhookSchema),
  segments: Schema.Array(ListInUseSegmentSchema),
}) {}

/** The List doesn't exist in this Organization. */
export class ListNotFound extends Schema.TaggedError<ListNotFound>()(
  "ListNotFound",
  {}
) {}

/** Publishing a signup page requires a URL slug. */
export class SignupFormSlugRequired extends Schema.TaggedError<SignupFormSlugRequired>()(
  "SignupFormSlugRequired",
  {}
) {}

/** Another List already uses this signup page slug. */
export class SignupFormSlugTaken extends Schema.TaggedError<SignupFormSlugTaken>()(
  "SignupFormSlugTaken",
  {}
) {}

/** A signup form configuration references an unknown Contact custom field key. */
export class SignupFormInvalidField extends Schema.TaggedError<SignupFormInvalidField>()(
  "SignupFormInvalidField",
  {
    fieldKey: Schema.String,
  }
) {}

/** A signup form selected a captcha provider whose keys are not configured on this instance. */
export class SignupFormCaptchaUnavailable extends Schema.TaggedError<SignupFormCaptchaUnavailable>()(
  "SignupFormCaptchaUnavailable",
  {
    provider: Schema.Literals(["hcaptcha", "turnstile"]),
  }
) {}

/** Hosted deployments require bot protection and reject honeypot-only signup forms. */
export class SignupFormCaptchaRequired extends Schema.TaggedError<SignupFormCaptchaRequired>()(
  "SignupFormCaptchaRequired",
  {}
) {}

/** A signup form configuration references a missing, foreign, or self additional List. */
export class SignupFormInvalidAdditionalList extends Schema.TaggedError<SignupFormInvalidAdditionalList>()(
  "SignupFormInvalidAdditionalList",
  {
    detail: Schema.String,
  }
) {}
