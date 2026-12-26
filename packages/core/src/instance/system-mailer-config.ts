import {
  DomainName,
  LettermintCredentials,
  LettermintRouteId,
  MailAddress,
  MailgunCredentials,
  MailgunRegionSchema,
  MAX_CREDENTIAL_LENGTH,
  PostmarkCredentials,
  PostmarkMessageStreamId,
  PostmarkStreamTypeSchema,
  ProviderKindSchema,
  SenderNameInput,
  SendGridCredentials,
  SesCredentials,
  SesRegion,
  SmtpCredentials,
  SmtpHost,
  SmtpPort,
  SmtpSecuritySchema,
} from "@repo/domain";
import type {
  LettermintTarget,
  MailgunTarget,
  PostmarkTarget,
  ProviderKind,
  Sender,
  SmtpServer,
  SystemMailerSesAccount,
} from "@repo/domain";
import {
  Config,
  Context,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
} from "effect";

/** Where the System Mailer sends, who from, and what credentials it uses. */
export type SystemMailerTarget =
  | {
      readonly provider: "smtp";
      readonly from: typeof Sender.Type;
      readonly smtp: typeof SmtpServer.Type;
      readonly credentials: Option.Option<typeof SmtpCredentials.Type>;
    }
  | {
      readonly provider: "ses";
      readonly from: typeof Sender.Type;
      readonly ses: typeof SystemMailerSesAccount.Type;
      readonly credentials: typeof SesCredentials.Type;
    }
  | {
      readonly provider: "mailgun";
      readonly from: typeof Sender.Type;
      readonly mailgun: typeof MailgunTarget.Type;
      readonly credentials: typeof MailgunCredentials.Type;
    }
  | {
      readonly provider: "postmark";
      readonly from: typeof Sender.Type;
      readonly postmark: typeof PostmarkTarget.Type;
      readonly credentials: typeof PostmarkCredentials.Type;
    }
  | {
      readonly provider: "sendgrid";
      readonly from: typeof Sender.Type;
      readonly credentials: typeof SendGridCredentials.Type;
    }
  | {
      readonly provider: "lettermint";
      readonly from: typeof Sender.Type;
      readonly lettermint: typeof LettermintTarget.Type;
      readonly credentials: typeof LettermintCredentials.Type;
    };

/**
 * The System Mailer set by environment variables, if any. When it is set,
 * it is the one used, and the saved one can't be changed.
 */
export class SystemMailerConfig extends Context.Service<
  SystemMailerConfig,
  Option.Option<SystemMailerTarget>
>()("@repo/core/SystemMailerConfig") {}

const VARIABLES = {
  fromEmail: "SYSTEM_MAILER_FROM_EMAIL",
  fromName: "SYSTEM_MAILER_FROM_NAME",
  host: "SYSTEM_MAILER_SMTP_HOST",
  lettermintApiToken: "SYSTEM_MAILER_LETTERMINT_API_TOKEN",
  lettermintBroadcastRoute: "SYSTEM_MAILER_LETTERMINT_BROADCAST_ROUTE",
  lettermintTransactionalRoute: "SYSTEM_MAILER_LETTERMINT_TRANSACTIONAL_ROUTE",
  mailgunApiKey: "SYSTEM_MAILER_MAILGUN_API_KEY",
  mailgunDomain: "SYSTEM_MAILER_MAILGUN_DOMAIN",
  mailgunRegion: "SYSTEM_MAILER_MAILGUN_REGION",
  password: "SYSTEM_MAILER_SMTP_PASSWORD",
  port: "SYSTEM_MAILER_SMTP_PORT",
  postmarkMessageStream: "SYSTEM_MAILER_POSTMARK_MESSAGE_STREAM",
  postmarkServerToken: "SYSTEM_MAILER_POSTMARK_SERVER_TOKEN",
  postmarkStreamType: "SYSTEM_MAILER_POSTMARK_STREAM_TYPE",
  security: "SYSTEM_MAILER_SMTP_SECURITY",
  sendgridApiKey: "SYSTEM_MAILER_SENDGRID_API_KEY",
  sesAccessKeyId: "SYSTEM_MAILER_SES_ACCESS_KEY_ID",
  sesRegion: "SYSTEM_MAILER_SES_REGION",
  sesSecretAccessKey: "SYSTEM_MAILER_SES_SECRET_ACCESS_KEY",
  username: "SYSTEM_MAILER_SMTP_USERNAME",
} as const;

