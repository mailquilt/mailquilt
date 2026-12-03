import { Schema } from "effect";

/**
 * Whether a newer Mailquilt release is available, for the instance admin.
 * `currentVersion` is `null` on an unversioned build (such as local
 * development), and `latestVersion` and `releaseUrl` are `null` when the
 * update check is disabled, skipped, or could not reach GitHub.
 */
export class UpdateCheck extends Schema.Class<UpdateCheck>("UpdateCheck")({
  currentVersion: Schema.NullOr(Schema.String),
  latestVersion: Schema.NullOr(Schema.String),
  releaseUrl: Schema.NullOr(Schema.String),
  updateAvailable: Schema.Boolean,
}) {}
