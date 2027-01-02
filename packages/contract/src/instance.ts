import {
  BillingAccountIdSchema,
  ContactSearch,
  EmailAddress,
  InstanceBillingAccount,
  InstanceBillingAccountPage,
  InstanceBillingAccountStatusFilterSchema,
  InstanceOrganization,
  InstanceSettings,
  InstanceStatus,
  LettermintCredentials,
  LettermintTargetInput,
  MailAddress,
  MailgunCredentials,
  MailgunTarget,
  NewPassword,
  PersonName,
  PostmarkCredentials,
  PostmarkTarget,
  SenderInput,
  SendGridCredentials,
  SesCredentials,
  SetBillingAccountBetaInput,
  SetBillingAccountHighVolumeVerificationInput,
  SignUpPolicySchema,
  SmtpCredentials,
  SmtpServer,
  SuspensionReason,
  SystemMailerSesAccount,
  TestEmailSent,
  UpdateCheck,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountNotFoundError,
  CredentialsRequiredError,
  InstanceAdminRequiredError,
  OrganizationNotFoundError,
  PasswordCompromisedError,
  RateLimitedError,
  SendFailedError,
  SetupClosedError,
  SignInRequiredError,
  SystemMailerFromEnvironmentError,
  TelemetryDisabledByEnvironmentError,
} from "./errors.ts";
import {
  billingAccountParams,
  organizationParams,
  singleCursorFilter,
} from "./params.ts";

const InstanceBillingAccountsQuery = Schema.Struct({
  after: Schema.optionalKey(BillingAccountIdSchema),
  before: Schema.optionalKey(BillingAccountIdSchema),
  q: Schema.optionalKey(ContactSearch),
  status: Schema.optionalKey(InstanceBillingAccountStatusFilterSchema),
}).check(singleCursorFilter);

const SmtpSystemMailerChanges = Schema.Struct({
  provider: Schema.optionalKey(Schema.Literal("smtp")),
  from: SenderInput,
  smtp: SmtpServer,
  credentials: Schema.optionalKey(Schema.NullOr(SmtpCredentials)),
});

const SesSystemMailerChanges = Schema.Struct({
  provider: Schema.Literal("ses"),
  from: SenderInput,
  ses: SystemMailerSesAccount,
  credentials: Schema.optionalKey(SesCredentials),
});

const MailgunSystemMailerChanges = Schema.Struct({
  provider: Schema.Literal("mailgun"),
  from: SenderInput,
  mailgun: MailgunTarget,
  credentials: Schema.optionalKey(MailgunCredentials),
});

const PostmarkSystemMailerChanges = Schema.Struct({
  provider: Schema.Literal("postmark"),
  from: SenderInput,
  postmark: PostmarkTarget,
  credentials: Schema.optionalKey(PostmarkCredentials),
});

const SendGridSystemMailerChanges = Schema.Struct({
  provider: Schema.Literal("sendgrid"),
  from: SenderInput,
  credentials: Schema.optionalKey(SendGridCredentials),
});

const LettermintSystemMailerChanges = Schema.Struct({
  provider: Schema.Literal("lettermint"),
  from: SenderInput,
  lettermint: LettermintTargetInput,
  credentials: Schema.optionalKey(LettermintCredentials),
});

/**
 * The install itself. `status` is public, so the dashboard knows whether to
 * show first-run setup and whether sign-up is open. `setUp` makes the
 * instance admin, once: after it succeeds it answers `SetupClosed` (409)
 * forever. The settings endpoints answer only the instance admin. The
 * System Mailer supports SMTP (`provider` `smtp` or omitted), Amazon SES
 * (`ses`, access-key only), Mailgun (`mailgun`), Postmark (`postmark`),
 * SendGrid (`sendgrid`), and Lettermint (`lettermint`). Its credentials are
 * write-only, kept when left out
 * and removed when `null` for SMTP, and only ever sent to the provider and
 * target they were entered for (`CredentialsRequired`). Environment variables
 * win over the saved System Mailer, which then can't be changed
 * (`SystemMailerFromEnvironment`, 409).
 */
