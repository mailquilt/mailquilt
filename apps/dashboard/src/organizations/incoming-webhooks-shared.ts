import {
  EMPTY_INCOMING_WEBHOOK_MAPPING,
  EventName,
  IncomingWebhookAuthHeader,
  IncomingWebhookName,
  IncomingWebhookSafeHeader,
  IncomingWebhookSourceEvent,
} from "@repo/domain";
import type {
  IncomingWebhook,
  IncomingWebhookAuthMode,
  IncomingWebhookMapping,
} from "@repo/domain";
import { DateTime, Schema } from "effect";

import { matchApiError } from "../api-errors.ts";

const validateWebhookNameStandard =
  Schema.toStandardSchemaV1(IncomingWebhookName)["~standard"].validate;

const validateAuthHeaderStandard = Schema.toStandardSchemaV1(
  IncomingWebhookAuthHeader
)["~standard"].validate;

const validateSafeHeaderStandard = Schema.toStandardSchemaV1(
  IncomingWebhookSafeHeader
)["~standard"].validate;

const validateEventNameStandard =
  Schema.toStandardSchemaV1(EventName)["~standard"].validate;

const validateSourceEventStandard = Schema.toStandardSchemaV1(
  IncomingWebhookSourceEvent
)["~standard"].validate;

/** Validates a webhook name and preserves the domain schema's exact error message. */
export const validateIncomingWebhookName = (raw: string) => {
  const result = validateWebhookNameStandard(raw);

  if ("value" in result) {
    return { ok: true as const, value: result.value };
  }

  return {
    error:
      "issues" in result
        ? (result.issues[0]?.message ?? "Enter a name for the webhook.")
        : "Enter a name for the webhook.",
    ok: false as const,
  };
};

/** Validates a custom signature header name and preserves the domain schema's exact error message. */
export const validateIncomingWebhookAuthHeader = (raw: string) => {
  const result = validateAuthHeaderStandard(raw);

  if ("value" in result) {
    return { ok: true as const, value: result.value };
  }

  return {
    error:
      "issues" in result
        ? (result.issues[0]?.message ??
          "Header names can contain only letters, numbers, and hyphens.")
        : "Header names can contain only letters, numbers, and hyphens.",
    ok: false as const,
  };
};

/** Validates a non-sensitive HTTP header used for event routing or deduplication. */
export const validateIncomingWebhookSafeHeader = (raw: string) => {
  const result = validateSafeHeaderStandard(raw);

  if ("value" in result) {
    return { ok: true as const, value: result.value };
  }

  return {
    error:
      "issues" in result
        ? (result.issues[0]?.message ??
          "Auth, cookie, API key, and signature headers cannot be used.")
        : "Auth, cookie, API key, and signature headers cannot be used.",
    ok: false as const,
  };
};

/** Validates an event name and preserves the domain schema's exact error message. */
export const validateIncomingWebhookEventName = (raw: string) => {
  const result = validateEventNameStandard(raw);

  if ("value" in result) {
    return { ok: true as const, value: result.value };
  }

  return {
    error:
      "issues" in result
        ? (result.issues[0]?.message ??
          "Use only lowercase letters, numbers, dots, underscores, and hyphens.")
        : "Use only lowercase letters, numbers, dots, underscores, and hyphens.",
    ok: false as const,
  };
};

/** Validates an external incoming event name used in event routing rules. */
export const validateIncomingWebhookSourceEvent = (raw: string) => {
  const result = validateSourceEventStandard(raw);

  if ("value" in result) {
    return { ok: true as const, value: result.value };
  }

  return {
    error:
      "issues" in result
        ? (result.issues[0]?.message ?? "Enter an incoming event name.")
        : "Enter an incoming event name.",
    ok: false as const,
  };
};

/** Short badge labels for each signature verification mode. */
export const WEBHOOK_AUTH_MODE_SHORT_LABELS: Record<
  IncomingWebhookAuthMode,
  string
