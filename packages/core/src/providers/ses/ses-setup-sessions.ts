import type {
  InsufficientRole,
  OrganizationNotFound,
  ProviderConnectionId,
  ProviderSetupSessionId,
  SesAuthMode,
  SesSetupSessionExpired,
  SesSetupSessionNotFound,
} from "@repo/domain";
import {
  DEFAULT_SES_CONFIGURATION_SET,
  SES_SETUP_SESSION_LIMIT,
  SES_SETUP_SESSION_TTL_HOURS,
  SesSetupSession,
} from "@repo/domain";
import { Context, DateTime, Duration, Effect, Option, Redacted } from "effect";

import { CurrentUser } from "../../account/current-user.ts";
import { PublicUrl } from "../../instance/instance-config.ts";
import { captureTelemetry } from "../../observability/telemetry-port.ts";
import { CurrentOrganization } from "../../organizations/current-organization.ts";
import { consumeRateLimit } from "../../security/rate-limiter.ts";
import { SignedTokens } from "../../security/signed-tokens.ts";
import { SesSetupConfig } from "./ses-setup-config.ts";

/** What `ProviderSetupSessions.create` persists for one guided SES setup session. */
export interface NewProviderSetupSession {
  readonly authMode: SesAuthMode;
  readonly configurationSetName: string;
  readonly expiresAt: DateTime.Utc;
  readonly region: string;
}

/** A stored setup session with its optional opened server-issued `ExternalId`. */
export interface StoredSetupSession {
  readonly authMode: SesAuthMode;
  readonly configurationSetName: string;
  readonly createdAt: DateTime.Utc;
  readonly expiresAt: DateTime.Utc;
  readonly externalId: Option.Option<Redacted.Redacted<string>>;
  readonly id: ProviderSetupSessionId;
  readonly providerConnectionId: ProviderConnectionId;
  readonly region: string;
  readonly snsConfirmedAt: DateTime.Utc | null;
}

/**
 * Port: short-lived guided Amazon SES setup sessions (ADR 0023). Each row
 * reserves a `providerConnectionId` and optional sealed `ExternalId` so AWS
 * CloudFormation can confirm the permanent SNS webhook URL before the
 * connection is saved.
 */
export class ProviderSetupSessions extends Context.Service<
  ProviderSetupSessions,
  {
    readonly create: (
      session: NewProviderSetupSession
    ) => Effect.Effect<
      StoredSetupSession,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    readonly get: (
      id: ProviderSetupSessionId
    ) => Effect.Effect<
      StoredSetupSession,
      SesSetupSessionNotFound,
      CurrentOrganization
    >;
    /** Returns an unexpired setup session matching a reserved `providerConnectionId` for SNS confirmation. */
    readonly findActiveForWebhook: (
      providerConnectionId: ProviderConnectionId,
      now: DateTime.Utc
    ) => Effect.Effect<
      Option.Option<StoredSetupSession>,
      never,
      CurrentOrganization
    >;
    readonly markSnsConfirmed: (
      id: ProviderSetupSessionId,
      at: DateTime.Utc
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /** Atomically consumes an unexpired setup session when saving its Provider Connection. */
    readonly consume: (
      id: ProviderSetupSessionId,
      now: DateTime.Utc
    ) => Effect.Effect<
      StoredSetupSession,
      SesSetupSessionNotFound | SesSetupSessionExpired,
      CurrentOrganization
    >;
    /** Deletes expired setup sessions across all Organizations (daily maintenance). */
    readonly pruneExpired: (now: DateTime.Utc) => Effect.Effect<number>;
  }
>()("@repo/core/ProviderSetupSessions") {}

const SES_SETUP_SESSION_RULE = {
  max: SES_SETUP_SESSION_LIMIT.max,
  window: Duration.minutes(SES_SETUP_SESSION_LIMIT.minutes),
};

const cloudFormationConsoleHost = (region: string) =>
  region.startsWith("us-gov-")
    ? "console.amazonaws-us-gov.com"
    : `${region}.console.aws.amazon.com`;

const buildCloudFormationQuickCreateUrl = (input: {
  readonly configurationSetName: string;
  readonly domain?: string | undefined;
  readonly externalId?: string | undefined;
  readonly hostedAwsAccountId?: string | undefined;
  readonly region: string;
  readonly templateUrl: string;
  readonly webhookUrl: string;
}) => {
  const entries: [string, string][] = [
    ["templateURL", input.templateUrl],
    ["stackName", "mailquilt-ses"],
    ["param_WebhookUrl", input.webhookUrl],
    ["param_ConfigurationSetName", input.configurationSetName],
  ];

  if (
    input.hostedAwsAccountId !== undefined &&
    input.externalId !== undefined
  ) {
    entries.push(
      ["param_MailquiltAwsAccountId", input.hostedAwsAccountId],
      ["param_ExternalId", input.externalId]
    );
  }

  if (input.domain !== undefined && input.domain !== "") {
    entries.push(["param_SendingDomain", input.domain]);
  }

  const query = entries
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(value)}`
    )
    .join("&");

  return `https://${cloudFormationConsoleHost(input.region)}/cloudformation/home?region=${encodeURIComponent(input.region)}#/stacks/quickcreate?${query}`;
};

