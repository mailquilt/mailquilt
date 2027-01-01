import {
  AwsRoleArn,
  DomainName,
  LettermintRouteId,
  MailAddress,
  MailgunRegionSchema,
  MAX_CREDENTIAL_LENGTH,
  MAX_EMAILS_PER_MINUTE,
  MIN_EMAILS_PER_MINUTE,
  PostmarkMessageStreamId,
  PostmarkStreamTypeSchema,
  ProviderConnectionName,
  ProviderSuppressionSync,
  SenderNameInput,
  SesConfigurationSetName,
  SesTenantName,
  SmtpHost,
  SmtpSecuritySchema,
} from "@repo/domain";
import type {
  LettermintAccount,
  LettermintTarget,
  MailgunAccount,
  MailgunRegion,
  MailgunTarget,
  OrganizationId,
  PostmarkAccount,
  PostmarkStreamType,
  PostmarkTarget,
  Sender,
  SendGridAccount,
  SesAccount,
  SesAuthMode,
  SesSetupSession,
  SmtpSecurity,
  SmtpServer,
  SystemMailerSesAccount,
} from "@repo/domain";
import type {
  FormAsyncValidateOrFn,
  FormValidateOrFn,
  ReactFormExtendedApi,
} from "@tanstack/react-form";
import { Schema } from "effect";

import { matchApiError, recentSignInMessage } from "../../api-errors.ts";
import type { ConnectionToSave } from "../providers-api.ts";

export const SignInSchema = Schema.Literals(["keep", "new", "none"]);

export const ProviderSchema = Schema.Literals([
  "smtp",
  "ses",
  "mailgun",
  "postmark",
  "sendgrid",
  "lettermint",
]);

export const AccessKeySchema = Schema.Literals(["keep", "new"]);

export const ConnectionFormValues = Schema.Struct({
  accessKey: AccessKeySchema,
  accessKeyId: Schema.String,
  autoConfigureWebhook: Schema.Boolean,
  configurationSetName: Schema.String,
  emailsPerMinute: Schema.String,
  fromEmail: MailAddress,
  fromName: SenderNameInput,
  host: Schema.String,
  lettermintApiToken: Schema.String,
  lettermintBroadcastRoute: Schema.String,
  lettermintSandboxRoute: Schema.String,
  lettermintTokenChoice: AccessKeySchema,
  lettermintTransactionalRoute: Schema.String,
  lettermintWebhookSecret: Schema.String,
  mailgunApiKey: Schema.String,
  mailgunApiKeyChoice: AccessKeySchema,
  mailgunDomain: Schema.String,
  mailgunRegion: MailgunRegionSchema,
  name: Schema.Trim,
  password: Schema.String,
  port: Schema.String,
  postmarkMessageStream: Schema.String,
  postmarkServerToken: Schema.String,
  postmarkStreamType: PostmarkStreamTypeSchema,
  postmarkTokenChoice: AccessKeySchema,
  provider: ProviderSchema,
  region: Schema.String,
  roleArn: Schema.String,
  secretAccessKey: Schema.String,
  security: SmtpSecuritySchema,
  sendGridApiKey: Schema.String,
  sendGridApiKeyChoice: AccessKeySchema,
  signIn: SignInSchema,
  suppressionSyncEnabled: Schema.Boolean,
  suppressionSyncIncludeUnsubscribes: Schema.Boolean,
  tenantName: Schema.String,
  username: Schema.String,
});

type ConnectionFormEncoded = typeof ConnectionFormValues.Encoded;

export type ConnectionFormApi = ReactFormExtendedApi<
  ConnectionFormEncoded,
  FormValidateOrFn<ConnectionFormEncoded> | undefined,
  FormValidateOrFn<ConnectionFormEncoded> | undefined,
  FormAsyncValidateOrFn<ConnectionFormEncoded> | undefined,
  FormValidateOrFn<ConnectionFormEncoded> | undefined,
  FormAsyncValidateOrFn<ConnectionFormEncoded> | undefined,
  FormValidateOrFn<ConnectionFormEncoded> | undefined,
  FormAsyncValidateOrFn<ConnectionFormEncoded> | undefined,
  FormValidateOrFn<ConnectionFormEncoded> | undefined,
  FormAsyncValidateOrFn<ConnectionFormEncoded> | undefined,
  FormAsyncValidateOrFn<ConnectionFormEncoded> | undefined,
  unknown
>;

export type SignIn = typeof SignInSchema.Type;

export type Provider = typeof ProviderSchema.Type;

