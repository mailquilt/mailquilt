import {
  AwsRoleArn,
  DomainName,
  EmailsPerMinute,
  LettermintConnection,
  LettermintCredentials,
  LettermintNotificationsUrl,
  LettermintTargetInput,
  LettermintWebhookSecretInput,
  MailAddress,
  MailgunConnection,
  MailgunCredentials,
  MailgunNotificationsUrl,
  MailgunRegionSchema,
  MailgunTarget,
  MailgunWebhookSetupResult,
  MailgunWebhookSigningKeyInput,
  PostmarkConnection,
  PostmarkCreatedStream,
  PostmarkCredentials,
  PostmarkMessageStreamId,
  PostmarkNotificationsUrl,
  PostmarkStreamName,
  PostmarkTarget,
  PostmarkWebhookSecretInput,
  PostmarkWebhookSetupResult,
  ProviderConnectionSchema,
  ProviderConnectionIdSchema,
  ProviderConnectionName,
  ProviderInspectionResult,
  ProviderSetupSessionIdSchema,
  ProviderSuppressionSyncInput,
  SenderInput,
  SendGridConnection,
  SendGridCredentials,
  SendGridNotificationsUrl,
  SendGridWebhookPublicKeyInput,
  SendGridWebhookSetupResult,
  SesBouncePreflightResult,
  SesConfigurationSetName,
  SesCreatedIdentity,
  SesCredentials,
  SesNotificationsUrl,
  SesRegion,
  SesSetupSession,
  SesTenantName,
  SmtpBounceMailboxInspection,
  SmtpBounceMailboxInput,
  SmtpBounceMailboxVerifyInput,
  SmtpBouncePollResult,
  SmtpConnection,
  SmtpCredentials,
  SmtpNotificationsUrl,
  SmtpServer,
  SmtpWebhookSigningSecretInput,
  TestEmailSent,
  UnsupportedProviderSuppressionSyncInput,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  CredentialsRequiredError,
  InsufficientRoleError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  OrganizationSuspendedError,
  ProviderConnectionNotFoundError,
  RateLimitedError,
  RecentSignInRequiredError,
  SendFailedError,
  SesSetupSessionExpiredError,
  SesSetupSessionNotFoundError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const connectionBasics = {
  name: ProviderConnectionName,
  from: SenderInput,
  emailsPerMinute: Schema.optionalKey(Schema.NullOr(EmailsPerMinute)),
};

const NewSmtpConnection = Schema.Struct({
  provider: Schema.optionalKey(Schema.Literal("smtp")),
  ...connectionBasics,
  smtp: SmtpServer,
  credentials: Schema.optionalKey(SmtpCredentials),
  suppressionSync: Schema.optionalKey(UnsupportedProviderSuppressionSyncInput),
});

const SesAccessKeyAccountInput = Schema.Struct({
  authMode: Schema.Literal("access-key"),
  configurationSetName: Schema.optionalKey(
    Schema.NullOr(SesConfigurationSetName)
  ),
  region: SesRegion,
  roleArn: Schema.optionalKey(Schema.Null),
  tenantName: Schema.optionalKey(Schema.NullOr(SesTenantName)),
});

const SesRoleAccountInput = Schema.Struct({
  authMode: Schema.Literal("iam-role"),
  configurationSetName: Schema.optionalKey(
    Schema.NullOr(SesConfigurationSetName)
  ),
  region: SesRegion,
  roleArn: AwsRoleArn,
  tenantName: Schema.optionalKey(Schema.NullOr(SesTenantName)),
});

const NewSesAccessKeyConnection = Schema.Struct({
  provider: Schema.Literal("ses"),
  ...connectionBasics,
  ses: SesAccessKeyAccountInput,
  credentials: SesCredentials,
  setupSessionId: Schema.optionalKey(ProviderSetupSessionIdSchema),
  suppressionSync: Schema.optionalKey(ProviderSuppressionSyncInput),
});

const NewSesRoleConnection = Schema.Struct({
  provider: Schema.Literal("ses"),
  ...connectionBasics,
  ses: SesRoleAccountInput,
  credentials: Schema.optionalKey(Schema.Never),
  setupSessionId: ProviderSetupSessionIdSchema,
  suppressionSync: Schema.optionalKey(ProviderSuppressionSyncInput),
});

const NewSesConnection = Schema.Union([
  NewSesAccessKeyConnection,
  NewSesRoleConnection,
]);

const SmtpConnectionChanges = Schema.Struct({
  provider: Schema.optionalKey(Schema.Literal("smtp")),
  ...connectionBasics,
  smtp: SmtpServer,
  credentials: Schema.optionalKey(Schema.NullOr(SmtpCredentials)),
  suppressionSync: Schema.optionalKey(UnsupportedProviderSuppressionSyncInput),
});

const SesAccessKeyConnectionChanges = Schema.Struct({
  provider: Schema.Literal("ses"),
  ...connectionBasics,
  ses: SesAccessKeyAccountInput,
  credentials: Schema.optionalKey(SesCredentials),
  suppressionSync: Schema.optionalKey(ProviderSuppressionSyncInput),
});

const SesRoleConnectionChanges = Schema.Struct({
  provider: Schema.Literal("ses"),
  ...connectionBasics,
  ses: SesRoleAccountInput,
  credentials: Schema.optionalKey(Schema.Never),
  suppressionSync: Schema.optionalKey(ProviderSuppressionSyncInput),
});

const SesConnectionChanges = Schema.Union([
  SesAccessKeyConnectionChanges,
  SesRoleConnectionChanges,
]);

const InspectSesAccessKeyConnection = Schema.Struct({
  credentials: SesCredentials,
  provider: Schema.Literal("ses"),
  ses: SesAccessKeyAccountInput,
  setupSessionId: Schema.optionalKey(Schema.Never),
});

const InspectSesRoleConnection = Schema.Struct({
  credentials: Schema.optionalKey(Schema.Never),
  provider: Schema.Literal("ses"),
  ses: SesRoleAccountInput,
  setupSessionId: ProviderSetupSessionIdSchema,
});

const InspectSesConnection = Schema.Union([
  InspectSesAccessKeyConnection,
  InspectSesRoleConnection,
]);

const NewMailgunConnection = Schema.Struct({
  autoConfigureWebhook: Schema.optionalKey(Schema.Boolean),
  credentials: MailgunCredentials,
  ...connectionBasics,
  mailgun: MailgunTarget,
  provider: Schema.Literal("mailgun"),
  suppressionSync: Schema.optionalKey(ProviderSuppressionSyncInput),
});

const MailgunConnectionChanges = Schema.Struct({
  credentials: Schema.optionalKey(MailgunCredentials),
  ...connectionBasics,
  mailgun: MailgunTarget,
  provider: Schema.Literal("mailgun"),
  suppressionSync: Schema.optionalKey(ProviderSuppressionSyncInput),
});

const InspectMailgunConnection = Schema.Struct({
  credentials: MailgunCredentials,
  mailgun: Schema.Struct({
    domain: Schema.optionalKey(DomainName),
    region: MailgunRegionSchema,
  }),
  provider: Schema.Literal("mailgun"),
});

const NewPostmarkConnection = Schema.Struct({
  autoConfigureWebhook: Schema.optionalKey(Schema.Boolean),
  credentials: PostmarkCredentials,
  ...connectionBasics,
  postmark: PostmarkTarget,
  provider: Schema.Literal("postmark"),
  suppressionSync: Schema.optionalKey(ProviderSuppressionSyncInput),
});

const PostmarkConnectionChanges = Schema.Struct({
  credentials: Schema.optionalKey(PostmarkCredentials),
  ...connectionBasics,
  postmark: PostmarkTarget,
  provider: Schema.Literal("postmark"),
  suppressionSync: Schema.optionalKey(ProviderSuppressionSyncInput),
});

const InspectPostmarkConnection = Schema.Struct({
  credentials: PostmarkCredentials,
  provider: Schema.Literal("postmark"),
});

const NewSendGridConnection = Schema.Struct({
  autoConfigureWebhook: Schema.optionalKey(Schema.Boolean),
  credentials: SendGridCredentials,
  ...connectionBasics,
  provider: Schema.Literal("sendgrid"),
  suppressionSync: Schema.optionalKey(ProviderSuppressionSyncInput),
});

const SendGridConnectionChanges = Schema.Struct({
  credentials: Schema.optionalKey(SendGridCredentials),
  ...connectionBasics,
  provider: Schema.Literal("sendgrid"),
  suppressionSync: Schema.optionalKey(ProviderSuppressionSyncInput),
});

const InspectSendGridConnection = Schema.Struct({
  credentials: SendGridCredentials,
  provider: Schema.Literal("sendgrid"),
});

const NewLettermintConnection = Schema.Struct({
  credentials: LettermintCredentials,
  ...connectionBasics,
  lettermint: LettermintTargetInput,
  provider: Schema.Literal("lettermint"),
  suppressionSync: Schema.optionalKey(UnsupportedProviderSuppressionSyncInput),
  webhookSecret: Schema.optionalKey(
    LettermintWebhookSecretInput.fields.webhookSecret
  ),
});

const LettermintConnectionChanges = Schema.Struct({
  credentials: Schema.optionalKey(LettermintCredentials),
  ...connectionBasics,
  lettermint: LettermintTargetInput,
  provider: Schema.Literal("lettermint"),
  suppressionSync: Schema.optionalKey(UnsupportedProviderSuppressionSyncInput),
});

const InspectLettermintConnection = Schema.Struct({
  credentials: LettermintCredentials,
  provider: Schema.Literal("lettermint"),
});

const InspectSmtpConnection = Schema.Struct({
  credentials: Schema.optionalKey(SmtpCredentials),
  provider: Schema.Literal("smtp"),
  smtp: SmtpServer,
});

export const CreateProviderConnectionPayload = Schema.Union([
  NewSmtpConnection,
  NewSesConnection,
  NewMailgunConnection,
  NewPostmarkConnection,
  NewSendGridConnection,
  NewLettermintConnection,
]);

export const UpdateProviderConnectionPayload = Schema.Union([
  SmtpConnectionChanges,
  SesConnectionChanges,
  MailgunConnectionChanges,
  PostmarkConnectionChanges,
  SendGridConnectionChanges,
  LettermintConnectionChanges,
]);

export const InspectProviderConnectionPayload = Schema.Union([
  InspectSesConnection,
  InspectMailgunConnection,
  InspectPostmarkConnection,
  InspectSendGridConnection,
  InspectLettermintConnection,
  InspectSmtpConnection,
]);

const MailFromSubdomain = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a subdomain." }),
  Schema.isMaxLength(63, { message: "Use at most 63 characters." }),
  Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu, {
    message: "Enter a single subdomain label like mail.",
  })
);

