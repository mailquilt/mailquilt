import { Schema } from "effect";

import { Count } from "../shared/count.ts";

/** Summary returned after polling an IMAP bounce mailbox for DSN and ARF reports. */
export class SmtpBouncePollResult extends Schema.Class<SmtpBouncePollResult>(
  "SmtpBouncePollResult"
)({
  processed: Count,
  recorded: Count,
  skipped: Count,
  hasMore: Schema.Boolean,
}) {}
