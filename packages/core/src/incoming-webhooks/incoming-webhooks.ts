import {
  EmailAddress,
  EMPTY_INCOMING_WEBHOOK_MAPPING,
  evaluateJsonPath,
  EventName,
  INCOMING_WEBHOOK_RATE_LIMIT,
  IncomingWebhook,
  IncomingWebhookIdSchema,
  IncomingWebhookMappingRequired,
  isSensitiveIncomingWebhookHeader,
  MAX_EVENT_PROPERTIES_BYTES,
  MAX_EVENT_PROPERTY_KEYS,
  MAX_INCOMING_WEBHOOK_DEDUP_ID_LENGTH,
  normalizeIncomingWebhookMapping,
  OrganizationIdSchema,
} from "@repo/domain";
import type {
  ContactFieldValue,
  ContactId,
  EventId,
  EventPropertiesRecord,
  IncomingWebhookAuthMode,
  IncomingWebhookDeduplication,
  IncomingWebhookDelivery,
  IncomingWebhookDeliveryOutcome,
  IncomingWebhookEventRouting,
  IncomingWebhookId,
  IncomingWebhookMapping,
  IncomingWebhookMappingInput,
  IncomingWebhookNotFound,
  IncomingWebhookSample,
  InsufficientRole,
  JsonValue,
  ListId,
  ListNotFound,
  OrganizationId,
  OrganizationNotFound,
  TagId,
  TagNotFound,
} from "@repo/domain";
import {
  Context,
  DateTime,
  Duration,
  Effect,
  Option,
  pipe,
  Predicate,
  Schema,
} from "effect";
import type { Redacted } from "effect";

import type { CurrentUser } from "../account/current-user.ts";
import { emitAutomationTrigger } from "../automations/automation-triggers.ts";
import { isOrganizationIdBillingReadOnly } from "../billing/billing.ts";
import { PublicUrl } from "../instance/instance-config.ts";
import {
  newConfirmationClaimId,
  SendConfirmationEmail,
} from "../lists/list-jobs.ts";
import {
  CurrentOrganization,
  currentOrganizationId,
} from "../organizations/current-organization.ts";
import {
  recordSecurityEvent,
  withSecurityEventTransaction,
} from "../organizations/security-events.ts";
import { Queue } from "../queue/queue.ts";
import { sha256HexSync } from "../security/altcha.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import { InvalidToken, SignedTokens } from "../security/signed-tokens.ts";
import { encodeUtf8 } from "../shared/utf8.ts";
import {
  IncomingWebhookDisabled,
  InvalidIncomingWebhookPayload,
  InvalidIncomingWebhookSignature,
} from "./incoming-webhook-errors.ts";
import {
  lookupIncomingWebhookHeader,
  scrubIncomingWebhookHeaders,
  verifyIncomingWebhookRequest,
} from "./incoming-webhook-signatures.ts";

/** Stored Incoming Webhook metadata (without signed `endpointUrl`, which the use case derives). */
export interface StoredIncomingWebhook {
  readonly authHeader: string | null;
  readonly authMode: IncomingWebhookAuthMode;
  readonly captureMode: boolean;
  readonly createdAt: DateTime.Utc;
  readonly enabled: boolean;
  readonly id: IncomingWebhookId;
  readonly lastReceivedAt: DateTime.Utc | null;
  readonly mapping: IncomingWebhookMapping;
  readonly name: string;
  readonly sampleCount: number;
  readonly updatedAt: DateTime.Utc;
}

/** Incoming Webhook loaded for ingestion with its opened signing secret. */
export interface IncomingWebhookWithSecret {
  readonly authHeader: string | null;
  readonly authMode: IncomingWebhookAuthMode;
  readonly captureMode: boolean;
  readonly enabled: boolean;
  readonly id: IncomingWebhookId;
  readonly mapping: IncomingWebhookMapping;
  readonly secret: Redacted.Redacted<string>;
}

/** Pending double opt-in confirmation queued when an Incoming Webhook subscribes a Contact. */
export interface IncomingWebhookPendingConfirmation {
  readonly contactId: ContactId;
  readonly listId: ListId;
  readonly organizationId: OrganizationId;
}

