import type {
  PostmarkAccountInspection,
  PostmarkCreatedStream,
  PostmarkCredentials,
  PostmarkMessageStreamId,
  PostmarkTarget,
  SendFailed,
} from "@repo/domain";
import { Context, Data, Effect, Option, Schema } from "effect";
import type { Redacted } from "effect";

import type {
  ProviderFeedback,
  ProviderUnsubscribe,
} from "../../delivery/delivery-feedback.ts";
import type { Provider } from "../provider-port.ts";
import type {
  ProviderSuppressionSyncError,
  PushProviderSuppressionInput,
} from "../suppression-sync.ts";

/**
 * A request that isn't a valid Postmark webhook authenticated with this
 * connection's webhook secret header: missing or mismatched
 * `X-Mailquilt-Webhook-Secret`, or malformed JSON payload. `detail` says
 * which, for the log.
 */
export class InvalidPostmarkWebhook extends Data.TaggedError(
  "InvalidPostmarkWebhook"
)<{
  readonly detail: string;
}> {}

/** Which Postmark Message Stream a send uses, and its Server API token. */
export interface PostmarkSettings {
  readonly account: typeof PostmarkTarget.Type;
  readonly credentials: typeof PostmarkCredentials.Type;
}

/** Input for pre-save Postmark Server API token inspection and Message Stream discovery. */
export interface PostmarkInspectInput {
  readonly serverToken: Redacted.Redacted<string>;
}

/** Input for creating a new Postmark Broadcast Message Stream via REST API. */
export interface PostmarkCreateBroadcastStreamInput {
  readonly id: typeof PostmarkMessageStreamId.Type;
  readonly name: string;
  readonly serverToken: Redacted.Redacted<string>;
}

/** Input for configuring Postmark bounce and spam complaint webhooks via REST API. */
export interface PostmarkConfigureWebhooksInput {
  readonly messageStream: typeof PostmarkMessageStreamId.Type;
  readonly serverToken: Redacted.Redacted<string>;
  readonly webhookSecret: Redacted.Redacted<string>;
  readonly webhookUrl: string;
}

/** Output of Postmark automatic webhook configuration. */
export interface PostmarkConfiguredWebhooks {
  readonly eventsConfigured: readonly string[];
  readonly reason: string | null;
  readonly webhookConfigured: boolean;
}

/** Input for verifying an inbound Postmark webhook request body and secret header. */
export interface PostmarkVerifyWebhookInput {
  readonly expectedSecret: Redacted.Redacted<string>;
  readonly rawBody: string;
  readonly secretHeader: string | undefined;
}

/** A verified Postmark webhook event with its namespaced replay ID (`postmark:...`) and mapped delivery feedback or unsubscribe (if any). */
export interface VerifiedPostmarkWebhook {
  readonly eventId: string;
  readonly feedback: Option.Option<ProviderFeedback>;
  readonly unsubscribe: Option.Option<ProviderUnsubscribe>;
}

const HARD_BOUNCE_TYPES = new Set(["BadEmailAddress", "HardBounce"]);

const HARD_BOUNCE_TYPE_CODES = new Set([1, 100_000]);

const SOFT_BOUNCE_TYPES = new Set([
  "Blocked",
  "DMARCPolicy",
  "DnsError",
  "SoftBounce",
  "SpamNotification",
  "Transient",
  "Unknown",
]);

const SOFT_BOUNCE_TYPE_CODES = new Set([
  2, 256, 512, 2048, 4096, 100_006, 100_009,
]);

const COMPLAINT_BOUNCE_TYPES = new Set(["SpamComplaint"]);

const COMPLAINT_BOUNCE_TYPE_CODES = new Set([100_001]);

const PostmarkWebhookBodySchema = Schema.fromJsonString(
  Schema.Struct({
    ChangedAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
    Email: Schema.optionalKey(Schema.NullOr(Schema.String)),
    ID: Schema.optionalKey(
      Schema.NullOr(Schema.Union([Schema.String, Schema.Number]))
    ),
    MessageID: Schema.optionalKey(Schema.NullOr(Schema.String)),
    Origin: Schema.optionalKey(Schema.NullOr(Schema.String)),
    Recipient: Schema.optionalKey(Schema.NullOr(Schema.String)),
    RecordType: Schema.String,
    SuppressSending: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
    SuppressionReason: Schema.optionalKey(Schema.NullOr(Schema.String)),
    Type: Schema.optionalKey(Schema.String),
    TypeCode: Schema.optionalKey(Schema.Number),
  })
);

const decodePostmarkWebhookBody = Schema.decodeUnknownOption(
  PostmarkWebhookBodySchema
);

