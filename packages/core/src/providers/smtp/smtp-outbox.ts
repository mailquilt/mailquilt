import type { SendFailed } from "@repo/domain";
import { Context, DateTime, Effect, Layer, Option, Ref } from "effect";

import type { OutgoingEmail } from "../provider-port.ts";
import type { SendBounced } from "../send-bounced.ts";
import type { SendDeferred } from "../send-deferred.ts";
import { SmtpProvider } from "./smtp-provider.ts";
import type { SmtpSettings } from "./smtp-provider.ts";

/** One email the recording SMTP Provider was asked to send, with the settings it was given, and when by the `Clock`. */
export interface RecordedSend {
  readonly settings: SmtpSettings;
  readonly email: OutgoingEmail;
  readonly at: DateTime.Utc;
}

/**
 * What the recording SMTP Provider was asked to send, how to make its next
 * send fail, and something to do right after its next send, such as a
 * recipient unsubscribing while a batch is still sending.
 */
export class SmtpOutbox extends Context.Service<
  SmtpOutbox,
  {
    readonly sent: Effect.Effect<readonly RecordedSend[]>;
    readonly failNextSend: (
      error: SendFailed | SendDeferred | SendBounced
    ) => Effect.Effect<void>;
    readonly failSendWhen: (
      predicate:
        | ((
            email: OutgoingEmail
          ) => SendFailed | SendDeferred | SendBounced | undefined)
        | undefined
    ) => Effect.Effect<void>;
    readonly failNextVerify: (error: SendFailed) => Effect.Effect<void>;
    readonly afterNextSend: (
      effect: Effect.Effect<void>
    ) => Effect.Effect<void>;
  }
>()("@repo/core/testing/SmtpOutbox") {}

/**
 * An SMTP Provider that sends nothing: it keeps each email, with the settings
 * and opened credentials it was given, in an outbox tests can read. Each
 * accepted email gets the next message ID, `<1@smtp.test>`, `<2@smtp.test>`…
 */
export const RecordingSmtpProviderLive = Layer.effectContext(
  Effect.gen(function* recordingSmtpProvider() {
    const sent: RecordedSend[] = [];

    const nextFailure = yield* Ref.make(
      Option.none<SendFailed | SendDeferred | SendBounced>()
    );

    const failurePredicate = yield* Ref.make<
      | ((
          email: OutgoingEmail
        ) => SendFailed | SendDeferred | SendBounced | undefined)
      | undefined
    >(undefined);

    const nextVerifyFailure = yield* Ref.make(Option.none<SendFailed>());

    const afterNext = yield* Ref.make(Option.none<Effect.Effect<void>>());

    return Context.make(SmtpProvider, {
      send: (settings, email) =>
        Effect.gen(function* send() {
          const failure = yield* Ref.getAndSet(nextFailure, Option.none());

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          const predicate = yield* Ref.get(failurePredicate);

          if (predicate !== undefined) {
            const matched = predicate(email);

            if (matched !== undefined) {
              return yield* matched;
            }
          }

          const at = yield* DateTime.now;
          const count = sent.push({ at, email, settings });

          const after = yield* Ref.getAndSet(afterNext, Option.none());

          if (Option.isSome(after)) {
            yield* after.value;
          }

          return { messageId: `<${count}@smtp.test>` };
        }),
      verify: () =>
        Effect.gen(function* verify() {
          const failure = yield* Ref.getAndSet(
            nextVerifyFailure,
            Option.none()
          );

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }
        }),
    }).pipe(
      Context.add(SmtpOutbox, {
        afterNextSend: (effect) => Ref.set(afterNext, Option.some(effect)),
        failNextSend: (error) => Ref.set(nextFailure, Option.some(error)),
        failSendWhen: (predicate) => Ref.set(failurePredicate, predicate),
        failNextVerify: (error) =>
          Ref.set(nextVerifyFailure, Option.some(error)),
        sent: Effect.sync(() => [...sent]),
      })
    );
  })
);
