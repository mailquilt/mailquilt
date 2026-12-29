import { Context, Effect, Layer, Ref } from "effect";

import { SystemMailer } from "./instance/system-mailer.ts";
import type { SystemEmail } from "./instance/system-mailer.ts";

/**
 * Required by TypeScript declaration portability for `SystemMailerOutbox`.
 *
 * @public
 */
export type { SystemEmail } from "./instance/system-mailer.ts";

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

export {
  RecordingSmtpProviderLive,
  SmtpOutbox,
} from "./providers/smtp/smtp-outbox.ts";

export {
  ImapOutbox,
  RecordingImapClientLive,
} from "./providers/smtp/imap-outbox.ts";

export {
  CloudflareDnsOutbox,
  RecordingCloudflareDnsLive,
} from "./providers/cloudflare-dns-outbox.ts";

export {
  DomainConnectOutbox,
  RecordingDomainConnectLive,
} from "./providers/domain-connect-outbox.ts";

export {
  LettermintOutbox,
  RecordingLettermintProviderLive,
} from "./providers/lettermint/lettermint-outbox.ts";

export {
  RECORDING_MAILGUN_SIGNING_KEY,
  RecordingMailgunProviderLive,
  MailgunOutbox,
} from "./providers/mailgun/mailgun-outbox.ts";

export {
  PostmarkOutbox,
  RecordingPostmarkProviderLive,
} from "./providers/postmark/postmark-outbox.ts";

export {
  RECORDING_SENDGRID_WEBHOOK_ID,
  RecordingSendGridProviderLive,
  SendGridOutbox,
} from "./providers/sendgrid/sendgrid-outbox.ts";

export {
  RECORDING_SES_MAX_SEND_RATE,
  RecordingSesProviderLive,
  SesOutbox,
} from "./providers/ses/ses-outbox.ts";

export { InProcessQueueLive, QueueInbox } from "./queue/in-process-queue.ts";

export {
  InMemoryStorage,
  InMemoryStorageLive,
} from "./images/in-memory-storage.ts";

export {
  makeTestJpeg,
  makeTestPng,
  VALID_TINY_GIF,
  VALID_TINY_JPEG,
  VALID_TINY_PNG,
  VALID_TINY_WEBP,
} from "./images/test-images.ts";

export {
  aaaaRecord,
  aRecord,
  cnameRecord,
  DnsZone,
  makeScriptedDns,
  mxRecord,
  nsRecord,
  txtRecord,
} from "./sending-domains/scripted-dns.ts";

export {
  AddressVerifierOutbox,
  RecordingAddressVerifierLive,
} from "./address-checks/address-verifier-outbox.ts";

export {
  LiveContactImporterOutbox,
  RecordingLiveContactImporterLive,
} from "./contacts/live-contact-importer-outbox.ts";

/**
 * Required by TypeScript declaration portability for `LiveContactImporterOutbox`.
 *
 * @public
 */
export type { RecordedLiveImportCall } from "./contacts/live-contact-importer-outbox.ts";

export {
  recordingTelemetryLayer,
  TelemetryOutbox,
} from "./observability/telemetry-outbox.ts";

export {
  OutboundWebhookSenderOutbox,
  RecordingOutboundWebhookSenderLive,
} from "./outbound-webhooks/outbound-webhook-sender-outbox.ts";

export {
  McpCimdFixtureStore,
  RecordingMcpCimdFetcherLive,
} from "./mcp/mcp-cimd-outbox.ts";

export {
  EmailLinkCheckerFixtures,
  RecordingEmailLinkCheckerLive,
} from "./templates/link-checker-outbox.ts";

export {
  AiWritingClientOutbox,
  RecordingAiWritingClientLive,
} from "./ai/ai-writing-outbox.ts";

/**
 * Required by TypeScript declaration portability for `AiWritingClientOutbox`.
 *
 * @public
 */
export type {
  RecordedAiCompleteCall,
  RecordedAiTestCall,
} from "./ai/ai-writing-outbox.ts";
