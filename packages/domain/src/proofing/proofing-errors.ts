import { Schema } from "effect";

/** The requested share link does not exist or is already revoked in this Organization. */
export class PublicShareLinkNotFound extends Schema.TaggedError<PublicShareLinkNotFound>()(
  "PublicShareLinkNotFound",
  {}
) {}

/** The requested proofing comment does not exist in this Organization. */
export class ProofingCommentNotFound extends Schema.TaggedError<ProofingCommentNotFound>()(
  "ProofingCommentNotFound",
  {}
) {}

/** Sharing or proofing is not available in the target's current state (for example, live reports on an unsent draft). */
export class ProofingNotAvailable extends Schema.TaggedError<ProofingNotAvailable>()(
  "ProofingNotAvailable",
  {
    detail: Schema.String,
  }
) {}
