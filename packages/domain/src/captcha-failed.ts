import { Schema } from "effect";

/** The submission failed its Turnstile or honeypot verification check. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class CaptchaFailed extends Schema.TaggedError<CaptchaFailed>()(
  "CaptchaFailed",
  {}
) {}