export const USUAL_PORT: Record<SmtpSecurity, string> = {
  none: "25",
  starttls: "587",
  tls: "465",
};

export const USUAL_PORTS = new Set(Object.values(USUAL_PORT));

const MAX_PORT = 65_535;

const WHOLE_NUMBER = /^\d+$/u;

export const ENCRYPTION = [
  {
    description: "Usually port 587. Your provider may call this TLS.",
    label: "STARTTLS",
    value: "starttls",
  },
  {
    description: "Usually port 465. Your provider may call this SSL.",
    label: "TLS",
    value: "tls",
  },
  {
    description:
      "Usually port 25. Not encrypted, so only for a relay on your own network.",
    label: "None",
    value: "none",
  },
] as const satisfies readonly {
  description: string;
  label: string;
  value: SmtpSecurity;
}[];

export const SERVER_CHANGED_MESSAGE =
  "You changed the server, so enter the username and password again. Mailquilt only sends them to the server they were entered for.";

export const REGION_CHANGED_MESSAGE =
  "You changed the Region, so enter the access key again. Mailquilt only sends it to the account it was entered for.";

export const MAILGUN_CHANGED_MESSAGE =
  "You changed the region or sending domain, so enter the Mailgun API key again. Mailquilt only sends it to the domain it was entered for.";

export const POSTMARK_CHANGED_MESSAGE =
  "You changed the Message Stream ID, so enter the Postmark Server API token again. Mailquilt only sends it to the stream it was entered for.";

const SENDGRID_CHANGED_MESSAGE =
  "Enter the SendGrid API key again to save this connection.";

export const LETTERMINT_CHANGED_MESSAGE =
  "You changed a Lettermint route, so enter the Lettermint API token again. Mailquilt only sends it to the routes it was entered for.";

const SES_ROLE_CHANGED_MESSAGE =
  "Region and IAM role ARN can’t be changed on an IAM role connection. Connect a new SES provider to use another Region or IAM role.";

const RATE_MESSAGE = `Enter a whole number of emails from ${MIN_EMAILS_PER_MINUTE} to ${MAX_EMAILS_PER_MINUTE.toLocaleString("en")} a minute.`;

export const FIELD =
  "w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

/** What the form hands back: the connection to save, its credentials left out to keep the saved ones. */
export type ConnectionFormResult = ConnectionToSave;

const HEADER_SAFE_CREDENTIAL = /^[\u0020-\u007E]+$/u;

export const issue = (message: string) => ({ message });

export const credentialIssue = (
  value: string,
  missing: string,
  trim = false
) => {
  const checked = trim ? value.trim() : value;

  if (checked.trim() === "") {
    return issue(missing);
  }

  if (checked.includes("\0")) {
    return issue("Text cannot contain NUL characters.");
  }

  return checked.length > MAX_CREDENTIAL_LENGTH
    ? issue(`Use at most ${MAX_CREDENTIAL_LENGTH} characters.`)
    : undefined;
};

export const accessKeyIssue = (value: string, missing: string) => {
  const trimmed = value.trim();

  if (trimmed === "") {
    return issue(missing);
  }

  if (trimmed.length > MAX_CREDENTIAL_LENGTH) {
    return issue(`Use at most ${MAX_CREDENTIAL_LENGTH} characters.`);
  }

  return HEADER_SAFE_CREDENTIAL.test(trimmed)
    ? undefined
    : issue("Use only printable ASCII characters without line breaks.");
};

const CREDENTIALS_MESSAGE: Record<Provider, string> = {
  lettermint: LETTERMINT_CHANGED_MESSAGE,
  mailgun: MAILGUN_CHANGED_MESSAGE,
  postmark: POSTMARK_CHANGED_MESSAGE,
  sendgrid: SENDGRID_CHANGED_MESSAGE,
  ses: REGION_CHANGED_MESSAGE,
  smtp: SERVER_CHANGED_MESSAGE,
};

const credentialsMessageFor = (provider: Provider, authMode?: SesAuthMode) =>
  provider === "ses" && authMode === "iam-role"
    ? SES_ROLE_CHANGED_MESSAGE
    : CREDENTIALS_MESSAGE[provider];

/**
 * What to say when saving a sending provider failed: the message every
 * connection form shares when saved credentials were kept for a changed
 * server, Region or account, or `otherwise`.
 */
