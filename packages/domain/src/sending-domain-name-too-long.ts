import { Schema } from "effect";

/** A Sending Domain's DKIM or DMARC lookup name would exceed DNS's 253-character limit. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class SendingDomainNameTooLong extends Schema.TaggedError<SendingDomainNameTooLong>()(
  "SendingDomainNameTooLong",
  {}
) {}
