import {
  Banner,
  Button,
  Checkbox,
  LinkButton,
  Radio,
  Select,
} from "@cloudflare/kumo";
import {
  AwsRoleArn,
  DomainName,
  MailAddress,
  MailgunRegionSchema,
  MAX_CREDENTIAL_LENGTH,
  MAX_EMAILS_PER_MINUTE,
  MIN_EMAILS_PER_MINUTE,
  PostmarkMessageStreamId,
  PostmarkStreamTypeSchema,
  ProviderConnectionName,
  SenderNameInput,
  SesConfigurationSetName,
  SmtpHost,
  SmtpSecuritySchema,
} from "@repo/domain";
import type {
  MailgunAccount,
  MailgunAccountInspection,
  MailgunRegion,
  MailgunTarget,
  OrganizationId,
  PostmarkAccount,
  PostmarkStreamType,
  PostmarkTarget,
  ProviderSetupSessionId,
  Sender,
  SendGridAccount,
  SendGridAccountInspection,
  SesAccount,
  SesAuthMode,
  SesSetupSession,
  SmtpSecurity,
  SmtpServer,
  SystemMailerSesAccount,
} from "@repo/domain";
import { useForm, useStore } from "@tanstack/react-form";
import type { AnyFieldApi } from "@tanstack/react-form";
import { Redacted, Schema } from "effect";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  isApiErrorTag,
  matchApiError,
  recentSignInMessage,
} from "../api-errors.ts";
import { PasswordField } from "../auth/password-field.tsx";
import {
  RecentSignInDisclosure,
  RecentSignInErrorBanner,
} from "../auth/recent-sign-in-notice.tsx";
import { SquareChip } from "../brand/quilt-block.tsx";
import { useFieldError } from "../forms/field-error.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { Breakable } from "../layout/breakable.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import type {
  DiscoveredSendingDomain,
  SesSetupSessionFailure,
} from "./provider-assistants.tsx";
import {
  MailgunVerifyAndDiscover,
  PostmarkVerifyAndDiscover,
  SendGridVerifyAndDiscover,
  SesGuidedSetupCard,
  SesVerifyAndDiscover,
  SmtpPresetStrip,
  SmtpVerifyControl,
} from "./provider-assistants.tsx";
import type { ConnectionToSave } from "./providers-api.ts";
import { SES_REGIONS, sesRegionLabel } from "./ses-regions.ts";

const SignInSchema = Schema.Literals(["keep", "new", "none"]);

const ProviderSchema = Schema.Literals([
  "smtp",
  "ses",
  "mailgun",
  "postmark",
  "sendgrid",
]);

const AccessKeySchema = Schema.Literals(["keep", "new"]);

const ConnectionFormValues = Schema.Struct({
  provider: ProviderSchema,
  fromEmail: MailAddress,
  fromName: SenderNameInput,
  name: Schema.Trim,
  host: Schema.String,
  port: Schema.String,
  security: SmtpSecuritySchema,
  signIn: SignInSchema,
  username: Schema.String,
  password: Schema.String,
  region: Schema.String,
  configurationSetName: Schema.String,
  roleArn: Schema.String,
  accessKey: AccessKeySchema,
  accessKeyId: Schema.String,
  secretAccessKey: Schema.String,
  mailgunRegion: MailgunRegionSchema,
  mailgunDomain: Schema.String,
  mailgunApiKeyChoice: AccessKeySchema,
  mailgunApiKey: Schema.String,
  postmarkMessageStream: Schema.String,
  postmarkStreamType: PostmarkStreamTypeSchema,
  postmarkTokenChoice: AccessKeySchema,
  postmarkServerToken: Schema.String,
  sendGridApiKeyChoice: AccessKeySchema,
  sendGridApiKey: Schema.String,
  autoConfigureWebhook: Schema.Boolean,
  emailsPerMinute: Schema.String,
});

type SignIn = typeof SignInSchema.Type;

type Provider = typeof ProviderSchema.Type;

const USUAL_PORT: Record<SmtpSecurity, string> = {
  none: "25",
  starttls: "587",
  tls: "465",
};

const USUAL_PORTS = new Set(Object.values(USUAL_PORT));

const MAX_PORT = 65_535;

const WHOLE_NUMBER = /^\d+$/u;