export const serverFailureMessage = (
  failure: Error | null,
  otherwise: (failure: Error) => string,
  provider: Provider = "smtp"
) => {
  if (failure === null) {
    return;
  }

  return matchApiError(failure, {
    fallback: otherwise,
    overrides: {
      CredentialsRequired: CREDENTIALS_MESSAGE[provider],
    },
  });
};

/** What to say when saving a Provider Connection through `provider` failed. */
export const connectionFailureMessage = (
  failure: Error | null,
  provider: Provider,
  authMode?: SesAuthMode
) => {
  if (failure === null) {
    return;
  }

  return matchApiError(failure, {
    fallback:
      "Mailquilt couldn’t save the connection. Check your connection, then try again.",
    overrides: {
      CredentialsRequired: credentialsMessageFor(provider, authMode),
      InsufficientRole:
        "Only an organization owner or admin can manage provider connections.",
      ProviderConnectionNotFound:
        "This connection no longer exists. Someone may have deleted it.",
      RecentSignInRequired: recentSignInMessage("Saving a provider connection"),
      SesSetupSessionExpired:
        "This AWS setup session expired. Start a new one and try again.",
      SesSetupSessionNotFound:
        "This AWS setup session wasn’t found. Start a new one and try again.",
    },
  });
};

export const decodeHost = Schema.decodeSync(SmtpHost);

export const decodeDomainName = Schema.decodeSync(DomainName);

export const decodePostmarkMessageStream = Schema.decodeSync(
  PostmarkMessageStreamId
);

export const decodeLettermintRoute = Schema.decodeSync(LettermintRouteId);

const decodeOptionalLettermintRoute =
  Schema.decodeUnknownOption(LettermintRouteId);

export const optionalLettermintRouteIssue = (value: string) => {
  const trimmed = value.trim();

  if (trimmed === "") {
    return;
  }

  return decodeOptionalLettermintRoute(trimmed)._tag === "Some"
    ? undefined
    : issue(
        "Use letters, numbers, hyphens, and underscores, starting with a letter or number."
      );
};

export const optionalAccessKeyIssue = (value: string) => {
  const trimmed = value.trim();

  if (trimmed === "") {
    return;
  }

  if (trimmed.length > MAX_CREDENTIAL_LENGTH) {
    return issue(`Use at most ${MAX_CREDENTIAL_LENGTH} characters.`);
  }

  return HEADER_SAFE_CREDENTIAL.test(trimmed)
    ? undefined
    : issue("Use only printable ASCII characters without line breaks.");
};

// WARNING: every rule is a field validator; TanStack skips form-level validators while any field has an error, so their errors would arrive a round later.
export const CHECKS = {
  fromEmail: { onSubmit: Schema.toStandardSchemaV1(MailAddress) },
  fromName: { onSubmit: Schema.toStandardSchemaV1(SenderNameInput) },
  host: { onSubmit: Schema.toStandardSchemaV1(SmtpHost) },
  lettermintTransactionalRoute: {
    onSubmit: Schema.toStandardSchemaV1(LettermintRouteId),
  },
  mailgunDomain: { onSubmit: Schema.toStandardSchemaV1(DomainName) },
  name: { onSubmit: Schema.toStandardSchemaV1(ProviderConnectionName) },
  postmarkMessageStream: {
    onSubmit: Schema.toStandardSchemaV1(PostmarkMessageStreamId),
  },
};

export const isConfigurationSetName = Schema.is(SesConfigurationSetName);

export const isSesTenantName = Schema.is(SesTenantName);

export const isRoleArn = Schema.is(AwsRoleArn);

/** An SMTP server already saved, as the API shows it: without its credentials, only whether it has them. */
export interface SavedServer {
  readonly name?: string;
  readonly from: typeof Sender.Type;
  readonly smtp: typeof SmtpServer.Type;
  readonly signsIn: boolean;
  readonly emailsPerMinute?: number | null;
}

/** An SES account already saved, as the API shows it: its Region, never its access key. */
export interface SavedSesAccount {
  readonly name?: string;
  readonly from: typeof Sender.Type;
  readonly ses: typeof SesAccount.Type | typeof SystemMailerSesAccount.Type;
  readonly emailsPerMinute?: number | null;
}

/** A Mailgun account already saved, as the API shows it: its region, domain, and optional webhook status, never its API key. */
export interface SavedMailgunAccount {
  readonly name?: string;
  readonly from: typeof Sender.Type;
  readonly mailgun: typeof MailgunAccount.Type | typeof MailgunTarget.Type;
  readonly emailsPerMinute?: number | null;
}

