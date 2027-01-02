import { DateTime, Effect, Schema } from "effect";

import {
  BROWSER_EMAIL_INPUT_PATTERN,
  MAX_EMAIL_LENGTH,
} from "../account/account.ts";
import {
  AddressFlagSchema,
  AddressVerificationStatusSchema,
} from "../address-checks/address-checks.ts";
import { StepIdSchema } from "../automations/automation-definition.ts";
import { CampaignSubject } from "../campaigns/campaign-content.ts";
import { RecipientLocaleSchema } from "../i18n/recipient-locales.ts";
import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
  SuppressionIdSchema,
} from "../ids.ts";
import { Subscription } from "../lists/subscription.ts";
import {
  GrievanceOfficerContact,
  PrivacyNoticeUrl,
} from "../organizations/organization.ts";
import { Count } from "../shared/count.ts";
import { SuppressionReasonSchema } from "../suppressions/suppression-reason.ts";
import { ContactTag } from "../tags/tag.ts";
import { ConsentArtifact } from "./consent-artifact.ts";
import { AuditEventId, ConsentEvent } from "./consent-event.ts";
import { ContactEvent } from "./contact-event.ts";
import { ContactFieldsSchema } from "./contact-field.ts";
import { EmailFrequencySchema } from "./email-frequency.ts";

/**
 * Returns `true` when `contact.snoozedUntil` is set and still in the future
 * relative to `now`.
 */
export const isContactSnoozed = (
  contact: { readonly snoozedUntil: DateTime.Utc | null },
  now: DateTime.Utc = DateTime.nowUnsafe()
) =>
  contact.snoozedUntil !== null &&
  DateTime.isGreaterThan(contact.snoozedUntil, now);

/**
 * One Contact's lifetime engagement summary across Campaigns, stored
 * separately from raw delivery events so it survives event retention.
 */
export class ContactEngagement extends Schema.Class<ContactEngagement>(
  "ContactEngagement"
)({
  sent: Count,
  bounced: Count,
  complained: Count,
  unsubscribed: Count,
  opened: Count,
  clicked: Count,
  humanOpened: Count.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(0)),
    Schema.withConstructorDefault(Effect.succeed(0))
  ),
  humanClicked: Count.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(0)),
    Schema.withConstructorDefault(Effect.succeed(0))
  ),
  lastSentAt: Schema.NullOr(Schema.DateTimeUtc),
  lastOpenedAt: Schema.NullOr(Schema.DateTimeUtc),
  lastClickedAt: Schema.NullOr(Schema.DateTimeUtc),
  lastHumanOpenedAt: Schema.NullOr(Schema.DateTimeUtc).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  lastHumanClickedAt: Schema.NullOr(Schema.DateTimeUtc).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
}) {}

/**
 * An active Organization-wide Suppression matching a Contact's current email
 * address.
 */
export class ContactSuppression extends Schema.Class<ContactSuppression>(
  "ContactSuppression"
)({
  id: SuppressionIdSchema,
  reason: SuppressionReasonSchema,
  createdAt: Schema.DateTimeUtc,
}) {}

const DeliveryEventKindSchema = Schema.Literals([
  "sent",
  "bounced",
  "soft-bounced",
  "complained",
  "unsubscribed",
  "opened",
  "clicked",
]);

/** One retained Campaign or Automation delivery event included in a Contact's GDPR export. */
export class ContactDeliveryEvent extends Schema.Class<ContactDeliveryEvent>(
  "ContactDeliveryEvent"
)({
  automationRunId: Schema.NullOr(AutomationRunIdSchema),
  automationStepId: Schema.NullOr(StepIdSchema),
  campaignId: Schema.NullOr(CampaignIdSchema),
  campaignSubject: Schema.NullOr(CampaignSubject),
  id: AuditEventId,
  kind: DeliveryEventKindSchema,
  occurredAt: Schema.DateTimeUtc,
  providerMessageId: Schema.NullOr(Schema.String),
}) {}