/** Newly persisted changes produced by `applyMapping` that trigger Automations. */
export interface AppliedIncomingWebhookOutcome {
  readonly addedTagIds: readonly TagId[];
  readonly changedFields: readonly {
    readonly key: string;
    readonly value: ContactFieldValue;
  }[];
  readonly contactId: ContactId;
  readonly event: {
    readonly id: EventId;
    readonly name: string;
    readonly properties: EventPropertiesRecord;
  } | null;
  readonly joinedListId: ListId | null;
}

/** Result of applying a mapped Incoming Webhook payload inside one transaction. */
export interface ApplyIncomingWebhookResult {
  readonly duplicate: boolean;
  readonly outcome: AppliedIncomingWebhookOutcome | null;
}

/** Port: Organization-scoped Incoming Webhooks and their rolling 5-sample capture buffer. */
export class IncomingWebhooks extends Context.Service<
  IncomingWebhooks,
  {
    readonly list: Effect.Effect<
      readonly StoredIncomingWebhook[],
      never,
      CurrentOrganization
    >;
    readonly get: (
      id: IncomingWebhookId
    ) => Effect.Effect<
      StoredIncomingWebhook,
      IncomingWebhookNotFound,
      CurrentOrganization
    >;
    readonly create: (input: {
      readonly authHeader: string | null;
      readonly authMode: IncomingWebhookAuthMode;
      readonly captureMode: boolean;
      readonly enabled: boolean;
      readonly mapping: IncomingWebhookMapping;
      readonly name: string;
      readonly secret: Redacted.Redacted<string>;
    }) => Effect.Effect<
      StoredIncomingWebhook,
      OrganizationNotFound | InsufficientRole | ListNotFound | TagNotFound,
      CurrentOrganization | CurrentUser
    >;
    readonly update: (
      id: IncomingWebhookId,
      changes: {
        readonly authHeader?: string | null;
        readonly authMode?: IncomingWebhookAuthMode;
        readonly captureMode?: boolean;
        readonly enabled?: boolean;
        readonly mapping?: IncomingWebhookMapping;
        readonly name?: string;
      }
    ) => Effect.Effect<
      StoredIncomingWebhook,
      | IncomingWebhookNotFound
      | IncomingWebhookMappingRequired
      | OrganizationNotFound
      | InsufficientRole
      | ListNotFound
      | TagNotFound,
      CurrentOrganization | CurrentUser
    >;
    readonly rotateSecret: (
      id: IncomingWebhookId,
      secret: Redacted.Redacted<string>
    ) => Effect.Effect<
      StoredIncomingWebhook,
      IncomingWebhookNotFound | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    readonly remove: (
      id: IncomingWebhookId
    ) => Effect.Effect<
      StoredIncomingWebhook,
      IncomingWebhookNotFound | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    readonly listSamples: (
      id: IncomingWebhookId
    ) => Effect.Effect<
      readonly IncomingWebhookSample[],
      IncomingWebhookNotFound,
      CurrentOrganization
    >;
    readonly listDeliveries: (
      id: IncomingWebhookId
    ) => Effect.Effect<
      readonly IncomingWebhookDelivery[],
      IncomingWebhookNotFound,
      CurrentOrganization
    >;
    readonly recordDelivery: (input: {
      readonly detail: string;
      readonly httpStatus: number;
      readonly outcome: IncomingWebhookDeliveryOutcome;
      readonly webhookId: IncomingWebhookId;
    }) => Effect.Effect<void, never, CurrentOrganization>;
    readonly loadForIngestion: (
      id: IncomingWebhookId
    ) => Effect.Effect<
      Option.Option<IncomingWebhookWithSecret>,
      never,
      CurrentOrganization
    >;
    readonly recordSample: (input: {
      readonly headersScrubbed: Readonly<Record<string, string>>;
      readonly payload: JsonValue;
      readonly sizeBytes: number;
      readonly updateLastReceived: boolean;
      readonly webhookId: IncomingWebhookId;
    }) => Effect.Effect<void, never, CurrentOrganization>;
    readonly applyMapping: (input: {
      readonly customFields: Readonly<Record<string, JsonValue>>;
      readonly deduplicationId?: string | null;
      readonly delivery?: {
        readonly detail: string;
        readonly httpStatus: number;
        readonly outcome: IncomingWebhookDeliveryOutcome;
      };
      readonly dynamicTagName: string | null;
      readonly email: string;
      readonly event: {
        readonly name: string;
        readonly properties: EventPropertiesRecord;
      } | null;
      readonly listId: ListId | null;
      readonly onPending: (
        pending: IncomingWebhookPendingConfirmation
      ) => Effect.Effect<void>;
      readonly tagIds: readonly string[];
      readonly webhookId: IncomingWebhookId;
    }) => Effect.Effect<ApplyIncomingWebhookResult, never, CurrentOrganization>;
    readonly pruneExpiredSamples: (now: DateTime.Utc) => Effect.Effect<number>;
    readonly pruneOverflowDeliveries: Effect.Effect<number>;
  }