/** A Postmark account already saved, as the API shows it: its Message Stream, stream type, and optional webhook status, never its Server API token. */
export interface SavedPostmarkAccount {
  readonly name?: string;
  readonly from: typeof Sender.Type;
  readonly postmark: typeof PostmarkAccount.Type | typeof PostmarkTarget.Type;
  readonly emailsPerMinute?: number | null;
}

/** A SendGrid account already saved, as the API shows it: its optional webhook status, never its API key. */
export interface SavedSendGridAccount {
  readonly name?: string;
  readonly from: typeof Sender.Type;
  readonly provider?: "sendgrid";
  readonly sendgrid?: typeof SendGridAccount.Type;
  readonly emailsPerMinute?: number | null;
}

/** A Lettermint EU account already saved, as the API shows it: its routes and optional webhook status, never its API token. */
export interface SavedLettermintAccount {
  readonly name?: string;
  readonly from: typeof Sender.Type;
  readonly lettermint:
    | typeof LettermintAccount.Type
    | typeof LettermintTarget.Type;
  readonly emailsPerMinute?: number | null;
}

/** A connection the form edits: an SMTP server, Amazon SES, Mailgun, Postmark, SendGrid, or Lettermint EU. */
export type SavedConnection =
  | SavedServer
  | SavedSesAccount
  | SavedMailgunAccount
  | SavedPostmarkAccount
  | SavedSendGridAccount
  | SavedLettermintAccount;

export const isSes = (
  connection: SavedConnection | undefined
): connection is SavedSesAccount =>
  connection !== undefined && "ses" in connection;

const isSuppressionSync = Schema.is(ProviderSuppressionSync);

export const readSuppressionSync = (
  connection: SavedConnection | undefined
) => {
  if (connection === undefined || !("suppressionSync" in connection)) {
    return null;
  }

  return isSuppressionSync(connection.suppressionSync)
    ? connection.suppressionSync
    : null;
};

export const isMailgun = (
  connection: SavedConnection | undefined
): connection is SavedMailgunAccount =>
  connection !== undefined && "mailgun" in connection;

export const isPostmark = (
  connection: SavedConnection | undefined
): connection is SavedPostmarkAccount =>
  connection !== undefined && "postmark" in connection;

export const isSendGrid = (
  connection: SavedConnection | undefined
): connection is SavedSendGridAccount =>
  connection !== undefined &&
  ("sendgrid" in connection ||
    ("provider" in connection && connection.provider === "sendgrid"));

export const isLettermint = (
  connection: SavedConnection | undefined
): connection is SavedLettermintAccount =>
  connection !== undefined && "lettermint" in connection;

export const isServer = (
  connection: SavedConnection | undefined
): connection is SavedServer =>
  connection !== undefined && "smtp" in connection;

export const portIssue = (port: string) => {
  const number = Number(port);

  return WHOLE_NUMBER.test(port.trim()) && number >= 1 && number <= MAX_PORT
    ? undefined
    : issue(`Enter a port from 1 to ${MAX_PORT}.`);
};

export const rateIssue = (rate: string) => {
  const trimmed = rate.trim();

  if (trimmed === "") {
    return;
  }

  const number = Number(trimmed);

  return WHOLE_NUMBER.test(trimmed) &&
    number >= MIN_EMAILS_PER_MINUTE &&
    number <= MAX_EMAILS_PER_MINUTE
    ? undefined
    : issue(RATE_MESSAGE);
};

export const NAME_EXAMPLE: Record<Provider, string> = {
  lettermint: "Lettermint EU",
  mailgun: "Mailgun",
  postmark: "Postmark",
  sendgrid: "SendGrid",
  ses: "SES",
  smtp: "SMTP relay",
};

export const RATE_DESCRIPTION: Record<Provider, string> = {
  lettermint:
    "Leave it empty to send as fast as Lettermint accepts them, or set a cap per minute.",
  mailgun:
    "Leave it empty to send as fast as Mailgun accepts them, or set a cap per minute.",
  postmark:
    "Leave it empty to send as fast as Postmark accepts them, or set a cap per minute.",
  sendgrid:
    "Leave it empty to send as fast as SendGrid accepts them, or set a cap per minute.",
  ses: "Leave it empty to keep to your SES account’s own limit, which Mailquilt reads from SES before each batch.",
  smtp: "Leave it empty to send as fast as your server takes them. Set it if your provider limits you, such as Microsoft 365’s 30 a minute.",
};

