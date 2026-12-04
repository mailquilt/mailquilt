import {
  CloudflareAccount,
  CloudflareCredentials,
  EmailsPerMinute,
  MailAddress,
  ProviderConnectionSchema,
  ProviderConnectionIdSchema,
  ProviderConnectionName,
  SenderInput,
  SesAccount,
  SesCredentials,
  SesNotificationsUrl,
  SmtpCredentials,
  SmtpServer,
  TestEmailSent,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  CredentialsRequiredError,
  InsufficientRoleError,
  OrganizationNotFoundError,
  OrganizationSuspendedError,
  ProviderConnectionNotFoundError,
  RateLimitedError,
  RecentSignInRequiredError,
  SendFailedError,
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
  usesBounceAddress: Schema.optionalKey(Schema.Boolean),
});

const NewSesConnection = Schema.Struct({
  provider: Schema.Literal("ses"),
  ...connectionBasics,
  ses: SesAccount,
  credentials: SesCredentials,
});

const NewCloudflareConnection = Schema.Struct({
  provider: Schema.Literal("cloudflare"),
  ...connectionBasics,
  cloudflare: CloudflareAccount,
  credentials: CloudflareCredentials,
});

const SmtpConnectionChanges = Schema.Struct({
  provider: Schema.optionalKey(Schema.Literal("smtp")),
  ...connectionBasics,
  smtp: SmtpServer,
  credentials: Schema.optionalKey(Schema.NullOr(SmtpCredentials)),
  usesBounceAddress: Schema.optionalKey(Schema.Boolean),
});

const SesConnectionChanges = Schema.Struct({
  provider: Schema.Literal("ses"),
  ...connectionBasics,
  ses: SesAccount,
  credentials: Schema.optionalKey(SesCredentials),
});

const CloudflareConnectionChanges = Schema.Struct({
  provider: Schema.Literal("cloudflare"),
  ...connectionBasics,
  cloudflare: CloudflareAccount,
  credentials: Schema.optionalKey(CloudflareCredentials),
});

const connectionParams = {
  ...organizationParams,
  providerConnectionId: ProviderConnectionIdSchema,
};

/**
 * An Organization's Provider Connections: SMTP servers (`provider` `smtp`,
 * or left out), SES accounts (`ses`) and Cloudflare Email accounts
 * (`cloudflare`, in beta: Cloudflare describes it for transactional email).
 * Credentials are write-only: `create` accepts them and no endpoint returns
 * them; an SES account always needs its access key, and a Cloudflare Email
 * account its API token. `update` keeps the saved credentials when it leaves
 * them out, and for SMTP removes them when they are `null`; a change of
 * Provider, of an SMTP server's host, port or encryption, of an SES
 * account's Region or of a Cloudflare account's ID needs them entered again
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
 * Campaign keeps the connection it was given. `usesBounceAddress` makes an
 * SMTP connection send each Campaign email from a signed bounce address, so
 * its bounces come back to an install that receives them (ADR 0021); it's
 * off unless `create` turns it on, and `update` without it keeps it. An
 * install without a bounce domain sends without one either way.
 * `sesNotificationsUrl` is the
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
          InsufficientRoleError,
          RecentSignInRequiredError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Union([
          NewSmtpConnection,
          NewSesConnection,
          NewCloudflareConnection,
        ]),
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
          InsufficientRoleError,
          RecentSignInRequiredError,
          ProviderConnectionNotFoundError,
          CredentialsRequiredError,
          RateLimitedError,
        ],
        params: connectionParams,
        payload: Schema.Union([
          SmtpConnectionChanges,
          SesConnectionChanges,
          CloudflareConnectionChanges,
        ]),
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
          InsufficientRoleError,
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
    HttpApiEndpoint.get(
      "sesNotificationsUrl",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/ses-notifications-url",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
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
    HttpApiEndpoint.post(
      "sendTestEmail",
      "/organizations/:organizationId/provider-connections/:providerConnectionId/test-emails",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationSuspendedError,
          InsufficientRoleError,
          ProviderConnectionNotFoundError,
          SendFailedError,
          RateLimitedError,
        ],
        params: connectionParams,
        payload: Schema.Struct({ to: MailAddress }),
        success: TestEmailSent,
      }
    )
  ) {}