>()("@repo/core/IncomingWebhooks") {}

interface WebhookTokenTarget {
  readonly organizationId: OrganizationId;
  readonly webhookId: IncomingWebhookId;
}

const TokenTargetSchema = Schema.Tuple([
  OrganizationIdSchema,
  IncomingWebhookIdSchema,
]);

const decodeTokenTarget = Schema.decodeUnknownEffect(TokenTargetSchema);

const decodeEmail = Schema.decodeUnknownOption(EmailAddress);

const decodeEventName = Schema.decodeUnknownOption(EventName);

const decodeJson = Schema.decodeUnknownOption(Schema.Json);

const decodeWebhook = Schema.decodeUnknownEffect(IncomingWebhook);

const INCOMING_WEBHOOK_RATE_LIMIT_RULE = {
  max: INCOMING_WEBHOOK_RATE_LIMIT.max,
  window: Duration.minutes(INCOMING_WEBHOOK_RATE_LIMIT.minutes),
};

const attachEndpointUrl = (record: StoredIncomingWebhook) =>
  Effect.gen(function* withEndpointUrl() {
    const organizationId = yield* currentOrganizationId;
    const tokens = yield* SignedTokens;
    const { origin } = yield* PublicUrl;

    const token = yield* tokens.sign(
      "incoming-webhook",
      [organizationId, record.id].join(".")
    );

    return yield* decodeWebhook({
      ...record,
      endpointUrl: `${origin}/api/webhooks/incoming/${token}`,
    }).pipe(Effect.orDie);
  });

/**
 * Verifies an Incoming Webhook URL token (`purpose: "incoming-webhook"`) and
 * decodes the Organization and Incoming Webhook IDs it names.
 */
export const verifyIncomingWebhookToken = (token: string) =>
  Effect.gen(function* verifyWebhookToken() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("incoming-webhook", token);

    const [organizationId, webhookId] = yield* decodeTokenTarget(
      payload.split(".")
    ).pipe(Effect.mapError(() => new InvalidToken()));

    return { organizationId, webhookId } satisfies WebhookTokenTarget;
  });

/** Lists all Incoming Webhooks in the current Organization, newest first. */
export const listIncomingWebhooks = Effect.gen(
  function* listOrganizationWebhooks() {
    const webhooks = yield* IncomingWebhooks;
    const rows = yield* webhooks.list;

    return yield* pipe(rows, Effect.forEach(attachEndpointUrl));
  }
);

/** Reads one Incoming Webhook in the current Organization (never returning its secret). */
export const getIncomingWebhook = (id: IncomingWebhookId) =>
  Effect.gen(function* getOrganizationWebhook() {
    const webhooks = yield* IncomingWebhooks;
    const row = yield* webhooks.get(id);

    return yield* attachEndpointUrl(row);
  });

/**
 * Creates a new Incoming Webhook in the current Organization, sealing its
 * signing secret under `CredentialCipher` (ADR 0009) and recording an
 * `incoming_webhook_created` security event atomically.
 */