const connectionParams = {
  ...organizationParams,
  providerConnectionId: ProviderConnectionIdSchema,
};

const setupSessionParams = {
  ...organizationParams,
  setupSessionId: ProviderSetupSessionIdSchema,
};

/**
 * An Organization's Provider Connections: SMTP servers (`provider` `smtp`,
 * or left out) and SES accounts (`ses`).
 * Credentials are write-only: `create` accepts them and no endpoint returns
 * them; an SES account always needs its access key. `update` keeps the saved credentials when it leaves
 * them out, and for SMTP removes them when they are `null`; a change of
 * Provider, of an SMTP server's host, port or encryption, or of an SES
 * account's Region needs them entered again
 * (`CredentialsRequired`), so saved credentials only ever go where they were
 * entered for. `emailsPerMinute` is the rate a
 * connection sends at, across every Campaign sending through it: each
 * email's send slot starts one interval after the last one's, and emails
 * leave just after their slots, so a few can leave closer together, most
 * after a stall (ADR 0018); `create`
 * without it, or with `null`, sets none, and `update` without it keeps the
 * one saved. An SES account without one keeps to the account's own sending
 * limit, read before each batch of a Campaign. `makeCampaignDefault` makes
 * a connection the one new Campaigns start with, in place of any other
 * (`defaultForCampaigns`); one created while there's none becomes it. A
 * Campaign keeps the connection it was given. `sesNotificationsUrl` is the
 * URL an SES connection's SNS topic posts bounces and complaints to, whose
 * signed token is its only credential (ADR 0019); any other connection has
 * none, and is answered `ProviderConnectionNotFound`. `sendTestEmail` sends a short email through a
 * connection, at most 10 every 10 minutes per person; when the Provider
 * refuses it, `SendFailed` (502) says why in the Provider's words.
 */