export const regionDescription = (disabled: boolean) =>
  disabled
    ? "Can’t be changed on an existing IAM role connection. Connect a new SES provider to use another Region."
    : "Where your SES account and its verified senders are.";

export const roleArnDescription = (locked: boolean) =>
  locked
    ? "Can’t be changed on an existing IAM role connection. Connect a new SES provider to use another IAM role."
    : "Copy the RoleArn value from the CloudFormation stack Outputs tab.";

export const sesAuthModeFor = (
  setupSession: SesSetupSession | undefined,
  existingSesRole: boolean
) =>
  (setupSession?.authMode === "iam-role" || existingSesRole
    ? "iam-role"
    : "access-key") satisfies SesAuthMode;

export const mailgunAccountAbout = (chooseProvider: boolean) =>
  chooseProvider
    ? "The Mailgun region Mailquilt sends through."
    : "The Mailgun region and sending domain Mailquilt sends through.";

export const mailgunDomainAbout = (
  assistantOrgId: OrganizationId | undefined
) =>
  assistantOrgId === undefined
    ? "A sending domain verified in Mailgun."
    : "Pick a discovered domain above, or enter one verified in Mailgun.";

export const postmarkStreamCopy = (named: boolean) =>
  named
    ? {
        description:
          "Use a Broadcast stream for Campaigns, or outbound for transactional mail only.",
        placeholder: "broadcast",
      }
    : {
        description:
          "Defaults to outbound. Use a transactional Message Stream for account emails.",
        placeholder: "outbound",
      };

/** Whether a saved connection payload can also be used for Account emails. */
export const isAccountEmailEligible = (connection: ConnectionFormResult) =>
  connection.provider === "smtp" ||
  (connection.provider === "ses" && connection.ses.authMode === "access-key") ||
  connection.provider === "mailgun" ||
  connection.provider === "sendgrid" ||
  connection.provider === "lettermint" ||
  (connection.provider === "postmark" &&
    connection.postmark.streamType === "transactional");

export const shouldSaveAsAccountEmails = (
  result: ConnectionFormResult,
  offerAccountEmails: boolean | undefined,
  chooseProvider: boolean,
  nested: boolean,
  hasConnection: boolean
) =>
  offerAccountEmails === true &&
  chooseProvider &&
  !nested &&
  !hasConnection &&
  isAccountEmailEligible(result);

export const showWebhookResetWarning = (
  named: boolean,
  connection: SavedConnection | undefined,
  guard: "lettermint" | "mailgun" | "postmark"
) => {
  if (!named) {
    return false;
  }

  if (guard === "mailgun") {
    return isMailgun(connection);
  }

  if (guard === "postmark") {
    return isPostmark(connection);
  }

  return isLettermint(connection);
};

export const sesCredentialPartCopy = (isRole: boolean) =>
  isRole
    ? {
        about:
          "Cross-account IAM role Mailquilt assumes with STS to send email (ses:SendEmail) and read your sending limit (ses:GetAccount).",
        title: "IAM role",
      }
    : {
        about:
          "From an IAM user or role that may send email (ses:SendEmail) and read your sending limit (ses:GetAccount). Stored encrypted. Mailquilt never shows it again, not even to you.",
        title: "Access key",
      };

export const formFlagsFor = (
  connection: SavedConnection | undefined,
  organizationId: OrganizationId | undefined
) => {
  const savedServer = isServer(connection) ? connection : undefined;

  const existingSesRole =
    isSes(connection) &&
    "authMode" in connection.ses &&
    connection.ses.authMode === "iam-role";

  return {
    assistantOrgId: organizationId,
    existingSesRole,
    saved: savedServer?.signsIn ?? false,
    savedServer,
  };
};

export const senderEmailForIdentity = (
  currentFromEmail: string,
  identity: { readonly identity: string; readonly type: string }
) => {
  if (identity.type === "EMAIL_ADDRESS") {
    return identity.identity;
  }

  const current = currentFromEmail.trim();

  const localPart = current.includes("@")
    ? current.slice(0, current.indexOf("@"))
    : "news";

  return `${localPart || "news"}@${identity.identity.toLowerCase()}`;
};

