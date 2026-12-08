import {
  CloudflareAccountId,
  CloudflareCredentials,
  MailAddress,
  MAX_CREDENTIAL_LENGTH,
  SenderNameInput,
  SesCredentials,
  SesRegion,
  SmtpCredentials,
  SmtpHost,
  SmtpPort,
  SmtpSecuritySchema,
} from "@repo/domain";
import type {
  CloudflareAccount,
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
      readonly provider: "cloudflare";
      readonly from: typeof Sender.Type;
      readonly cloudflare: typeof CloudflareAccount.Type;
      readonly credentials: typeof CloudflareCredentials.Type;
    };

/**
 * The System Mailer set by environment variables, if any. When it is set,
 * it is the one used, and the saved one can't be changed.
 */
export class SystemMailerConfig extends Context.Service<
  SystemMailerConfig,
  Option.Option<SystemMailerTarget>
>()("@repo/core/SystemMailerConfig") {}

const SystemMailerProviderSchema = Schema.Literals([
  "smtp",
  "ses",
  "cloudflare",
]);

type SystemMailerProvider = typeof SystemMailerProviderSchema.Type;

const VARIABLES = {
  cloudflareAccountId: "SYSTEM_MAILER_CLOUDFLARE_ACCOUNT_ID",
  cloudflareApiToken: "SYSTEM_MAILER_CLOUDFLARE_API_TOKEN",
  fromEmail: "SYSTEM_MAILER_FROM_EMAIL",
  fromName: "SYSTEM_MAILER_FROM_NAME",
  host: "SYSTEM_MAILER_SMTP_HOST",
  password: "SYSTEM_MAILER_SMTP_PASSWORD",
  port: "SYSTEM_MAILER_SMTP_PORT",
  provider: "SYSTEM_MAILER_PROVIDER",
  security: "SYSTEM_MAILER_SMTP_SECURITY",
  sesAccessKeyId: "SYSTEM_MAILER_SES_ACCESS_KEY_ID",
  sesRegion: "SYSTEM_MAILER_SES_REGION",
  sesSecretAccessKey: "SYSTEM_MAILER_SES_SECRET_ACCESS_KEY",
  username: "SYSTEM_MAILER_SMTP_USERNAME",
} as const;

const decodeSmtpCredentials = Schema.decodeUnknownOption(SmtpCredentials);

const decodeSesCredentials = Schema.decodeUnknownOption(SesCredentials);

const decodeCloudflareCredentials = Schema.decodeUnknownOption(
  CloudflareCredentials
);

const misconfigured = (problem: string) =>
  Effect.die(
    new Error(
      `${problem}. Set ${VARIABLES.fromEmail} (and optionally ${VARIABLES.fromName}) plus either SMTP (${VARIABLES.host}, ${VARIABLES.port}, ${VARIABLES.security}), Amazon SES (${VARIABLES.sesRegion}, ${VARIABLES.sesAccessKeyId}, ${VARIABLES.sesSecretAccessKey}), or Cloudflare Email (${VARIABLES.cloudflareAccountId}, ${VARIABLES.cloudflareApiToken}), optionally naming ${VARIABLES.provider} (smtp, ses or cloudflare). Leave them all unset to set the System Mailer on the instance settings page.`
    )
  );

const anySome = (options: readonly Option.Option<unknown>[]) =>
  options.some((value) => Option.isSome(value));