const ENCRYPTION = [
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

const SERVER_CHANGED_MESSAGE =
  "You changed the server, so enter the username and password again. Mailquilt only sends them to the server they were entered for.";

const REGION_CHANGED_MESSAGE =
  "You changed the Region, so enter the access key again. Mailquilt only sends it to the account it was entered for.";

const MAILGUN_CHANGED_MESSAGE =
  "You changed the region or sending domain, so enter the Mailgun API key again. Mailquilt only sends it to the domain it was entered for.";

const POSTMARK_CHANGED_MESSAGE =
  "You changed the Message Stream ID, so enter the Postmark Server API token again. Mailquilt only sends it to the stream it was entered for.";

const SENDGRID_CHANGED_MESSAGE =
  "Enter the SendGrid API key again to save this connection.";

const SES_ROLE_CHANGED_MESSAGE =
  "Region and IAM role ARN can’t be changed on an IAM role connection. Connect a new SES provider to use another Region or IAM role.";

const RATE_MESSAGE = `Enter a whole number of emails from ${MIN_EMAILS_PER_MINUTE} to ${MAX_EMAILS_PER_MINUTE.toLocaleString("en")} a minute.`;

const FIELD =
  "w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

/** What the form hands back: the connection to save, its credentials left out to keep the saved ones. */
export type ConnectionFormResult = ConnectionToSave;

const HEADER_SAFE_CREDENTIAL = /^[\u0020-\u007E]+$/u;

const issue = (message: string) => ({ message });

const credentialIssue = (value: string, missing: string, trim = false) => {
  const checked = trim ? value.trim() : value;

  if (checked.trim() === "") {
    return issue(missing);
  }

  return checked.length > MAX_CREDENTIAL_LENGTH
    ? issue(`Use at most ${MAX_CREDENTIAL_LENGTH} characters.`)
    : undefined;
};

const accessKeyIssue = (value: string, missing: string) => {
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

/** An SMTP server already saved, as the API shows it: without its credentials, only whether it has them. */
interface SavedServer {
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

/** A connection the form edits: an SMTP server, an Amazon SES account, a Mailgun domain, a Postmark Message Stream, or a SendGrid account. */
export type SavedConnection =
  | SavedServer
  | SavedSesAccount
  | SavedMailgunAccount
  | SavedPostmarkAccount
  | SavedSendGridAccount;

const CREDENTIALS_MESSAGE: Record<Provider, string> = {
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

const decodeHost = Schema.decodeSync(SmtpHost);

const decodeDomainName = Schema.decodeSync(DomainName);

const decodePostmarkMessageStream = Schema.decodeSync(PostmarkMessageStreamId);

// WARNING: every rule is a field validator; TanStack skips form-level validators while any field has an error, so their errors would arrive a round later.
const CHECKS = {
  fromEmail: { onSubmit: Schema.toStandardSchemaV1(MailAddress) },
  fromName: { onSubmit: Schema.toStandardSchemaV1(SenderNameInput) },
  host: { onSubmit: Schema.toStandardSchemaV1(SmtpHost) },
  mailgunDomain: { onSubmit: Schema.toStandardSchemaV1(DomainName) },
  name: { onSubmit: Schema.toStandardSchemaV1(ProviderConnectionName) },
  postmarkMessageStream: {
    onSubmit: Schema.toStandardSchemaV1(PostmarkMessageStreamId),
  },
};

const isConfigurationSetName = Schema.is(SesConfigurationSetName);

const isRoleArn = Schema.is(AwsRoleArn);

const isSes = (
  connection: SavedConnection | undefined
): connection is SavedSesAccount =>
  connection !== undefined && "ses" in connection;

const isMailgun = (
  connection: SavedConnection | undefined
): connection is SavedMailgunAccount =>
  connection !== undefined && "mailgun" in connection;

const isPostmark = (
  connection: SavedConnection | undefined
): connection is SavedPostmarkAccount =>
  connection !== undefined && "postmark" in connection;

const isSendGrid = (
  connection: SavedConnection | undefined
): connection is SavedSendGridAccount =>
  connection !== undefined &&
  ("sendgrid" in connection ||
    ("provider" in connection && connection.provider === "sendgrid"));

const isServer = (
  connection: SavedConnection | undefined
): connection is SavedServer =>
  connection !== undefined && "smtp" in connection;

const providerOf = (connection?: SavedConnection) => {
  if (isSes(connection)) {
    return "ses" as const;
  }

  if (isMailgun(connection)) {
    return "mailgun" as const;
  }

  if (isPostmark(connection)) {
    return "postmark" as const;
  }

  if (isSendGrid(connection)) {
    return "sendgrid" as const;
  }

  return "smtp" as const;
};

const signInFor = (connection?: SavedServer) => {
  if (connection === undefined) {
    return "new" satisfies SignIn;
  }

  return (connection.signsIn ? "keep" : "none") satisfies SignIn;
};

const rateTextOf = (connection?: SavedConnection) =>
  connection?.emailsPerMinute === undefined ||
  connection.emailsPerMinute === null
    ? ""
    : String(connection.emailsPerMinute);

const sesDefaultsFor = (connection?: SavedConnection) => {
  if (!isSes(connection)) {
    return {
      accessKey: "new" as const,
      configurationSetName: "",
      region: "",
      roleArn: "",
    };
  }

  return {
    accessKey: "keep" as const,
    configurationSetName:
      "configurationSetName" in connection.ses
        ? (connection.ses.configurationSetName ?? "")
        : "",
    region: connection.ses.region,
    roleArn: "roleArn" in connection.ses ? (connection.ses.roleArn ?? "") : "",
  };
};

const mailgunDefaultsFor = (connection?: SavedConnection) => {
  if (!isMailgun(connection)) {
    return {
      autoConfigureWebhook: true,
      mailgunApiKeyChoice: "new" as const,
      mailgunDomain: "",
      mailgunRegion: "us" as const,
    };
  }

  return {
    autoConfigureWebhook: false,
    mailgunApiKeyChoice: "keep" as const,
    mailgunDomain: connection.mailgun.domain,
    mailgunRegion: connection.mailgun.region,
  };
};

const postmarkDefaultsFor = (
  connection: SavedConnection | undefined,
  named: boolean
) => {
  if (!isPostmark(connection)) {
    return {
      postmarkMessageStream: named ? "" : "outbound",
      postmarkStreamType: named
        ? ("broadcast" as const)
        : ("transactional" as const),
      postmarkTokenChoice: "new" as const,
    };
  }

  return {
    postmarkMessageStream: connection.postmark.messageStream,
    postmarkStreamType: named
      ? connection.postmark.streamType
      : ("transactional" as const),
    postmarkTokenChoice: "keep" as const,
  };
};

const sendGridDefaultsFor = (connection?: SavedConnection) => {
  if (!isSendGrid(connection)) {
    return {
      sendGridApiKeyChoice: "new" as const,
    };
  }

  return {
    sendGridApiKeyChoice: "keep" as const,
  };
};

const ProviderDraftSchema = Schema.Struct({
  fromEmail: Schema.String,
  fromName: Schema.String,
  host: Schema.String,
  mailgunDomain: Schema.String,
  mailgunRegion: MailgunRegionSchema,
  name: Schema.String,
  port: Schema.String,
  postmarkMessageStream: Schema.String,
  postmarkStreamType: PostmarkStreamTypeSchema,
  provider: ProviderSchema,
  region: Schema.String,
  security: SmtpSecuritySchema,
});

const decodeProviderDraft = Schema.decodeUnknownOption(
  Schema.fromJsonString(ProviderDraftSchema)
);

const providerDraftKey = (organizationId: OrganizationId) =>
  `mailquilt.provider-connection-draft.${organizationId}`;

const readProviderDraft = (organizationId: OrganizationId) => {
  try {
    const raw = sessionStorage.getItem(providerDraftKey(organizationId));

    if (raw === null) {
      return null;
    }

    const decoded = decodeProviderDraft(raw);

    return decoded._tag === "Some" ? decoded.value : null;
  } catch {
    return null;
  }
};

/** Removes any persisted non-secret provider connection draft for `organizationId`. */
export const clearProviderDraft = (organizationId: OrganizationId) => {
  try {
    sessionStorage.removeItem(providerDraftKey(organizationId));

    return true;
  } catch {
    return false;
  }
};

const withProviderDraft = (
  values: typeof ConnectionFormValues.Encoded,
  draft: typeof ProviderDraftSchema.Type | null,
  hasConnection: boolean
) => {
  if (draft === null) {
    return values;
  }

  return {
    ...values,
    fromEmail: draft.fromEmail,
    fromName: draft.fromName,
    host: draft.host,
    mailgunDomain: draft.mailgunDomain,
    mailgunRegion: draft.mailgunRegion,
    name: draft.name,
    port: draft.port,
    postmarkMessageStream: draft.postmarkMessageStream,
    postmarkStreamType: draft.postmarkStreamType,
    provider: hasConnection ? values.provider : draft.provider,
    region: draft.region,
    security: draft.security,
  } satisfies typeof ConnectionFormValues.Encoded;
};

const defaultsFor = (
  connection?: SavedConnection,
  defaultProvider: Provider = "smtp",
  draft: typeof ProviderDraftSchema.Type | null = null,
  named = true
) => {
  const server = isServer(connection) ? connection : undefined;
  const sesDefaults = sesDefaultsFor(connection);
  const mailgunDefaults = mailgunDefaultsFor(connection);
  const postmarkDefaults = postmarkDefaultsFor(connection, named);
  const sendGridDefaults = sendGridDefaultsFor(connection);

  const values: typeof ConnectionFormValues.Encoded = {
    accessKey: sesDefaults.accessKey,
    accessKeyId: "",
    autoConfigureWebhook:
      !isMailgun(connection) &&
      !isPostmark(connection) &&
      !isSendGrid(connection),
    configurationSetName: sesDefaults.configurationSetName,
    emailsPerMinute: rateTextOf(connection),
    fromEmail: connection?.from.email ?? "",
    fromName: connection?.from.name ?? "",
    host: server?.smtp.host ?? "",
    mailgunApiKey: "",
    mailgunApiKeyChoice: mailgunDefaults.mailgunApiKeyChoice,
    mailgunDomain: mailgunDefaults.mailgunDomain,
    mailgunRegion: mailgunDefaults.mailgunRegion,
    name: connection?.name ?? "",
    password: "",
    port: String(server?.smtp.port ?? USUAL_PORT.starttls),
    postmarkMessageStream: postmarkDefaults.postmarkMessageStream,
    postmarkServerToken: "",
    postmarkStreamType: postmarkDefaults.postmarkStreamType,
    postmarkTokenChoice: postmarkDefaults.postmarkTokenChoice,
    provider:
      connection === undefined ? defaultProvider : providerOf(connection),
    region: sesDefaults.region,
    roleArn: sesDefaults.roleArn,
    secretAccessKey: "",
    security: server?.smtp.security ?? "starttls",
    sendGridApiKey: "",
    sendGridApiKeyChoice: sendGridDefaults.sendGridApiKeyChoice,
    signIn: signInFor(server),
    username: "",
  };

  return withProviderDraft(values, draft, connection !== undefined);
};

interface SesRoleAccount {
  readonly authMode: "iam-role";
  configurationSetName?: string;
  readonly region: string;
  readonly roleArn: string;
}

interface SesAccessKeyAccount {
  readonly authMode: "access-key";
  configurationSetName?: string;
  readonly region: string;
}

interface SesAccessKeyResult {
  credentials?: {
    readonly accessKeyId: Redacted.Redacted<string>;
    readonly secretAccessKey: Redacted.Redacted<string>;
  };
  readonly emailsPerMinute: number | null;
  readonly from: { readonly email: string; readonly name: string | null };
  readonly name: string;
  readonly provider: "ses";
  readonly ses: SesAccessKeyAccount;
  setupSessionId?: SesSetupSession["id"];
}

interface SesRoleResult {
  readonly emailsPerMinute: number | null;
  readonly from: { readonly email: string; readonly name: string | null };
  readonly name: string;
  readonly provider: "ses";
  readonly ses: SesRoleAccount;
  setupSessionId?: SesSetupSession["id"];
}

const sesResultFrom = (
  basics: {
    readonly emailsPerMinute: number | null;
    readonly from: { readonly email: string; readonly name: string | null };
    readonly name: string;
  },
  value: typeof ConnectionFormValues.Type,
  setupSession?: SesSetupSession,
  existingRoleMode = false
) => {
  const configSet = value.configurationSetName.trim();
  const roleArn = value.roleArn.trim();

  if (
    (setupSession?.authMode === "iam-role" || existingRoleMode) &&
    roleArn !== ""
  ) {
    const ses: SesRoleAccount = {
      authMode: "iam-role",
      region: value.region,
      roleArn,
    };

    if (configSet !== "") {
      ses.configurationSetName = configSet;
    }

    const result: SesRoleResult = {
      ...basics,
      provider: "ses",
      ses,
    };

    if (setupSession !== undefined) {
      result.setupSessionId = setupSession.id;
    }

    return result satisfies ConnectionFormResult;
  }

  const ses: SesAccessKeyAccount = {
    authMode: "access-key",
    region: value.region,
  };

  if (configSet !== "") {
    ses.configurationSetName = configSet;
  }

  const account: SesAccessKeyResult = {
    ...basics,
    provider: "ses",
    ses,
  };

  if (setupSession !== undefined) {
    account.setupSessionId = setupSession.id;
  }

  if (value.accessKey !== "keep") {
    account.credentials = {
      accessKeyId: Redacted.make(value.accessKeyId.trim()),
      secretAccessKey: Redacted.make(value.secretAccessKey.trim()),
    };
  }

  return account satisfies ConnectionFormResult;
};

const resultFrom = (
  value: typeof ConnectionFormValues.Type,
  setupSession?: SesSetupSession,
  existingRoleMode = false,
  named = true
) => {
  const from = { email: value.fromEmail, name: value.fromName };

  const emailsPerMinute =
    value.emailsPerMinute.trim() === ""
      ? null
      : Number(value.emailsPerMinute.trim());

  const basics = { emailsPerMinute, from, name: value.name };

  if (value.provider === "ses") {
    return sesResultFrom(basics, value, setupSession, existingRoleMode);
  }

  if (value.provider === "mailgun") {
    const mailgun = {
      domain: decodeDomainName(value.mailgunDomain),
      region: value.mailgunRegion,
    };

    const base = {
      ...basics,
      mailgun,
      provider: "mailgun" as const,
    };

    if (value.mailgunApiKeyChoice === "keep") {
      return base satisfies ConnectionFormResult;
    }

    return {
      ...base,
      autoConfigureWebhook: value.autoConfigureWebhook,
      credentials: {
        apiKey: Redacted.make(value.mailgunApiKey.trim()),
      },
    } satisfies ConnectionFormResult;
  }

  if (value.provider === "postmark") {
    const postmark = {
      messageStream: decodePostmarkMessageStream(value.postmarkMessageStream),
      streamType: named ? value.postmarkStreamType : ("transactional" as const),
    };

    const base = {
      ...basics,
      postmark,
      provider: "postmark" as const,
    };

    if (value.postmarkTokenChoice === "keep") {
      return base satisfies ConnectionFormResult;
    }

    return {
      ...base,
      autoConfigureWebhook: value.autoConfigureWebhook,
      credentials: {
        serverToken: Redacted.make(value.postmarkServerToken.trim()),
      },
    } satisfies ConnectionFormResult;
  }

  if (value.provider === "sendgrid") {
    const base = {
      ...basics,
      provider: "sendgrid" as const,
    };

    if (value.sendGridApiKeyChoice === "keep") {
      return base satisfies ConnectionFormResult;
    }

    return {
      ...base,
      autoConfigureWebhook: value.autoConfigureWebhook,
      credentials: {
        apiKey: Redacted.make(value.sendGridApiKey.trim()),
      },
    } satisfies ConnectionFormResult;
  }

  const server = {
    ...basics,
    provider: "smtp" as const,
    smtp: {
      host: decodeHost(value.host),
      port: Number(value.port),
      security: value.security,
    },
  };

  const credentials = {
    keep: undefined,
    new: {
      password: Redacted.make(value.password),
      username: Redacted.make(value.username.trim()),
    },
    none: null,
  }[value.signIn];

  if (credentials === undefined) {
    return server satisfies ConnectionFormResult;
  }

  return { ...server, credentials } satisfies ConnectionFormResult;
};

const portIssue = (port: string) => {
  const number = Number(port);

  return WHOLE_NUMBER.test(port.trim()) && number >= 1 && number <= MAX_PORT
    ? undefined
    : issue(`Enter a port from 1 to ${MAX_PORT}.`);
};

const rateIssue = (rate: string) => {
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

const NAME_EXAMPLE: Record<Provider, string> = {
  mailgun: "Mailgun",
  postmark: "Postmark",
  sendgrid: "SendGrid",
  ses: "SES",
  smtp: "SMTP relay",
};

const RATE_DESCRIPTION: Record<Provider, string> = {
  mailgun:
    "Leave it empty to send as fast as Mailgun accepts them, or set a cap per minute.",
  postmark:
    "Leave it empty to send as fast as Postmark accepts them, or set a cap per minute.",
  sendgrid:
    "Leave it empty to send as fast as SendGrid accepts them, or set a cap per minute.",
  ses: "Leave it empty to keep to your SES account’s own limit, which Mailquilt reads from SES before each batch.",
  smtp: "Leave it empty to send as fast as your server takes them. Set it if your provider limits you, such as Microsoft 365’s 30 a minute.",
};

const Part = ({
  about,
  children,
  nested,
  title,
}: {
  about: string;
  children: React.ReactNode;
  nested: boolean;
  title: string;
}) =>
  nested ? (
    <div className="flex flex-col gap-5">{children}</div>
  ) : (
    <SettingsSection about={about} title={title}>
      {children}
    </SettingsSection>
  );

const SignInChoice = ({
  field,
  saved,
}: {
  field: AnyFieldApi;
  saved: boolean;
}) => {
  const { message, submissions } = useFieldError(field);
  const errorId = useId();

  if (!saved) {
    return (
      <Checkbox
        checked={field.state.value === "none"}
        label="This server doesn’t need a sign-in"
        onCheckedChange={(checked) =>
          field.handleChange(checked ? "none" : "new")
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <Radio.Group
        aria-describedby={message === undefined ? undefined : errorId}
        legend="Username and password"
        name={field.name}
        onValueChange={(value) =>
          field.handleChange(Schema.decodeUnknownSync(SignInSchema)(value))
        }
        value={field.state.value}
      >
        <Radio.Item label="Keep the saved ones" value="keep" />
        <Radio.Item label="Enter new ones" value="new" />
        <Radio.Item label="This server doesn’t need a sign-in" value="none" />
      </Radio.Group>
      {message === undefined ? null : (
        <p
          className="text-sm text-kumo-danger"
          id={errorId}
          key={submissions}
          role="alert"
        >
          {message}
        </p>
      )}
    </div>
  );
};

const SavedSecretChoice = ({
  field,
  legend,
}: {
  field: AnyFieldApi;
  legend: string;
}) => {
  const { message, submissions } = useFieldError(field);
  const errorId = useId();

  return (
    <div className="flex flex-col gap-2">
      <Radio.Group
        aria-describedby={message === undefined ? undefined : errorId}
        legend={legend}
        name={field.name}
        onValueChange={(value) =>
          field.handleChange(Schema.decodeUnknownSync(AccessKeySchema)(value))
        }
        value={field.state.value}
      >
        <Radio.Item label="Keep the saved one" value="keep" />
        <Radio.Item label="Enter a new one" value="new" />
      </Radio.Group>
      {message === undefined ? null : (
        <p
          className="text-sm text-kumo-danger"
          id={errorId}
          key={submissions}
          role="alert"
        >
          {message}
        </p>
      )}
    </div>
  );
};

const regionDescription = (disabled: boolean) =>
  disabled
    ? "Can’t be changed on an existing IAM role connection. Connect a new SES provider to use another Region."
    : "Where your SES account and its verified senders are.";

const roleArnDescription = (locked: boolean) =>
  locked
    ? "Can’t be changed on an existing IAM role connection. Connect a new SES provider to use another IAM role."
    : "Copy the RoleArn value from the CloudFormation stack Outputs tab.";

const sesAuthModeFor = (
  setupSession: SesSetupSession | undefined,
  existingSesRole: boolean
) =>
  (setupSession?.authMode === "iam-role" || existingSesRole
    ? "iam-role"
    : "access-key") satisfies SesAuthMode;

const RegionField = ({
  disabled = false,
  field,
}: {
  disabled?: boolean;
  field: AnyFieldApi;
}) => {
  const { error } = useFieldError(field);
  const region = String(field.state.value);

  return (
    <Select
      className={`${FIELD} min-w-0`}
      description={
        error === undefined ? regionDescription(disabled) : undefined
      }
      disabled={disabled}
      error={error}
      label="Region"
      name={field.name}
      onValueChange={(value) => {
        if (!disabled) {
          field.handleChange(String(value ?? ""));
        }
      }}
      placeholder="Choose a Region"
      renderValue={() =>
        region === "" ? "Choose a Region" : sesRegionLabel(region)
      }
      value={region === "" ? null : region}
    >
      {SES_REGIONS.map((option) => (
        <Select.Option key={option.code} value={option.code}>
          {option.name}, {option.code}
        </Select.Option>
      ))}
    </Select>
  );
};

const OptionalSmtpVerify = ({
  getValues,
  organizationId,
  resetKey,
}: {
  getValues: Parameters<typeof SmtpVerifyControl>[0]["getValues"];
  organizationId?: OrganizationId | undefined;
  resetKey: string;
}) =>
  organizationId === undefined ? null : (
    <SmtpVerifyControl
      getValues={getValues}
      organizationId={organizationId}
      resetKey={resetKey}
    />
  );

const OptionalSesGuidedSetup = ({
  focusStartRequest,
  getValues,
  onSendingDomainChange,
  onSessionExpired,
  onSessionReady,
  onSessionReset,
  onStartSession,
  organizationId,
  sendingDomain,
  sessionFailure,
  setupSession,
}: Omit<Parameters<typeof SesGuidedSetupCard>[0], "organizationId"> & {
  organizationId?: OrganizationId | undefined;
}) =>
  organizationId === undefined ? null : (
    <SesGuidedSetupCard
      focusStartRequest={focusStartRequest}
      getValues={getValues}
      onSendingDomainChange={onSendingDomainChange}
      onSessionExpired={onSessionExpired}
      onSessionReady={onSessionReady}
      onSessionReset={onSessionReset}
      onStartSession={onStartSession}
      organizationId={organizationId}
      sendingDomain={sendingDomain}
      sessionFailure={sessionFailure}
      setupSession={setupSession}
    />
  );

const OptionalSesVerify = ({
  getValues,
  onInspectStart,
  onPickIdentity,
  onResetDiscovery,
  onSessionExpired,
  organizationId,
  resetKey,
  setupSession,
}: Omit<Parameters<typeof SesVerifyAndDiscover>[0], "organizationId"> & {
  organizationId?: OrganizationId | undefined;
}) =>
  organizationId === undefined ? null : (
    <SesVerifyAndDiscover
      getValues={getValues}
      onInspectStart={onInspectStart}
      onPickIdentity={onPickIdentity}
      onResetDiscovery={onResetDiscovery}
      onSessionExpired={onSessionExpired}
      organizationId={organizationId}
      resetKey={resetKey}
      setupSession={setupSession}
    />
  );

const OptionalMailgunVerify = ({
  getValues,
  onInspectionChange,
  onPickDomain,
  onResetDiscovery,
  organizationId,
  resetKey,
}: Omit<Parameters<typeof MailgunVerifyAndDiscover>[0], "organizationId"> & {
  organizationId?: OrganizationId | undefined;
}) =>
  organizationId === undefined ? null : (
    <MailgunVerifyAndDiscover
      getValues={getValues}
      onInspectionChange={onInspectionChange}
      onPickDomain={onPickDomain}
      onResetDiscovery={onResetDiscovery}
      organizationId={organizationId}
      resetKey={resetKey}
    />
  );

const OptionalPostmarkVerify = ({
  getValues,
  onPickStream,
  organizationId,
  resetKey,
}: Omit<Parameters<typeof PostmarkVerifyAndDiscover>[0], "organizationId"> & {
  organizationId?: OrganizationId | undefined;
}) =>
  organizationId === undefined ? null : (
    <PostmarkVerifyAndDiscover
      getValues={getValues}
      onPickStream={onPickStream}
      organizationId={organizationId}
      resetKey={resetKey}
    />
  );

const OptionalSendGridVerify = ({
  getValues,
  onInspectionChange,
  onPickDomain,
  onResetDiscovery,
  organizationId,
  resetKey,
}: Omit<Parameters<typeof SendGridVerifyAndDiscover>[0], "organizationId"> & {
  organizationId?: OrganizationId | undefined;
}) =>
  organizationId === undefined ? null : (
    <SendGridVerifyAndDiscover
      getValues={getValues}
      onInspectionChange={onInspectionChange}
      onPickDomain={onPickDomain}
      onResetDiscovery={onResetDiscovery}
      organizationId={organizationId}
      resetKey={resetKey}
    />
  );

const AutoAddDomainOption = ({
  checked,
  discoveredDomain,
  fromEmail,
  onCheckedChange,
}: {
  checked: boolean;
  discoveredDomain?: DiscoveredSendingDomain | undefined;
  fromEmail: string;
  onCheckedChange?: ((checked: boolean) => void) | undefined;
}) => {
  if (discoveredDomain === undefined || onCheckedChange === undefined) {
    return null;
  }

  const email = fromEmail.trim().toLowerCase();
  const atIndex = email.lastIndexOf("@");

  if (atIndex === -1 || email.slice(atIndex + 1) !== discoveredDomain.domain) {
    return null;
  }

  return (
    <div className="rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
      <Checkbox
        checked={checked}
        label={`Also add ${discoveredDomain.domain} to Domains with its ${discoveredDomain.dkimSelectors.length} discovered DKIM ${discoveredDomain.dkimSelectors.length === 1 ? "selector" : "selectors"}`}
        onCheckedChange={(value) => onCheckedChange(Boolean(value))}
      />
    </div>
  );
};

interface PresetAppliedValues {
  emailsPerMinute?: string;
  name?: string;
  username?: string;
}

const clearUntouchedPresetValues = (
  applied: PresetAppliedValues,
  getField: (name: "emailsPerMinute" | "name" | "username") => string,
  setField: (
    name: "emailsPerMinute" | "name" | "username",
    value: string
  ) => void
) => {
  if (applied.name !== undefined && getField("name") === applied.name) {
    setField("name", "");
  }

  if (
    applied.username !== undefined &&
    getField("username") === applied.username
  ) {
    setField("username", "");
  }

  if (
    applied.emailsPerMinute !== undefined &&
    getField("emailsPerMinute") === applied.emailsPerMinute
  ) {
    setField("emailsPerMinute", "");
  }
};

const useFocusOnRequest = (
  request: number,
  containerRef: React.RefObject<HTMLDivElement | null>
) => {
  const handled = useRef(0);

  useEffect(() => {
    if (request === handled.current) {
      return;
    }

    handled.current = request;

    const target = containerRef.current?.querySelector<HTMLElement>(
      '[role="combobox"], input[type="radio"]:checked, button'
    );

    target?.focus();
  }, [containerRef, request]);
};

const mailgunAccountAbout = (chooseProvider: boolean) =>
  chooseProvider
    ? "The Mailgun region Mailquilt sends through."
    : "The Mailgun region and sending domain Mailquilt sends through.";

const mailgunDomainAbout = (assistantOrgId: OrganizationId | undefined) =>
  assistantOrgId === undefined
    ? "A sending domain verified in Mailgun."
    : "Pick a discovered domain above, or enter one verified in Mailgun.";

const postmarkStreamCopy = (named: boolean) =>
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

const PostmarkStreamTypeField = ({
  field,
  onSelectBroadcast,
}: {
  field: AnyFieldApi;
  onSelectBroadcast: () => void;
}) => {
  const streamType = Schema.decodeUnknownSync(PostmarkStreamTypeSchema)(
    field.state.value
  );

  return (
    <Radio.Group
      appearance="segmented"
      legend="Stream type"
      name={field.name}
      onValueChange={(value) => {
        const nextStreamType = Schema.decodeUnknownSync(
          PostmarkStreamTypeSchema
        )(value);

        field.handleChange(nextStreamType);

        if (nextStreamType === "broadcast") {
          onSelectBroadcast();
        }
      }}
      value={streamType}
    >
      {POSTMARK_STREAM_TYPE_OPTIONS.map((option) => (
        <Radio.Item
          key={option.value}
          label={option.label}
          value={option.value}
        />
      ))}
    </Radio.Group>
  );
};

const shouldSaveAsAccountEmails = (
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

const showWebhookResetWarning = (
  named: boolean,
  connection: SavedConnection | undefined,
  guard: "mailgun" | "postmark"
) =>
  named &&
  (guard === "mailgun" ? isMailgun(connection) : isPostmark(connection));

const clearSmtpFields = (
  setField: (
    name:
      | "emailsPerMinute"
      | "host"
      | "password"
      | "port"
      | "security"
      | "signIn"
      | "username",
    value: string
  ) => void
) => {
  setField("host", "");
  setField("port", USUAL_PORT.starttls);
  setField("security", "starttls");
  setField("password", "");
  setField("username", "");
  setField("signIn", "new");
  setField("emailsPerMinute", "");
};

const clearSmtpIfChoosing = (
  chooseProvider: boolean,
  setField: Parameters<typeof clearSmtpFields>[0]
) => {
  if (chooseProvider) {
    clearSmtpFields(setField);
  }
};

const clearUntouchedSessionConfigSet = (
  appliedRef: React.RefObject<string | undefined>,
  getValue: () => string,
  setValue: (value: string) => void
) => {
  const applied = appliedRef.current;
  appliedRef.current = undefined;

  if (applied !== undefined && getValue() === applied) {
    setValue("");
  }
};

const sesCredentialPartCopy = (isRole: boolean) =>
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

const formFlagsFor = (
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

const CancelAction = ({
  href,
  onClick,
}: {
  href?: string | undefined;
  onClick?: (() => void) | undefined;
}) =>
  href === undefined ? null : (
    <LinkButton href={href} onClick={onClick} variant="secondary">
      Cancel
    </LinkButton>
  );

const senderEmailForIdentity = (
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

const PROVIDERS = [
  {
    description:
      "$0.10 per 1,000 emails. 1-click AWS setup with automatic bounce and complaint tracking.",
    label: "Amazon SES",
    recommended: true,
    systemMailerDescription:
      "Low-cost sending using an IAM access key and verified sender in your SES Region.",
    value: "ses",
  },
  {
    description:
      "Fast 2-minute setup with native Broadcast streams and automatic bounce webhooks.",
    label: "Postmark",
    recommended: false,
    systemMailerDescription:
      "Fast setup with a Server API token and transactional Message Stream.",
    value: "postmark",
  },
  {
    description:
      "Native API connection with sending domain discovery and signed webhooks.",
    label: "Mailgun",
    recommended: false,
    systemMailerDescription:
      "Send through a verified Mailgun domain in the US or EU region.",
    value: "mailgun",
  },
  {
    description:
      "API key scope discovery and automatic bounce and complaint webhooks.",
    label: "SendGrid",
    recommended: false,
    systemMailerDescription:
      "Send through a verified sender or authenticated domain with an API key.",
    value: "sendgrid",
  },
  {
    description:
      "One-click presets for Resend, Cloudflare Email, Brevo, Microsoft 365, or any custom relay.",
    label: "SMTP server",
    recommended: false,
    systemMailerDescription:
      "Any provider’s SMTP settings, such as Resend, Cloudflare Email, or your own relay.",
    value: "smtp",
  },
] as const;

const ACCOUNT_EMAIL_PROVIDER_NAME: Record<Provider, string> = {
  mailgun: "Mailgun",
  postmark: "Postmark",
  sendgrid: "SendGrid",
  ses: "Amazon SES",
  smtp: "SMTP",
};

const POSTMARK_STREAM_TYPE_OPTIONS: readonly {
  readonly label: string;
  readonly value: PostmarkStreamType;
}[] = [
  { label: "Broadcast", value: "broadcast" },
  { label: "Transactional", value: "transactional" },
];

const MAILGUN_REGION_OPTIONS: readonly {
  readonly label: string;
  readonly value: MailgunRegion;
}[] = [
  { label: "US", value: "us" },
  { label: "EU", value: "eu" },
];

const mailgunDomainChanged = (
  connection: SavedConnection | undefined,
  region: MailgunRegion,
  domain: string
) =>
  isMailgun(connection) &&
  (region !== connection.mailgun.region ||
    domain.trim().toLowerCase() !== connection.mailgun.domain);

const serverSettingsChanged = (
  savedServer: SavedServer | undefined,
  host: string,
  port: string,
  security: SmtpSecurity
) =>
  savedServer !== undefined &&
  (host.trim() !== savedServer.smtp.host ||
    Number(port) !== savedServer.smtp.port ||
    security !== savedServer.smtp.security);

const FailureBanner = ({
  error,
  message,
}: {
  error?: Error | null | undefined;
  message: string | undefined;
}) => {
  if (message === undefined) {
    return null;
  }

  return isApiErrorTag(error, "RecentSignInRequired") ? (
    <RecentSignInErrorBanner message={message} />
  ) : (
    <Banner role="alert" title={message} variant="error" />
  );
};

const WebhookResetWarning = ({ secretLabel }: { secretLabel: string }) => (
  <output className="block">
    <Banner
      description={`Saving this change resets webhook registration and clears any saved ${secretLabel}. Re-verify setup in Bounces and complaints after saving so bounces and spam complaints keep being tracked.`}
      title="Webhook registration will reset"
      variant="alert"
    />
  </output>
);

const WebhookSetupPart = ({
  children,
  nested,
  show,
}: {
  children: React.ReactNode;
  nested: boolean;
  show: boolean;
}) =>
  show ? (
    <Part
      about="Keep your sender reputation clean by suppressing addresses that bounce or complain."
      nested={nested}
      title="Bounces and complaints"
    >
      {children}
    </Part>
  ) : null;

const OptionalBlock = ({
  children,
  when,
}: {
  children: React.ReactNode;
  when: boolean;
}) => (when ? children : null);

const ProviderPickerControl = ({
  field,
  named,
  onSelect,
}: {
  field: AnyFieldApi;
  named: boolean;
  onSelect: (value: string | null | undefined) => void;
}) => {
  const currentProvider = Schema.decodeUnknownSync(ProviderSchema)(
    field.state.value
  );

  if (named) {
    return (
      <div className="flex flex-col gap-3">
        <Radio.Group
          appearance="card"
          controlPosition="start"
          onValueChange={onSelect}
          value={currentProvider}
        >
          <Radio.Legend className="sr-only">Provider</Radio.Legend>
          {PROVIDERS.map((option) => (
            <Radio.Item
              description={option.description}
              key={option.value}
              label={
                option.recommended ? (
                  <span className="flex w-full flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-kumo-strong">
                      {option.label}
                    </span>
                    <SquareChip>Recommended</SquareChip>
                  </span>
                ) : (
                  <span className="font-medium text-kumo-strong">
                    {option.label}
                  </span>
                )
              }
              value={option.value}
            />
          ))}
        </Radio.Group>
        {currentProvider === "ses" ? (
          <p className="text-sm text-pretty text-kumo-subtle">
            <strong className="font-medium text-kumo-strong">
              Still in AWS SES sandbox?
            </strong>{" "}
            Connect now to send test emails to your own verified address. Need
            to test in 60 seconds without AWS? Pick Postmark, Mailgun, or Resend
            under SMTP and switch later.
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <Radio.Group
      appearance="card"
      controlPosition="start"
      onValueChange={onSelect}
      value={currentProvider}
    >
      <Radio.Legend className="sr-only">Provider</Radio.Legend>
      {PROVIDERS.map((option) => (
        <Radio.Item
          description={option.systemMailerDescription}
          key={option.value}
          label={option.label}
          value={option.value}
        />
      ))}
    </Radio.Group>
  );
};

const pickDraftFields = (
  values: Omit<typeof ConnectionFormValues.Encoded, "fromName"> & {
    readonly fromName: string | null;
  }
) => ({
  fromEmail: values.fromEmail,
  fromName: values.fromName ?? "",
  host: values.host,
  mailgunDomain: values.mailgunDomain,
  mailgunRegion: values.mailgunRegion,
  name: values.name,
  port: values.port,
  postmarkMessageStream: values.postmarkMessageStream,
  postmarkStreamType: values.postmarkStreamType,
  provider: values.provider,
  region: values.region,
  security: values.security,
});

const resolveDraftPersistence = ({
  chooseProvider,
  connection,
  named,
  organizationId,
}: {
  readonly chooseProvider: boolean;
  readonly connection: SavedConnection | undefined;
  readonly named: boolean;
  readonly organizationId: OrganizationId | undefined;
}) => {
  const active =
    chooseProvider &&
    named &&
    connection === undefined &&
    organizationId !== undefined;

  const defaultProvider: Provider = chooseProvider && named ? "ses" : "smtp";

  return {
    defaultProvider,
    draftOrgId: active ? organizationId : undefined,
  };
};

const saveRawProviderDraft = (
  organizationId: OrganizationId,
  draftJson: string
) => {
  try {
    sessionStorage.setItem(providerDraftKey(organizationId), draftJson);

    return true;
  } catch {
    return false;
  }
};

const usePersistProviderDraft = (
  draftJson: string,
  isDirty: boolean,
  organizationId: OrganizationId | undefined
) => {
  useEffect(() => {
    if (organizationId === undefined || !isDirty) {
      return;
    }

    saveRawProviderDraft(organizationId, draftJson);
  }, [draftJson, isDirty, organizationId]);
};

const MailgunWebhookSection = ({
  field,
  inspection,
}: {
  field: AnyFieldApi;
  inspection: typeof MailgunAccountInspection.Type | undefined;
}) => (
  <div className="rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
    {inspection !== undefined && !inspection.canConfigureWebhooks ? (
      <div>
        <p className="text-sm font-medium text-kumo-strong">
          Manual webhook setup after connecting
        </p>
        <p className="mt-1 text-sm text-pretty text-kumo-subtle">
          This API key cannot configure account webhooks automatically. You can
          connect and send now, then add your Mailgun webhook URL and HTTP
          signing key from Bounces and complaints.
        </p>
      </div>
    ) : (
      <div className="flex flex-col gap-1.5">
        <Checkbox
          checked={Boolean(field.state.value)}
          label="Configure bounce and complaint webhooks automatically when connecting"
          onCheckedChange={(checked) => field.handleChange(Boolean(checked))}
        />
        <p className="text-sm text-pretty text-kumo-subtle">
          Mailquilt adds permanent failure, temporary failure, and complaint
          webhooks without overwriting existing URLs, and seals your HTTP
          webhook signing key for HMAC-SHA256 verification.
        </p>
      </div>
    )}
  </div>
);

const PostmarkWebhookCheckbox = ({ field }: { field: AnyFieldApi }) => (
  <div className="rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
    <div className="flex flex-col gap-1.5">
      <Checkbox
        checked={Boolean(field.state.value)}
        label="Configure bounce and spam complaint webhook automatically when connecting"
        onCheckedChange={(checked) => field.handleChange(Boolean(checked))}
      />
      <p className="text-sm text-pretty text-kumo-subtle">
        Mailquilt registers a Postmark webhook for Bounce and SpamComplaint
        events on this stream with a random secret header.
      </p>
    </div>
  </div>
);

const SendGridWebhookSection = ({
  field,
  inspection,
}: {
  field: AnyFieldApi;
  inspection: typeof SendGridAccountInspection.Type | undefined;
}) => (
  <div className="rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
    {inspection !== undefined && !inspection.canConfigureWebhooks ? (
      <div>
        <p className="text-sm font-medium text-kumo-strong">
          Manual webhook setup after connecting
        </p>
        <p className="mt-1 text-sm text-pretty text-kumo-subtle">
          This API key cannot configure Event Webhooks automatically. You can
          connect and send now, then add your signed webhook URL and ECDSA
          verification key from Bounces and complaints.
        </p>
      </div>
    ) : (
      <div className="flex flex-col gap-1.5">
        <Checkbox
          checked={Boolean(field.state.value)}
          label="Set up a signed Event Webhook automatically when connecting"
          onCheckedChange={(checked) => field.handleChange(Boolean(checked))}
        />
        <p className="text-sm text-pretty text-kumo-subtle">
          Mailquilt creates a dedicated Event Webhook without overwriting
          existing webhooks, enables ECDSA signing, and seals your verification
          key.
        </p>
      </div>
    )}
  </div>
);

const hasRegionChanged = (
  connection: SavedConnection | undefined,
  region: string
) => isSes(connection) && region !== connection.ses.region;

const hasPostmarkTargetChanged = (
  connection: SavedConnection | undefined,
  messageStream: string
) =>
  isPostmark(connection) &&
  messageStream.trim() !== connection.postmark.messageStream;

const useDraftInitialValues = ({
  chooseProvider,
  connection,
  named,
  organizationId,
}: {
  readonly chooseProvider: boolean;
  readonly connection: SavedConnection | undefined;
  readonly named: boolean;
  readonly organizationId: OrganizationId | undefined;
}) => {
  const { defaultProvider, draftOrgId } = resolveDraftPersistence({
    chooseProvider,
    connection,
    named,
    organizationId,
  });

  const initialValues = useMemo(
    () =>
      defaultsFor(
        connection,
        defaultProvider,
        draftOrgId === undefined ? null : readProviderDraft(draftOrgId),
        named
      ),
    [connection, defaultProvider, draftOrgId, named]
  );

  const handleCancel =
    draftOrgId === undefined ? undefined : () => clearProviderDraft(draftOrgId);

  return { draftOrgId, handleCancel, initialValues };
};

const AccountEmailsShortcutSection = ({
  checked,
  children,
  fromEmailField,
  onCheckedChange,
  provider,
}: {
  readonly checked: boolean;
  readonly children: React.ReactNode;
  readonly fromEmailField: React.ReactNode;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly provider: Provider;
}) => {
  const hintId = useId();

  return (
    <SettingsSection
      about="Applies to this entire Mailquilt instance. Account emails aren’t configured yet."
      title="Account emails"
    >
      <div className="flex flex-col gap-1.5">
        <Checkbox
          aria-describedby={hintId}
          checked={checked}
          label="Also use these credentials for Account emails"
          onCheckedChange={(next) => onCheckedChange(Boolean(next))}
        />
        <p
          className="pl-6 text-sm leading-5 text-pretty text-kumo-subtle"
          id={hintId}
        >
          Also saves this {ACCOUNT_EMAIL_PROVIDER_NAME[provider]} connection for
          Account emails (password resets, campaign pause alerts, and team
          invitations). Change anytime in Instance settings.
        </p>
        {checked ? fromEmailField : null}
      </div>
      {children}
    </SettingsSection>
  );
};

/** Whether a saved connection payload can also be used for Account emails. */
export const isAccountEmailEligible = (connection: ConnectionFormResult) =>
  connection.provider === "smtp" ||
  (connection.provider === "ses" && connection.ses.authMode === "access-key") ||
  connection.provider === "mailgun" ||
  connection.provider === "sendgrid" ||
  (connection.provider === "postmark" &&
    connection.postmark.streamType === "transactional");

const nextAccountEmailsState = (current: boolean, authMode: SesAuthMode) =>
  authMode === "iam-role" ? false : current;

const canShowAccountEmailsShortcut = (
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
    (provider === "ses" && !isSesRole) ||
    (provider === "postmark" && postmarkStreamType === "transactional"));

/**
 * A Provider Connection's settings, or, without a name or Cancel, the System
 * Mailer's settings. With `chooseProvider`, it first asks which Provider
 * the connection is, and the sections under the choice follow it: an SMTP
 * server's host, port, encryption and sign-in, or an SES account's Region and
 * access key. Editing one with saved credentials offers to keep them,
 * unless where they go changes (the server or the Region): then
 * they must be entered again, as the API requires. With `sendingRate`, it
 * asks for the most emails a minute, empty for none. Fields are checked with the same
 * rules the API uses.
 */
export const ConnectionForm = ({
  autoAddDomain = true,
  busy,
  busyLabel,
  cancelHref,
  chooseProvider = false,
  connection,
  discoveredDomain,
  failure: failureError,
  failureMessage,
  named = true,
  nested = false,
  offerAccountEmails,
  onAutoAddDomainChange,
  onDiscoveredDomain,
  onProviderChange,
  onSesSessionChange,
  onSubmit,
  organizationId,
  senderDescription,
  senderExample,
  sendingRate = false,
  submitLabel,
}: {
  /** Whether to also add a discovered Sending Domain when connecting. */
  autoAddDomain?: boolean;
  busy: boolean;
  /** The submit button's label while saving, such as "Connecting…". */
  busyLabel: string;
  /** Where Cancel goes; without it there is no Cancel. */
  cancelHref?: string;
  /** Whether it asks which Provider the connection is, as connecting one does. */
  chooseProvider?: boolean;
  connection?: SavedConnection;
  /** Discovered Sending Domain ready to add alongside the connection. */
  discoveredDomain?: DiscoveredSendingDomain | undefined;
  /** Raw error from saving, used to surface recent sign-in recovery controls. */
  failure?: Error | null | undefined;
  /** What to say when saving failed, for the Provider chosen; nothing when it didn't. */
  failureMessage: (
    provider: Provider,
    authMode?: SesAuthMode
  ) => string | undefined;
  /** Whether the server has a name of its own, as a Provider Connection does. */
  named?: boolean;
  /** Whether the form sits inside a page section, so its own sections are subsections. */
  nested?: boolean;
  /** Whether to offer reusing SMTP or access-key SES credentials for Account emails. */
  offerAccountEmails?: boolean;
  /** Toggles whether the discovered Sending Domain is added automatically. */
  onAutoAddDomainChange?: (checked: boolean) => void;
  /** Called when SES discovery finds DKIM selectors and return path for a chosen domain. */
  onDiscoveredDomain?: (domain: DiscoveredSendingDomain | undefined) => void;
  /** Called when the person chooses another Provider. */
  onProviderChange?: () => void;
  /** Called when an SES guided setup session starts, resets, or expires, so callers can clear stale submit errors. */
  onSesSessionChange?: () => void;
  onSubmit: (
    result: ConnectionFormResult,
    actions: {
      readonly clearSetupSession: (
        expectedSessionId?: ProviderSetupSessionId
      ) => void;
      readonly saveAsAccountEmails: boolean;
    }
  ) => void;
  /** Organization ID for live credential inspection and guided AWS setup sessions. */
  organizationId?: OrganizationId;
  /** Who email sent through it is from, said for the Provider chosen. */
  senderDescription: (provider: Provider) => string;
  /** A made-up sender, shown in the empty sender fields. */
  senderExample: { readonly name: string; readonly email: string };
  /** Whether it asks for a sending rate, as a Provider Connection has. */
  sendingRate?: boolean;
  submitLabel: string;
}) => {
  const { assistantOrgId, existingSesRole, saved, savedServer } = formFlagsFor(
    connection,
    organizationId
  );

  const [activePresetId, setActivePresetId] = useState<string>();
  const [setupSession, setSetupSession] = useState<SesSetupSession>();

  const [mailgunInspection, setMailgunInspection] =
    useState<typeof MailgunAccountInspection.Type>();

  const [sendGridInspection, setSendGridInspection] =
    useState<typeof SendGridAccountInspection.Type>();

  const [sessionFailure, setSessionFailure] =
    useState<SesSetupSessionFailure>();

  const [focusStartRequest, setFocusStartRequest] = useState(0);
  const [focusProviderRequest, setFocusProviderRequest] = useState(0);
  const [alsoUseForAccountEmails, setAlsoUseForAccountEmails] = useState(false);

  const setupSessionIdRef = useRef<ProviderSetupSessionId | undefined>(
    undefined
  );

  const sesSetupAreaRef = useRef<HTMLDivElement>(null);
  const providerPickerRef = useRef<HTMLDivElement>(null);
  const sessionAppliedConfigSet = useRef<string | undefined>(undefined);

  const presetApplied = useRef<PresetAppliedValues>({});

  useFocusOnRequest(focusProviderRequest, providerPickerRef);

  const clearDiscoveredDomain = useCallback(() => {
    onDiscoveredDomain?.(undefined);
  }, [onDiscoveredDomain]);

  const requestFocusStartIfNeeded = () => {
    if (sesSetupAreaRef.current?.contains(document.activeElement)) {
      setFocusStartRequest((count) => count + 1);
    }
  };

  const { draftOrgId, handleCancel, initialValues } = useDraftInitialValues({
    chooseProvider,
    connection,
    named,
    organizationId,
  });

  const form = useForm({
    defaultValues: initialValues,
    onSubmit: ({ formApi, value }) => {
      if (!busy) {
        setSessionFailure(undefined);

        const result = resultFrom(
          Schema.decodeSync(ConnectionFormValues)(value),
          setupSession,
          existingSesRole,
          named
        );

        const eligibleForAccountEmails = shouldSaveAsAccountEmails(
          result,
          offerAccountEmails,
          chooseProvider,
          nested,
          connection !== undefined
        );

        onSubmit(result, {
          clearSetupSession: (expectedSessionId) => {
            if (
              expectedSessionId !== undefined &&
              setupSessionIdRef.current !== expectedSessionId
            ) {
              return;
            }

            requestFocusStartIfNeeded();
            setupSessionIdRef.current = undefined;
            setSetupSession(undefined);
            clearUntouchedSessionConfigSet(
              sessionAppliedConfigSet,
              () => formApi.getFieldValue("configurationSetName"),
              (next) => formApi.setFieldValue("configurationSetName", next)
            );
            clearDiscoveredDomain();
          },
          saveAsAccountEmails:
            eligibleForAccountEmails && alsoUseForAccountEmails,
        });
      }
    },
  });

  const draftJson = useStore(form.store, (state) =>
    JSON.stringify(pickDraftFields(state.values))
  );

  const isFormDirty = useStore(form.store, (state) => state.isDirty);

  usePersistProviderDraft(draftJson, isFormDirty, draftOrgId);

  const clearAutoFilledConfigSet = () =>
    clearUntouchedSessionConfigSet(
      sessionAppliedConfigSet,
      () => form.getFieldValue("configurationSetName"),
      (next) => form.setFieldValue("configurationSetName", next)
    );

  const handleSesSessionExpired = (
    expiredSessionId: ProviderSetupSessionId,
    failure: SesSetupSessionFailure
  ) => {
    if (setupSessionIdRef.current !== expiredSessionId) {
      return;
    }

    requestFocusStartIfNeeded();
    setupSessionIdRef.current = undefined;
    setSetupSession(undefined);
    setSessionFailure(failure);
    clearAutoFilledConfigSet();
    clearDiscoveredDomain();
    onSesSessionChange?.();
  };

  const handleSesSessionReset = () => {
    setupSessionIdRef.current = undefined;
    setSetupSession(undefined);
    setSessionFailure(undefined);
    clearAutoFilledConfigSet();
    clearDiscoveredDomain();
    onSesSessionChange?.();
  };

  const handleStartSesSession = () => {
    setSessionFailure(undefined);
    onSesSessionChange?.();
  };

  const clearSessionFailure = () => {
    setSessionFailure(undefined);
  };

  const serverChanged = (values: typeof form.state.values) =>
    serverSettingsChanged(
      savedServer,
      values.host,
      values.port,
      values.security
    );

  const regionChanged = (values: typeof form.state.values) =>
    hasRegionChanged(connection, values.region);

  const mailgunTargetChanged = (values: typeof form.state.values) =>
    mailgunDomainChanged(
      connection,
      values.mailgunRegion,
      values.mailgunDomain
    );

  const postmarkTargetChanged = (values: typeof form.state.values) =>
    hasPostmarkTargetChanged(connection, values.postmarkMessageStream);

  const requireNewSignInIfServerChanged = () => {
    if (
      form.getFieldValue("signIn") === "keep" &&
      serverChanged(form.state.values)
    ) {
      form.setFieldValue("signIn", "new");
    }
  };

  const requireNewKeyIfRegionChanged = () => {
    if (
      !existingSesRole &&
      form.getFieldValue("accessKey") === "keep" &&
      regionChanged(form.state.values)
    ) {
      form.setFieldValue("accessKey", "new");
    }
  };

  const requireNewMailgunKeyIfTargetChanged = () => {
    if (
      form.getFieldValue("mailgunApiKeyChoice") === "keep" &&
      mailgunTargetChanged(form.state.values)
    ) {
      form.setFieldValue("mailgunApiKeyChoice", "new");
    }
  };

  const requireNewPostmarkTokenIfTargetChanged = () => {
    if (
      form.getFieldValue("postmarkTokenChoice") === "keep" &&
      postmarkTargetChanged(form.state.values)
    ) {
      form.setFieldValue("postmarkTokenChoice", "new");
    }
  };

  const sesAuthMode = sesAuthModeFor(setupSession, existingSesRole);
  const isSesRole = sesAuthMode === "iam-role";
  const showWebhooks = chooseProvider && named;

  const sesCredentialListeners = {
    onChange: clearDiscoveredDomain,
  };

  const serverListeners = {
    onChange: () => {
      requireNewSignInIfServerChanged();
      setActivePresetId(undefined);
    },
  };

  const submit = (
    <Button aria-busy={busy} type="submit" variant="primary">
      {busy ? busyLabel : submitLabel}
    </Button>
  );

  const failure = (provider: Provider) => (
    <FailureBanner
      error={failureError}
      message={failureMessage(
        provider,
        provider === "ses" ? sesAuthMode : undefined
      )}
    />
  );

  const switchToProvider = (
    provider: Provider,
    preservePresetName = false,
    field?: AnyFieldApi
  ) => {
    const applied = preservePresetName
      ? {
          emailsPerMinute: presetApplied.current.emailsPerMinute,
          username: presetApplied.current.username,
        }
      : presetApplied.current;

    clearUntouchedPresetValues(
      applied,
      (name) => form.getFieldValue(name),
      (name, nextValue) => form.setFieldValue(name, nextValue)
    );
    presetApplied.current = {};
    setActivePresetId(undefined);
    setAlsoUseForAccountEmails(false);
    setupSessionIdRef.current = undefined;
    setSetupSession(undefined);
    setMailgunInspection(undefined);
    setSendGridInspection(undefined);
    setSessionFailure(undefined);
    clearAutoFilledConfigSet();
    clearDiscoveredDomain();

    clearSmtpIfChoosing(chooseProvider, (name, nextValue) =>
      form.setFieldValue(name, nextValue)
    );

    if (field === undefined) {
      form.setFieldValue("provider", provider);
    } else {
      field.handleChange(provider);
    }

    onProviderChange?.();
  };

  const handleProviderChange = (
    field: AnyFieldApi,
    value: string | null | undefined
  ) => {
    if (value === null || value === undefined) {
      return;
    }

    switchToProvider(
      Schema.decodeUnknownSync(ProviderSchema)(value),
      false,
      field
    );
  };

  const smtpSections = (
    <>
      <Part
        about="Your provider lists these under its SMTP settings."
        nested={nested}
        title="Server"
      >
        {chooseProvider ? (
          <SmtpPresetStrip
            activePresetId={activePresetId}
            onSelect={(preset) => {
              clearUntouchedPresetValues(
                presetApplied.current,
                (name) => form.getFieldValue(name),
                (name, value) => form.setFieldValue(name, value)
              );

              const nextApplied: PresetAppliedValues = {};

              form.setFieldValue("host", preset.host);
              form.setFieldValue("port", preset.port);
              form.setFieldValue("security", preset.security);
              requireNewSignInIfServerChanged();

              if (named && form.getFieldValue("name").trim() === "") {
                form.setFieldValue("name", preset.label);
                nextApplied.name = preset.label;
              }

              if (
                preset.defaultUsername !== undefined &&
                form.getFieldValue("username").trim() === ""
              ) {
                form.setFieldValue("username", preset.defaultUsername);
                nextApplied.username = preset.defaultUsername;
              }

              if (
                sendingRate &&
                preset.recommendedRate !== undefined &&
                form.getFieldValue("emailsPerMinute").trim() === ""
              ) {
                form.setFieldValue("emailsPerMinute", preset.recommendedRate);
                nextApplied.emailsPerMinute = preset.recommendedRate;
              }

              presetApplied.current = nextApplied;
              setActivePresetId(preset.id);
            }}
            onSwitchToNative={(nativeProvider) => {
              switchToProvider(nativeProvider, true);
              setFocusProviderRequest((count) => count + 1);
            }}
          />
        ) : null}
        <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] items-start gap-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
          <form.Field
            listeners={serverListeners}
            name="host"
            validators={CHECKS.host}
          >
            {(field) => (
              <FormField
                autoCapitalize="none"
                autoComplete="off"
                className={FIELD}
                field={field}
                label="Host"
                placeholder="smtp.example.com"
                size="base"
                spellCheck={false}
              />
            )}
          </form.Field>
          <form.Field
            listeners={serverListeners}
            name="port"
            validators={{ onSubmit: ({ value }) => portIssue(value) }}
          >
            {(field) => (
              <FormField
                autoComplete="off"
                className={FIELD}
                field={field}
                inputMode="numeric"
                label="Port"
                placeholder="587"
                size="base"
              />
            )}
          </form.Field>
        </div>
        <form.Field listeners={serverListeners} name="security">
          {(field) => (
            <Radio.Group
              appearance="card"
              legend="Encryption"
              onValueChange={(value) => {
                const security =
                  Schema.decodeUnknownSync(SmtpSecuritySchema)(value);

                const port = form.getFieldValue("port").trim();

                field.handleChange(security);

                if (port === "" || USUAL_PORTS.has(port)) {
                  form.setFieldValue("port", USUAL_PORT[security]);
                }
              }}
              value={field.state.value}
            >
              {ENCRYPTION.map((option) => (
                <Radio.Item
                  description={option.description}
                  key={option.value}
                  label={option.label}
                  value={option.value}
                />
              ))}
            </Radio.Group>
          )}
        </form.Field>
      </Part>
      <Part
        about="Stored encrypted. Mailquilt never shows them again, not even to you."
        nested={nested}
        title="Sign-in"
      >
        <form.Field
          name="signIn"
          validators={{
            onSubmit: ({ fieldApi, value }) =>
              value === "keep" && serverChanged(fieldApi.form.state.values)
                ? issue(SERVER_CHANGED_MESSAGE)
                : undefined,
          }}
        >
          {(field) => <SignInChoice field={field} saved={saved} />}
        </form.Field>

        <form.Subscribe selector={(state) => state.values.signIn}>
          {(signIn) =>
            signIn === "new" ? (
              <div
                className={`grid items-start gap-5 ${nested ? "sm:grid-cols-2 sm:gap-3" : ""}`}
              >
                <form.Field
                  name="username"
                  validators={{
                    onSubmit: ({ value }) =>
                      credentialIssue(value, "Enter the username.", true),
                  }}
                >
                  {(field) => (
                    <FormField
                      autoCapitalize="none"
                      autoComplete="off"
                      className={FIELD}
                      field={field}
                      label="Username"
                      size="base"
                      spellCheck={false}
                    />
                  )}
                </form.Field>
                <form.Field
                  name="password"
                  validators={{
                    onSubmit: ({ value }) =>
                      credentialIssue(value, "Enter the password."),
                  }}
                >
                  {(field) => (
                    <PasswordField
                      autoComplete="new-password"
                      className={FIELD}
                      field={field}
                      size="base"
                    />
                  )}
                </form.Field>
              </div>
            ) : null
          }
        </form.Subscribe>
        <form.Subscribe
          selector={(state) =>
            `${state.values.host}|${state.values.port}|${state.values.security}|${state.values.signIn}|${state.values.username}|${state.values.password}`
          }
        >
          {(smtpKey) => {
            if (assistantOrgId === undefined) {
              return null;
            }

            if (form.getFieldValue("signIn") === "keep") {
              return (
                <p className="text-sm text-kumo-subtle">
                  Enter a new username and password to verify sign-in before
                  saving.
                </p>
              );
            }

            return (
              <OptionalSmtpVerify
                getValues={() => ({
                  host: form.getFieldValue("host"),
                  password: form.getFieldValue("password"),
                  port: form.getFieldValue("port"),
                  security: form.getFieldValue("security"),
                  signIn: form.getFieldValue("signIn"),
                  username: form.getFieldValue("username"),
                })}
                organizationId={assistantOrgId}
                resetKey={smtpKey}
              />
            );
          }}
        </form.Subscribe>
      </Part>
    </>
  );

  const sesCredentialCopy = sesCredentialPartCopy(isSesRole);

  const sesSections = (
    <>
      <Part
        about="The SES account Mailquilt sends through."
        nested={nested}
        title="Account"
      >
        <form.Field
          listeners={{
            onChange: () => {
              requireNewKeyIfRegionChanged();
              setupSessionIdRef.current = undefined;
              setSetupSession(undefined);
              setSessionFailure(undefined);
              clearAutoFilledConfigSet();
              clearDiscoveredDomain();
              onSesSessionChange?.();
            },
          }}
          name="region"
          validators={{
            onSubmit: ({ value }) =>
              value === "" ? issue("Choose a Region.") : undefined,
          }}
        >
          {(field) => <RegionField disabled={existingSesRole} field={field} />}
        </form.Field>
        {named && (chooseProvider || isSes(connection)) ? (
          <form.Field
            name="configurationSetName"
            validators={{
              onSubmit: ({ value }) => {
                const trimmed = value.trim();

                if (trimmed === "") {
                  return;
                }

                return isConfigurationSetName(trimmed)
                  ? undefined
                  : issue(
                      "Use only letters, numbers, hyphens and underscores (up to 64 characters)."
                    );
              },
            }}
          >
            {(field) => (
              <FormField
                autoCapitalize="none"
                autoComplete="off"
                className={FIELD}
                description="Routes SES bounces and complaints to Mailquilt automatically when set up with CloudFormation."
                field={field}
                label="Configuration set (optional)"
                placeholder="mailquilt-feedback"
                size="base"
                spellCheck={false}
              />
            )}
          </form.Field>
        ) : null}
      </Part>
      <Part
        about={sesCredentialCopy.about}
        nested={nested}
        title={sesCredentialCopy.title}
      >
        <div className="flex flex-col gap-5" ref={sesSetupAreaRef}>
          <form.Subscribe selector={(state) => state.values.fromEmail}>
            {(fromEmailValue) => {
              const atIndex = fromEmailValue.lastIndexOf("@");

              const derivedDomain =
                atIndex === -1 ? "" : fromEmailValue.slice(atIndex + 1).trim();

              return (
                <OptionalSesGuidedSetup
                  focusStartRequest={focusStartRequest}
                  getValues={() => ({
                    configurationSetName: form.getFieldValue(
                      "configurationSetName"
                    ),
                    fromEmail: form.getFieldValue("fromEmail"),
                    region: form.getFieldValue("region"),
                  })}
                  onSendingDomainChange={(nextDomain) => {
                    const current = form.getFieldValue("fromEmail").trim();
                    const trimmedDomain = nextDomain.trim();

                    if (trimmedDomain === "") {
                      form.setFieldValue("fromEmail", "");

                      return;
                    }

                    const currentLocal = current.includes("@")
                      ? current.slice(0, current.lastIndexOf("@"))
                      : "news";

                    form.setFieldValue(
                      "fromEmail",
                      `${currentLocal || "news"}@${trimmedDomain.toLowerCase()}`
                    );
                  }}
                  onSessionExpired={handleSesSessionExpired}
                  onSessionReady={(session) => {
                    const currentConfigSet = form.getFieldValue(
                      "configurationSetName"
                    );

                    const hadManualConfigSet =
                      currentConfigSet.trim() !== "" &&
                      currentConfigSet !== sessionAppliedConfigSet.current;

                    setupSessionIdRef.current = session.id;
                    setSetupSession(session);
                    setSessionFailure(undefined);
                    setAlsoUseForAccountEmails((current) =>
                      nextAccountEmailsState(current, session.authMode)
                    );

                    clearDiscoveredDomain();
                    onSesSessionChange?.();
                    sessionAppliedConfigSet.current = hadManualConfigSet
                      ? undefined
                      : session.configurationSetName;
                    form.setFieldValue(
                      "configurationSetName",
                      session.configurationSetName
                    );
                  }}
                  onSessionReset={handleSesSessionReset}
                  onStartSession={handleStartSesSession}
                  organizationId={chooseProvider ? assistantOrgId : undefined}
                  sendingDomain={derivedDomain}
                  sessionFailure={sessionFailure}
                  setupSession={setupSession}
                />
              );
            }}
          </form.Subscribe>
          {isSesRole ? (
            <form.Field
              listeners={sesCredentialListeners}
              name="roleArn"
              validators={{
                onSubmit: ({ value }) =>
                  isRoleArn(value.trim())
                    ? undefined
                    : issue(
                        "Enter an IAM role ARN like arn:aws:iam::123456789012:role/mailquilt."
                      ),
              }}
            >
              {(field) => (
                <FormField
                  autoCapitalize="none"
                  autoComplete="off"
                  className={`${FIELD} font-mono`}
                  description={roleArnDescription(existingSesRole)}
                  disabled={existingSesRole}
                  field={field}
                  label="IAM role ARN"
                  placeholder="arn:aws:iam::123456789012:role/mailquilt-ses"
                  size="base"
                  spellCheck={false}
                />
              )}
            </form.Field>
          ) : null}
        </div>
        {isSesRole ? null : (
          <>
            {isSes(connection) ? (
              <form.Field
                name="accessKey"
                validators={{
                  onSubmit: ({ fieldApi, value }) =>
                    value === "keep" &&
                    regionChanged(fieldApi.form.state.values)
                      ? issue(REGION_CHANGED_MESSAGE)
                      : undefined,
                }}
              >
                {(field) => (
                  <SavedSecretChoice field={field} legend="Saved access key" />
                )}
              </form.Field>
            ) : null}
            <form.Subscribe selector={(state) => state.values.accessKey}>
              {(accessKey) =>
                accessKey === "new" ? (
                  <div className="grid items-start gap-5">
                    <form.Field
                      listeners={sesCredentialListeners}
                      name="accessKeyId"
                      validators={{
                        onSubmit: ({ value }) =>
                          accessKeyIssue(value, "Enter the access key ID."),
                      }}
                    >
                      {(field) => (
                        <FormField
                          autoCapitalize="none"
                          autoComplete="off"
                          className={FIELD}
                          field={field}
                          label="Access key ID"
                          placeholder="AKIA…"
                          size="base"
                          spellCheck={false}
                        />
                      )}
                    </form.Field>
                    <form.Field
                      listeners={sesCredentialListeners}
                      name="secretAccessKey"
                      validators={{
                        onSubmit: ({ value }) =>
                          accessKeyIssue(value, "Enter the secret access key."),
                      }}
                    >
                      {(field) => (
                        <PasswordField
                          autoComplete="new-password"
                          className={FIELD}
                          field={field}
                          label="Secret access key"
                          size="base"
                        />
                      )}
                    </form.Field>
                  </div>
                ) : null
              }
            </form.Subscribe>
          </>
        )}
        <form.Subscribe
          selector={(state) =>
            `${state.values.accessKey}|${state.values.region}|${state.values.accessKeyId}|${state.values.secretAccessKey}|${state.values.roleArn}|${setupSession?.id ?? ""}`
          }
        >
          {(sesKey) => {
            const canVerifySes = isSesRole
              ? setupSession !== undefined
              : form.getFieldValue("accessKey") === "new";

            if (!canVerifySes) {
              return null;
            }

            return (
              <OptionalSesVerify
                getValues={() => ({
                  accessKeyId: form.getFieldValue("accessKeyId"),
                  region: form.getFieldValue("region"),
                  roleArn: form.getFieldValue("roleArn"),
                  secretAccessKey: form.getFieldValue("secretAccessKey"),
                })}
                onInspectStart={clearSessionFailure}
                onPickIdentity={(identity, discovered) => {
                  form.setFieldValue(
                    "fromEmail",
                    senderEmailForIdentity(
                      form.getFieldValue("fromEmail"),
                      identity
                    )
                  );
                  onDiscoveredDomain?.(discovered);
                }}
                onResetDiscovery={clearDiscoveredDomain}
                onSessionExpired={handleSesSessionExpired}
                organizationId={assistantOrgId}
                resetKey={sesKey}
                setupSession={setupSession}
              />
            );
          }}
        </form.Subscribe>
      </Part>
    </>
  );

  const mailgunDomainField = (
    <>
      <form.Field
        listeners={{
          onChange: () => {
            requireNewMailgunKeyIfTargetChanged();
          },
        }}
        name="mailgunDomain"
        validators={CHECKS.mailgunDomain}
      >
        {(field) => (
          <FormField
            autoCapitalize="none"
            autoComplete="off"
            className={FIELD}
            description="Must match a verified sending domain in your Mailgun account."
            field={field}
            label="Sending domain"
            placeholder="mg.example.com"
            size="base"
            spellCheck={false}
          />
        )}
      </form.Field>
      {showWebhookResetWarning(named, connection, "mailgun") ? (
        <form.Subscribe
          selector={(state) => ({
            domain: state.values.mailgunDomain,
            region: state.values.mailgunRegion,
          })}
        >
          {({ domain, region }) =>
            mailgunDomainChanged(connection, region, domain) ? (
              <WebhookResetWarning secretLabel="webhook signing key" />
            ) : null
          }
        </form.Subscribe>
      ) : null}
    </>
  );

  const mailgunSections = (
    <>
      <Part
        about={mailgunAccountAbout(chooseProvider)}
        nested={nested}
        title="Account"
      >
        <form.Field
          listeners={{
            onChange: () => {
              requireNewMailgunKeyIfTargetChanged();
              setMailgunInspection(undefined);
              clearDiscoveredDomain();
            },
          }}
          name="mailgunRegion"
        >
          {(field) => {
            const region = Schema.decodeUnknownSync(MailgunRegionSchema)(
              field.state.value
            );

            return (
              <div className="flex flex-col gap-1.5">
                <Radio.Group
                  appearance="segmented"
                  legend="Region"
                  name={field.name}
                  onValueChange={(value) =>
                    field.handleChange(
                      Schema.decodeUnknownSync(MailgunRegionSchema)(value)
                    )
                  }
                  value={region}
                >
                  {MAILGUN_REGION_OPTIONS.map((option) => (
                    <Radio.Item
                      key={option.value}
                      label={option.label}
                      value={option.value}
                    />
                  ))}
                </Radio.Group>
                <p className="text-sm text-kumo-subtle">
                  {region === "eu"
                    ? "Sends through api.eu.mailgun.net."
                    : "Sends through api.mailgun.net."}
                </p>
              </div>
            );
          }}
        </form.Field>
        <OptionalBlock when={!chooseProvider}>
          {mailgunDomainField}
        </OptionalBlock>
      </Part>
      <Part
        about="Stored encrypted. Mailquilt never shows it again, not even to you."
        nested={nested}
        title="API key"
      >
        <OptionalBlock when={isMailgun(connection)}>
          <form.Field
            name="mailgunApiKeyChoice"
            validators={{
              onSubmit: ({ fieldApi, value }) =>
                value === "keep" &&
                mailgunTargetChanged(fieldApi.form.state.values)
                  ? issue(MAILGUN_CHANGED_MESSAGE)
                  : undefined,
            }}
          >
            {(field) => (
              <SavedSecretChoice field={field} legend="Saved API key" />
            )}
          </form.Field>
        </OptionalBlock>
        <form.Subscribe selector={(state) => state.values.mailgunApiKeyChoice}>
          {(choice) =>
            choice === "new" ? (
              <>
                <form.Field
                  listeners={{
                    onChange: () => {
                      setMailgunInspection(undefined);
                      clearDiscoveredDomain();
                    },
                  }}
                  name="mailgunApiKey"
                  validators={{
                    onSubmit: ({ value }) =>
                      accessKeyIssue(value, "Enter the Mailgun API key."),
                  }}
                >
                  {(field) => (
                    <PasswordField
                      autoComplete="new-password"
                      className={FIELD}
                      field={field}
                      label="Mailgun API key"
                      size="base"
                    />
                  )}
                </form.Field>
                <form.Subscribe
                  selector={(state) =>
                    `${state.values.mailgunRegion}|${state.values.mailgunApiKey}`
                  }
                >
                  {(mailgunKey) => (
                    <OptionalMailgunVerify
                      getValues={() => ({
                        apiKey: form.getFieldValue("mailgunApiKey"),
                        domain: form.getFieldValue("mailgunDomain"),
                        region: form.getFieldValue("mailgunRegion"),
                      })}
                      onInspectionChange={setMailgunInspection}
                      onPickDomain={(picked, discovered) => {
                        form.setFieldValue("mailgunDomain", picked.domain);
                        form.setFieldValue(
                          "fromEmail",
                          senderEmailForIdentity(
                            form.getFieldValue("fromEmail"),
                            { identity: picked.domain, type: "DOMAIN" }
                          )
                        );
                        onDiscoveredDomain?.(discovered);
                      }}
                      onResetDiscovery={clearDiscoveredDomain}
                      organizationId={assistantOrgId}
                      resetKey={mailgunKey}
                    />
                  )}
                </form.Subscribe>
              </>
            ) : null
          }
        </form.Subscribe>
      </Part>
      <OptionalBlock when={chooseProvider}>
        <Part
          about={mailgunDomainAbout(assistantOrgId)}
          nested={nested}
          title="Domain"
        >
          {mailgunDomainField}
        </Part>
      </OptionalBlock>
      <WebhookSetupPart nested={nested} show={showWebhooks}>
        <form.Field name="autoConfigureWebhook">
          {(field) => (
            <MailgunWebhookSection
              field={field}
              inspection={mailgunInspection}
            />
          )}
        </form.Field>
      </WebhookSetupPart>
    </>
  );

  const postmarkSections = (
    <>
      <Part
        about="Stored encrypted. Mailquilt never shows it again, not even to you."
        nested={nested}
        title="Server API token"
      >
        <OptionalBlock when={isPostmark(connection)}>
          <form.Field
            name="postmarkTokenChoice"
            validators={{
              onSubmit: ({ fieldApi, value }) =>
                value === "keep" &&
                postmarkTargetChanged(fieldApi.form.state.values)
                  ? issue(POSTMARK_CHANGED_MESSAGE)
                  : undefined,
            }}
          >
            {(field) => (
              <SavedSecretChoice
                field={field}
                legend="Saved Server API token"
              />
            )}
          </form.Field>
        </OptionalBlock>
        <form.Subscribe selector={(state) => state.values.postmarkTokenChoice}>
          {(choice) =>
            choice === "new" ? (
              <>
                <form.Field
                  name="postmarkServerToken"
                  validators={{
                    onSubmit: ({ value }) =>
                      accessKeyIssue(
                        value,
                        "Enter the Postmark Server API token."
                      ),
                  }}
                >
                  {(field) => (
                    <PasswordField
                      autoComplete="new-password"
                      className={FIELD}
                      field={field}
                      label="Server API token"
                      size="base"
                    />
                  )}
                </form.Field>
                <form.Subscribe
                  selector={(state) => state.values.postmarkServerToken}
                >
                  {(tokenKey) => (
                    <OptionalPostmarkVerify
                      getValues={() => ({
                        messageStream: form.getFieldValue(
                          "postmarkMessageStream"
                        ),
                        serverToken: form.getFieldValue("postmarkServerToken"),
                      })}
                      onPickStream={(stream) => {
                        form.setFieldValue("postmarkMessageStream", stream.id);
                        form.setFieldValue(
                          "postmarkStreamType",
                          stream.streamType
                        );

                        if (stream.streamType === "broadcast") {
                          setAlsoUseForAccountEmails(false);
                        }

                        requireNewPostmarkTokenIfTargetChanged();
                      }}
                      organizationId={assistantOrgId}
                      resetKey={tokenKey}
                    />
                  )}
                </form.Subscribe>
              </>
            ) : null
          }
        </form.Subscribe>
      </Part>
      <Part
        about="The Postmark Message Stream Mailquilt sends through."
        nested={nested}
        title="Message stream"
      >
        <form.Field
          listeners={{
            onChange: () => {
              requireNewPostmarkTokenIfTargetChanged();
            },
          }}
          name="postmarkMessageStream"
          validators={CHECKS.postmarkMessageStream}
        >
          {(field) => (
            <FormField
              autoCapitalize="none"
              autoComplete="off"
              className={FIELD}
              {...postmarkStreamCopy(named)}
              field={field}
              label="Message stream ID"
              size="base"
              spellCheck={false}
            />
          )}
        </form.Field>
        {showWebhookResetWarning(named, connection, "postmark") ? (
          <form.Subscribe
            selector={(state) => state.values.postmarkMessageStream}
          >
            {(messageStream) =>
              hasPostmarkTargetChanged(connection, messageStream) ? (
                <WebhookResetWarning secretLabel="webhook secret" />
              ) : null
            }
          </form.Subscribe>
        ) : null}
        <OptionalBlock when={named}>
          <form.Field name="postmarkStreamType">
            {(field) => (
              <PostmarkStreamTypeField
                field={field}
                onSelectBroadcast={() => setAlsoUseForAccountEmails(false)}
              />
            )}
          </form.Field>
        </OptionalBlock>
      </Part>
      <WebhookSetupPart nested={nested} show={showWebhooks}>
        <form.Field name="autoConfigureWebhook">
          {(field) => <PostmarkWebhookCheckbox field={field} />}
        </form.Field>
      </WebhookSetupPart>
    </>
  );

  const sendGridSections = (
    <>
      <Part
        about="Stored encrypted. Mailquilt never shows it again, not even to you."
        nested={nested}
        title="API key"
      >
        <OptionalBlock when={isSendGrid(connection)}>
          <form.Field name="sendGridApiKeyChoice">
            {(field) => (
              <SavedSecretChoice field={field} legend="Saved API key" />
            )}
          </form.Field>
        </OptionalBlock>
        <form.Subscribe selector={(state) => state.values.sendGridApiKeyChoice}>
          {(choice) =>
            choice === "new" ? (
              <>
                <form.Field
                  listeners={{
                    onChange: () => {
                      setSendGridInspection(undefined);
                      clearDiscoveredDomain();
                    },
                  }}
                  name="sendGridApiKey"
                  validators={{
                    onSubmit: ({ value }) =>
                      accessKeyIssue(value, "Enter the SendGrid API key."),
                  }}
                >
                  {(field) => (
                    <PasswordField
                      autoComplete="new-password"
                      className={FIELD}
                      field={field}
                      label="SendGrid API key"
                      size="base"
                    />
                  )}
                </form.Field>
                <form.Subscribe
                  selector={(state) => state.values.sendGridApiKey}
                >
                  {(sendGridKey) => (
                    <OptionalSendGridVerify
                      getValues={() => ({
                        apiKey: form.getFieldValue("sendGridApiKey"),
                      })}
                      onInspectionChange={setSendGridInspection}
                      onPickDomain={(picked, discovered) => {
                        form.setFieldValue(
                          "fromEmail",
                          senderEmailForIdentity(
                            form.getFieldValue("fromEmail"),
                            { identity: picked.domain, type: "DOMAIN" }
                          )
                        );
                        onDiscoveredDomain?.(discovered);
                      }}
                      onResetDiscovery={clearDiscoveredDomain}
                      organizationId={assistantOrgId}
                      resetKey={sendGridKey}
                    />
                  )}
                </form.Subscribe>
              </>
            ) : null
          }
        </form.Subscribe>
      </Part>
      <WebhookSetupPart nested={nested} show={showWebhooks}>
        <form.Field name="autoConfigureWebhook">
          {(field) => (
            <SendGridWebhookSection
              field={field}
              inspection={sendGridInspection}
            />
          )}
        </form.Field>
      </WebhookSetupPart>
    </>
  );

  const sectionsByProvider: Record<Provider, React.ReactNode> = {
    mailgun: mailgunSections,
    postmark: postmarkSections,
    sendgrid: sendGridSections,
    ses: sesSections,
    smtp: smtpSections,
  };

  return (
    <form
      className={nested ? "flex flex-col gap-5" : "flex flex-col"}
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      <OptionalBlock when={chooseProvider}>
        <Part
          about="Where Mailquilt hands your email to be delivered."
          nested={nested}
          title="Provider"
        >
          <form.Field name="provider">
            {(field) => (
              <div ref={providerPickerRef}>
                <ProviderPickerControl
                  field={field}
                  named={named}
                  onSelect={(value) => handleProviderChange(field, value)}
                />
              </div>
            )}
          </form.Field>
        </Part>
      </OptionalBlock>
      <OptionalBlock when={named}>
        <Part
          about="What it’s called in Mailquilt, so you can tell connections apart."
          nested={nested}
          title="Connection"
        >
          <form.Subscribe selector={(state) => state.values.provider}>
            {(provider) => (
              <form.Field name="name" validators={CHECKS.name}>
                {(field) => (
                  <FormField
                    autoComplete="off"
                    className={FIELD}
                    field={field}
                    label="Name"
                    placeholder={NAME_EXAMPLE[provider]}
                    size="base"
                  />
                )}
              </form.Field>
            )}
          </form.Subscribe>
        </Part>
      </OptionalBlock>
      <form.Subscribe selector={(state) => state.values.provider}>
        {(provider) => sectionsByProvider[provider]}
      </form.Subscribe>
      {sendingRate ? (
        <Part
          about="Across every Campaign that sends through this connection."
          nested={nested}
          title="Sending rate"
        >
          <form.Subscribe selector={(state) => state.values.provider}>
            {(provider) => (
              <form.Field
                name="emailsPerMinute"
                validators={{ onSubmit: ({ value }) => rateIssue(value) }}
              >
                {(field) => (
                  <FormField
                    autoComplete="off"
                    className={FIELD}
                    description={RATE_DESCRIPTION[provider]}
                    field={field}
                    inputMode="numeric"
                    label="Most emails a minute (optional)"
                    placeholder={
                      provider === "ses" ? "Your account’s limit" : "No limit"
                    }
                    size="base"
                  />
                )}
              </form.Field>
            )}
          </form.Subscribe>
        </Part>
      ) : null}
      <form.Subscribe
        selector={(state) => ({
          postmarkStreamType: state.values.postmarkStreamType,
          provider: state.values.provider,
        })}
      >
        {({ postmarkStreamType, provider }) => {
          const canOfferAccountEmails = canShowAccountEmailsShortcut(
            offerAccountEmails,
            chooseProvider,
            nested,
            connection !== undefined,
            provider,
            isSesRole,
            postmarkStreamType
          );

          const formActions = (
            <>
              {named ? (
                <RecentSignInDisclosure action="Saving a provider connection" />
              ) : null}
              {failure(provider)}
              <div className="mq-form-end">
                <form.Subscribe
                  selector={(state) =>
                    Object.values(state.fieldMeta).filter(
                      (meta) => (meta?.errors.length ?? 0) > 0
                    ).length
                  }
                >
                  {(errors) =>
                    errors === 0 ? null : (
                      <p className="mr-auto text-sm text-kumo-danger">
                        Fix {errors} {errors === 1 ? "field" : "fields"} to{" "}
                        {submitLabel.toLowerCase()}.
                      </p>
                    )
                  }
                </form.Subscribe>
                {nested ? null : (
                  <CancelAction href={cancelHref} onClick={handleCancel} />
                )}
                {submit}
              </div>
            </>
          );

          return (
            <>
              <Part
                about={senderDescription(provider)}
                nested={nested}
                title="Sender"
              >
                <form.Field name="fromName" validators={CHECKS.fromName}>
                  {(field) => (
                    <FormField
                      autoComplete="off"
                      className={FIELD}
                      field={field}
                      label="From name (optional)"
                      placeholder={senderExample.name}
                      size="base"
                    />
                  )}
                </form.Field>
                <form.Field name="fromEmail" validators={CHECKS.fromEmail}>
                  {(field) => (
                    <FormField
                      autoComplete="off"
                      className={FIELD}
                      description={
                        nested ? senderDescription(provider) : undefined
                      }
                      field={field}
                      inputMode="email"
                      label="From email"
                      placeholder={senderExample.email}
                      size="base"
                      type="email"
                    />
                  )}
                </form.Field>
                <form.Subscribe selector={(state) => state.values.fromEmail}>
                  {(fromEmail) => (
                    <AutoAddDomainOption
                      checked={autoAddDomain}
                      discoveredDomain={discoveredDomain}
                      fromEmail={fromEmail}
                      onCheckedChange={onAutoAddDomainChange}
                    />
                  )}
                </form.Subscribe>
                {canOfferAccountEmails ? null : formActions}
              </Part>
              {canOfferAccountEmails ? (
                <AccountEmailsShortcutSection
                  checked={alsoUseForAccountEmails}
                  fromEmailField={
                    <form.Subscribe
                      selector={(state) => state.values.fromEmail}
                    >
                      {(fromEmail) => {
                        const trimmedFromEmail = fromEmail.trim();

                        return (
                          <p className="pl-6 text-sm leading-5 text-pretty text-kumo-subtle">
                            {trimmedFromEmail === "" ? (
                              "Uses the From email entered above for Account emails."
                            ) : (
                              <>
                                Account emails will send from{" "}
                                <strong className="font-medium text-kumo-strong">
                                  <Breakable value={trimmedFromEmail} />
                                </strong>
                                .
                              </>
                            )}
                          </p>
                        );
                      }}
                    </form.Subscribe>
                  }
                  onCheckedChange={setAlsoUseForAccountEmails}
                  provider={provider}
                >
                  {formActions}
                </AccountEmailsShortcutSection>
              ) : null}
            </>
          );
        }}
      </form.Subscribe>
    </form>
  );
};