const decodeSmtpCredentials = Schema.decodeUnknownOption(SmtpCredentials);

const decodeSesCredentials = Schema.decodeUnknownOption(SesCredentials);

const decodeMailgunCredentials = Schema.decodeUnknownOption(MailgunCredentials);

const decodePostmarkCredentials =
  Schema.decodeUnknownOption(PostmarkCredentials);

const decodeSendGridCredentials =
  Schema.decodeUnknownOption(SendGridCredentials);

const decodeLettermintCredentials = Schema.decodeUnknownOption(
  LettermintCredentials
);

const misconfigured = (problem: string) =>
  Effect.die(
    new Error(
      `${problem}. Set ${VARIABLES.fromEmail} (and optionally ${VARIABLES.fromName}) plus one provider: SMTP (${VARIABLES.host}, ${VARIABLES.port}, ${VARIABLES.security}), Amazon SES (${VARIABLES.sesRegion}, ${VARIABLES.sesAccessKeyId}, ${VARIABLES.sesSecretAccessKey}), Mailgun (${VARIABLES.mailgunRegion}, ${VARIABLES.mailgunDomain}, ${VARIABLES.mailgunApiKey}), Postmark (${VARIABLES.postmarkServerToken}, ${VARIABLES.postmarkMessageStream}, optional ${VARIABLES.postmarkStreamType}), SendGrid (${VARIABLES.sendgridApiKey}), or Lettermint (${VARIABLES.lettermintApiToken}, ${VARIABLES.lettermintTransactionalRoute}, optional ${VARIABLES.lettermintBroadcastRoute}). Leave them all unset to set the System Mailer on the instance settings page.`
    )
  );

const anySome = (options: readonly Option.Option<unknown>[]) =>
  options.some((value) => Option.isSome(value));

const resolveProvider = (flags: Readonly<Record<ProviderKind, boolean>>) => {
  const configured = ProviderKindSchema.literals.filter((kind) => flags[kind]);

  if (configured.length > 1) {
    return misconfigured(
      "SYSTEM_MAILER_ variables from more than one provider are set"
    );
  }

  return Effect.succeed<ProviderKind>(configured[0] ?? "smtp");
};

const envConfig = Config.all({
  fromEmail: Config.option(Config.schema(MailAddress, VARIABLES.fromEmail)),
  fromName: Config.option(Config.schema(SenderNameInput, VARIABLES.fromName)),
  host: Config.option(Config.schema(SmtpHost, VARIABLES.host)),
  lettermintApiToken: Config.option(
    Config.Redacted(VARIABLES.lettermintApiToken)
  ),
  lettermintBroadcastRoute: Config.option(
    Config.schema(LettermintRouteId, VARIABLES.lettermintBroadcastRoute)
  ),
  lettermintTransactionalRoute: Config.option(
    Config.schema(LettermintRouteId, VARIABLES.lettermintTransactionalRoute)
  ),
  mailgunApiKey: Config.option(Config.Redacted(VARIABLES.mailgunApiKey)),
  mailgunDomain: Config.option(
    Config.schema(DomainName, VARIABLES.mailgunDomain)
  ),
  mailgunRegion: Config.option(
    Config.schema(MailgunRegionSchema, VARIABLES.mailgunRegion)
  ),
  password: Config.option(Config.Redacted(VARIABLES.password)),
  port: Config.option(Config.schema(SmtpPort, VARIABLES.port)),
  postmarkMessageStream: Config.option(
    Config.schema(PostmarkMessageStreamId, VARIABLES.postmarkMessageStream)
  ),
  postmarkServerToken: Config.option(
    Config.Redacted(VARIABLES.postmarkServerToken)
  ),
  postmarkStreamType: Config.option(
    Config.schema(PostmarkStreamTypeSchema, VARIABLES.postmarkStreamType)
  ),
  security: Config.option(
    Config.schema(SmtpSecuritySchema, VARIABLES.security)
  ),
  sendgridApiKey: Config.option(Config.Redacted(VARIABLES.sendgridApiKey)),
  sesAccessKeyId: Config.option(Config.Redacted(VARIABLES.sesAccessKeyId)),
  sesRegion: Config.option(Config.schema(SesRegion, VARIABLES.sesRegion)),
  sesSecretAccessKey: Config.option(
    Config.Redacted(VARIABLES.sesSecretAccessKey)
  ),
  username: Config.option(Config.Redacted(VARIABLES.username)),
});

type RawEnvValues = Config.Success<typeof envConfig>;