export const createIncomingWebhook = (input: {
  readonly authHeader?: string | null;
  readonly authMode: IncomingWebhookAuthMode;
  readonly captureMode?: boolean;
  readonly enabled?: boolean;
  readonly mapping?: IncomingWebhookMappingInput;
  readonly name: string;
  readonly secret: Redacted.Redacted<string>;
}) =>
  Effect.gen(function* createOrganizationWebhook() {
    const webhooks = yield* IncomingWebhooks;

    const mapping =
      input.mapping === undefined
        ? EMPTY_INCOMING_WEBHOOK_MAPPING
        : normalizeIncomingWebhookMapping(input.mapping);

    const hasEmailPath = mapping.emailPath !== null;

    if (input.enabled === true && !hasEmailPath) {
      return yield* new IncomingWebhookMappingRequired();
    }

    const enabled = input.enabled ?? hasEmailPath;
    const captureMode = input.captureMode ?? !hasEmailPath;

    const authHeader =
      input.authMode === "hmac-custom" || input.authMode === "shared-secret"
        ? (input.authHeader ?? null)
        : null;

    const saved = yield* withSecurityEventTransaction(
      Effect.gen(function* createAndRecord() {
        const created = yield* webhooks.create({
          authHeader,
          authMode: input.authMode,
          captureMode,
          enabled,
          mapping,
          name: input.name,
          secret: input.secret,
        });

        yield* recordSecurityEvent(
          "incoming_webhook_created",
          `Created incoming webhook "${created.name}" (${created.authMode}).`
        );

        return created;
      })
    );

    return yield* attachEndpointUrl(saved);
  });

/** Updates an Incoming Webhook's settings, mapping, or capture mode. */
export const updateIncomingWebhook = (
  id: IncomingWebhookId,
  changes: {
    readonly authHeader?: string | null;
    readonly authMode?: IncomingWebhookAuthMode;
    readonly captureMode?: boolean;
    readonly enabled?: boolean;
    readonly mapping?: IncomingWebhookMappingInput;
    readonly name?: string;
  }
) =>
  Effect.gen(function* updateOrganizationWebhook() {
    const webhooks = yield* IncomingWebhooks;
    const { mapping, ...rest } = changes;

    const updated = yield* webhooks.update(
      id,
      mapping === undefined
        ? rest
        : { ...rest, mapping: normalizeIncomingWebhookMapping(mapping) }
    );

    return yield* attachEndpointUrl(updated);
  });

/**
 * Rotates an Incoming Webhook's write-only signing secret and records an
 * `incoming_webhook_secret_rotated` security event atomically.
 */
export const rotateIncomingWebhookSecret = (
  id: IncomingWebhookId,
  secret: Redacted.Redacted<string>
) =>
  Effect.gen(function* rotateOrganizationWebhookSecret() {
    const webhooks = yield* IncomingWebhooks;

    const updated = yield* withSecurityEventTransaction(
      Effect.gen(function* rotateAndRecord() {
        const rotated = yield* webhooks.rotateSecret(id, secret);

        yield* recordSecurityEvent(
          "incoming_webhook_secret_rotated",
          `Rotated signing secret for incoming webhook "${rotated.name}".`
        );

        return rotated;
      })
    );

    return yield* attachEndpointUrl(updated);
  });

/**
 * Deletes an Incoming Webhook (and its captured samples) and records an
 * `incoming_webhook_deleted` security event atomically.
 */
export const deleteIncomingWebhook = (id: IncomingWebhookId) =>
  Effect.gen(function* deleteOrganizationWebhook() {
    const webhooks = yield* IncomingWebhooks;

    yield* withSecurityEventTransaction(
      Effect.gen(function* removeAndRecord() {
        const deleted = yield* webhooks.remove(id);

        yield* recordSecurityEvent(
          "incoming_webhook_deleted",
          `Deleted incoming webhook "${deleted.name}".`
        );
      })
    );
  });

/** Lists up to 5 non-expired captured sample payloads for an Incoming Webhook. */
export const listIncomingWebhookSamples = (id: IncomingWebhookId) =>
  Effect.gen(function* listWebhookSamples() {
    const webhooks = yield* IncomingWebhooks;

    return yield* webhooks.listSamples(id);
  });

/** Lists up to 20 recent diagnostic delivery log entries for an Incoming Webhook. */
export const listIncomingWebhookDeliveries = (id: IncomingWebhookId) =>
  Effect.gen(function* listWebhookDeliveries() {
    const webhooks = yield* IncomingWebhooks;

    return yield* webhooks.listDeliveries(id);
  });

// WARNING: the URL's signed token is the sole tenant credential on the public ingestion route (ADR 0016, ADR 0019), verified before calling this helper.
const inOrganizationOf =
  (target: WebhookTokenTarget) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(CurrentOrganization, { id: target.organizationId })
    );

const isPrimitiveEventProperty = (
  value: JsonValue
): value is string | number | boolean | null =>
  value === null ||
  Predicate.isBoolean(value) ||
  (Predicate.isNumber(value) && Number.isFinite(value)) ||
  (Predicate.isString(value) && !value.includes("\0"));

