import type { CloudflareInspection, SendFailed } from "@repo/domain";
import { Context, Effect, Layer, Option, Ref } from "effect";

import { CloudflareEmailProvider } from "./cloudflare-email-provider.ts";
import type { CloudflareEmailSettings } from "./cloudflare-email-provider.ts";
import type { OutgoingEmail } from "./provider-port.ts";

/** One email the recording Cloudflare Email Provider was asked to send, with the settings it was given. */
export interface RecordedCloudflareSend {
  readonly settings: CloudflareEmailSettings;
  readonly email: OutgoingEmail;
}

const DEFAULT_ACCOUNT_ID = "0123456789abcdef0123456789abcdef";

const DEFAULT_CLOUDFLARE_INSPECTION: typeof CloudflareInspection.Type = {
  accountLookupAllowed: true,
  accounts: [{ id: DEFAULT_ACCOUNT_ID, name: "Recording Cloudflare" }],
  provider: "cloudflare",
  selectedAccountId: DEFAULT_ACCOUNT_ID,
  sendingReady: true,
};

/** What the recording Cloudflare Email Provider was asked to send, and how its inspection answers. */
export class CloudflareEmailOutbox extends Context.Service<
  CloudflareEmailOutbox,
  {
    readonly sent: Effect.Effect<readonly RecordedCloudflareSend[]>;
    readonly failNextInspect: (error: SendFailed) => Effect.Effect<void>;
    readonly setInspection: (
      inspection: typeof CloudflareInspection.Type
    ) => Effect.Effect<void>;
  }
>()("@repo/core/testing/CloudflareEmailOutbox") {}

/**
 * A Cloudflare Email Provider that sends nothing: it keeps each email, with
 * the settings and opened API token it was given, in an outbox tests can
 * read. Each accepted email gets the next message ID, `cloudflare-1`,
 * `cloudflare-2`…
 */
export const RecordingCloudflareEmailProviderLive = Layer.effectContext(
  Effect.gen(function* recordingCloudflareEmailProvider() {
    const sent = yield* Ref.make<readonly RecordedCloudflareSend[]>([]);
    const nextInspectFailure = yield* Ref.make(Option.none<SendFailed>());

    const inspection = yield* Ref.make<typeof CloudflareInspection.Type>(
      DEFAULT_CLOUDFLARE_INSPECTION
    );

    return Context.make(CloudflareEmailProvider, {
      inspect: () =>
        Effect.gen(function* inspectCloudflare() {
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
          const all = yield* Ref.updateAndGet(sent, (sends) => [
            ...sends,
            { email, settings },
          ]);

          return { messageId: `cloudflare-${all.length}` };
        }),
    }).pipe(
      Context.add(CloudflareEmailOutbox, {
        failNextInspect: (error) =>
          Ref.set(nextInspectFailure, Option.some(error)),
        sent: Ref.get(sent),
        setInspection: (value) => Ref.set(inspection, value),
      })
    );
  })
);