const toPublicSession = (
  stored: StoredSetupSession,
  webhookUrl: string,
  config: {
    readonly hostedAwsAccountId: Option.Option<string>;
    readonly roleTemplateUrl: string;
    readonly userTemplateUrl: string;
  },
  domain?: string
) =>
  new SesSetupSession({
    authMode: stored.authMode,
    cloudFormationQuickCreateUrl: buildCloudFormationQuickCreateUrl({
      configurationSetName: stored.configurationSetName,
      domain,
      externalId: stored.externalId.pipe(
        Option.map((value) => Redacted.value(value)),
        Option.getOrUndefined
      ),
      hostedAwsAccountId:
        stored.authMode === "iam-role"
          ? Option.getOrUndefined(config.hostedAwsAccountId)
          : undefined,
      region: stored.region,
      templateUrl:
        stored.authMode === "iam-role"
          ? config.roleTemplateUrl
          : config.userTemplateUrl,
      webhookUrl,
    }),
    configurationSetName: stored.configurationSetName,
    createdAt: stored.createdAt,
    expiresAt: stored.expiresAt,
    id: stored.id,
    providerConnectionId: stored.providerConnectionId,
    region: stored.region,
    snsConfirmedAt: stored.snsConfirmedAt,
  });

const notificationsUrlFor = (
  organizationId: string,
  providerConnectionId: ProviderConnectionId
) =>
  Effect.gen(function* signSessionWebhookUrl() {
    const tokens = yield* SignedTokens;
    const { origin } = yield* PublicUrl;

    const token = yield* tokens.sign(
      "ses-notifications",
      [organizationId, providerConnectionId].join(".")
    );

    return `${origin}/api/webhooks/ses?token=${token}`;
  });

/**
 * Starts a guided 1-click Amazon SES CloudFormation setup session in the
 * current Organization. Uses cross-account `iam-role` when hosted AWS settings
 * are configured, and `access-key` (IAM User) otherwise.
 */
export const createSesSetupSession = (input: {
  readonly configurationSetName?: string;
  readonly domain?: string;
  readonly region: string;
}) =>
  Effect.gen(function* startSesSetupSession() {
    const user = yield* CurrentUser;

    yield* consumeRateLimit(
      `ses-setup-session:user:${user.id}`,
      SES_SETUP_SESSION_RULE
    );

    const { id: organizationId } = yield* CurrentOrganization;
    const config = yield* SesSetupConfig;
    const sessions = yield* ProviderSetupSessions;
    const now = yield* DateTime.now;

    const useRole =
      Option.isSome(config.hostedAwsAccountId) &&
      Option.isSome(config.hostedAwsCredentials);

    const configurationSetName =
      input.configurationSetName ?? DEFAULT_SES_CONFIGURATION_SET;

    const stored = yield* sessions.create({
      authMode: useRole ? "iam-role" : "access-key",
      configurationSetName,
      expiresAt: DateTime.addDuration(
        now,
        Duration.hours(SES_SETUP_SESSION_TTL_HOURS)
      ),
      region: input.region,
    });

    const webhookUrl = yield* notificationsUrlFor(
      organizationId,
      stored.providerConnectionId
    );

    yield* captureTelemetry({
      event: "ses_setup_session_started",
      organizationId,
      properties: { auth_mode: stored.authMode },
    });

    return toPublicSession(stored, webhookUrl, config, input.domain);
  });

/** Returns the live status of a guided Amazon SES setup session (including `snsConfirmedAt`). */
export const getSesSetupSession = (id: ProviderSetupSessionId) =>
  Effect.gen(function* readSesSetupSession() {
    const { id: organizationId } = yield* CurrentOrganization;
    const config = yield* SesSetupConfig;
    const sessions = yield* ProviderSetupSessions;
    const stored = yield* sessions.get(id);

    const webhookUrl = yield* notificationsUrlFor(
      organizationId,
      stored.providerConnectionId
    );

    return toPublicSession(stored, webhookUrl, config);
  });

/** Prunes expired guided setup sessions (run by the daily maintenance job). */
export const pruneExpiredSetupSessions = Effect.gen(
  function* pruneSetupSessions() {
    const sessions = yield* ProviderSetupSessions;
    const now = yield* DateTime.now;

    return yield* sessions.pruneExpired(now);
  }
);