const extractEventProperties = (
  payload: JsonValue,
  propertyPaths: Readonly<Record<string, string>>
) => {
  const properties: Record<string, string | number | boolean | null> = {};
  let count = 0;

  for (const [key, path] of Object.entries(propertyPaths)) {
    if (count >= MAX_EVENT_PROPERTY_KEYS) {
      break;
    }

    const value = evaluateJsonPath(payload, path);

    if (value === undefined || !isPrimitiveEventProperty(value)) {
      continue;
    }

    const candidate = { ...properties, [key]: value };

    if (
      encodeUtf8(JSON.stringify(candidate)).byteLength >
      MAX_EVENT_PROPERTIES_BYTES
    ) {
      break;
    }

    properties[key] = value;
    count += 1;
  }

  return properties satisfies EventPropertiesRecord;
};

const containsNulCharacter = (root: JsonValue) => {
  const stack: unknown[] = [root];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined || current === null) {
      continue;
    }

    if (Predicate.isString(current)) {
      if (current.includes("\0")) {
        return true;
      }

      continue;
    }

    if (Array.isArray(current)) {
      for (const item of current) {
        stack.push(item);
      }

      continue;
    }

    if (Predicate.isObject(current)) {
      for (const [key, value] of Object.entries(current)) {
        if (key.includes("\0")) {
          return true;
        }

        stack.push(value);
      }
    }
  }

  return false;
};

const parseWebhookJsonBody = (rawBody: string) => {
  let raw: unknown;

  try {
    raw = JSON.parse(rawBody);
  } catch {
    return Effect.fail(
      new InvalidIncomingWebhookPayload({
        detail: "Request body must be valid JSON.",
      })
    );
  }

  const decoded = decodeJson(raw);

  if (
    Option.isNone(decoded) ||
    decoded.value === null ||
    !Predicate.isObject(decoded.value)
  ) {
    return Effect.fail(
      new InvalidIncomingWebhookPayload({
        detail: "Request body must be a JSON object or array.",
      })
    );
  }

  if (containsNulCharacter(decoded.value)) {
    return Effect.fail(
      new InvalidIncomingWebhookPayload({
        detail: "Request body cannot contain null characters.",
      })
    );
  }

  return Effect.succeed(decoded.value);
};

const MAX_DIAGNOSTIC_EVENT_SNIPPET = 64;

const sanitizeDiagnosticEvent = (raw: string) =>
  raw
    .replaceAll(/[\r\n\0]+/gu, " ")
    .trim()
    .slice(0, MAX_DIAGNOSTIC_EVENT_SNIPPET);

const readNonSensitiveHeader = (
  headers: Readonly<Record<string, string | undefined>>,
  headerName: string,
  configuredAuthHeader: string | null
) => {
  if (isSensitiveIncomingWebhookHeader(headerName, configuredAuthHeader)) {
    return;
  }

  return lookupIncomingWebhookHeader(headers, headerName);
};

const resolveMappedEmail = (
  parsed: JsonValue,
  mapping: IncomingWebhookMapping
) => {
  if (mapping.emailPath === null) {
    return Option.none<typeof EmailAddress.Type>();
  }

  const candidatePaths = [mapping.emailPath, ...mapping.fallbackEmailPaths];

  for (const path of candidatePaths) {
    const raw = evaluateJsonPath(parsed, path);

    if (!Predicate.isString(raw)) {
      continue;
    }

    const decoded = decodeEmail(raw);

    if (Option.isSome(decoded)) {
      return decoded;
    }
  }

  return Option.none<typeof EmailAddress.Type>();
};

type RoutedEventResolution =
  | { readonly kind: "ignored"; readonly detail: string }
  | {
      readonly kind: "matched";
      readonly event: {
        readonly name: string;
        readonly properties: EventPropertiesRecord;
      };
    };

