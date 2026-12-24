import { Schema } from "effect";

import {
  ProviderConnectionIdSchema,
  ProviderSetupSessionIdSchema,
} from "../ids.ts";
import {
  SesAuthModeSchema,
  SesConfigurationSetName,
  SesRegion,
} from "./provider-connection.ts";

/** How many SES guided setup sessions a user may start in one window. */
export const SES_SETUP_SESSION_LIMIT = { max: 10, minutes: 10 } as const;

/** How long a guided SES setup session stays valid before expiring. */
export const SES_SETUP_SESSION_TTL_HOURS = 24;

/** Default Configuration Set name pre-filled in Mailquilt's CloudFormation stacks. */
export const DEFAULT_SES_CONFIGURATION_SET = "mailquilt-feedback";

/**
 * A short-lived guided Amazon SES setup session (ADR 0023). Reserves a
 * `providerConnectionId` so AWS CloudFormation can subscribe Amazon SNS to its
 * final signed webhook URL and confirm it before the connection is saved.
 */
export class SesSetupSession extends Schema.Class<SesSetupSession>(
  "SesSetupSession"
)({
  authMode: SesAuthModeSchema,
  cloudFormationQuickCreateUrl: Schema.String,
  configurationSetName: SesConfigurationSetName,
  createdAt: Schema.DateTimeUtc,
  expiresAt: Schema.DateTimeUtc,
  id: ProviderSetupSessionIdSchema,
  providerConnectionId: ProviderConnectionIdSchema,
  region: SesRegion,
  snsConfirmedAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}
