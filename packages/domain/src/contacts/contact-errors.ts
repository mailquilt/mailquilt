import { Schema } from "effect";

/** The Organization already has a Contact with this email address. */
export class ContactAlreadyExists extends Schema.TaggedError<ContactAlreadyExists>()(
  "ContactAlreadyExists",
  {}
) {}

/** The Organization already has a Contact custom field with this key. */
export class ContactFieldAlreadyExists extends Schema.TaggedError<ContactFieldAlreadyExists>()(
  "ContactFieldAlreadyExists",
  {}
) {}

/** The Organization already has the maximum number of Contact custom fields. */
export class ContactFieldLimitReached extends Schema.TaggedError<ContactFieldLimitReached>()(
  "ContactFieldLimitReached",
  {}
) {}

/** The Contact custom field doesn't exist in this Organization. */
export class ContactFieldNotFound extends Schema.TaggedError<ContactFieldNotFound>()(
  "ContactFieldNotFound",
  {}
) {}

/** The Contact doesn't exist in this Organization. */
export class ContactNotFound extends Schema.TaggedError<ContactNotFound>()(
  "ContactNotFound",
  {}
) {}

/** A Contact already has or would exceed the maximum number of Tags (50). */
export class ContactTagLimitReached extends Schema.TaggedError<ContactTagLimitReached>()(
  "ContactTagLimitReached",
  {}
) {}

/**
 * A Contact custom field value or filter is unknown or doesn't match the
 * field's defined type.
 */
export class InvalidContactFieldValue extends Schema.TaggedError<InvalidContactFieldValue>()(
  "InvalidContactFieldValue",
  {
    key: Schema.String,
    detail: Schema.String,
  }
) {}

/** The Contact does not have a pending double opt-in Subscription to this List. */
export class SubscriptionNotPending extends Schema.TaggedError<SubscriptionNotPending>()(
  "SubscriptionNotPending",
  {}
) {}

/** The Contact does not have a Subscription to this List. */
export class SubscriptionNotFound extends Schema.TaggedError<SubscriptionNotFound>()(
  "SubscriptionNotFound",
  {}
) {}

/** A re-confirmation email can only be sent for an active implied-consent Subscription. */
export class SubscriptionNotSubscribed extends Schema.TaggedError<SubscriptionNotSubscribed>()(
  "SubscriptionNotSubscribed",
  {
    detail: Schema.String,
  }
) {}

/** Consent expiry cannot be set on express or legitimate_interest legal bases. */
export class InvalidConsentExpiry extends Schema.TaggedError<InvalidConsentExpiry>()(
  "InvalidConsentExpiry",
  {
    detail: Schema.String,
  }
) {}