export class ProviderConnectionsApi extends HttpApiGroup.make(
  "providerConnections"
)
  .add(
    HttpApiEndpoint.get(
      "list",
      "/organizations/:organizationId/provider-connections",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: Schema.Array(ProviderConnectionSchema),
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "create",
      "/organizations/:organizationId/provider-connections",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RecentSignInRequiredError,
          CredentialsRequiredError,
          SesSetupSessionNotFoundError,
          SesSetupSessionExpiredError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: CreateProviderConnectionPayload,
        success: ProviderConnectionSchema.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "update",
      "/organizations/:organizationId/provider-connections/:providerConnectionId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          CredentialsRequiredError,
          RateLimitedError,
        ],
        params: connectionParams,
        payload: UpdateProviderConnectionPayload,
        success: ProviderConnectionSchema,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "delete",
      "/organizations/:organizationId/provider-connections/:providerConnectionId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "makeCampaignDefault",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/campaign-default",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: ProviderConnectionSchema,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "makeTransactionalDefault",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/transactional-default",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: ProviderConnectionSchema,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "runSesBouncePreflight",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/ses-bounce-preflight",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          ProviderConnectionNotFoundError,
          SendFailedError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: SesBouncePreflightResult,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "sesNotificationsUrl",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/ses-notifications-url",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          ProviderConnectionNotFoundError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: SesNotificationsUrl,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "mailgunNotificationsUrl",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-notifications-url",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          ProviderConnectionNotFoundError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: MailgunNotificationsUrl,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "configureMailgunWebhooks",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-webhooks/setup",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          SendFailedError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: MailgunWebhookSetupResult,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "saveMailgunSigningKey",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-webhooks/signing-key",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          SendFailedError,
          RateLimitedError,
        ],
        params: connectionParams,
        payload: MailgunWebhookSigningKeyInput,
        success: MailgunConnection,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "createPostmarkBroadcastStream",
      "/organizations/:organizationId/provider-connections/postmark/broadcast-stream",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          SendFailedError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({
          credentials: PostmarkCredentials,
          id: Schema.optionalKey(PostmarkMessageStreamId),
          name: Schema.optionalKey(PostmarkStreamName),
        }),
        success: PostmarkCreatedStream.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "postmarkNotificationsUrl",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-notifications-url",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          ProviderConnectionNotFoundError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: PostmarkNotificationsUrl,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "configurePostmarkWebhooks",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-webhooks/setup",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          SendFailedError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: PostmarkWebhookSetupResult,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "savePostmarkWebhookSecret",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-webhooks/secret",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          SendFailedError,
          RateLimitedError,
        ],
        params: connectionParams,
        payload: PostmarkWebhookSecretInput,
        success: PostmarkConnection,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "sendGridNotificationsUrl",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-notifications-url",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          ProviderConnectionNotFoundError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: SendGridNotificationsUrl,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "configureSendGridWebhooks",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-webhooks/setup",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          SendFailedError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: SendGridWebhookSetupResult,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "saveSendGridPublicKey",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-webhooks/public-key",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          SendFailedError,
          RateLimitedError,
        ],
        params: connectionParams,
        payload: SendGridWebhookPublicKeyInput,
        success: SendGridConnection,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "lettermintNotificationsUrl",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/lettermint-notifications-url",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          ProviderConnectionNotFoundError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: LettermintNotificationsUrl,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "saveLettermintWebhookSecret",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/lettermint-webhooks/secret",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          SendFailedError,
          RateLimitedError,
        ],
        params: connectionParams,
        payload: LettermintWebhookSecretInput,
        success: LettermintConnection,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "removeLettermintWebhookSecret",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/lettermint-webhooks/secret",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          SendFailedError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: LettermintConnection,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "createSesSetupSession",
      "/organizations/:organizationId/ses-setup-sessions",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({
          configurationSetName: Schema.optionalKey(SesConfigurationSetName),
          domain: Schema.optionalKey(DomainName),
          region: SesRegion,
        }),
        success: SesSetupSession.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "getSesSetupSession",
      "/organizations/:organizationId/ses-setup-sessions/:setupSessionId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          SesSetupSessionNotFoundError,
          RateLimitedError,
        ],
        params: setupSessionParams,
        success: SesSetupSession,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "inspect",
      "/organizations/:organizationId/provider-connections/inspect",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          SesSetupSessionNotFoundError,
          SesSetupSessionExpiredError,
          SendFailedError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: InspectProviderConnectionPayload,
        success: ProviderInspectionResult,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "createSesDomainIdentity",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/ses-identities",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          ProviderConnectionNotFoundError,
          SendFailedError,
          RateLimitedError,
        ],
        params: connectionParams,
        payload: Schema.Struct({
          domain: DomainName,
          mailFromSubdomain: Schema.optionalKey(MailFromSubdomain),
        }),
        success: SesCreatedIdentity.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "sendTestEmail",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/test-emails",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          ProviderConnectionNotFoundError,
          SendFailedError,
          RateLimitedError,
        ],
        params: connectionParams,
        payload: Schema.Struct({ to: MailAddress }),
        success: TestEmailSent,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "saveSmtpBounceMailbox",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          CredentialsRequiredError,
          SendFailedError,
          RateLimitedError,
        ],
        params: connectionParams,
        payload: SmtpBounceMailboxInput,
        success: SmtpConnection,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "removeSmtpBounceMailbox",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: SmtpConnection,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "verifySmtpBounceMailbox",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox/verify",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          ProviderConnectionNotFoundError,
          SendFailedError,
          RateLimitedError,
        ],
        params: connectionParams,
        payload: SmtpBounceMailboxVerifyInput,
        success: SmtpBounceMailboxInspection,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "pollSmtpBounceMailbox",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox/poll",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          ProviderConnectionNotFoundError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: SmtpBouncePollResult,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "smtpNotificationsUrl",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-notifications-url",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          ProviderConnectionNotFoundError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: SmtpNotificationsUrl,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "saveSmtpWebhookSecret",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-webhooks/signing-secret",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          RateLimitedError,
        ],
        params: connectionParams,
        payload: SmtpWebhookSigningSecretInput,
        success: SmtpConnection,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "removeSmtpWebhookSecret",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-webhooks/signing-secret",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          RateLimitedError,
        ],
        params: connectionParams,
        success: SmtpConnection,
      }
    )
  ) {}
