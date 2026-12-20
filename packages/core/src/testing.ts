import { Context, Effect, Layer, Ref } from "effect";

import { SystemMailer } from "./system-mailer.ts";
import type { SystemEmail } from "./system-mailer.ts";

/**
 * Required by TypeScript declaration portability for `SystemMailerOutbox`.
 *
 * @public
 */
export type { SystemEmail } from "./system-mailer.ts";

/** Every email the fake System Mailer was asked to send, oldest first. */
export class SystemMailerOutbox extends Context.Service<
  SystemMailerOutbox,
  { readonly sent: Effect.Effect<readonly SystemEmail[]> }
>()("@repo/core/testing/SystemMailerOutbox") {}

/** A System Mailer that keeps each email in an outbox tests can read. */
export const SystemMailerOutboxLive = Layer.effectContext(
  Effect.gen(function* systemMailerOutbox() {
    const sent = yield* Ref.make<readonly SystemEmail[]>([]);

    return Context.make(SystemMailer, {
      send: (email) => Ref.update(sent, (emails) => [...emails, email]),
    }).pipe(Context.add(SystemMailerOutbox, { sent: Ref.get(sent) }));
  })
);

export { RecordingSmtpProviderLive, SmtpOutbox } from "./smtp-outbox.ts";

export {
  CloudflareDnsOutbox,
  RecordingCloudflareDnsLive,
} from "./cloudflare-dns-outbox.ts";

export {
  RECORDING_MAILGUN_SIGNING_KEY,
  RecordingMailgunProviderLive,
  MailgunOutbox,
} from "./mailgun-outbox.ts";

export {
  RECORDING_MAILTRAP_SIGNING_SECRET,
  RecordingMailtrapProviderLive,
  MailtrapOutbox,
} from "./mailtrap-outbox.ts";

export {
  PostmarkOutbox,
  RecordingPostmarkProviderLive,
} from "./postmark-outbox.ts";

export {
  RECORDING_SENDGRID_WEBHOOK_ID,
  RecordingSendGridProviderLive,
  SendGridOutbox,
} from "./sendgrid-outbox.ts";

export {
  RECORDING_SES_MAX_SEND_RATE,
  RecordingSesProviderLive,
  SesOutbox,
} from "./ses-outbox.ts";

export { InProcessQueueLive, QueueInbox } from "./in-process-queue.ts";

export { InMemoryStorage, InMemoryStorageLive } from "./in-memory-storage.ts";

export {
  aaaaRecord,
  aRecord,
  cnameRecord,
  DnsZone,
  makeScriptedDns,
  mxRecord,
  nsRecord,
  txtRecord,
} from "./scripted-dns.ts";

export {
  AddressVerifierOutbox,
  RecordingAddressVerifierLive,
} from "./address-verifier-outbox.ts";

export {
  recordingTelemetryLayer,
  TelemetryOutbox,
} from "./telemetry-outbox.ts";
