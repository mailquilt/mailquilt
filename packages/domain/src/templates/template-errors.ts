import { Schema } from "effect";

/** The Template's editor document, MJML, or Campaign creation input is invalid. */
export class InvalidTemplateContent extends Schema.TaggedError<InvalidTemplateContent>()(
  "InvalidTemplateContent",
  {
    detail: Schema.String,
  }
) {}

/** The Template doesn't exist in this Organization. */
export class TemplateNotFound extends Schema.TaggedError<TemplateNotFound>()(
  "TemplateNotFound",
  {}
) {}
