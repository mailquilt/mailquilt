import { Effect, Result, Schema, SchemaTransformation } from "effect";
import { Host } from "effect/net";

import { BROWSER_EMAIL_INPUT_PATTERN } from "../account/account.ts";
import { ProviderConnectionIdSchema } from "../ids.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";

const MAX_NAME_LENGTH = 100;

const MAX_SMTP_ADDRESS_LENGTH = 254;

const MAX_HOST_LENGTH = 253;

const MAX_PORT = 65_535;

/** The slowest sending rate a Provider Connection can have, in emails a minute: a batch of 100 then takes 10 minutes (kept for P1 per ADR 0022). */
export const MIN_EMAILS_PER_MINUTE = 10;

/** The fastest sending rate a Provider Connection can have, in emails a minute: 1,000 a second. */
export const MAX_EMAILS_PER_MINUTE = 60_000;

/**
 * A Provider Connection's sending rate, in emails a minute, across every
 * Campaign sending through it: each email's send slot starts one interval
 * (a minute divided by the rate) after the last one's. Emails leave just
 * after their slots, and after a stall a few can leave close together
 * (ADR 0018), so it's a pace, not a hard maximum.
 */
export const EmailsPerMinute = Schema.Int.check(
  Schema.isBetween(
    { maximum: MAX_EMAILS_PER_MINUTE, minimum: MIN_EMAILS_PER_MINUTE },
    {
      message: `Enter a whole number of emails from ${MIN_EMAILS_PER_MINUTE} to ${MAX_EMAILS_PER_MINUTE.toLocaleString("en")} a minute.`,
    }
  )
);

/** The longest SMTP username or password accepted. */
export const MAX_CREDENTIAL_LENGTH = 1000;