export const PROVIDERS = [
  {
    description:
      "$0.10 per 1,000 emails ($0.16 on SES Essentials). 1-click AWS setup with automatic bounce and complaint tracking.",
    label: "Amazon SES",
    quietCue: "Lowest cost at scale",
    systemMailerDescription:
      "Low-cost sending using an IAM access key and verified sender in your SES Region.",
    value: "ses",
  },
  {
    description:
      "Fast 2-minute setup with native Broadcast streams and automatic bounce webhooks.",
    label: "Postmark",
    quietCue: null,
    systemMailerDescription:
      "Fast setup with a Server API token and transactional Message Stream.",
    value: "postmark",
  },
  {
    description:
      "EU-sovereign (Netherlands, ISO 27001). Isolated Broadcast and Transactional routes with signed webhooks.",
    label: "Lettermint (EU)",
    quietCue: "Quick EU setup",
    systemMailerDescription:
      "EU-sovereign sending through a Lettermint transactional route.",
    value: "lettermint",
  },
  {
    description:
      "Native API connection with sending domain discovery and signed webhooks.",
    label: "Mailgun",
    quietCue: null,
    systemMailerDescription:
      "Send through a verified Mailgun domain in the US or EU region.",
    value: "mailgun",
  },
  {
    description:
      "API key scope discovery and automatic bounce and complaint webhooks.",
    label: "SendGrid",
    quietCue: null,
    systemMailerDescription:
      "Send through a verified sender or authenticated domain with an API key.",
    value: "sendgrid",
  },
  {
    description:
      "One-click presets for Resend, Cloudflare Email, Brevo, Microsoft 365, or any custom relay.",
    label: "SMTP server",
    quietCue: null,
    systemMailerDescription:
      "Any provider’s SMTP settings, such as Resend, Cloudflare Email, or your own relay.",
    value: "smtp",
  },
] as const;

export const ACCOUNT_EMAIL_PROVIDER_NAME: Record<Provider, string> = {
  lettermint: "Lettermint",
  mailgun: "Mailgun",
  postmark: "Postmark",
  sendgrid: "SendGrid",
  ses: "Amazon SES",
  smtp: "SMTP",
};

export const POSTMARK_STREAM_TYPE_OPTIONS: readonly {
  readonly label: string;
  readonly value: PostmarkStreamType;
}[] = [
  { label: "Broadcast", value: "broadcast" },
  { label: "Transactional", value: "transactional" },
];

export const MAILGUN_REGION_OPTIONS: readonly {
  readonly label: string;
  readonly value: MailgunRegion;
}[] = [
  { label: "US", value: "us" },
  { label: "EU", value: "eu" },
];

export const mailgunDomainChanged = (
  connection: SavedConnection | undefined,
  region: MailgunRegion,
  domain: string
) =>
  isMailgun(connection) &&
  (region !== connection.mailgun.region ||
    domain.trim().toLowerCase() !== connection.mailgun.domain);

export const serverSettingsChanged = (
  savedServer: SavedServer | undefined,
  host: string,
  port: string,
  security: SmtpSecurity
) =>
  savedServer !== undefined &&
  (host.trim() !== savedServer.smtp.host ||
    Number(port) !== savedServer.smtp.port ||
    security !== savedServer.smtp.security);

export const hasRegionChanged = (
  connection: SavedConnection | undefined,
  region: string
) => isSes(connection) && region !== connection.ses.region;

export const hasPostmarkTargetChanged = (
  connection: SavedConnection | undefined,
  messageStream: string
) =>
  isPostmark(connection) &&
  messageStream.trim() !== connection.postmark.messageStream;

export const hasLettermintTargetChanged = (
  connection: SavedConnection | undefined,
  transactionalRoute: string,
  broadcastRoute: string,
  sandboxRoute: string
) =>
  isLettermint(connection) &&
  (transactionalRoute.trim() !== connection.lettermint.transactionalRoute ||
    broadcastRoute.trim() !== (connection.lettermint.broadcastRoute ?? "") ||
    sandboxRoute.trim() !== (connection.lettermint.sandboxRoute ?? ""));

export const nextAccountEmailsState = (
  current: boolean,
  authMode: SesAuthMode
) => (authMode === "iam-role" ? false : current);

export const canShowAccountEmailsShortcut = (
  offerAccountEmails: boolean | undefined,
  chooseProvider: boolean,
  nested: boolean,
  hasConnection: boolean,
  provider: Provider,
  isSesRole: boolean,
  postmarkStreamType: PostmarkStreamType
) =>
  offerAccountEmails === true &&
  chooseProvider &&
  !nested &&
  !hasConnection &&
  (provider === "smtp" ||
    provider === "mailgun" ||
    provider === "sendgrid" ||
    provider === "lettermint" ||
    (provider === "ses" && !isSesRole) ||
    (provider === "postmark" && postmarkStreamType === "transactional"));
