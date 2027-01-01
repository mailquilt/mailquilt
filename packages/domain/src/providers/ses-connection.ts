import { Schema } from "effect";

import {
  SesAccount,
  providerConnectionFields,
  providerSuppressionSyncResponseField,
} from "./provider-connection.ts";

/**
 * One Organization's SES account, as the API shows it: its Region, never
 * its access key, which it always has. `emailsPerMinute` is its sending
 * rate, `null` to keep to the account's own sending limit.
 */
export class SesConnection extends Schema.Class<SesConnection>("SesConnection")(
  {
    ...providerConnectionFields,
    provider: Schema.Literal("ses"),
    ses: SesAccount,
    suppressionSync: providerSuppressionSyncResponseField,
  }
) {}

/** How many SES bounce-loop simulator preflight checks a user may run in one window across Organizations. */
export const SES_BOUNCE_PREFLIGHT_LIMIT = { max: 10, minutes: 10 } as const;

/** AWS SES mailbox simulator address used for live bounce-loop preflight verification (works in Sandbox). */
export const SES_BOUNCE_SIMULATOR_ADDRESS = "bounce@simulator.amazonses.com";

/**
 * Where an SES Provider Connection's SNS topic posts its bounces and
 * complaints. The URL carries a signed token naming the connection, so it
 * is a secret: anyone with it can post messages SNS signed to it.
 */
export class SesNotificationsUrl extends Schema.Class<SesNotificationsUrl>(
  "SesNotificationsUrl"
)({
  url: Schema.String,
}) {}

/** Result returned when starting a guided SES bounce-loop simulator preflight check. */
export class SesBouncePreflightResult extends Schema.Class<SesBouncePreflightResult>(
  "SesBouncePreflightResult"
)({
  connection: SesConnection,
  messageId: Schema.String,
}) {}