const buildSesTarget = (from: typeof Sender.Type, values: RawEnvValues) => {
  if (
    Option.isNone(values.sesRegion) ||
    Option.isNone(values.sesAccessKeyId) ||
    Option.isNone(values.sesSecretAccessKey)
  ) {
    return misconfigured("Some SYSTEM_MAILER_SES_ variables are missing");
  }

  // WARNING: a Schema error quotes the value it failed on, so credentials are checked here, where the error is replaced.
  const credentials = decodeSesCredentials({
    accessKeyId: Redacted.value(values.sesAccessKeyId.value),
    secretAccessKey: Redacted.value(values.sesSecretAccessKey.value),
  });

  if (Option.isNone(credentials)) {
    return misconfigured(
      `${VARIABLES.sesAccessKeyId} and ${VARIABLES.sesSecretAccessKey} must each be 1 to ${MAX_CREDENTIAL_LENGTH} printable ASCII characters`
    );
  }

  return Effect.succeed<SystemMailerTarget>({
    credentials: credentials.value,
    from,
    provider: "ses",
    ses: { region: values.sesRegion.value },
  });
};

const buildMailgunTarget = (from: typeof Sender.Type, values: RawEnvValues) => {
  if (
    Option.isNone(values.mailgunRegion) ||
    Option.isNone(values.mailgunDomain) ||
    Option.isNone(values.mailgunApiKey)
  ) {
    return misconfigured("Some SYSTEM_MAILER_MAILGUN_ variables are missing");
  }

  // WARNING: a Schema error quotes the value it failed on, so credentials are checked here, where the error is replaced.
  const credentials = decodeMailgunCredentials({
    apiKey: Redacted.value(values.mailgunApiKey.value),
  });

  if (Option.isNone(credentials)) {
    return misconfigured(
      `${VARIABLES.mailgunApiKey} must be 1 to ${MAX_CREDENTIAL_LENGTH} printable ASCII characters`
    );
  }

  return Effect.succeed<SystemMailerTarget>({
    credentials: credentials.value,
    from,
    mailgun: {
      domain: values.mailgunDomain.value,
      region: values.mailgunRegion.value,
    },
    provider: "mailgun",
  });
};

const buildPostmarkTarget = (
  from: typeof Sender.Type,
  values: RawEnvValues
) => {
  if (
    Option.isNone(values.postmarkServerToken) ||
    Option.isNone(values.postmarkMessageStream)
  ) {
    return misconfigured("Some SYSTEM_MAILER_POSTMARK_ variables are missing");
  }

  // WARNING: a Schema error quotes the value it failed on, so credentials are checked here, where the error is replaced.
  const credentials = decodePostmarkCredentials({
    serverToken: Redacted.value(values.postmarkServerToken.value),
  });

  if (Option.isNone(credentials)) {
    return misconfigured(
      `${VARIABLES.postmarkServerToken} must be 1 to ${MAX_CREDENTIAL_LENGTH} printable ASCII characters`
    );
  }

  return Effect.succeed<SystemMailerTarget>({
    credentials: credentials.value,
    from,
    postmark: {
      messageStream: values.postmarkMessageStream.value,
      streamType: Option.getOrElse(
        values.postmarkStreamType,
        () => "transactional" as const
      ),
    },
    provider: "postmark",
  });
};

const buildSendGridTarget = (
  from: typeof Sender.Type,
  values: RawEnvValues
) => {
  if (Option.isNone(values.sendgridApiKey)) {
    return misconfigured("Some SYSTEM_MAILER_SENDGRID_ variables are missing");
  }

  // WARNING: a Schema error quotes the value it failed on, so credentials are checked here, where the error is replaced.
  const credentials = decodeSendGridCredentials({
    apiKey: Redacted.value(values.sendgridApiKey.value),
  });

  if (Option.isNone(credentials)) {
    return misconfigured(
      `${VARIABLES.sendgridApiKey} must be 1 to ${MAX_CREDENTIAL_LENGTH} printable ASCII characters`
    );
  }

  return Effect.succeed<SystemMailerTarget>({
    credentials: credentials.value,
    from,
    provider: "sendgrid",
  });
};