/** What a Provider Connection is called. Spaces around it are trimmed. */
export const ProviderConnectionName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a name for the connection." }),
  Schema.isMaxLength(MAX_NAME_LENGTH, {
    message: `Use at most ${MAX_NAME_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** An email address an email is sent from or to. Spaces around it are trimmed. */
export const MailAddress = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an email address." }),
  Schema.isMaxLength(MAX_SMTP_ADDRESS_LENGTH, {
    message: `Use at most ${MAX_SMTP_ADDRESS_LENGTH} characters.`,
  }),
  Schema.isPattern(BROWSER_EMAIL_INPUT_PATTERN, {
    message: "Enter an email address like name@example.com.",
  })
);

const SenderNameLength = Schema.isMaxLength(MAX_NAME_LENGTH, {
  message: `Use at most ${MAX_NAME_LENGTH} characters.`,
});

const SenderName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a sender name." }),
  SenderNameLength,
  noNulCharacters
);

/**
 * A sender name as a request, form, or environment variable provides it:
 * spaces around it are trimmed, and an empty or blank string becomes `null`.
 */
export const SenderNameInput = Schema.NullOr(Schema.String).pipe(
  Schema.decodeTo(
    Schema.NullOr(Schema.String.check(SenderNameLength, noNulCharacters)),
    SchemaTransformation.transform({
      decode: (value) => {
        if (value === null) {
          return null;
        }

        const trimmed = value.trim();

        return trimmed === "" ? null : trimmed;
      },
      encode: (value) => value,
    })
  )
);

/** Trims a sender name and turns omitted, `null`, or blank values into `null`. */
export const normalizeSenderName = (name: string | null | undefined) => {
  if (name === null || name === undefined) {
    return null;
  }

  const trimmed = name.trim();

  return trimmed === "" ? null : trimmed;
};

/** Who emails sent through a Provider Connection are from, unless a Campaign says otherwise. */
export const Sender = Schema.Struct({
  email: MailAddress,
  name: Schema.NullOr(SenderName),
});

/**
 * Who an email is from in a request: `name` may be omitted, `null`, or blank,
 * all of which normalize to `null`.
 */
export const SenderInput = Schema.Struct({
  email: MailAddress,
  name: Schema.optionalKey(SenderNameInput),
});

/** Normalizes a request's `SenderInput` into a `Sender` whose `name` is `string | null`. */
export const normalizeSender = (sender: typeof SenderInput.Type) =>
  ({
    email: sender.email,
    name: normalizeSenderName(sender.name),
  }) satisfies typeof Sender.Type;

const isString = Schema.is(Schema.String);

const isValidSmtpHost = (host: string) => {
  const parsed = Host.hostFromString(host);

  if (Result.isFailure(parsed)) {
    return false;
  }

  const value = parsed.success;

  if (!isString(value)) {
    return true;
  }

  return (
    value !== "." &&
    !value.includes("%") &&
    !value.includes(":") &&
    value.length <= MAX_HOST_LENGTH
  );
};

/**
 * An SMTP server's host: a domain name or an IP address. Spaces around it are
 * trimmed. Rejects the root dot `"."`, scoped IPv6 literals, and invalid or
 * overlong internationalized domain names.
 */
export const SmtpHost = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter the server’s host name." }),
  Schema.isMaxLength(MAX_HOST_LENGTH, {
    message: `Use at most ${MAX_HOST_LENGTH} characters.`,
  }),
  noNulCharacters,
  Schema.makeFilter(isValidSmtpHost, {
    message: "Enter a host name like smtp.example.com, or an IP address.",
  })
);

/** A TCP port. */
export const SmtpPort = Schema.Int.check(
  Schema.isBetween(
    { maximum: MAX_PORT, minimum: 1 },
    {
      message: `Enter a port from 1 to ${MAX_PORT}.`,
    }
  )
);

/**
 * How the connection to an SMTP server is encrypted: TLS from the start
 * (usually port 465), upgraded with STARTTLS (usually 587), or not at all.
 * With `starttls`, a server that doesn't offer STARTTLS is refused rather than
 * used unencrypted.
 */
export const SmtpSecuritySchema = Schema.Literals(["tls", "starttls", "none"]);

export type SmtpSecurity = typeof SmtpSecuritySchema.Type;

/** Where an SMTP Provider Connection sends from. Holds no credentials. */
export const SmtpServer = Schema.Struct({
  host: SmtpHost,
  port: SmtpPort,
  security: SmtpSecuritySchema,
});

const Credential = (message: string) =>
  Schema.RedactedFromValue(
    Schema.String.check(
      Schema.isNonEmpty({ message }),
      Schema.isMaxLength(MAX_CREDENTIAL_LENGTH, {
        message: `Use at most ${MAX_CREDENTIAL_LENGTH} characters.`,
      }),
      noNulCharacters
    )
  );

const HEADER_SAFE_CREDENTIAL = /^[\u0020-\u007E]+$/u;

// WARNING: an AWS access key never has spaces, so one pasted with them is trimmed rather than failing every request.
export const AccessKeyPart = (message: string) =>
  Schema.RedactedFromValue(
    Schema.Trim.check(
      Schema.isNonEmpty({ message }),
      Schema.isMaxLength(MAX_CREDENTIAL_LENGTH, {
        message: `Use at most ${MAX_CREDENTIAL_LENGTH} characters.`,
      }),
      Schema.isPattern(HEADER_SAFE_CREDENTIAL, {
        message: "Use only printable ASCII characters without line breaks.",
      })
    )
  );

/** A single write-only credential value (username or password), held as `Redacted` so it never reaches logs. */
export const SmtpCredential = Credential("Enter the credential.");

/**
 * What an SMTP server signs in with. Write-only: the API accepts it and never
 * returns it, and it is held as `Redacted` so it never reaches logs.
 */
export const SmtpCredentials = Schema.Struct({
  username: Credential("Enter the username."),
  password: Credential("Enter the password."),
});

const MAX_REGION_LENGTH = 30;

const AWS_REGION = /^[a-z]{2}(?:-[a-z]+)+-\d{1,2}$/u;

export const SesRegion = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter the AWS Region." }),
  Schema.isMaxLength(MAX_REGION_LENGTH, {
    message: `Use at most ${MAX_REGION_LENGTH} characters.`,
  }),
  Schema.isPattern(AWS_REGION, {
    message: "Enter an AWS Region like eu-west-1.",
  })
);

const MAX_ROLE_ARN_LENGTH = 600;

const AWS_ROLE_ARN =
  /^arn:aws(?:-us-gov)?:iam::(?<accountId>\d{12}):role\/[\w+=,.@/-]{1,512}$/u;

/** Extracts the 12-digit AWS account ID from a valid IAM role ARN, or `null` if malformed. */
export const awsRoleArnAccountId = (roleArn: string) =>
  AWS_ROLE_ARN.exec(roleArn.trim())?.groups?.accountId ?? null;

/** An AWS IAM Role ARN assumed via STS `AssumeRole` on hosted installs. */
export const AwsRoleArn = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter the IAM role ARN." }),
  Schema.isMaxLength(MAX_ROLE_ARN_LENGTH, {
    message: `Use at most ${MAX_ROLE_ARN_LENGTH} characters.`,
  }),
  Schema.isPattern(AWS_ROLE_ARN, {
    message:
      "Enter an IAM role ARN like arn:aws:iam::123456789012:role/mailquilt.",
  })
);

/** How Mailquilt authenticates to an Amazon SES account. */
export const SesAuthModeSchema = Schema.Literals(["access-key", "iam-role"]);

export type SesAuthMode = typeof SesAuthModeSchema.Type;

const MAX_CONFIGURATION_SET_LENGTH = 64;

const SES_CONFIGURATION_SET_NAME = /^[A-Za-z0-9_-]+$/u;

/**
 * An Amazon SES Configuration Set name, used to route bounce and complaint
 * events to SNS without wiring each verified identity by hand.
 */
export const SesConfigurationSetName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a configuration set name." }),
  Schema.isMaxLength(MAX_CONFIGURATION_SET_LENGTH, {
    message: `Use at most ${MAX_CONFIGURATION_SET_LENGTH} characters.`,
  }),
  Schema.isPattern(SES_CONFIGURATION_SET_NAME, {
    message: "Use only letters, numbers, hyphens and underscores.",
  })
);

const MAX_TENANT_NAME_LENGTH = 64;

const SES_TENANT_NAME = /^[a-zA-Z0-9_-]+$/u;

/**
 * An Amazon SES Tenant name (`^[a-zA-Z0-9_-]{1,64}$`), isolating sending
 * reputation, per-tenant suppressions, and EventBridge status notifications
 * for one Organization sharing an AWS SES account.
 */
export const SesTenantName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an SES tenant name." }),
  Schema.isMaxLength(MAX_TENANT_NAME_LENGTH, {
    message: `Use at most ${MAX_TENANT_NAME_LENGTH} characters.`,
  }),
  Schema.isPattern(SES_TENANT_NAME, {
    message: "Use only letters, numbers, hyphens and underscores.",
  })
);

/** AWS SES tenant aggregate sending status (`SendingStatusAggregate`). */
export const SesTenantStatusSchema = Schema.Literals([
  "ENABLED",
  "REINSTATED",
  "DISABLED",
]);

export type SesTenantStatus = typeof SesTenantStatusSchema.Type;

/** Origin of an AWS SES tenant sending status change. */
export const SesTenantStatusOriginSchema = Schema.Literals([
  "CUSTOMER_MANAGED",
  "AWS_SES",
]);

export type SesTenantStatusOrigin = typeof SesTenantStatusOriginSchema.Type;

/** AWS SES account enforcement status from SESv2 `GetAccount`. */
export const SesEnforcementStatusSchema = Schema.Literals([
  "HEALTHY",
  "PROBATION",
  "SHUTDOWN",
]);

export type SesEnforcementStatus = typeof SesEnforcementStatusSchema.Type;

const SesBouncePreflightStatusSchema = Schema.Literals([
  "pending",
  "passed",
  "failed",
]);

const SesBouncePreflight = Schema.Struct({
  confirmedAt: Schema.NullOr(Schema.DateTimeUtc),
  startedAt: Schema.DateTimeUtc,
  status: SesBouncePreflightStatusSchema,
});

/** Which SES account an SES Provider Connection sends through. Holds no credentials. */
export const SesAccount = Schema.Struct({
  authMode: SesAuthModeSchema,
  bouncePreflight: Schema.NullOr(SesBouncePreflight),
  configurationSetName: Schema.NullOr(SesConfigurationSetName),
  enforcementStatus: Schema.NullOr(SesEnforcementStatusSchema),
  healthCheckedAt: Schema.NullOr(Schema.DateTimeUtc),
  productionAccessEnabled: Schema.NullOr(Schema.Boolean),
  region: SesRegion,
  roleArn: Schema.NullOr(AwsRoleArn),
  sendingEnabled: Schema.NullOr(Schema.Boolean),
  snsConfirmedAt: Schema.NullOr(Schema.DateTimeUtc),
  tenantName: Schema.NullOr(SesTenantName),
  tenantStatus: Schema.NullOr(SesTenantStatusSchema),
  tenantStatusCause: Schema.NullOr(Schema.String),
  tenantStatusOrigin: Schema.NullOr(SesTenantStatusOriginSchema),
  tenantStatusUpdatedAt: Schema.NullOr(Schema.DateTimeUtc),
});

/**
 * The IAM access key an SES Provider Connection signs its requests with.
 * Write-only, like `SmtpCredentials`, and held as `Redacted`.
 */
export const SesCredentials = Schema.Struct({
  accessKeyId: AccessKeyPart("Enter the access key ID."),
  secretAccessKey: AccessKeyPart("Enter the secret access key."),
});

const SesRoleCredentials = Schema.Struct({
  authMode: Schema.Literal("iam-role"),
  externalId: AccessKeyPart("ExternalId is required."),
});

/** Any credentials sealed in Postgres for an Amazon SES Provider Connection. */
export const StoredSesCredentials = Schema.Union([
  SesCredentials,
  SesRoleCredentials,
]);

const SUPPRESSION_SYNC_PROVIDERS = [
  "ses",
  "mailgun",
  "postmark",
  "sendgrid",
] as const;

/** A provider kind that supports automated downstream suppression sync. */
export type SuppressionSyncProvider =
  (typeof SUPPRESSION_SYNC_PROVIDERS)[number];

const SUPPRESSION_SYNC_PROVIDER_SET: ReadonlySet<string> = new Set(
  SUPPRESSION_SYNC_PROVIDERS
);

/** Returns true when `provider` supports automated downstream suppression sync. */
export const isSuppressionSyncSupportedProvider = (
  provider: string
): provider is SuppressionSyncProvider =>
  SUPPRESSION_SYNC_PROVIDER_SET.has(provider);

/** Maximum stored length for `suppressionSync.lastError`. */
export const MAX_SUPPRESSION_SYNC_ERROR_LENGTH = 500;

/**
 * Downstream suppression sync settings and retry failure telemetry returned
 * on supported Provider Connections (`ses`, `mailgun`, `postmark`, `sendgrid`).
 */
export const ProviderSuppressionSync = Schema.Struct({
  enabled: Schema.Boolean,
  includeUnsubscribes: Schema.Boolean,
  lastError: Schema.NullOr(Schema.String),
  lastErrorAt: Schema.NullOr(Schema.DateTimeUtc),
  retryingCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

const DEFAULT_PROVIDER_SUPPRESSION_SYNC: typeof ProviderSuppressionSync.Type = {
  enabled: false,
  includeUnsubscribes: false,
  lastError: null,
  lastErrorAt: null,
  retryingCount: 0,
};

/** Input payload for enabling or updating downstream suppression sync on supported providers. */
export const ProviderSuppressionSyncInput = Schema.Struct({
  enabled: Schema.Boolean,
  includeUnsubscribes: Schema.optionalKey(Schema.Boolean),
});

/** Schema guard that allows omitting `suppressionSync` or passing `enabled: false` on unsupported providers while rejecting `enabled: true` with a clear validation message. */
export const UnsupportedProviderSuppressionSyncInput = Schema.Struct({
  enabled: Schema.Boolean.check(
    Schema.makeFilter((value) => !value, {
      message:
        "Downstream suppression sync is not supported for SMTP or Lettermint connections.",
    })
  ),
  includeUnsubscribes: Schema.optionalKey(Schema.Boolean),
});

/**
 * Shared field definition for `suppressionSync` on supported Provider Connection
 * response schemas (`Schema.withConstructorDefault` only, never decoding default).
 */
export const providerSuppressionSyncResponseField =
  ProviderSuppressionSync.pipe(
    Schema.withConstructorDefault(
      Effect.succeed(DEFAULT_PROVIDER_SUPPRESSION_SYNC)
    )
  );

/**
 * What every Provider Connection has, whichever Provider it sends through.
 * `defaultForCampaigns` marks the one a new Campaign starts with, and
 * `defaultForTransactional` marks the one Transactional Messages use when no
 * override is given, each at most one per Organization.
 */
export const providerConnectionFields = {
  id: ProviderConnectionIdSchema,
  name: ProviderConnectionName,
  from: Sender,
  emailsPerMinute: Schema.NullOr(EmailsPerMinute),
  defaultForCampaigns: Schema.Boolean,
  defaultForTransactional: Schema.Boolean,
  createdAt: Schema.DateTimeUtc,
};
