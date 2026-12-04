import { Schema } from "effect";

/** The Template's editor document, MJML, or Campaign creation input is invalid. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class InvalidTemplateContent extends Schema.TaggedError<InvalidTemplateContent>()(
  "InvalidTemplateContent",
  {
    detail: Schema.String,
  }
) {}
