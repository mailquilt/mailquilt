import type {
  SendFailed,
  SesAccountInspection,
  SesCreatedIdentity,
} from "@repo/domain";
import { Context, DateTime, Effect, Layer, Option, Ref } from "effect";

import type { OutgoingEmail } from "../provider-port.ts";
import type { SendDeferred } from "../send-errors.ts";
import { SesProvider } from "./ses-provider.ts";
import type { SesAccountHealthSnapshot, SesSettings } from "./ses-provider.ts";

/** One email the recording SES Provider was asked to send, with the settings it was given, and when by the `Clock`. */
export interface RecordedSesSend {
  readonly settings: SesSettings;
  readonly email: OutgoingEmail;
  readonly at: DateTime.Utc;
}

/** Until a test sets another, the sending limit the recording SES account reads as, in emails a second. */
export const RECORDING_SES_MAX_SEND_RATE = 14;

const DEFAULT_SES_INSPECTION: typeof SesAccountInspection.Type = {
  canListIdentities: true,
  enforcementStatus: "HEALTHY",
  identities: [],
  max24HourSend: 50_000,
  maxSendRate: RECORDING_SES_MAX_SEND_RATE,
  productionAccessEnabled: true,
  provider: "ses",
  sendingEnabled: true,
  sentLast24Hours: 0,
};

/**
 * What the recording SES Provider was asked to send, how to make its next
 * send fail, and what the account's sending limit and inspection read as.
 */
export class SesOutbox extends Context.Service<
  SesOutbox,
  {
    readonly sent: Effect.Effect<readonly RecordedSesSend[]>;
    readonly failNextSend: (
      error: SendFailed | SendDeferred
    ) => Effect.Effect<void>;
    readonly failNextInspect: (error: SendFailed) => Effect.Effect<void>;
    readonly setAccountHealth: (
      health: Option.Option<SesAccountHealthSnapshot> | null
    ) => Effect.Effect<void>;
    readonly setInspection: (
      inspection: typeof SesAccountInspection.Type
    ) => Effect.Effect<void>;
    /** Sets the account's sending limit, in emails a second; `None` as when it can't be read. */
    readonly setMaxSendRate: (
      perSecond: Option.Option<number>
    ) => Effect.Effect<void>;
  }
>()("@repo/core/testing/SesOutbox") {}

/**
 * An SES Provider that sends nothing: it keeps each email, with the settings
 * and opened access key it was given, in an outbox tests can read. Each
 * accepted email gets the next message ID, `ses-1`, `ses-2`…
 */
export const RecordingSesProviderLive = Layer.effectContext(
  Effect.gen(function* recordingSesProvider() {
    const sent: RecordedSesSend[] = [];

    const nextFailure = yield* Ref.make(
      Option.none<SendFailed | SendDeferred>()
    );

    const nextInspectFailure = yield* Ref.make(Option.none<SendFailed>());

    const inspection = yield* Ref.make<typeof SesAccountInspection.Type>(
      DEFAULT_SES_INSPECTION
    );

    const accountHealthOverride =
      yield* Ref.make<Option.Option<SesAccountHealthSnapshot> | null>(null);

    const maxSendRate = yield* Ref.make(
      Option.some(RECORDING_SES_MAX_SEND_RATE)
    );

    return Context.make(SesProvider, {
      accountHealth: () =>
        Effect.gen(function* readAccountHealth() {
          const override = yield* Ref.get(accountHealthOverride);

          if (override !== null) {
            return override;
          }

          const current = yield* Ref.get(inspection);

          return Option.some({
            enforcementStatus: current.enforcementStatus,
            productionAccessEnabled: current.productionAccessEnabled,
            sendingEnabled: current.sendingEnabled,
          } satisfies SesAccountHealthSnapshot);
        }),
      createDomainIdentity: (_settings, domain, mailFromSubdomain) =>
        Effect.succeed({
          dkimSelectors: ["tok1", "tok2", "tok3"],
          domain,
          returnPath:
            mailFromSubdomain === undefined
              ? null
              : `${mailFromSubdomain}.${domain}`,
        } satisfies typeof SesCreatedIdentity.Type),
      inspect: () =>
        Effect.gen(function* inspectSes() {
          const failure = yield* Ref.getAndSet(
            nextInspectFailure,
            Option.none()
          );

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          return yield* Ref.get(inspection);
        }),
      maxSendRate: () => Ref.get(maxSendRate),
      productionAccessEnabled: () =>
        Ref.get(inspection).pipe(
          Effect.map((value) => Option.some(value.productionAccessEnabled))
        ),
      send: (settings, email) =>
        Effect.gen(function* send() {
          const failure = yield* Ref.getAndSet(nextFailure, Option.none());

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          const at = yield* DateTime.now;
          const count = sent.push({ at, email, settings });

          return { messageId: `ses-${count}` };
        }),
    }).pipe(
      Context.add(SesOutbox, {
        failNextInspect: (error) =>
          Ref.set(nextInspectFailure, Option.some(error)),
        failNextSend: (error) => Ref.set(nextFailure, Option.some(error)),
        sent: Effect.sync(() => [...sent]),
        setAccountHealth: (value) => Ref.set(accountHealthOverride, value),
        setInspection: (value) => Ref.set(inspection, value),
        setMaxSendRate: (perSecond) => Ref.set(maxSendRate, perSecond),
      })
    );
  })
);
