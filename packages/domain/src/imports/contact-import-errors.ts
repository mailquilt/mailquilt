import { Schema } from "effect";

/** The requested Contact CSV import does not exist in this Organization. */
export class ContactImportNotFound extends Schema.TaggedError<ContactImportNotFound>()(
  "ContactImportNotFound",
  {}
) {}

/** The Contact CSV import has already been started or finished and cannot be started again. */
export class ContactImportNotStartable extends Schema.TaggedError<ContactImportNotStartable>()(
  "ContactImportNotStartable",
  {}
) {}

/** The column-to-field mapping references an out-of-range column or an unknown Contact custom field. */
export class InvalidContactImportMapping extends Schema.TaggedError<InvalidContactImportMapping>()(
  "InvalidContactImportMapping",
  {
    detail: Schema.String,
  }
) {}

/** The uploaded CSV file is empty, malformed, or exceeds structural limits. */
export class InvalidCsvFile extends Schema.TaggedError<InvalidCsvFile>()(
  "InvalidCsvFile",
  {
    detail: Schema.String,
  }
) {}

const LiveImportFailureReasonSchema = Schema.Literals([
  "auth",
  "blocked",
  "failed",
  "not-found",
  "rate-limited",
  "unreachable",
]);

/** A live-API list discovery or contact pull request to Mailchimp, Kit, or listmonk failed. */
export class LiveImportFailed extends Schema.TaggedError<LiveImportFailed>()(
  "LiveImportFailed",
  {
    detail: Schema.String,
    reason: LiveImportFailureReasonSchema,
  }
) {}
