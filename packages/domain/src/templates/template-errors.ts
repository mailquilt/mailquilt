import { Schema } from "effect";

import { TemplateVariableTypeMismatch } from "./template-variables.ts";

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

/** The published Template version doesn't exist for this Template. */
export class TemplateVersionNotFound extends Schema.TaggedError<TemplateVersionNotFound>()(
  "TemplateVersionNotFound",
  {}
) {}

/** The Template's optimistic revision counter no longer matches the caller's `expectedRevision`. */
export class TemplateRevisionConflict extends Schema.TaggedError<TemplateRevisionConflict>()(
  "TemplateRevisionConflict",
  {
    currentRevision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
    expectedRevision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  }
) {}

/** Caller-supplied Transactional variables are missing required keys or fail declared Template types. */
export class TemplateVariablesInvalid extends Schema.TaggedError<TemplateVariablesInvalid>()(
  "TemplateVariablesInvalid",
  {
    detail: Schema.String,
    invalid: Schema.Array(TemplateVariableTypeMismatch),
    missing: Schema.Array(Schema.String),
  }
) {}

/** A non-admin member or API key attempted to modify locked brand regions or lock flags. */
export class LockedRegionModificationNotAllowed extends Schema.TaggedError<LockedRegionModificationNotAllowed>()(
  "LockedRegionModificationNotAllowed",
  {
    detail: Schema.String,
    lockedRows: Schema.Array(Schema.String),
  }
) {}
