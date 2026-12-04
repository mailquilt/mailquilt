import { Data } from "effect";

/** The signup form submission failed its Turnstile or honeypot check. */
export class CaptchaFailed extends Data.TaggedError("CaptchaFailed")<object> {}
