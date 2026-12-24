import type {
  PostmarkAccountInspection,
  PostmarkCreatedStream,
  SendFailed,
} from "@repo/domain";
import {
  Context,
  DateTime,
  Effect,
  Layer,
  Option,
  Redacted,
  Ref,
  Schema,
} from "effect";
import { Mac, SecureRandom } from "effect/crypto";

import type {
  ProviderFeedback,
  ProviderUnsubscribe,
} from "../../delivery/delivery-feedback.ts";
import { encodeUtf8 } from "../../shared/utf8.ts";
import type { OutgoingEmail } from "../provider-port.ts";
import type { SendDeferred } from "../send-deferred.ts";
import { InvalidPostmarkWebhook } from "./invalid-postmark-webhook.ts";
import { PostmarkProvider } from "./postmark-provider.ts";
import type {
  PostmarkConfiguredWebhooks,
  PostmarkConfigureWebhooksInput,
  PostmarkCreateBroadcastStreamInput,
  PostmarkSettings,
  PostmarkVerifyWebhookInput,
  VerifiedPostmarkWebhook,
} from "./postmark-provider.ts";

/** One email the recording Postmark Provider was asked to send, with the settings it was given, and when by the `Clock`. */
export interface RecordedPostmarkSend {
  readonly settings: PostmarkSettings;
  readonly email: OutgoingEmail;
  readonly at: DateTime.Utc;
}

/** One webhook setup call the recording Postmark Provider received. */
export interface RecordedPostmarkWebhookSetup {
  readonly messageStream: string;
  readonly webhookSecret: Redacted.Redacted<string>;
  readonly webhookUrl: string;
}

/** One Broadcast stream creation call the recording Postmark Provider received. */
export interface RecordedPostmarkCreatedStream {
  readonly id: string;
  readonly name: string;
}

const DEFAULT_POSTMARK_INSPECTION: typeof PostmarkAccountInspection.Type = {
  canConfigureWebhooks: true,
  hasBroadcastStream: true,
  provider: "postmark",
  serverName: "Acme Server",
  streams: [
    {
      id: "outbound",
      name: "Default Transactional Stream",
      streamType: "transactional",
      unsubscribeHandling: "none",
    },
    {
      id: "broadcast",
      name: "Broadcasts",
      streamType: "broadcast",
      unsubscribeHandling: "postmark",
    },
  ],
};

const DEFAULT_WEBHOOK_SETUP: PostmarkConfiguredWebhooks = {
  eventsConfigured: ["Bounce", "SpamComplaint", "SubscriptionChange"],
  reason: null,
  webhookConfigured: true,
};

const HARD_BOUNCE_TYPE_CODE = 1;