> = {
  "hmac-calcom": "Cal.com",
  "hmac-calendly": "Calendly",
  "hmac-custom": "Custom HMAC",
  "hmac-paddle": "Paddle",
  "hmac-stripe": "Stripe",
  "hmac-tally": "Tally",
  "hmac-typeform": "Typeform",
  "shared-secret": "Shared secret",
  "standard-webhooks": "Standard Webhooks",
};

/** Full dropdown labels naming the verification header for each signature mode. */
export const WEBHOOK_AUTH_MODE_SELECT_ITEMS: Record<
  IncomingWebhookAuthMode,
  string
> = {
  "hmac-calcom": "Cal.com (X-Cal-Signature-256)",
  "hmac-calendly": "Calendly (Calendly-Webhook-Signature)",
  "hmac-custom": "Custom HMAC-SHA256 (X-Webhook-Signature)",
  "hmac-paddle": "Paddle (Paddle-Signature)",
  "hmac-stripe": "Stripe (Stripe-Signature)",
  "hmac-tally": "Tally (Tally-Signature)",
  "hmac-typeform": "Typeform (Typeform-Signature)",
  "shared-secret": "Shared secret (X-Mailquilt-Secret / Bearer)",
  "standard-webhooks": "Standard Webhooks (Svix)",
};

type WebhookPresetGroup =
  | "Auth & dev tools"
  | "Checkout & billing"
  | "Forms & scheduling"
  | "Standards";

export interface IncomingWebhookPreset {
  readonly authHeader: string | null;
  readonly authMode: IncomingWebhookAuthMode;
  readonly detail: string;
  readonly group: WebhookPresetGroup;
  readonly id: string;
  readonly label: string;
  readonly mapping?: IncomingWebhookMapping;
  readonly searchText: string;
  readonly secretHelp: string;
}

/**
 * Grouped signature standards and provider presets shown in the
 * `Add incoming webhook` SearchablePicker.
 */
