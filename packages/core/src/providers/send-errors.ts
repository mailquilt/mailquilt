import type { SendFailed } from "@repo/domain";
import { Data } from "effect";

/** Classification of a synchronous recipient-level SMTP 5xx bounce. */
export type SyncBounceKind = "hard-bounce" | "soft-bounce";

/** One recipient rejected by an SMTP server during a multi-recipient send. */
export interface RejectedRecipient {
  readonly bounceKind: SyncBounceKind | null;
  readonly detail: string;
  readonly email: string;
}

/**
 * The SMTP server refused a single recipient with a recognized bounce status
 * code (for example `5.1.1` hard bounce or `5.2.2` mailbox full soft bounce).
 * `failed` carries the failure details for recipient outcome recording, while
 * `kind` drives bounce metrics, Suppressions, engagement, and auto-pause.
 */
export class SendBounced extends Data.TaggedError("SendBounced")<{
  readonly failed: SendFailed;
  readonly kind: SyncBounceKind;
  readonly rejectedRecipients?: readonly RejectedRecipient[];
}> {}

/**
 * The Provider didn't take the email this time, and showed it hadn't, so it
 * can be tried again later without anyone getting it twice: the server
 * answered that it can't take it now (an SMTP 4xx reply), or no connection
 * to it opened. `failed` says what went wrong, for when it can't be tried
 * again. `everyEmail` says the Provider is putting off every email for now,
 * such as an account over its sending rate, so the rest of the batch waits
 * too, untried.
 */
export class SendDeferred extends Data.TaggedError("SendDeferred")<{
  readonly failed: SendFailed;
  readonly everyEmail?: boolean;
}> {}