const PostmarkWebhookBodySchema = Schema.fromJsonString(
  Schema.Struct({
    ChangedAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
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

const mapPostmarkFeedback = (
  payload: typeof PostmarkWebhookBodySchema.Type
) => {
  const providerMessageId = payload.MessageID?.trim() ?? "";

  if (providerMessageId === "") {
    return Option.none<ProviderFeedback>();
  }

  if (payload.RecordType === "SpamComplaint") {
    return Option.some<ProviderFeedback>({
      kind: "complaint",
      providerMessageId,
    });
  }

  if (payload.RecordType === "Bounce") {
    const isHard =
      payload.Type === "HardBounce" ||
      payload.TypeCode === HARD_BOUNCE_TYPE_CODE;

    return Option.some<ProviderFeedback>({
      kind: isHard ? "hard-bounce" : "soft-bounce",
      providerMessageId,
    });
  }

  return Option.none<ProviderFeedback>();
};

const verifyWebhookWithWebCrypto = (
  mac: Mac.Mac["Service"],
  input: PostmarkVerifyWebhookInput
) =>
  Effect.gen(function* verifyPostmarkBody() {
    const provided = input.secretHeader?.trim() ?? "";
    const expected = Redacted.value(input.expectedSecret);

    if (provided.length === 0 || expected.length === 0) {
      return yield* new InvalidPostmarkWebhook({
        detail: "Postmark webhook secret header is missing.",
      });
    }

    const expectedBytes = encodeUtf8(expected);
    const providedBytes = encodeUtf8(provided);

    const compareKey = yield* Mac.key(Mac.hmacSha256, expectedBytes).pipe(
      Effect.orDie
    );

    const expectedTag = yield* mac
      .sign(compareKey, expectedBytes)
      .pipe(Effect.orDie);

    const matched = yield* mac
      .verify(compareKey, expectedTag, providedBytes)
      .pipe(Effect.orDie);

    if (!matched || expectedBytes.length !== providedBytes.length) {
      return yield* new InvalidPostmarkWebhook({
        detail: "Postmark webhook secret header did not match.",
      });
    }

    const decoded = decodePostmarkWebhookBody(input.rawBody);

    if (Option.isNone(decoded)) {
      return yield* new InvalidPostmarkWebhook({
        detail: "Postmark webhook payload could not be decoded.",
      });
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

    return {
      eventId,
      feedback: mapPostmarkFeedback(payload),
      unsubscribe: mapPostmarkUnsubscribe(payload),
    } satisfies VerifiedPostmarkWebhook;
  });

/**
 * What the recording Postmark Provider was asked to send, how to control its
 * next send/inspect/stream-create/webhook-setup result, and recorded calls.
 */
export class PostmarkOutbox extends Context.Service<
  PostmarkOutbox,
  {
    readonly sent: Effect.Effect<readonly RecordedPostmarkSend[]>;
    readonly webhookSetups: Effect.Effect<
      readonly RecordedPostmarkWebhookSetup[]
    >;
    readonly createdStreams: Effect.Effect<
      readonly RecordedPostmarkCreatedStream[]
    >;
    readonly failNextSend: (
      error: SendFailed | SendDeferred
    ) => Effect.Effect<void>;
    readonly failNextInspect: (error: SendFailed) => Effect.Effect<void>;
    readonly failNextCreateBroadcastStream: (
      error: SendFailed
    ) => Effect.Effect<void>;
    readonly failNextConfigureWebhooks: (
      error: SendFailed
    ) => Effect.Effect<void>;
    readonly setInspection: (
      inspection: typeof PostmarkAccountInspection.Type
    ) => Effect.Effect<void>;
    readonly setWebhookSetupResult: (
      result: PostmarkConfiguredWebhooks
    ) => Effect.Effect<void>;
    readonly setConfigureWebhooksHook: (
      hook:
        | ((
            input: PostmarkConfigureWebhooksInput
          ) => Effect.Effect<void, SendFailed>)
        | undefined
    ) => Effect.Effect<void>;
  }
>()("@repo/core/testing/PostmarkOutbox") {}

/**
 * A Postmark Provider that sends nothing: it records each email, stream
 * creation, and webhook setup call in an outbox tests can read, and verifies
 * inbound Postmark webhook payloads with constant-time secret comparison.
 */
export const RecordingPostmarkProviderLive = Layer.effectContext(
  Effect.gen(function* recordingPostmarkProvider() {
    const mac = yield* Mac.Mac;
    const sent: RecordedPostmarkSend[] = [];
    const webhookSetups: RecordedPostmarkWebhookSetup[] = [];
    const createdStreams: RecordedPostmarkCreatedStream[] = [];

    const nextFailure = yield* Ref.make(
      Option.none<SendFailed | SendDeferred>()
    );

    const nextInspectFailure = yield* Ref.make(Option.none<SendFailed>());

    const nextCreateStreamFailure = yield* Ref.make(Option.none<SendFailed>());

    const nextConfigureFailure = yield* Ref.make(Option.none<SendFailed>());

    const inspection = yield* Ref.make<typeof PostmarkAccountInspection.Type>(
      DEFAULT_POSTMARK_INSPECTION
    );

    const webhookSetupResult = yield* Ref.make<PostmarkConfiguredWebhooks>(
      DEFAULT_WEBHOOK_SETUP
    );

    const configureWebhooksHook = yield* Ref.make<
      | ((
          input: PostmarkConfigureWebhooksInput
        ) => Effect.Effect<void, SendFailed>)
      | undefined
    >(undefined);

    return Context.make(PostmarkProvider, {
      configureWebhooks: (input: PostmarkConfigureWebhooksInput) =>
        Effect.gen(function* configurePostmarkWebhooks() {
          webhookSetups.push({
            messageStream: input.messageStream,
            webhookSecret: input.webhookSecret,
            webhookUrl: input.webhookUrl,
          });

          const failure = yield* Ref.getAndSet(
            nextConfigureFailure,
            Option.none()
          );

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          const hook = yield* Ref.get(configureWebhooksHook);

          if (hook !== undefined) {
            yield* hook(input);
          }

          return yield* Ref.get(webhookSetupResult);
        }),
      createBroadcastStream: (input: PostmarkCreateBroadcastStreamInput) =>
        Effect.gen(function* createStream() {
          const failure = yield* Ref.getAndSet(
            nextCreateStreamFailure,
            Option.none()
          );

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          createdStreams.push({ id: input.id, name: input.name });

          return {
            id: input.id,
            name: input.name,
            streamType: "broadcast",
            unsubscribeHandling: "postmark",
          } satisfies typeof PostmarkCreatedStream.Type;
        }),
      inspect: () =>
        Effect.gen(function* inspectPostmark() {
          const failure = yield* Ref.getAndSet(
            nextInspectFailure,
            Option.none()
          );

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          return yield* Ref.get(inspection);
        }),
      send: (settings, email) =>
        Effect.gen(function* send() {
          const failure = yield* Ref.getAndSet(nextFailure, Option.none());

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          const at = yield* DateTime.now;
          const count = sent.push({ at, email, settings });

          return { messageId: `postmark-msg-${count}` };
        }),
      verifyWebhook: (input) => verifyWebhookWithWebCrypto(mac, input),
    }).pipe(
      Context.add(PostmarkOutbox, {
        createdStreams: Effect.sync(() => [...createdStreams]),
        failNextConfigureWebhooks: (error) =>
          Ref.set(nextConfigureFailure, Option.some(error)),
        failNextCreateBroadcastStream: (error) =>
          Ref.set(nextCreateStreamFailure, Option.some(error)),
        failNextInspect: (error) =>
          Ref.set(nextInspectFailure, Option.some(error)),
        failNextSend: (error) => Ref.set(nextFailure, Option.some(error)),
        sent: Effect.sync(() => [...sent]),
        setConfigureWebhooksHook: (hook) =>
          Ref.set(configureWebhooksHook, hook),
        setInspection: (value) => Ref.set(inspection, value),
        setWebhookSetupResult: (value) => Ref.set(webhookSetupResult, value),
        webhookSetups: Effect.sync(() => [...webhookSetups]),
      })
    );
  })
).pipe(
  Layer.provide(Mac.layerWebCrypto),
  Layer.provide(SecureRandom.layerWebCrypto)
);
