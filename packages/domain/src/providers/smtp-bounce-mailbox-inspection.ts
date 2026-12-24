import { Schema } from "effect";

import { Count } from "../shared/count.ts";
import { ImapFolder } from "./smtp-bounce-mailbox.ts";

/** Summary returned when verifying an IMAP bounce mailbox live. */
export class SmtpBounceMailboxInspection extends Schema.Class<SmtpBounceMailboxInspection>(
  "SmtpBounceMailboxInspection"
)({
  folder: ImapFolder,
  uidValidity: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  messageCount: Count,
}) {}