const mapPostmarkUnsubscribe = (
  payload: typeof PostmarkWebhookBodySchema.Type
) => {
  if (
    payload.RecordType !== "SubscriptionChange" ||
    payload.SuppressSending !== true ||
    payload.SuppressionReason !== "ManualSuppression"
  ) {
    return Option.none<ProviderUnsubscribe>();
  }

  const recipient = payload.Recipient?.trim() ?? "";

  if (recipient === "") {
    return Option.none<ProviderUnsubscribe>();
  }

  const rawMessageId = payload.MessageID?.trim() ?? "";

  return Option.some<ProviderUnsubscribe>({
    providerMessageId: rawMessageId === "" ? null : rawMessageId,
    recipient,
  });
};

const classifyPostmarkBounceKind = (
  type: string | undefined,
  typeCode: number | undefined
) => {
  if (
    (type !== undefined && COMPLAINT_BOUNCE_TYPES.has(type)) ||
    (typeCode !== undefined && COMPLAINT_BOUNCE_TYPE_CODES.has(typeCode))
  ) {
    return "complaint" satisfies ProviderFeedback["kind"];
  }

  if (
    (type !== undefined && HARD_BOUNCE_TYPES.has(type)) ||
    (typeCode !== undefined && HARD_BOUNCE_TYPE_CODES.has(typeCode))
  ) {
    return "hard-bounce" satisfies ProviderFeedback["kind"];
  }

  if (
    (type !== undefined && SOFT_BOUNCE_TYPES.has(type)) ||
    (typeCode !== undefined && SOFT_BOUNCE_TYPE_CODES.has(typeCode))
  ) {
    return "soft-bounce" satisfies ProviderFeedback["kind"];
  }
};

const mapPostmarkFeedback = (
  payload: typeof PostmarkWebhookBodySchema.Type
) => {
  const providerMessageId = payload.MessageID?.trim() ?? "";

  if (providerMessageId === "") {
    return Option.none<ProviderFeedback>();
  }

  let kind: ProviderFeedback["kind"] | undefined;

  if (payload.RecordType === "SpamComplaint") {
    kind = "complaint";
  } else if (payload.RecordType === "Bounce") {
    kind = classifyPostmarkBounceKind(payload.Type, payload.TypeCode);
  }

  if (kind === undefined) {
    return Option.none<ProviderFeedback>();
  }

  const rawEmail = payload.Email?.trim() ?? "";

  return Option.some<ProviderFeedback>(
    rawEmail === ""
      ? { kind, providerMessageId }
      : { expectedRecipient: rawEmail, kind, providerMessageId }
  );
};

/**
 * Decodes an authenticated Postmark webhook JSON body into its namespaced
 * replay ID (`postmark:...`) and mapped feedback or unsubscribe event.
 */
export const parsePostmarkWebhookPayload = (rawBody: string) => {
  const decoded = decodePostmarkWebhookBody(rawBody);

  if (Option.isNone(decoded)) {
    return Effect.fail(
      new InvalidPostmarkWebhook({
        detail: "Postmark webhook payload could not be decoded.",
      })
    );
  }

  const payload = decoded.value;
  const messageId = payload.MessageID?.trim() ?? "";

  const rawId =
    payload.ID !== undefined && payload.ID !== null
      ? String(payload.ID).trim()
      : "";

  let eventId: string;

  if (rawId.length > 0) {
    eventId = `postmark:${rawId}`;
  } else if (payload.RecordType === "SubscriptionChange") {
    const recipient = payload.Recipient?.trim() ?? "";
    const changedAt = payload.ChangedAt?.trim() ?? "";
    eventId = `postmark:SubscriptionChange:${messageId || recipient}:${changedAt}`;
  } else {
    eventId = `postmark:${payload.RecordType}:${messageId}`;
  }

  return Effect.succeed<VerifiedPostmarkWebhook>({
    eventId,
    feedback: mapPostmarkFeedback(payload),
    unsubscribe: mapPostmarkUnsubscribe(payload),
  });
};

/**
 * Port: sends through Postmark's fixed REST API (`api.postmarkapp.com`),
 * inspects server metadata and Message Streams, creates Broadcast streams,
 * configures bounce and spam complaint webhooks, and verifies inbound Postmark
 * webhook requests.
 */
export class PostmarkProvider extends Context.Service<
  PostmarkProvider,
  Provider<PostmarkSettings> & {
    readonly inspect: (
      input: PostmarkInspectInput
    ) => Effect.Effect<typeof PostmarkAccountInspection.Type, SendFailed>;
    readonly createBroadcastStream: (
      input: PostmarkCreateBroadcastStreamInput
    ) => Effect.Effect<typeof PostmarkCreatedStream.Type, SendFailed>;
    readonly configureWebhooks: (
      input: PostmarkConfigureWebhooksInput
    ) => Effect.Effect<PostmarkConfiguredWebhooks, SendFailed>;
    readonly pushSuppression?: (
      settings: PostmarkSettings,
      input: PushProviderSuppressionInput
    ) => Effect.Effect<void, ProviderSuppressionSyncError>;
    readonly verifyWebhook: (
      input: PostmarkVerifyWebhookInput
    ) => Effect.Effect<VerifiedPostmarkWebhook, InvalidPostmarkWebhook>;
  }
>()("@repo/core/PostmarkProvider") {}