export class InstanceApi extends HttpApiGroup.make("instance")
  .add(
    HttpApiEndpoint.get("status", "/instance", {
      success: InstanceStatus,
    })
  )
  .add(
    HttpApiEndpoint.post("setUp", "/instance/setup", {
      error: [SetupClosedError, PasswordCompromisedError],
      payload: Schema.Struct({
        name: PersonName,
        email: EmailAddress,
        password: Schema.RedactedFromValue(NewPassword),
        telemetryEnabled: Schema.optionalKey(Schema.Boolean),
      }),
      success: HttpApiSchema.NoContent,
    })
  )
  .add(
    HttpApiEndpoint.get("settings", "/instance/settings", {
      error: [
        SignInRequiredError,
        InstanceAdminRequiredError,
        RateLimitedError,
      ],
      success: InstanceSettings,
    })
  )
  .add(
    HttpApiEndpoint.put("updateSignUp", "/instance/settings/sign-up", {
      error: [
        SignInRequiredError,
        InstanceAdminRequiredError,
        RateLimitedError,
      ],
      payload: Schema.Struct({ signUp: SignUpPolicySchema }),
      success: InstanceSettings,
    })
  )
  .add(
    HttpApiEndpoint.put(
      "updateSystemMailer",
      "/instance/settings/system-mailer",
      {
        error: [
          SignInRequiredError,
          InstanceAdminRequiredError,
          CredentialsRequiredError,
          SystemMailerFromEnvironmentError,
          RateLimitedError,
        ],
        payload: Schema.Union([
          SmtpSystemMailerChanges,
          SesSystemMailerChanges,
          MailgunSystemMailerChanges,
          PostmarkSystemMailerChanges,
          SendGridSystemMailerChanges,
          LettermintSystemMailerChanges,
        ]),
        success: InstanceSettings,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "sendSystemMailerTestEmail",
      "/instance/settings/system-mailer/test",
      {
        error: [
          SignInRequiredError,
          InstanceAdminRequiredError,
          SendFailedError,
          RateLimitedError,
        ],
        payload: Schema.Struct({ to: MailAddress }),
        success: TestEmailSent,
      }
    )
  )
  .add(
    HttpApiEndpoint.put("updateTelemetry", "/instance/settings/telemetry", {
      error: [
        SignInRequiredError,
        InstanceAdminRequiredError,
        TelemetryDisabledByEnvironmentError,
        RateLimitedError,
      ],
      payload: Schema.Struct({ enabled: Schema.Boolean }),
      success: InstanceSettings,
    })
  )
  .add(
    HttpApiEndpoint.get("update", "/instance/update", {
      error: [
        SignInRequiredError,
        InstanceAdminRequiredError,
        RateLimitedError,
      ],
      success: UpdateCheck,
    })
  )
  .add(
    HttpApiEndpoint.get("listOrganizations", "/instance/organizations", {
      error: [
        SignInRequiredError,
        InstanceAdminRequiredError,
        RateLimitedError,
      ],
      success: Schema.Array(InstanceOrganization),
    })
  )
  .add(
    HttpApiEndpoint.post(
      "suspendOrganization",
      "/instance/organizations/:organizationId/suspend",
      {
        error: [
          SignInRequiredError,
          InstanceAdminRequiredError,
          OrganizationNotFoundError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({ reason: SuspensionReason }),
        success: InstanceOrganization,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "unsuspendOrganization",
      "/instance/organizations/:organizationId/unsuspend",
      {
        error: [
          SignInRequiredError,
          InstanceAdminRequiredError,
          OrganizationNotFoundError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: InstanceOrganization,
      }
    )
  )
  .add(
    HttpApiEndpoint.get("listBillingAccounts", "/instance/billing-accounts", {
      error: [
        SignInRequiredError,
        InstanceAdminRequiredError,
        RateLimitedError,
      ],
      query: InstanceBillingAccountsQuery,
      success: InstanceBillingAccountPage,
    })
  )
  .add(
    HttpApiEndpoint.put(
      "setBillingAccountBeta",
      "/instance/billing-accounts/:billingAccountId/beta",
      {
        error: [
          SignInRequiredError,
          InstanceAdminRequiredError,
          BillingAccountNotFoundError,
          RateLimitedError,
        ],
        params: billingAccountParams,
        payload: SetBillingAccountBetaInput,
        success: InstanceBillingAccount,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "setBillingAccountHighVolumeVerification",
      "/instance/billing-accounts/:billingAccountId/high-volume-verification",
      {
        error: [
          SignInRequiredError,
          InstanceAdminRequiredError,
          BillingAccountNotFoundError,
          RateLimitedError,
        ],
        params: billingAccountParams,
        payload: SetBillingAccountHighVolumeVerificationInput,
        success: InstanceBillingAccount,
      }
    )
  ) {}