const resolveRoutedEvent = (
  parsed: JsonValue,
  headers: Readonly<Record<string, string | undefined>>,
  routing: IncomingWebhookEventRouting,
  configuredAuthHeader: string | null
) => {
  let rawEvent: string | undefined;

  if (routing.source === "body") {
    const extracted = evaluateJsonPath(parsed, routing.path);

    if (Predicate.isString(extracted) && extracted.trim().length > 0) {
      rawEvent = extracted.trim();
    }
  } else {
    const extracted = readNonSensitiveHeader(
      headers,
      routing.header,
      configuredAuthHeader
    );

    if (extracted !== undefined && extracted.length > 0) {
      rawEvent = extracted;
    }
  }

  if (rawEvent === undefined) {
    return {
      detail:
        routing.source === "header"
          ? `Event routing header "${sanitizeDiagnosticEvent(routing.header)}" was missing or blocked.`
          : `Event routing path "${sanitizeDiagnosticEvent(routing.path)}" did not resolve to an event name.`,
      kind: "ignored",
    } satisfies RoutedEventResolution;
  }

  if (routing.rules.length > 0) {
    const matchedRule = routing.rules.find(
      (rule) => rule.incomingEvent === rawEvent
    );

    if (matchedRule === undefined) {
      return {
        detail: `Incoming event "${sanitizeDiagnosticEvent(rawEvent)}" is not mapped in event routing rules.`,
        kind: "ignored",
      } satisfies RoutedEventResolution;
    }

    return {
      event: {
        name: matchedRule.mailquiltEvent,
        properties: extractEventProperties(parsed, routing.properties),
      },
      kind: "matched",
    } satisfies RoutedEventResolution;
  }

  const normalized = decodeEventName(rawEvent.toLowerCase());

  if (Option.isNone(normalized)) {
    return {
      detail: `Incoming event "${sanitizeDiagnosticEvent(rawEvent)}" is not a valid Mailquilt event name.`,
      kind: "ignored",
    } satisfies RoutedEventResolution;
  }

  return {
    event: {
      name: normalized.value,
      properties: extractEventProperties(parsed, routing.properties),
    },
    kind: "matched",
  } satisfies RoutedEventResolution;
};

const STANDARD_WEBHOOKS_ID_HEADERS: ReadonlySet<string> = new Set([
  "svix-id",
  "webhook-id",
]);

const extractDeduplicationId = (
  parsed: JsonValue,
  headers: Readonly<Record<string, string | undefined>>,
  deduplication: IncomingWebhookDeduplication | null,
  configuredAuthHeader: string | null,
  authMode: IncomingWebhookAuthMode,
  verifiedWebhookId: string | null
) => {
  if (deduplication === null) {
    return null;
  }

  let rawValue: string | undefined;

  if (deduplication.source === "body") {
    const extracted = evaluateJsonPath(parsed, deduplication.path);

    if (Predicate.isString(extracted)) {
      rawValue = extracted.trim();
    } else if (Predicate.isNumber(extracted) && Number.isFinite(extracted)) {
      rawValue = String(extracted);
    }
  } else if (
    authMode === "standard-webhooks" &&
    STANDARD_WEBHOOKS_ID_HEADERS.has(deduplication.header.trim().toLowerCase())
  ) {
    rawValue = verifiedWebhookId ?? undefined;
  } else {
    rawValue = readNonSensitiveHeader(
      headers,
      deduplication.header,
      configuredAuthHeader
    );
  }

  if (
    rawValue === undefined ||
    rawValue.length === 0 ||
    rawValue.includes("\0")
  ) {
    return null;
  }

  if (rawValue.length > MAX_INCOMING_WEBHOOK_DEDUP_ID_LENGTH) {
    return `sha256:${sha256HexSync(rawValue)}`;
  }

  return rawValue;
};

const extractMappedPayload = (
  parsed: JsonValue,
  mapping: IncomingWebhookMapping,
  routedEvent: {
    readonly name: string;
    readonly properties: EventPropertiesRecord;
  } | null
) => {
  const customFields: Record<string, JsonValue> = {};

  for (const [fieldKey, fieldPath] of Object.entries(mapping.customFields)) {
    const value = evaluateJsonPath(parsed, fieldPath);

    if (value !== undefined) {
      customFields[fieldKey] = value;
    }
  }

  let dynamicTagName: string | null = null;

  if (mapping.dynamicTagPath !== null) {
    const rawTag = evaluateJsonPath(parsed, mapping.dynamicTagPath);

    if (Predicate.isString(rawTag) && rawTag.trim().length > 0) {
      dynamicTagName = rawTag.trim();
    }
  }

  let event = routedEvent;

  if (mapping.eventRouting === null) {
    event =
      mapping.event === null
        ? null
        : {
            name: mapping.event.name,
            properties: extractEventProperties(
              parsed,
              mapping.event.properties
            ),
          };
  }

  return { customFields, dynamicTagName, event };
};