export const WEBHOOK_PRESET_CATALOG: readonly IncomingWebhookPreset[] = [
  {
    authHeader: null,
    authMode: "hmac-custom",
    detail: "X-Webhook-Signature",
    group: "Standards",
    id: "hmac-custom",
    label: "Custom HMAC-SHA256",
    searchText: "Custom HMAC-SHA256 X-Webhook-Signature X-Signature standard",
    secretHelp:
      "Verifies HMAC-SHA256 hex (or sha256=<hex>) in the configured signature header.",
  },
  {
    authHeader: null,
    authMode: "standard-webhooks",
    detail: "webhook-signature",
    group: "Standards",
    id: "standard-webhooks",
    label: "Standard Webhooks (Svix)",
    mapping: {
      ...EMPTY_INCOMING_WEBHOOK_MAPPING,
      deduplication: { header: "webhook-id", source: "header" },
    },
    searchText:
      "Standard Webhooks Svix webhook-id webhook-timestamp webhook-signature svix-id svix-signature whsec",
    secretHelp:
      "Verifies webhook-* or svix-* id, timestamp, and signature headers.",
  },
  {
    authHeader: null,
    authMode: "shared-secret",
    detail: "Static header token",
    group: "Standards",
    id: "shared-secret",
    label: "Shared secret",
    searchText: "Shared secret Bearer X-Mailquilt-Secret static header token",
    secretHelp:
      "Compares X-Mailquilt-Secret or Authorization: Bearer in constant time.",
  },
  {
    authHeader: null,
    authMode: "hmac-tally",
    detail: "Tally-Signature",
    group: "Forms & scheduling",
    id: "tally",
    label: "Tally",
    searchText: "Tally forms Tally-Signature",
    secretHelp: "Verifies the Tally-Signature HMAC-SHA256 header.",
  },
  {
    authHeader: null,
    authMode: "hmac-typeform",
    detail: "Typeform-Signature",
    group: "Forms & scheduling",
    id: "typeform",
    label: "Typeform",
    searchText: "Typeform forms Typeform-Signature",
    secretHelp: "Verifies the Typeform-Signature HMAC-SHA256 header.",
  },
  {
    authHeader: null,
    authMode: "hmac-calcom",
    detail: "X-Cal-Signature-256",
    group: "Forms & scheduling",
    id: "calcom",
    label: "Cal.com",
    searchText: "Cal.com scheduling bookings X-Cal-Signature-256",
    secretHelp: "Verifies the X-Cal-Signature-256 HMAC-SHA256 header.",
  },
  {
    authHeader: null,
    authMode: "hmac-calendly",
    detail: "Calendly-Webhook-Signature",
    group: "Forms & scheduling",
    id: "calendly",
    label: "Calendly",
    searchText: "Calendly scheduling bookings Calendly-Webhook-Signature",
    secretHelp:
      "Verifies Calendly-Webhook-Signature with a 5-minute replay window.",
  },
  {
    authHeader: null,
    authMode: "hmac-stripe",
    detail: "Stripe-Signature",
    group: "Checkout & billing",
    id: "stripe",
    label: "Stripe",
    mapping: {
      ...EMPTY_INCOMING_WEBHOOK_MAPPING,
      customFields: {
        billing_status: "data.object.status",
        customer_id: "data.object.customer",
        mrr_cents: "data.object.items.data[0].price.unit_amount",
        plan_name: "data.object.items.data[0].price.nickname",
        trial_ends_at: "data.object.trial_end",
      },
      deduplication: { path: "id", source: "body" },
      emailPath: "data.object.customer_email",
      eventRouting: {
        path: "type",
        properties: {},
        rules: [
          {
            incomingEvent: "customer.subscription.created",
            mailquiltEvent: "trial_started",
          },
          {
            incomingEvent: "invoice.payment_failed",
            mailquiltEvent: "payment_failed",
          },
          {
            incomingEvent: "invoice.paid",
            mailquiltEvent: "invoice_paid",
          },
          {
            incomingEvent: "customer.subscription.deleted",
            mailquiltEvent: "subscription_canceled",
          },
        ],
        source: "body",
      },
      fallbackEmailPaths: [
        "data.object.receipt_email",
        "data.object.billing_details.email",
        "data.object.email",
      ],
    },
    searchText: "Stripe billing checkout payments Stripe-Signature whsec",
    secretHelp: "Verifies Stripe-Signature with a 5-minute replay window.",
  },
  {
    authHeader: null,
    authMode: "hmac-paddle",
    detail: "Paddle-Signature",
    group: "Checkout & billing",
    id: "paddle",
    label: "Paddle",
    mapping: {
      ...EMPTY_INCOMING_WEBHOOK_MAPPING,
      customFields: {
        billing_status: "data.status",
        customer_id: "data.customer_id",
        mrr_cents: "data.items[0].price.unit_price.amount",
        plan_name: "data.items[0].price.name",
        trial_ends_at: "data.current_billing_period.ends_at",
      },
      deduplication: { path: "event_id", source: "body" },
      emailPath: "data.customer.email",
      eventRouting: {
        path: "event_type",
        properties: {},
        rules: [
          {
            incomingEvent: "subscription.created",
            mailquiltEvent: "trial_started",
          },
          {
            incomingEvent: "transaction.payment_failed",
            mailquiltEvent: "payment_failed",
          },
          {
            incomingEvent: "transaction.paid",
            mailquiltEvent: "invoice_paid",
          },
          {
            incomingEvent: "subscription.canceled",
            mailquiltEvent: "subscription_canceled",
          },
        ],
        source: "body",
      },
      fallbackEmailPaths: ["data.billing_details.email"],
    },
    searchText: "Paddle Billing MoR checkout Paddle-Signature",
    secretHelp:
      "Verifies Paddle-Signature (ts;h1) with a 5-minute replay window.",
  },
  {
    authHeader: "creem-signature",
    authMode: "hmac-custom",
    detail: "creem-signature",
    group: "Checkout & billing",
    id: "creem",
    label: "Creem",
    mapping: {
      ...EMPTY_INCOMING_WEBHOOK_MAPPING,
      customFields: {
        billing_status: "object.status",
        customer_id: "object.customer.id",
        mrr_cents: "object.product.price",
        plan_name: "object.product.name",
        trial_ends_at: "object.current_period_end_date",
      },
      deduplication: { path: "id", source: "body" },
      emailPath: "object.customer.email",
      eventRouting: {
        path: "eventType",
        properties: {},
        rules: [
          {
            incomingEvent: "checkout.completed",
            mailquiltEvent: "subscription_created",
          },
          {
            incomingEvent: "subscription.trialing",
            mailquiltEvent: "trial_started",
          },
          {
            incomingEvent: "subscription.past_due",
            mailquiltEvent: "payment_failed",
          },
          {
            incomingEvent: "subscription.paid",
            mailquiltEvent: "invoice_paid",
          },
          {
            incomingEvent: "subscription.canceled",
            mailquiltEvent: "subscription_canceled",
          },
        ],
        source: "body",
      },
      fallbackEmailPaths: ["object.order.customer.email"],
    },
    searchText: "Creem MoR checkout billing creem-signature",
    secretHelp: "Verifies the creem-signature HMAC-SHA256 header.",
  },
  {
    authHeader: null,
    authMode: "standard-webhooks",
    detail: "webhook-signature",
    group: "Checkout & billing",
    id: "polar",
    label: "Polar",
    mapping: {
      ...EMPTY_INCOMING_WEBHOOK_MAPPING,
      customFields: {
        billing_status: "data.status",
        customer_id: "data.customer_id",
        mrr_cents: "data.amount",
        plan_name: "data.product.name",
        trial_ends_at: "data.trial_end",
      },
      deduplication: { header: "webhook-id", source: "header" },
      emailPath: "data.customer.email",
      eventRouting: {
        path: "type",
        properties: {},
        rules: [
          {
            incomingEvent: "subscription.created",
            mailquiltEvent: "trial_started",
          },
          {
            incomingEvent: "order.paid",
            mailquiltEvent: "invoice_paid",
          },
          {
            incomingEvent: "subscription.canceled",
            mailquiltEvent: "subscription_canceled",
          },
          {
            incomingEvent: "subscription.revoked",
            mailquiltEvent: "subscription_canceled",
          },
        ],
        source: "body",
      },
      fallbackEmailPaths: ["data.user.email"],
    },
    searchText:
      "Polar MoR checkout billing Standard Webhooks webhook-signature",
    secretHelp:
      "Verifies webhook-id, webhook-timestamp, and webhook-signature headers.",
  },
  {
    authHeader: "X-Signature",
    authMode: "hmac-custom",
    detail: "X-Signature",
    group: "Checkout & billing",
    id: "lemonsqueezy",
    label: "Lemon Squeezy",
    mapping: {
      ...EMPTY_INCOMING_WEBHOOK_MAPPING,
      customFields: {
        billing_status: "data.attributes.status",
        customer_id: "data.attributes.customer_id",
        mrr_cents: "data.attributes.total",
        plan_name: "data.attributes.variant_name",
        trial_ends_at: "data.attributes.trial_ends_at",
      },
      deduplication: { path: "meta.webhook_id", source: "body" },
      emailPath: "data.attributes.user_email",
      eventRouting: {
        path: "meta.event_name",
        properties: {},
        rules: [
          {
            incomingEvent: "subscription_created",
            mailquiltEvent: "trial_started",
          },
          {
            incomingEvent: "subscription_payment_failed",
            mailquiltEvent: "payment_failed",
          },
          {
            incomingEvent: "subscription_payment_success",
            mailquiltEvent: "invoice_paid",
          },
          {
            incomingEvent: "subscription_cancelled",
            mailquiltEvent: "subscription_canceled",
          },
        ],
        source: "body",
      },
      fallbackEmailPaths: ["data.attributes.customer_email"],
    },
    searchText: "Lemon Squeezy MoR checkout billing X-Signature",
    secretHelp: "Verifies the X-Signature HMAC-SHA256 hex header.",
  },
  {
    authHeader: "X-Mailquilt-Secret",
    authMode: "shared-secret",
    detail: "Shared secret",
    group: "Checkout & billing",
    id: "gumroad",
    label: "Gumroad",
    mapping: {
      ...EMPTY_INCOMING_WEBHOOK_MAPPING,
      customFields: {
        customer_id: "purchaser_id",
        mrr_cents: "price",
        plan_name: "product_name",
      },
      deduplication: { path: "sale_id", source: "body" },
      emailPath: "email",
      event: {
        name: "sale_completed",
        properties: {},
      },
      fallbackEmailPaths: ["purchaser_email"],
    },
    searchText: "Gumroad checkout creator sales shared secret",
    secretHelp:
      "Compares X-Mailquilt-Secret or Authorization: Bearer in constant time.",
  },
  {
    authHeader: "X-Hub-Signature-256",
    authMode: "hmac-custom",
    detail: "X-Hub-Signature-256",
    group: "Auth & dev tools",
    id: "github",
    label: "GitHub",
    mapping: {
      ...EMPTY_INCOMING_WEBHOOK_MAPPING,
      deduplication: { header: "X-GitHub-Delivery", source: "header" },
      emailPath: "sender.email",
      eventRouting: {
        header: "X-GitHub-Event",
        properties: {},
        rules: [
          { incomingEvent: "star", mailquiltEvent: "github_star" },
          { incomingEvent: "release", mailquiltEvent: "github_release" },
          {
            incomingEvent: "sponsorship",
            mailquiltEvent: "sponsorship_changed",
          },
        ],
        source: "header",
      },
      fallbackEmailPaths: ["pusher.email", "head_commit.author.email"],
    },
    searchText: "GitHub X-Hub-Signature-256 X-GitHub-Event X-GitHub-Delivery",
    secretHelp: "Verifies the X-Hub-Signature-256 (sha256=<hex>) header.",
  },
  {
    authHeader: null,
    authMode: "standard-webhooks",
    detail: "svix-signature",
    group: "Auth & dev tools",
    id: "clerk",
    label: "Clerk",
    mapping: {
      ...EMPTY_INCOMING_WEBHOOK_MAPPING,
      deduplication: { header: "svix-id", source: "header" },
      emailPath: "data.email_addresses[0].email_address",
      eventRouting: {
        path: "type",
        properties: {},
        rules: [
          { incomingEvent: "user.created", mailquiltEvent: "signed_up" },
          { incomingEvent: "user.updated", mailquiltEvent: "profile_updated" },
          {
            incomingEvent: "session.created",
            mailquiltEvent: "session_started",
          },
        ],
        source: "body",
      },
      fallbackEmailPaths: ["data.primary_email_address"],
    },
    searchText:
      "Clerk auth users Standard Webhooks Svix svix-id svix-signature webhook-signature",
    secretHelp:
      "Verifies svix-id, svix-timestamp, and svix-signature (or webhook-*) headers.",
  },
  {
    authHeader: null,
    authMode: "standard-webhooks",
    detail: "webhook-signature",
    group: "Auth & dev tools",
    id: "supabase",
    label: "Supabase",
    mapping: {
      ...EMPTY_INCOMING_WEBHOOK_MAPPING,
      deduplication: { header: "webhook-id", source: "header" },
      emailPath: "record.email",
      eventRouting: {
        path: "type",
        properties: {},
        rules: [
          { incomingEvent: "INSERT", mailquiltEvent: "record_created" },
          { incomingEvent: "UPDATE", mailquiltEvent: "record_updated" },
        ],
        source: "body",
      },
      fallbackEmailPaths: ["record.raw_user_meta_data.email"],
    },
    searchText: "Supabase auth database Standard Webhooks webhook-signature",
    secretHelp:
      "Verifies webhook-id, webhook-timestamp, and webhook-signature headers.",
  },
];

