import {
  EventName,
  IncomingWebhookAuthHeader,
  IncomingWebhookName,
} from "@repo/domain";
import type { IncomingWebhook, IncomingWebhookAuthMode } from "@repo/domain";
import { DateTime, Schema } from "effect";

import { matchApiError } from "../api-errors.ts";

const validateWebhookNameStandard =
  Schema.toStandardSchemaV1(IncomingWebhookName)["~standard"].validate;

const validateAuthHeaderStandard = Schema.toStandardSchemaV1(
  IncomingWebhookAuthHeader
)["~standard"].validate;

const validateEventNameStandard =
  Schema.toStandardSchemaV1(EventName)["~standard"].validate;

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

/** Short badge labels for each signature verification preset. */
export const WEBHOOK_AUTH_MODE_SHORT_LABELS: Record<
  IncomingWebhookAuthMode,
  string
> = {
  "hmac-calcom": "Cal.com",
  "hmac-calendly": "Calendly",
  "hmac-custom": "Custom HMAC",
  "hmac-tally": "Tally",
  "hmac-typeform": "Typeform",
  "shared-secret": "Shared secret",
};

/** Full dropdown labels naming the verification header for each preset. */
export const WEBHOOK_AUTH_MODE_SELECT_ITEMS: Record<
  IncomingWebhookAuthMode,
  string
> = {
  "hmac-calcom": "Cal.com (X-Cal-Signature-256)",
  "hmac-calendly": "Calendly (Calendly-Webhook-Signature)",
  "hmac-custom": "Custom HMAC (X-Webhook-Signature)",
  "hmac-tally": "Tally (Tally-Signature)",
  "hmac-typeform": "Typeform (Typeform-Signature)",
  "shared-secret": "Shared secret (X-Mailquilt-Secret / Bearer)",
};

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

  if (webhook.mapping.event !== null) {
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