const emitAppliedWebhookTriggers = (applied: AppliedIncomingWebhookOutcome) =>
  Effect.gen(function* emitWebhookTriggers() {
    for (const field of applied.changedFields) {
      yield* emitAutomationTrigger({
        contactId: applied.contactId,
        fieldKey: field.key,
        kind: "field_changed",
        value: field.value,
      });
    }

    if (applied.joinedListId !== null) {
      yield* emitAutomationTrigger({
        contactId: applied.contactId,
        kind: "list_joined",
        listId: applied.joinedListId,
      });
    }

    for (const tagId of applied.addedTagIds) {
      yield* emitAutomationTrigger({
        contactId: applied.contactId,
        kind: "tag_added",
        tagId,
      });
    }

    if (applied.event !== null) {
      yield* emitAutomationTrigger({
        contactId: applied.contactId,
        eventId: applied.event.id,
        eventName: applied.event.name,
        eventProperties: applied.event.properties,
        kind: "event_recorded",
      });
    }
  });

const loadAndVerifyWebhookRequest = (
  target: WebhookTokenTarget,
  rawBody: string,
  headers: Readonly<Record<string, string | undefined>>
) =>
  Effect.gen(function* verifyAndParse() {
    const webhooks = yield* IncomingWebhooks;
    const now = yield* DateTime.now;

    if (yield* isOrganizationIdBillingReadOnly(target.organizationId)) {
      return yield* new IncomingWebhookDisabled();
    }

    const loaded = yield* webhooks
      .loadForIngestion(target.webhookId)
      .pipe(inOrganizationOf(target));

    if (Option.isNone(loaded)) {
      return yield* new IncomingWebhookDisabled();
    }

    const webhook = loaded.value;

    if (!webhook.enabled && !webhook.captureMode) {
      return yield* new IncomingWebhookDisabled();
    }

    const verification = yield* verifyIncomingWebhookRequest({
      authHeader: webhook.authHeader,
      authMode: webhook.authMode,
      headers,
      now,
      rawBody,
      secret: webhook.secret,
    });

    if (!verification.valid) {
      yield* webhooks
        .recordDelivery({
          detail: "Signature or shared secret verification failed.",
          httpStatus: 401,
          outcome: "auth_failed",
          webhookId: webhook.id,
        })
        .pipe(inOrganizationOf(target));

      return yield* new InvalidIncomingWebhookSignature();
    }

    const parsedResult = yield* Effect.suspend(() =>
      parseWebhookJsonBody(rawBody)
    ).pipe(Effect.result);

    if (parsedResult._tag === "Failure") {
      yield* webhooks
        .recordDelivery({
          detail: parsedResult.failure.detail,
          httpStatus: 400,
          outcome: "invalid_json",
          webhookId: webhook.id,
        })
        .pipe(inOrganizationOf(target));

      return yield* parsedResult.failure;
    }

    return {
      parsed: parsedResult.success,
      verifiedWebhookId: verification.webhookId,
      webhook,
    };
  });

/**
 * Handles one signed HTTP POST to `/api/webhooks/incoming/:token`: enforces
 * per-webhook rate limits, rejects disabled webhooks and suspended
 * Organizations, verifies the signature in constant time, captures scrubbed
 * samples when capture mode is active or mapping is unconfigured, and applies
 * the saved mapping when configured and enabled.
 */
