import {
  Badge,
  Banner,
  Button,
  Checkbox,
  LinkButton,
  Radio,
  Select,
} from "@cloudflare/kumo";
import {
  AwsRoleArn,
  CloudflareAccountId,
  MailAddress,
  MAX_CREDENTIAL_LENGTH,
  MAX_EMAILS_PER_MINUTE,
  MIN_EMAILS_PER_MINUTE,
  ProviderConnectionName,
  SenderNameInput,
  SesConfigurationSetName,
  SmtpHost,
  SmtpSecuritySchema,
} from "@repo/domain";
import type {
  CloudflareAccount,
  OrganizationId,
  ProviderSetupSessionId,
  Sender,
  SesAccount,
  SesAuthMode,
  SesSetupSession,
  SmtpSecurity,
  SmtpServer,
  SystemMailerSesAccount,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import type { AnyFieldApi } from "@tanstack/react-form";
import { Redacted, Schema } from "effect";
import { useCallback, useId, useRef, useState } from "react";

import { matchApiError, recentSignInMessage } from "../api-errors.ts";
import { PasswordField } from "../auth/password-field.tsx";
import { useFieldError } from "../forms/field-error.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { SettingsSection } from "../layout/settings-section.tsx";
import { cloudflareEmailTokenTemplateUrl } from "./cloudflare-links.ts";
import type {
  DiscoveredSendingDomain,
  SesSetupSessionFailure,
} from "./provider-assistants.tsx";
import {
  CloudflareTokenAssistant,
  SesGuidedSetupCard,
  SesVerifyAndDiscover,
  SmtpPresetStrip,
  SmtpVerifyControl,
} from "./provider-assistants.tsx";
import type { ConnectionToSave } from "./providers-api.ts";
import { SES_REGIONS, sesRegionLabel } from "./ses-regions.ts";

const SignInSchema = Schema.Literals(["keep", "new", "none"]);

const ProviderSchema = Schema.Literals(["smtp", "ses", "cloudflare"]);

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
  accountId: Schema.String,
  apiTokenChoice: AccessKeySchema,
  apiToken: Schema.String,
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

const SES_ROLE_CHANGED_MESSAGE =
  "Region and IAM role ARN can’t be changed on an IAM role connection. Connect a new SES provider to use another Region or IAM role.";

const ACCOUNT_CHANGED_MESSAGE =
  "You changed the account ID, so enter its API token again. Mailquilt only sends it to the account it was entered for.";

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

/** A Cloudflare Email account already saved, as the API shows it: its account ID, never its API token. */
export interface SavedCloudflareAccount {
  readonly name?: string;
  readonly from: typeof Sender.Type;
  readonly cloudflare: typeof CloudflareAccount.Type;
  readonly emailsPerMinute?: number | null;
}

/** A connection the form edits: an SMTP server, an SES account or a Cloudflare Email account. */
export type SavedConnection =
  | SavedServer
  | SavedSesAccount
  | SavedCloudflareAccount;

const CREDENTIALS_MESSAGE: Record<Provider, string> = {
  cloudflare: ACCOUNT_CHANGED_MESSAGE,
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

// WARNING: every rule is a field validator; TanStack skips form-level validators while any field has an error, so their errors would arrive a round later.
const CHECKS = {
  fromEmail: { onSubmit: Schema.toStandardSchemaV1(MailAddress) },
  fromName: { onSubmit: Schema.toStandardSchemaV1(SenderNameInput) },
  host: { onSubmit: Schema.toStandardSchemaV1(SmtpHost) },
  name: { onSubmit: Schema.toStandardSchemaV1(ProviderConnectionName) },
};

const isAccountId = Schema.is(CloudflareAccountId);

const isConfigurationSetName = Schema.is(SesConfigurationSetName);

const isRoleArn = Schema.is(AwsRoleArn);

const isSes = (
  connection: SavedConnection | undefined
): connection is SavedSesAccount =>
  connection !== undefined && "ses" in connection;

const isCloudflare = (
  connection: SavedConnection | undefined
): connection is SavedCloudflareAccount =>
  connection !== undefined && "cloudflare" in connection;

const isServer = (
  connection: SavedConnection | undefined
): connection is SavedServer =>
  connection !== undefined && "smtp" in connection;

const providerOf = (connection?: SavedConnection) => {
  if (isSes(connection)) {
    return "ses" satisfies Provider;
  }

  return isCloudflare(connection) ? "cloudflare" : "smtp";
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

const defaultsFor = (connection?: SavedConnection) => {
  const server = isServer(connection) ? connection : undefined;
  const sesDefaults = sesDefaultsFor(connection);
  const cloudflare = isCloudflare(connection) ? connection : undefined;

  const values: typeof ConnectionFormValues.Encoded = {
    accessKey: sesDefaults.accessKey,
    accessKeyId: "",
    accountId: cloudflare?.cloudflare.accountId ?? "",
    apiToken: "",
    apiTokenChoice: cloudflare === undefined ? "new" : "keep",
    configurationSetName: sesDefaults.configurationSetName,
    emailsPerMinute: rateTextOf(connection),
    fromEmail: connection?.from.email ?? "",
    fromName: connection?.from.name ?? "",
    host: server?.smtp.host ?? "",
    name: connection?.name ?? "",
    password: "",
    port: String(server?.smtp.port ?? USUAL_PORT.starttls),
    provider: providerOf(connection),
    region: sesDefaults.region,
    roleArn: sesDefaults.roleArn,
    secretAccessKey: "",
    security: server?.smtp.security ?? "starttls",
    signIn: signInFor(server),
    username: "",
  };

  return values;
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
  existingRoleMode = false
) => {
  const from = { email: value.fromEmail, name: value.fromName };

  const emailsPerMinute =
    value.emailsPerMinute.trim() === ""
      ? null
      : Number(value.emailsPerMinute.trim());

  const basics = { emailsPerMinute, from, name: value.name };

  if (value.provider === "cloudflare") {
    const account = {
      ...basics,
      cloudflare: { accountId: value.accountId.trim() },
      provider: "cloudflare" as const,
    };

    if (value.apiTokenChoice === "keep") {
      return account satisfies ConnectionFormResult;
    }

    return {
      ...account,
      credentials: { apiToken: Redacted.make(value.apiToken.trim()) },
    } satisfies ConnectionFormResult;
  }

  if (value.provider === "ses") {
    return sesResultFrom(basics, value, setupSession, existingRoleMode);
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
  cloudflare: "Cloudflare",
  ses: "SES",
  smtp: "Postmark",
};

const RATE_DESCRIPTION: Record<Provider, string> = {
  cloudflare:
    "Leave it empty to send as fast as Cloudflare takes them. When Cloudflare asks Mailquilt to slow down, it waits and tries again.",
  ses: "Leave it empty to keep to your SES account’s own limit, which Mailquilt reads from SES before each batch.",
  smtp: "Leave it empty to send as fast as your server takes them. Set it if your provider limits you, such as Microsoft 365’s 30 a minute.",
};

const BOUNCES_ABOUT =
  "Where receiving servers send the emails they couldn’t deliver.";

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
  onSessionExpired,
  onSessionReady,
  onSessionReset,
  onStartSession,
  organizationId,
  sessionFailure,
  setupSession,
}: Omit<Parameters<typeof SesGuidedSetupCard>[0], "organizationId"> & {
  organizationId?: OrganizationId | undefined;
}) =>
  organizationId === undefined ? null : (
    <SesGuidedSetupCard
      focusStartRequest={focusStartRequest}
      getValues={getValues}
      onSessionExpired={onSessionExpired}
      onSessionReady={onSessionReady}
      onSessionReset={onSessionReset}
      onStartSession={onStartSession}
      organizationId={organizationId}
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

const OptionalCloudflareAssistant = ({
  getValues,
  onSelectAccount,
  organizationId,
  resetKey,
}: Omit<Parameters<typeof CloudflareTokenAssistant>[0], "organizationId"> & {
  organizationId?: OrganizationId | undefined;
}) =>
  organizationId === undefined ? (
    <a
      className="self-start text-sm font-medium text-kumo-link underline decoration-kumo-line underline-offset-4 hover:text-kumo-link/80"
      href={cloudflareEmailTokenTemplateUrl()}
      rel="noopener noreferrer"
      target="_blank"
    >
      Create a scoped API token in Cloudflare ↗
    </a>
  ) : (
    <CloudflareTokenAssistant
      getValues={getValues}
      onSelectAccount={onSelectAccount}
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
  chooseProvider: boolean,
  organizationId: OrganizationId | undefined
) => {
  const savedServer = isServer(connection) ? connection : undefined;

  const existingSesRole =
    isSes(connection) &&
    "authMode" in connection.ses &&
    connection.ses.authMode === "iam-role";

  return {
    assistantOrgId: chooseProvider ? organizationId : undefined,
    existingSesRole,
    saved: savedServer?.signsIn ?? false,
    savedServer,
  };
};

const CancelAction = ({ href }: { href?: string | undefined }) =>
  href === undefined ? null : (
    <LinkButton href={href} variant="secondary">
      Cancel
    </LinkButton>
  );

const CloudflareBouncesPart = ({
  named,
  nested,
  provider,
}: {
  named: boolean;
  nested: boolean;
  provider: Provider;
}) => {
  if (!named || provider !== "cloudflare") {
    return null;
  }

  return (
    <Part about={BOUNCES_ABOUT} nested={nested} title="Bounces">
      <p className="text-sm leading-5 text-pretty text-kumo-subtle">
        Cloudflare keeps them and sends Mailquilt no bounce reports. For a while
        after an address bounces, Cloudflare won’t send to it, and Mailquilt
        records those emails as failed. To stop Campaigns to an address for
        good, Suppress it on the Suppressions page.
      </p>
    </Part>
  );
};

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

const SYSTEM_MAILER_PROVIDERS = [
  {
    description:
      "Any provider’s SMTP settings, such as Postmark, Mailgun or your own relay.",
    label: "SMTP server",
    value: "smtp",
  },
  {
    description: "Amazon SES with an IAM access key.",
    label: "Amazon SES",
    value: "ses",
  },
  {
    description: "Cloudflare’s Email Sending, with an API token.",
    label: "Cloudflare Email",
    value: "cloudflare",
  },
] as const;

const PROVIDERS = [
  {
    description:
      "With an IAM access key. Mailquilt keeps to your account’s sending limit.",
    label: "Amazon SES",
    value: "ses",
  },
  {
    description:
      "Any provider’s SMTP settings, such as Postmark, Mailgun or your own relay.",
    label: "SMTP server",
    value: "smtp",
  },
  {
    description:
      "Cloudflare’s Email Sending, with an API token. Cloudflare describes it for transactional email, such as receipts, so Campaigns through it are in beta.",
    label: (
      <span className="inline-flex flex-wrap items-center gap-2">
        Cloudflare Email <Badge variant="outline">Beta</Badge>
      </span>
    ),
    value: "cloudflare",
  },
] as const;

/**
 * A Provider Connection's settings, or, without a name or Cancel, the System
 * Mailer's SMTP server. With `chooseProvider`, it first asks which Provider
 * the connection is, and the sections under the choice follow it: an SMTP
 * server's host, port, encryption and sign-in, an SES account's Region and
 * access key, or a Cloudflare Email account's ID and API token (in beta, which
 * its choice says). Editing one with saved credentials offers to keep them,
 * unless where they go changes (the server, the Region or the account): then
 * they must be entered again, as the API requires. With `sendingRate`, it
 * asks for the most emails a minute, empty for none. A Cloudflare Email
 * account says Cloudflare keeps its bounces. Fields are checked with the same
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
  failureMessage,
  named = true,
  nested = false,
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
  /** What to say when saving failed, for the Provider chosen; nothing when it didn't. */
  failureMessage: (
    provider: Provider,
    authMode?: SesAuthMode
  ) => string | undefined;
  /** Whether the server has a name of its own, as a Provider Connection does. */
  named?: boolean;
  /** Whether the form sits inside a page section, so its own sections are subsections. */
  nested?: boolean;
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
    chooseProvider,
    organizationId
  );

  const [activePresetId, setActivePresetId] = useState<string>();
  const [setupSession, setSetupSession] = useState<SesSetupSession>();

  const [sessionFailure, setSessionFailure] =
    useState<SesSetupSessionFailure>();

  const [focusStartRequest, setFocusStartRequest] = useState(0);

  const setupSessionIdRef = useRef<ProviderSetupSessionId | undefined>(
    undefined
  );

  const sesSetupAreaRef = useRef<HTMLDivElement>(null);
  const sessionAppliedConfigSet = useRef<string | undefined>(undefined);

  const presetApplied = useRef<PresetAppliedValues>({});

  const clearDiscoveredDomain = useCallback(() => {
    onDiscoveredDomain?.(undefined);
  }, [onDiscoveredDomain]);

  const requestFocusStartIfNeeded = () => {
    if (sesSetupAreaRef.current?.contains(document.activeElement)) {
      setFocusStartRequest((count) => count + 1);
    }
  };

  const form = useForm({
    defaultValues: defaultsFor(connection),
    onSubmit: ({ formApi, value }) => {
      if (!busy) {
        setSessionFailure(undefined);
        onSubmit(
          resultFrom(
            Schema.decodeSync(ConnectionFormValues)(value),
            setupSession,
            existingSesRole
          ),
          {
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
          }
        );
      }
    },
  });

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
    savedServer !== undefined &&
    (values.host.trim() !== savedServer.smtp.host ||
      Number(values.port) !== savedServer.smtp.port ||
      values.security !== savedServer.smtp.security);

  const regionChanged = (values: typeof form.state.values) =>
    isSes(connection) && values.region !== connection.ses.region;

  const requireNewSignInIfServerChanged = () => {
    if (
      form.getFieldValue("signIn") === "keep" &&
      serverChanged(form.state.values)
    ) {
      form.setFieldValue("signIn", "new");
    }
  };

  const accountChanged = (values: typeof form.state.values) =>
    isCloudflare(connection) &&
    values.accountId.trim() !== connection.cloudflare.accountId;

  const requireNewTokenIfAccountChanged = () => {
    if (
      form.getFieldValue("apiTokenChoice") === "keep" &&
      accountChanged(form.state.values)
    ) {
      form.setFieldValue("apiTokenChoice", "new");
    }
  };

  const requireNewKeyIfRegionChanged = () => {
    if (
      existingSesRole ||
      form.getFieldValue("accessKey") !== "keep" ||
      !regionChanged(form.state.values)
    ) {
      return;
    }

    form.setFieldValue("accessKey", "new");
  };

  const sesAuthMode = sesAuthModeFor(setupSession, existingSesRole);
  const isSesRole = sesAuthMode === "iam-role";

  const sesCredentialListeners = {
    onChange: clearDiscoveredDomain,
  };

  const serverListeners = {
    onChange: () => {
      requireNewSignInIfServerChanged();
      setActivePresetId(undefined);
    },
  };

  const bouncesPart = (provider: Provider) => (
    <CloudflareBouncesPart named={named} nested={nested} provider={provider} />
  );

  const submit = (
    <Button aria-busy={busy} type="submit" variant="primary">
      {busy ? busyLabel : submitLabel}
    </Button>
  );

  const failure = (provider: Provider) => {
    const message = failureMessage(
      provider,
      provider === "ses" ? sesAuthMode : undefined
    );

    return message === undefined ? null : (
      <Banner role="alert" title={message} variant="error" />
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
          {(smtpKey) => (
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
          )}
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
          <OptionalSesGuidedSetup
            focusStartRequest={focusStartRequest}
            getValues={() => ({
              configurationSetName: form.getFieldValue("configurationSetName"),
              fromEmail: form.getFieldValue("fromEmail"),
              region: form.getFieldValue("region"),
            })}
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
            organizationId={assistantOrgId}
            sessionFailure={sessionFailure}
            setupSession={setupSession}
          />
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
            `${state.values.region}|${state.values.accessKeyId}|${state.values.secretAccessKey}|${state.values.roleArn}|${setupSession?.id ?? ""}`
          }
        >
          {(sesKey) => (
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
          )}
        </form.Subscribe>
      </Part>
    </>
  );

  const cloudflareSections = (
    <>
      <Part
        about="The Cloudflare account Mailquilt sends through. On a Workers Free plan, Cloudflare sends only to addresses verified in it."
        nested={nested}
        title="Account"
      >
        <form.Field
          listeners={{ onChange: requireNewTokenIfAccountChanged }}
          name="accountId"
          validators={{
            onSubmit: ({ value }) =>
              isAccountId(value.trim())
                ? undefined
                : issue(
                    "Enter the 32-character account ID from your Cloudflare dashboard."
                  ),
          }}
        >
          {(field) => (
            <FormField
              autoCapitalize="none"
              autoComplete="off"
              className={`${FIELD} font-mono`}
              description="The 32 letters and numbers after dash.cloudflare.com/ in your browser’s address bar, once you’re signed in."
              field={field}
              label="Account ID"
              placeholder="023e105f4ecef8ad9ca31a8372d0c353"
              size="base"
              spellCheck={false}
            />
          )}
        </form.Field>
      </Part>
      <Part
        about="With the Email Sending Write permission for this account. Stored encrypted. Mailquilt never shows it again, not even to you."
        nested={nested}
        title="API token"
      >
        {isCloudflare(connection) ? (
          <form.Field
            name="apiTokenChoice"
            validators={{
              onSubmit: ({ fieldApi, value }) =>
                value === "keep" && accountChanged(fieldApi.form.state.values)
                  ? issue(ACCOUNT_CHANGED_MESSAGE)
                  : undefined,
            }}
          >
            {(field) => (
              <SavedSecretChoice field={field} legend="Saved API token" />
            )}
          </form.Field>
        ) : null}
        <form.Subscribe selector={(state) => state.values.apiTokenChoice}>
          {(choice) =>
            choice === "new" ? (
              <div className="flex flex-col gap-4">
                <form.Field
                  name="apiToken"
                  validators={{
                    onSubmit: ({ value }) =>
                      accessKeyIssue(value, "Enter the API token."),
                  }}
                >
                  {(field) => (
                    <PasswordField
                      autoComplete="new-password"
                      className={FIELD}
                      field={field}
                      label="API token"
                      size="base"
                    />
                  )}
                </form.Field>
                <form.Subscribe
                  selector={(state) =>
                    `${state.values.accountId}|${state.values.apiToken}`
                  }
                >
                  {(cfKey) => (
                    <OptionalCloudflareAssistant
                      getValues={() => ({
                        accountId: form.getFieldValue("accountId"),
                        apiToken: form.getFieldValue("apiToken"),
                      })}
                      onSelectAccount={(accountId) =>
                        form.setFieldValue("accountId", accountId)
                      }
                      organizationId={assistantOrgId}
                      resetKey={cfKey}
                    />
                  )}
                </form.Subscribe>
              </div>
            ) : null
          }
        </form.Subscribe>
      </Part>
    </>
  );

  const sectionsFor = (provider: Provider) => {
    if (provider === "cloudflare") {
      return cloudflareSections;
    }

    return provider === "ses" ? sesSections : smtpSections;
  };

  return (
    <form
      className={nested ? "flex flex-col gap-5" : "flex flex-col"}
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      {chooseProvider ? (
        <Part
          about="Where Mailquilt hands your email to be delivered."
          nested={nested}
          title="Provider"
        >
          <form.Field name="provider">
            {(field) => (
              <Radio.Group
                appearance="card"
                legend="Provider"
                onValueChange={(value) => {
                  const provider =
                    Schema.decodeUnknownSync(ProviderSchema)(value);

                  clearUntouchedPresetValues(
                    presetApplied.current,
                    (name) => form.getFieldValue(name),
                    (name, nextValue) => form.setFieldValue(name, nextValue)
                  );
                  presetApplied.current = {};
                  setActivePresetId(undefined);
                  setupSessionIdRef.current = undefined;
                  setSetupSession(undefined);
                  setSessionFailure(undefined);
                  clearAutoFilledConfigSet();
                  clearDiscoveredDomain();
                  field.handleChange(provider);
                  onProviderChange?.();
                }}
                value={field.state.value}
              >
                {(named ? PROVIDERS : SYSTEM_MAILER_PROVIDERS).map((option) => (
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
      ) : null}
      {named ? (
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
      ) : null}
      <form.Subscribe selector={(state) => state.values.provider}>
        {(provider) => sectionsFor(provider)}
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
      <form.Subscribe selector={(state) => state.values.provider}>
        {(provider) => bouncesPart(provider)}
      </form.Subscribe>
      <form.Subscribe selector={(state) => state.values.provider}>
        {(provider) => (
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
                  description={nested ? senderDescription(provider) : undefined}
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
            {failure(provider)}
            {nested ? (
              <div className="flex justify-end">{submit}</div>
            ) : (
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
                <CancelAction href={cancelHref} />
                {submit}
              </div>
            )}
          </Part>
        )}
      </form.Subscribe>
    </form>
  );
};