export const ContactEmail = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an email address." }),
  Schema.isMaxLength(MAX_EMAIL_LENGTH, {
    message: `Use at most ${MAX_EMAIL_LENGTH} characters.`,
  }),
  Schema.isPattern(BROWSER_EMAIL_INPUT_PATTERN, {
    message: "Enter an email address like name@example.com.",
  })
);

/**
 * One person in an Organization, identified by their email address, with
 * their Subscriptions, oldest first, their Tags, alphabetical, their Opt-out
 * and Suppression state, their address hygiene flags, their engagement
 * summary, and their custom field values.
 */
export class Contact extends Schema.Class<Contact>("Contact")({
  addressFlags: Schema.Array(AddressFlagSchema),
  addressVerificationStatus: Schema.NullOr(AddressVerificationStatusSchema),
  addressVerifiedAt: Schema.NullOr(Schema.DateTimeUtc),
  /** Nullable per-Contact click profiling override (`null` inherits Org tracking privacy profile). */
  clickProfilingAllowed: Schema.NullOr(Schema.Boolean),
  createdAt: Schema.DateTimeUtc,
  email: ContactEmail,
  /** Recipient-chosen marketing email cadence (`all`, `weekly`, or `monthly`). */
  emailFrequency: EmailFrequencySchema.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("all" as const)),
    Schema.withConstructorDefault(Effect.succeed("all" as const))
  ),
  engagement: ContactEngagement,
  fields: ContactFieldsSchema,
  id: ContactIdSchema,
  locale: Schema.NullOr(RecipientLocaleSchema),
  /** Nullable per-Contact open-tracking pixel override (`null` inherits Org tracking privacy profile). */
  openPixelAllowed: Schema.NullOr(Schema.Boolean),
  optedOutAt: Schema.NullOr(Schema.DateTimeUtc),
  /** Optional temporary marketing pause deadline (`null` when not snoozed). */
  snoozedUntil: Schema.NullOr(Schema.DateTimeUtc).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  subscriptions: Schema.Array(Subscription),
  suppression: Schema.NullOr(ContactSuppression),
  tags: Schema.Array(ContactTag),
}) {}

/** How many items one page of a long collection holds (ADR 0008). */
export const PAGE_SIZE = 50;

/**
 * Maximum exact row count computed for cursor-paged collections (ADR 0008).
 * Collections with more than `PAGE_TOTAL_CAP` matching rows report
 * `total: PAGE_TOTAL_CAP` and `totalCapped: true`.
 */
export const PAGE_TOTAL_CAP = 10_000;

/**
 * One page of an Organization's Contacts, newest first (ADR 0008). `total`
 * counts matching Contacts up to `PAGE_TOTAL_CAP` (setting `totalCapped: true`
 * when more rows match), and `start` is how many of them come before this page.
 * `previous` and `next` are the cursors for the pages either side, or null at
 * either end.
 */
export class ContactPage extends Schema.Class<ContactPage>("ContactPage")({
  contacts: Schema.Array(Contact),
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
  start: Count,
  previous: Schema.NullOr(ContactIdSchema),
  next: Schema.NullOr(ContactIdSchema),
}) {}

/**
 * Complete single-Contact GDPR data export payload containing the Contact's
 * profile, custom fields, Tags, Subscriptions, Opt-out and Suppression status,
 * lifetime engagement summary, append-only consent history, retained Campaign
 * delivery events, and retained Contact Events.
 */
export class ContactGdprExport extends Schema.Class<ContactGdprExport>(
  "ContactGdprExport"
)({
  consentArtifacts: Schema.Array(ConsentArtifact),
  consentEvents: Schema.Array(ConsentEvent),
  contact: Contact,
  deliveryEvents: Schema.Array(ContactDeliveryEvent),
  events: Schema.Array(ContactEvent),
  exportedAt: Schema.DateTimeUtc,
  grievanceOfficerContact: Schema.NullOr(GrievanceOfficerContact).pipe(
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  organizationId: OrganizationIdSchema,
  privacyNoticeUrl: Schema.NullOr(PrivacyNoticeUrl).pipe(
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
}) {}