const resolveProvider = (
  explicit: Option.Option<SystemMailerProvider>,
  hasSmtp: boolean,
  hasSes: boolean,
  hasCloudflare: boolean
) => {
  const providerCount =
    Number(hasSmtp) + Number(hasSes) + Number(hasCloudflare);

  if (providerCount > 1) {
    return misconfigured(
      "SYSTEM_MAILER_ variables from more than one provider are set"
    );
  }

  if (Option.isSome(explicit)) {
    const chosen = explicit.value;

    if (
      (chosen === "smtp" && (hasSes || hasCloudflare)) ||
      (chosen === "ses" && (hasSmtp || hasCloudflare)) ||
      (chosen === "cloudflare" && (hasSmtp || hasSes))
    ) {
      return misconfigured(
        `SYSTEM_MAILER_ variables do not match ${VARIABLES.provider}=${chosen}`
      );
    }

    return Effect.succeed(chosen);
  }

  if (hasSes) {
    return Effect.succeed<SystemMailerProvider>("ses");
  }

  if (hasCloudflare) {
    return Effect.succeed<SystemMailerProvider>("cloudflare");
  }

  return Effect.succeed<SystemMailerProvider>("smtp");
};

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
    const values = yield* Config.all({
      cloudflareAccountId: Config.option(
        Config.schema(CloudflareAccountId, VARIABLES.cloudflareAccountId)
      ),
      cloudflareApiToken: Config.option(
        Config.Redacted(VARIABLES.cloudflareApiToken)
      ),
      fromEmail: Config.option(Config.schema(MailAddress, VARIABLES.fromEmail)),
      fromName: Config.option(
        Config.schema(SenderNameInput, VARIABLES.fromName)
      ),
      host: Config.option(Config.schema(SmtpHost, VARIABLES.host)),
      password: Config.option(Config.Redacted(VARIABLES.password)),
      port: Config.option(Config.schema(SmtpPort, VARIABLES.port)),
      provider: Config.option(
        Config.schema(SystemMailerProviderSchema, VARIABLES.provider)
      ),
      security: Config.option(
        Config.schema(SmtpSecuritySchema, VARIABLES.security)
      ),
      sesAccessKeyId: Config.option(Config.Redacted(VARIABLES.sesAccessKeyId)),
      sesRegion: Config.option(Config.schema(SesRegion, VARIABLES.sesRegion)),
      sesSecretAccessKey: Config.option(
        Config.Redacted(VARIABLES.sesSecretAccessKey)
      ),
      username: Config.option(Config.Redacted(VARIABLES.username)),
    }).pipe(Effect.orDie);

    if (!anySome(Object.values(values))) {
      return Option.none();
    }

    const hasSmtp = anySome([
      values.host,
      values.port,
      values.security,
      values.username,
      values.password,
    ]);

    const hasSes = anySome([
      values.sesRegion,
      values.sesAccessKeyId,
      values.sesSecretAccessKey,
    ]);

    const hasCloudflare = anySome([
      values.cloudflareAccountId,
      values.cloudflareApiToken,
    ]);

    const provider = yield* resolveProvider(
      values.provider,
      hasSmtp,
      hasSes,
      hasCloudflare
    );

    if (Option.isNone(values.fromEmail)) {
      return yield* misconfigured("Some SYSTEM_MAILER_ variables are missing");
    }

    const from = {
      email: values.fromEmail.value,
      name: Option.getOrNull(values.fromName),
    } satisfies typeof Sender.Type;

    if (provider === "ses") {
      if (
        Option.isNone(values.sesRegion) ||
        Option.isNone(values.sesAccessKeyId) ||
        Option.isNone(values.sesSecretAccessKey)
      ) {
        return yield* misconfigured(
          "Some SYSTEM_MAILER_SES_ variables are missing"
        );
      }

      // WARNING: a Schema error quotes the value it failed on, so credentials are checked here, where the error is replaced.
      const credentials = decodeSesCredentials({
        accessKeyId: Redacted.value(values.sesAccessKeyId.value),
        secretAccessKey: Redacted.value(values.sesSecretAccessKey.value),
      });

      if (Option.isNone(credentials)) {
        return yield* misconfigured(
          `${VARIABLES.sesAccessKeyId} and ${VARIABLES.sesSecretAccessKey} must each be 1 to ${MAX_CREDENTIAL_LENGTH} printable ASCII characters`
        );
      }

      return Option.some<SystemMailerTarget>({
        credentials: credentials.value,
        from,
        provider: "ses",
        ses: { region: values.sesRegion.value },
      });
    }

    if (provider === "cloudflare") {
      if (
        Option.isNone(values.cloudflareAccountId) ||
        Option.isNone(values.cloudflareApiToken)
      ) {
        return yield* misconfigured(
          "Some SYSTEM_MAILER_CLOUDFLARE_ variables are missing"
        );
      }

      // WARNING: a Schema error quotes the value it failed on, so credentials are checked here, where the error is replaced.
      const credentials = decodeCloudflareCredentials({
        apiToken: Redacted.value(values.cloudflareApiToken.value),
      });

      if (Option.isNone(credentials)) {
        return yield* misconfigured(
          `${VARIABLES.cloudflareApiToken} must be 1 to ${MAX_CREDENTIAL_LENGTH} printable ASCII characters`
        );
      }

      return Option.some<SystemMailerTarget>({
        cloudflare: { accountId: values.cloudflareAccountId.value },
        credentials: credentials.value,
        from,
        provider: "cloudflare",
      });
    }

    if (
      Option.isNone(values.host) ||
      Option.isNone(values.port) ||
      Option.isNone(values.security)
    ) {
      return yield* misconfigured("Some SYSTEM_MAILER_ variables are missing");
    }

    if (Option.isSome(values.username) !== Option.isSome(values.password)) {
      return yield* misconfigured(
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
      return yield* misconfigured(
        `${VARIABLES.username} and ${VARIABLES.password} must each be 1 to ${MAX_CREDENTIAL_LENGTH} characters`
      );
    }

    return Option.some<SystemMailerTarget>({
      credentials: Option.flatten(credentials),
      from,
      provider: "smtp",
      smtp: {
        host: values.host.value,
        port: values.port.value,
        security: values.security.value,
      },
    });
  })
);
