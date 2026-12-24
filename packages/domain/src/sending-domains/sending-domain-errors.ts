import { Schema } from "effect";

import { SendingDomainIdSchema } from "../ids.ts";

/**
 * Looking up `name` in DNS failed, such as a timeout or a server failure,
 * so the Sending Domain couldn't be checked. `detail` says why. Nothing was
 * stored, and trying again may work.
 */
export class DnsLookupFailed extends Schema.TaggedError<DnsLookupFailed>()(
  "DnsLookupFailed",
  { name: Schema.String, detail: Schema.String }
) {}

/** The Organization already has this domain as a Sending Domain. */
export class SendingDomainAlreadyExists extends Schema.TaggedError<SendingDomainAlreadyExists>()(
  "SendingDomainAlreadyExists",
  {}
) {}

/** A Sending Domain's DKIM or DMARC lookup name would exceed DNS's 253-character limit. */
export class SendingDomainNameTooLong extends Schema.TaggedError<SendingDomainNameTooLong>()(
  "SendingDomainNameTooLong",
  {}
) {}

/** The Sending Domain doesn't exist in this Organization. */
export class SendingDomainNotFound extends Schema.TaggedError<SendingDomainNotFound>()(
  "SendingDomainNotFound",
  {}
) {}

/**
 * The Campaign's Sending Domain failed DKIM or has no valid DMARC record
 * when it was checked just now, so it can't be sent or scheduled. The
 * Sending Domain's `check` says what failed.
 */
export class SendingDomainNotReady extends Schema.TaggedError<SendingDomainNotReady>()(
  "SendingDomainNotReady",
  { sendingDomainId: SendingDomainIdSchema, domain: Schema.String }
) {}

/**
 * The Campaign's From address is at `domain`, which the Organization hasn't
 * added as a Sending Domain, so it can't be sent or scheduled.
 */
export class SendingDomainRequired extends Schema.TaggedError<SendingDomainRequired>()(
  "SendingDomainRequired",
  { domain: Schema.String }
) {}
