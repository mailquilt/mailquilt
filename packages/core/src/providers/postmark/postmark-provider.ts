import type {
  PostmarkAccountInspection,
  PostmarkCreatedStream,
  PostmarkCredentials,
  PostmarkMessageStreamId,
  PostmarkTarget,
  SendFailed,
} from "@repo/domain";
import { Context, Data } from "effect";
import type { Effect, Option, Redacted } from "effect";

import type {
  ProviderFeedback,
  ProviderUnsubscribe,
} from "../../delivery/delivery-feedback.ts";
import type { Provider } from "../provider-port.ts";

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
    readonly verifyWebhook: (
      input: PostmarkVerifyWebhookInput
    ) => Effect.Effect<VerifiedPostmarkWebhook, InvalidPostmarkWebhook>;
  }
>()("@repo/core/PostmarkProvider") {}