const buildSmtpTarget = (from: typeof Sender.Type, values: RawEnvValues) => {
  if (
    Option.isNone(values.host) ||
    Option.isNone(values.port) ||
    Option.isNone(values.security)
  ) {
    return misconfigured("Some SYSTEM_MAILER_ variables are missing");
  }

  if (Option.isSome(values.username) !== Option.isSome(values.password)) {
    return misconfigured(
      `Set both ${VARIABLES.username} and ${VARIABLES.password}, or neither`
    );
  }

  // WARNING: a Schema error quotes the value it failed on, so the credentials are checked here, where the error is replaced.
  const credentials = Option.all({
    password: values.password,
    username: values.username,
  }).pipe(
    Option.map((secrets) =>
      decodeSmtpCredentials({
        password: Redacted.value(secrets.password),
        username: Redacted.value(secrets.username),
      })
    )
  );

  if (Option.isSome(credentials) && Option.isNone(credentials.value)) {
    return misconfigured(
      `${VARIABLES.username} and ${VARIABLES.password} must each be 1 to ${MAX_CREDENTIAL_LENGTH} characters`
    );
  }

  return Effect.succeed<SystemMailerTarget>({
    credentials: Option.flatten(credentials),
    from,
    provider: "smtp",
    smtp: {
      host: values.host.value,
      port: values.port.value,
      security: values.security.value,
    },
  });
};

const buildLettermintTarget = (
  from: typeof Sender.Type,
  values: RawEnvValues
) => {
  if (
    Option.isNone(values.lettermintApiToken) ||
    Option.isNone(values.lettermintTransactionalRoute)
  ) {
    return misconfigured(
      "Some SYSTEM_MAILER_LETTERMINT_ variables are missing"
    );
  }

  // WARNING: a Schema error quotes the value it failed on, so credentials are checked here, where the error is replaced.
  const credentials = decodeLettermintCredentials({
    apiToken: Redacted.value(values.lettermintApiToken.value),
  });

  if (Option.isNone(credentials)) {
    return misconfigured(
      `${VARIABLES.lettermintApiToken} must be 1 to ${MAX_CREDENTIAL_LENGTH} printable ASCII characters`
    );
  }

  return Effect.succeed<SystemMailerTarget>({
    credentials: credentials.value,
    from,
    lettermint: {
      broadcastRoute: Option.getOrNull(values.lettermintBroadcastRoute),
      sandboxRoute: null,
      transactionalRoute: values.lettermintTransactionalRoute.value,
    },
    provider: "lettermint",
  });
};

const TARGET_BUILDERS = {
  lettermint: buildLettermintTarget,
  mailgun: buildMailgunTarget,
  postmark: buildPostmarkTarget,
  sendgrid: buildSendGridTarget,
  ses: buildSesTarget,
  smtp: buildSmtpTarget,
} as const satisfies Record<
  ProviderKind,
  (
    from: typeof Sender.Type,
    values: RawEnvValues
  ) => Effect.Effect<SystemMailerTarget>
>;

/**
 * Reads the System Mailer from `SYSTEM_MAILER_*` environment variables,
 * checked with the same rules as the settings page. With none set, there is
 * none. Some set but not the ones it needs, variables from more than one
 * provider, or a value that fails its check stops the app rather than
 * leaving account emails unsent.
 */
export const SystemMailerConfigFromEnv = Layer.effect(
  SystemMailerConfig,
  Effect.gen(function* systemMailerConfigFromEnv() {
    const values = yield* envConfig.pipe(Effect.orDie);

    if (!anySome(Object.values(values))) {
      return Option.none();
    }

    const provider = yield* resolveProvider({
      lettermint: anySome([
        values.lettermintApiToken,
        values.lettermintTransactionalRoute,
        values.lettermintBroadcastRoute,
      ]),
      mailgun: anySome([
        values.mailgunRegion,
        values.mailgunDomain,
        values.mailgunApiKey,
      ]),
      postmark: anySome([
        values.postmarkServerToken,
        values.postmarkMessageStream,
        values.postmarkStreamType,
      ]),
      sendgrid: anySome([values.sendgridApiKey]),
      ses: anySome([
        values.sesRegion,
        values.sesAccessKeyId,
        values.sesSecretAccessKey,
      ]),
      smtp: anySome([
        values.host,
        values.port,
        values.security,
        values.username,
        values.password,
      ]),
    });

    if (Option.isNone(values.fromEmail)) {
      return yield* misconfigured("Some SYSTEM_MAILER_ variables are missing");
    }

    const from = {
      email: values.fromEmail.value,
      name: Option.getOrNull(values.fromName),
    } satisfies typeof Sender.Type;

    return Option.some(yield* TARGET_BUILDERS[provider](from, values));
  })
);
