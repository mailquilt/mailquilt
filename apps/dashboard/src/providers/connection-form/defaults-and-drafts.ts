import {
  MailgunRegionSchema,
  PostmarkStreamTypeSchema,
  SmtpSecuritySchema,
} from "@repo/domain";
import type { OrganizationId, SesSetupSession } from "@repo/domain";
import { Redacted, Schema } from "effect";
import { useEffect, useMemo } from "react";

import {
  decodeDomainName,
  decodeHost,
  decodeLettermintRoute,
  decodePostmarkMessageStream,
  isLettermint,
  isMailgun,
  isPostmark,
  isSendGrid,
  isServer,
  isSes,
  ProviderSchema,
  readSuppressionSync,
  USUAL_PORT,
} from "./types-and-validation.ts";
import type {
  ConnectionFormResult,
  ConnectionFormValues,
  Provider,
  SavedConnection,
  SavedServer,
  SignIn,
} from "./types-and-validation.ts";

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

  if (isLettermint(connection)) {
    return "lettermint" as const;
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
      tenantName: "",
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
    tenantName:
      "tenantName" in connection.ses ? (connection.ses.tenantName ?? "") : "",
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

const lettermintDefaultsFor = (
  connection: SavedConnection | undefined,
  named: boolean
) => {
  if (!isLettermint(connection)) {
    return {
      lettermintBroadcastRoute: named ? "broadcast" : "",
      lettermintSandboxRoute: "",
      lettermintTokenChoice: "new" as const,
      lettermintTransactionalRoute: "default",
    };
  }

  return {
    lettermintBroadcastRoute: connection.lettermint.broadcastRoute ?? "",
    lettermintSandboxRoute: connection.lettermint.sandboxRoute ?? "",
    lettermintTokenChoice: "keep" as const,
    lettermintTransactionalRoute: connection.lettermint.transactionalRoute,
  };
};

const ProviderDraftSchema = Schema.Struct({
  fromEmail: Schema.String,
  fromName: Schema.String,
  host: Schema.String,
  lettermintBroadcastRoute: Schema.optionalKey(Schema.String),
  lettermintSandboxRoute: Schema.optionalKey(Schema.String),
  lettermintTransactionalRoute: Schema.optionalKey(Schema.String),
  mailgunDomain: Schema.String,
  mailgunRegion: MailgunRegionSchema,
  name: Schema.String,
  port: Schema.String,
  postmarkMessageStream: Schema.String,
  postmarkStreamType: PostmarkStreamTypeSchema,
  provider: ProviderSchema,
  region: Schema.String,
  security: SmtpSecuritySchema,
  tenantName: Schema.optionalKey(Schema.String),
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
    lettermintBroadcastRoute:
      draft.lettermintBroadcastRoute ?? values.lettermintBroadcastRoute,
    lettermintSandboxRoute:
      draft.lettermintSandboxRoute ?? values.lettermintSandboxRoute,
    lettermintTransactionalRoute:
      draft.lettermintTransactionalRoute ?? values.lettermintTransactionalRoute,
    mailgunDomain: draft.mailgunDomain,
    mailgunRegion: draft.mailgunRegion,
    name: draft.name,
    port: draft.port,
    postmarkMessageStream: draft.postmarkMessageStream,
    postmarkStreamType: draft.postmarkStreamType,
    provider: hasConnection ? values.provider : draft.provider,
    region: draft.region,
    security: draft.security,
    tenantName: draft.tenantName ?? values.tenantName,
  } satisfies typeof ConnectionFormValues.Encoded;
};

const isExistingApiWebhookProvider = (connection?: SavedConnection) =>
  isMailgun(connection) ||
  isPostmark(connection) ||
  isSendGrid(connection) ||
  isLettermint(connection);

const suppressionSyncDefaultsFor = (connection?: SavedConnection) => {
  const sync = readSuppressionSync(connection);

  if (sync !== null) {
    return {
      suppressionSyncEnabled: sync.enabled,
      suppressionSyncIncludeUnsubscribes: sync.includeUnsubscribes,
    };
  }

  return {
    suppressionSyncEnabled: false,
    suppressionSyncIncludeUnsubscribes: false,
  };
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
  const lettermintDefaults = lettermintDefaultsFor(connection, named);
  const suppressionSyncDefaults = suppressionSyncDefaultsFor(connection);

  const values: typeof ConnectionFormValues.Encoded = {
    accessKey: sesDefaults.accessKey,
    accessKeyId: "",
    autoConfigureWebhook: !isExistingApiWebhookProvider(connection),
    configurationSetName: sesDefaults.configurationSetName,
    emailsPerMinute: rateTextOf(connection),
    fromEmail: connection?.from.email ?? "",
    fromName: connection?.from.name ?? "",
    host: server?.smtp.host ?? "",
    lettermintApiToken: "",
    lettermintBroadcastRoute: lettermintDefaults.lettermintBroadcastRoute,
    lettermintSandboxRoute: lettermintDefaults.lettermintSandboxRoute,
    lettermintTokenChoice: lettermintDefaults.lettermintTokenChoice,
    lettermintTransactionalRoute:
      lettermintDefaults.lettermintTransactionalRoute,
    lettermintWebhookSecret: "",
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
    suppressionSyncEnabled: suppressionSyncDefaults.suppressionSyncEnabled,
    suppressionSyncIncludeUnsubscribes:
      suppressionSyncDefaults.suppressionSyncIncludeUnsubscribes,
    tenantName: sesDefaults.tenantName,
    username: "",
  };

  return withProviderDraft(values, draft, connection !== undefined);
};

interface SesRoleAccount {
  readonly authMode: "iam-role";
  configurationSetName?: string;
  readonly region: string;
  readonly roleArn: string;
  tenantName?: string | null;
}

interface SesAccessKeyAccount {
  readonly authMode: "access-key";
  configurationSetName?: string;
  readonly region: string;
  tenantName?: string | null;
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
  suppressionSync?: {
    readonly enabled: boolean;
    readonly includeUnsubscribes: boolean;
  };
}

interface SesRoleResult {
  readonly emailsPerMinute: number | null;
  readonly from: { readonly email: string; readonly name: string | null };
  readonly name: string;
  readonly provider: "ses";
  readonly ses: SesRoleAccount;
  setupSessionId?: SesSetupSession["id"];
  suppressionSync?: {
    readonly enabled: boolean;
    readonly includeUnsubscribes: boolean;
  };
}

const withOptionalSuppressionSync = <T extends object>(
  payload: T,
  suppressionSync:
    | {
        readonly enabled: boolean;
        readonly includeUnsubscribes: boolean;
      }
    | undefined
) =>
  suppressionSync === undefined ? payload : { ...payload, suppressionSync };

const suppressionSyncPayloadFor = (
  value: typeof ConnectionFormValues.Type,
  previous?: {
    readonly enabled: boolean;
    readonly includeUnsubscribes: boolean;
  }
) => {
  if (
    previous === undefined &&
    !value.suppressionSyncEnabled &&
    !value.suppressionSyncIncludeUnsubscribes
  ) {
    return;
  }

  if (
    previous !== undefined &&
    previous.enabled === value.suppressionSyncEnabled &&
    previous.includeUnsubscribes === value.suppressionSyncIncludeUnsubscribes &&
    !value.suppressionSyncEnabled &&
    !value.suppressionSyncIncludeUnsubscribes
  ) {
    return;
  }

  return {
    enabled: value.suppressionSyncEnabled,
    includeUnsubscribes: value.suppressionSyncIncludeUnsubscribes,
  };
};

const sesResultFrom = (
  basics: {
    readonly emailsPerMinute: number | null;
    readonly from: { readonly email: string; readonly name: string | null };
    readonly name: string;
  },
  value: typeof ConnectionFormValues.Type,
  setupSession?: SesSetupSession,
  existingRoleMode = false,
  previousSuppressionSync?: {
    readonly enabled: boolean;
    readonly includeUnsubscribes: boolean;
  }
) => {
  const configSet = value.configurationSetName.trim();
  const roleArn = value.roleArn.trim();
  const tenantName = value.tenantName.trim();

  const suppressionSync = suppressionSyncPayloadFor(
    value,
    previousSuppressionSync
  );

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

    if (tenantName !== "") {
      ses.tenantName = tenantName;
    }

    const result: SesRoleResult = {
      ...basics,
      provider: "ses",
      ses,
    };

    if (suppressionSync !== undefined) {
      result.suppressionSync = suppressionSync;
    }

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

  if (tenantName !== "") {
    ses.tenantName = tenantName;
  }

  const account: SesAccessKeyResult = {
    ...basics,
    provider: "ses",
    ses,
  };

  if (suppressionSync !== undefined) {
    account.suppressionSync = suppressionSync;
  }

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

const lettermintResultFrom = (
  basics: {
    readonly emailsPerMinute: number | null;
    readonly from: { readonly email: string; readonly name: string | null };
    readonly name: string;
  },
  value: typeof ConnectionFormValues.Type,
  named: boolean
) => {
  const rawBroadcast = value.lettermintBroadcastRoute.trim();
  const rawSandbox = value.lettermintSandboxRoute.trim();

  const lettermint = {
    broadcastRoute:
      rawBroadcast === "" ? null : decodeLettermintRoute(rawBroadcast),
    sandboxRoute: rawSandbox === "" ? null : decodeLettermintRoute(rawSandbox),
    transactionalRoute: decodeLettermintRoute(
      value.lettermintTransactionalRoute
    ),
  };

  const base = {
    ...basics,
    lettermint,
    provider: "lettermint" as const,
  };

  if (value.lettermintTokenChoice === "keep") {
    return base satisfies ConnectionFormResult;
  }

  const credentials = {
    apiToken: Redacted.make(value.lettermintApiToken.trim()),
  };

  const rawWebhookSecret = value.lettermintWebhookSecret.trim();

  if (named && rawWebhookSecret !== "") {
    return {
      ...base,
      credentials,
      webhookSecret: Redacted.make(rawWebhookSecret),
    } satisfies ConnectionFormResult;
  }

  return {
    ...base,
    credentials,
  } satisfies ConnectionFormResult;
};

export const resultFrom = (
  value: typeof ConnectionFormValues.Type,
  setupSession?: SesSetupSession,
  existingRoleMode = false,
  named = true,
  previousSuppressionSync?: {
    readonly enabled: boolean;
    readonly includeUnsubscribes: boolean;
  }
) => {
  const from = { email: value.fromEmail, name: value.fromName };

  const emailsPerMinute =
    value.emailsPerMinute.trim() === ""
      ? null
      : Number(value.emailsPerMinute.trim());

  const basics = { emailsPerMinute, from, name: value.name };

  const suppressionSync = suppressionSyncPayloadFor(
    value,
    previousSuppressionSync
  );

  if (value.provider === "ses") {
    return sesResultFrom(
      basics,
      value,
      setupSession,
      existingRoleMode,
      previousSuppressionSync
    );
  }

  if (value.provider === "mailgun") {
    const mailgun = {
      domain: decodeDomainName(value.mailgunDomain),
      region: value.mailgunRegion,
    };

    const base = withOptionalSuppressionSync(
      {
        ...basics,
        mailgun,
        provider: "mailgun" as const,
      },
      suppressionSync
    );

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

    const base = withOptionalSuppressionSync(
      {
        ...basics,
        postmark,
        provider: "postmark" as const,
      },
      suppressionSync
    );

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
    const base = withOptionalSuppressionSync(
      {
        ...basics,
        provider: "sendgrid" as const,
      },
      suppressionSync
    );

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

  if (value.provider === "lettermint") {
    return lettermintResultFrom(basics, value, named);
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

export interface PresetAppliedValues {
  emailsPerMinute?: string;
  name?: string;
  username?: string;
}

export const clearUntouchedPresetValues = (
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

const clearSmtpFields = (
  setField: (
    name: "host" | "password" | "port" | "security" | "signIn" | "username",
    value: string
  ) => void
) => {
  setField("host", "");
  setField("port", USUAL_PORT.starttls);
  setField("security", "starttls");
  setField("password", "");
  setField("username", "");
  setField("signIn", "new");
};

export const clearSmtpIfChoosing = (
  chooseProvider: boolean,
  setField: Parameters<typeof clearSmtpFields>[0]
) => {
  if (chooseProvider) {
    clearSmtpFields(setField);
  }
};

export const clearUntouchedSessionConfigSet = (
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

export const pickDraftFields = (
  values: Omit<typeof ConnectionFormValues.Encoded, "fromName"> & {
    readonly fromName: string | null;
  }
) => ({
  fromEmail: values.fromEmail,
  fromName: values.fromName ?? "",
  host: values.host,
  lettermintBroadcastRoute: values.lettermintBroadcastRoute,
  lettermintSandboxRoute: values.lettermintSandboxRoute,
  lettermintTransactionalRoute: values.lettermintTransactionalRoute,
  mailgunDomain: values.mailgunDomain,
  mailgunRegion: values.mailgunRegion,
  name: values.name,
  port: values.port,
  postmarkMessageStream: values.postmarkMessageStream,
  postmarkStreamType: values.postmarkStreamType,
  provider: values.provider,
  region: values.region,
  security: values.security,
  tenantName: values.tenantName,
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

export const usePersistProviderDraft = (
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

export const useDraftInitialValues = ({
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
