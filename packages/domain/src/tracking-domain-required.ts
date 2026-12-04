import { Schema } from "effect";

/**
 * On hosted installs, open and click tracking require the Organization to
 * configure its own tracking domain so tracking links never share the hosted
 * service's domain.
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class TrackingDomainRequired extends Schema.TaggedError<TrackingDomainRequired>()(
  "TrackingDomainRequired",
  {}
) {}