export const receiveIncomingWebhook = (
  target: WebhookTokenTarget,
  rawBody: string,
  headers: Readonly<Record<string, string | undefined>>
) =>
  Effect.gen(function* receiveWebhook() {
    yield* consumeRateLimit(
      `incoming-webhook:${target.webhookId}`,
      INCOMING_WEBHOOK_RATE_LIMIT_RULE
    );

    const webhooks = yield* IncomingWebhooks;
    const queue = yield* Queue;

    const { parsed, verifiedWebhookId, webhook } =
      yield* loadAndVerifyWebhookRequest(target, rawBody, headers);

    const shouldCapture =
      webhook.captureMode || webhook.mapping.emailPath === null;

    const isMappingActive =
      webhook.enabled && webhook.mapping.emailPath !== null;

    const routedResolution =
      isMappingActive && webhook.mapping.eventRouting !== null
        ? resolveRoutedEvent(
            parsed,
            headers,
            webhook.mapping.eventRouting,
            webhook.authHeader
          )
        : null;

    const emailOption = resolveMappedEmail(parsed, webhook.mapping);

    const willSkipOrIgnore =
      isMappingActive &&
      (routedResolution?.kind === "ignored" || Option.isNone(emailOption));

    if (shouldCapture) {
      yield* webhooks
        .recordSample({
          headersScrubbed: scrubIncomingWebhookHeaders(
            headers,
            webhook.authHeader
          ),
          payload: parsed,
          sizeBytes: encodeUtf8(rawBody).byteLength,
          updateLastReceived: !willSkipOrIgnore,
          webhookId: webhook.id,
        })
        .pipe(inOrganizationOf(target));
    }

    if (!isMappingActive) {
      yield* webhooks
        .recordDelivery({
          detail:
            webhook.mapping.emailPath === null
              ? "Sample captured; email path is not configured yet."
              : "Sample captured while webhook mapping is disabled.",
          httpStatus: 200,
          outcome: "captured",
          webhookId: webhook.id,
        })
        .pipe(inOrganizationOf(target));

      return { status: "captured" as const };
    }

    if (routedResolution?.kind === "ignored") {
      yield* webhooks
        .recordDelivery({
          detail: routedResolution.detail,
          httpStatus: 200,
          outcome: "ignored",
          webhookId: webhook.id,
        })
        .pipe(inOrganizationOf(target));

      return { status: "ignored" as const };
    }

    if (Option.isNone(emailOption)) {
      yield* webhooks
        .recordDelivery({
          detail: "Mapped email path did not resolve to a valid email address.",
          httpStatus: 200,
          outcome: "skipped",
          webhookId: webhook.id,
        })
        .pipe(inOrganizationOf(target));

      return { status: "skipped" as const };
    }

    const mapped = extractMappedPayload(
      parsed,
      webhook.mapping,
      routedResolution === null ? null : routedResolution.event
    );

    const deduplicationId = extractDeduplicationId(
      parsed,
      headers,
      webhook.mapping.deduplication,
      webhook.authHeader,
      webhook.authMode,
      verifiedWebhookId
    );

    const applyResult = yield* webhooks
      .applyMapping({
        customFields: mapped.customFields,
        deduplicationId,
        delivery: {
          detail:
            mapped.event === null
              ? "Mapped payload applied to contact."
              : `Mapped payload applied to contact (${mapped.event.name}).`,
          httpStatus: 200,
          outcome: "processed",
        },
        dynamicTagName: mapped.dynamicTagName,
        email: emailOption.value,
        event: mapped.event,
        listId: webhook.mapping.listId,
        onPending: (pending) =>
          Effect.gen(function* enqueueWebhookConfirmation() {
            const claimId = yield* newConfirmationClaimId;

            yield* queue.enqueue([
              new SendConfirmationEmail({
                ...pending,
                claimId,
              }),
            ]);
          }),
        tagIds: webhook.mapping.tagIds,
        webhookId: webhook.id,
      })
      .pipe(inOrganizationOf(target));

    if (applyResult.duplicate) {
      return { status: "duplicate" as const };
    }

    if (applyResult.outcome !== null) {
      yield* emitAppliedWebhookTriggers(applyResult.outcome).pipe(
        inOrganizationOf(target)
      );
    }

    return { status: "processed" as const };
  });

/** Prunes expired captured Incoming Webhook samples (older than 24 hours). */
export const pruneExpiredIncomingWebhookSamples = Effect.gen(
  function* pruneWebhookSamples() {
    const webhooks = yield* IncomingWebhooks;
    const now = yield* DateTime.now;

    return yield* webhooks.pruneExpiredSamples(now);
  }
);

/** Prunes Incoming Webhook delivery log entries past the rolling 20-entry cap per webhook. */
export const pruneOverflowIncomingWebhookDeliveries = Effect.gen(
  function* pruneWebhookDeliveries() {
    const webhooks = yield* IncomingWebhooks;

    return yield* webhooks.pruneOverflowDeliveries;
  }
);
