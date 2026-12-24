import type { SendFailed } from "@repo/domain";
import { Data } from "effect";

/** Classification of a synchronous recipient-level SMTP 5xx bounce. */
export type SyncBounceKind = "hard-bounce" | "soft-bounce";

/**
 * The SMTP server refused a single recipient with a recognized bounce status
 * code (for example `5.1.1` hard bounce or `5.2.2` mailbox full soft bounce).
 * `failed` carries the failure details for recipient outcome recording, while
 * `kind` drives bounce metrics, Suppressions, engagement, and auto-pause.
 */
export class SendBounced extends Data.TaggedError("SendBounced")<{
  readonly failed: SendFailed;
  readonly kind: SyncBounceKind;
}> {}
