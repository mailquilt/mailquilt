import type { SendFailed, Sender } from "@repo/domain";
import type { Effect } from "effect";

import type { RejectedRecipient, SendDeferred } from "./send-errors.ts";

/**
 * One file or inline CID image attached to an outgoing email.
 */
export interface OutgoingAttachment {
  readonly contentBase64: string;
  readonly contentId?: string;
  readonly contentType: string;
  readonly disposition: "attachment" | "inline";
  readonly filename: string;
}

interface OutgoingTag {
  readonly name: string;
  readonly value: string;
}

/**
 * One email to hand to a Provider: its plain text, its HTML, or both, optional
 * `cc`/`bcc` recipients and file/inline attachments, where replies go when that
 * isn't the sender, an optional envelope sender (`MAIL FROM`), optional
 * delivery stream classification (`"broadcast"` vs. `"transactional"` for
 * dual-route providers such as Lettermint), optional tags/metadata, and any
 * headers of its own, such as `List-Unsubscribe` or `In-Reply-To`.
 */
export interface OutgoingEmail {
  readonly attachments?: readonly OutgoingAttachment[];
  readonly bcc?: readonly string[];
  readonly cc?: readonly string[];
  readonly from: typeof Sender.Type;
  readonly to: string;
  readonly envelopeFrom?: string;
  readonly replyTo?: string;
  readonly stream?: "broadcast" | "transactional";
  readonly subject: string;
  readonly text?: string;
  readonly html?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly metadata?: Readonly<Record<string, string>>;
  readonly tags?: readonly OutgoingTag[];
}

/** An email the Provider accepted, with the ID it gave the message. */
export interface SentEmail {
  readonly messageId: string;
  readonly rejectedRecipients?: readonly RejectedRecipient[];
}

/** Per-email outcome returned by a Provider's native batch send API. */
export type BatchSendItemResult<ExtraError = never> =
  | {
      readonly _tag: "sent";
      readonly sent: SentEmail;
    }
  | {
      readonly _tag: "failed";
      readonly error: SendFailed | SendDeferred | ExtraError;
    };

/**
 * What every Provider adapter does: send one email with a Provider
 * Connection's settings, failing with `SendDeferred` when it can be tried
 * again later, `SendFailed` when it can't, and optional Provider-specific
 * errors such as SMTP's `SendBounced`. Providers with a native batch API
 * (such as Postmark's `/email/batch`) may also implement `sendBatch`. Each
 * Provider is its own port, such as `SmtpProvider`, so each runtime provides
 * the adapters that run on it. Use cases don't call one directly: they send
 * with `sendThrough` / `sendBatchThrough` (ADR 0015). The notifications a
 * Provider sends back are read by a port of their own, such as
 * `SesNotifications`.
 */
export interface Provider<Settings, ExtraError = never> {
  readonly send: (
    settings: Settings,
    email: OutgoingEmail
  ) => Effect.Effect<SentEmail, SendFailed | SendDeferred | ExtraError>;
  readonly sendBatch?: (
    settings: Settings,
    emails: readonly OutgoingEmail[]
  ) => Effect.Effect<
    readonly BatchSendItemResult<ExtraError>[],
    SendFailed | SendDeferred | ExtraError
  >;
}
