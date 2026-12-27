import { Schema } from "effect";

/**
 * A Provider Connection's server changed while it keeps its saved
 * credentials. They are only ever sent to the server they were entered for,
 * so they must be entered again.
 */
export class CredentialsRequired extends Schema.TaggedError<CredentialsRequired>()(
  "CredentialsRequired",
  {}
) {}

/** The Provider Connection doesn't exist in this Organization. */
export class ProviderConnectionNotFound extends Schema.TaggedError<ProviderConnectionNotFound>()(
  "ProviderConnectionNotFound",
  {}
) {}

export const SendFailureReasonSchema = Schema.Literals([
  "blocked",
  "host-not-found",
  "unreachable",
  "tls",
  "auth",
  "rejected",
  "unavailable",
  "failed",
]);

export type SendFailureReason = typeof SendFailureReasonSchema.Type;

/**
 * The Provider didn't accept the email. `detail` is what went wrong in the
 * Provider's or the network's words, such as the SMTP server's reply, so the
 * person who configured the connection can fix it. It never holds
 * credentials.
 */
export class SendFailed extends Schema.TaggedError<SendFailed>()("SendFailed", {
  reason: SendFailureReasonSchema,
  detail: Schema.String,
}) {}

/** The guided SES setup session expired or was already used to save a connection. */
export class SesSetupSessionExpired extends Schema.TaggedError<SesSetupSessionExpired>()(
  "SesSetupSessionExpired",
  {}
) {}

/** No guided SES setup session with this ID exists in the Organization. */
export class SesSetupSessionNotFound extends Schema.TaggedError<SesSetupSessionNotFound>()(
  "SesSetupSessionNotFound",
  {}
) {}

/** Domain Connect is not configured on this install or not supported by this domain's DNS host. */
export class DomainConnectUnavailable extends Schema.TaggedError<DomainConnectUnavailable>()(
  "DomainConnectUnavailable",
  {
    detail: Schema.String,
  }
) {}

/** The Domain Connect callback `state` token is invalid, expired, or bound to another session or domain. */
export class DomainConnectStateInvalid extends Schema.TaggedError<DomainConnectStateInvalid>()(
  "DomainConnectStateInvalid",
  {
    detail: Schema.String,
  }
) {}