export const DEFAULT_WEBHOOK_PRESET_ID = "standard-webhooks";

/** Looks up a preset by ID, falling back to Standard Webhooks. */
export const findWebhookPreset = (presetId: string) =>
  WEBHOOK_PRESET_CATALOG.find((preset) => preset.id === presetId) ??
  WEBHOOK_PRESET_CATALOG[1] ??
  WEBHOOK_PRESET_CATALOG[0];

/** Whether a verification preset accepts an optional custom HTTP header name. */
export const supportsCustomAuthHeader = (mode: IncomingWebhookAuthMode) =>
  mode === "hmac-custom" || mode === "shared-secret";

/** Default header placeholder when custom header name is left blank. */
export const defaultHeaderPlaceholder = (mode: IncomingWebhookAuthMode) =>
  mode === "hmac-custom" ? "X-Webhook-Signature" : "X-Mailquilt-Secret";

/** Formats a UTC timestamp for webhook activity and sample selectors. */
export const formatWebhookDateTime = (dt: DateTime.Utc) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(DateTime.toDateUtc(dt));

/** Formats payload byte sizes in plain bytes or KB. */
export const formatPayloadBytes = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;

/** Concise plain-English summary of what a webhook does when requests arrive. */
export const describeWebhookMapping = (
  webhook: IncomingWebhook,
  listNamesById: ReadonlyMap<string, string>
) => {
  if (webhook.mapping.emailPath === null) {
    if (webhook.sampleCount === 0) {
      return "Waiting for a sample payload";
    }

    const noun = webhook.sampleCount === 1 ? "sample" : "samples";

    return `${webhook.sampleCount} ${noun} captured, email field not mapped yet`;
  }

  const parts: string[] = [];

  if (webhook.mapping.listId !== null) {
    const listName = listNamesById.get(webhook.mapping.listId);
    parts.push(
      listName === undefined
        ? "Subscribes to a list"
        : `Subscribes to ${listName}`
    );
  }

  if (webhook.mapping.eventRouting !== null) {
    const ruleCount = webhook.mapping.eventRouting.rules.length;

    if (ruleCount > 0) {
      parts.push(`routes ${ruleCount} ${ruleCount === 1 ? "event" : "events"}`);
    } else {
      const sourceName =
        webhook.mapping.eventRouting.source === "header"
          ? webhook.mapping.eventRouting.header
          : webhook.mapping.eventRouting.path;

      parts.push(`routes events from ${sourceName}`);
    }
  } else if (webhook.mapping.event !== null) {
    parts.push(`records ${webhook.mapping.event.name}`);
  }

  if (parts.length === 0) {
    const customCount = Object.keys(webhook.mapping.customFields).length;

    if (customCount > 0) {
      return `Updates contacts (${customCount} custom ${customCount === 1 ? "field" : "fields"})`;
    }

    if (
      webhook.mapping.tagIds.length > 0 ||
      webhook.mapping.dynamicTagPath !== null
    ) {
      return "Updates contacts and applies tags";
    }

    return "Creates or updates contacts";
  }

  const [first = "", ...rest] = parts;
  const capitalized = first.charAt(0).toUpperCase() + first.slice(1);

  return rest.length === 0
    ? capitalized
    : `${capitalized} and ${rest.join(", ")}`;
};

/** Maps Incoming Webhook API errors into plain-English messages. */
export const incomingWebhookErrorMessage = (error: Error, fallback: string) =>
  matchApiError(error, {
    fallback,
    overrides: {
      IncomingWebhookMappingRequired:
        "Add a contact email JSON path before enabling this webhook.",
      IncomingWebhookNotFound:
        "That incoming webhook no longer exists. Refresh to see the current list.",
      InsufficientRole:
        "Only an organization owner or admin can manage incoming webhooks.",
      ListNotFound: "The selected target list no longer exists.",
      TagNotFound: "One of the selected tags no longer exists.",
    },
  });
