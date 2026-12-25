import { Config, Context, Effect, Layer, Option, Redacted } from "effect";

const DEFAULT_ROLE_TEMPLATE_URL =
  "https://mailquilt-public-assets.s3.ap-southeast-2.amazonaws.com/cfn/v1/mailquilt-ses-role-v1.yaml";

const DEFAULT_USER_TEMPLATE_URL =
  "https://mailquilt-public-assets.s3.ap-southeast-2.amazonaws.com/cfn/v1/mailquilt-ses-user-v1.yaml";

const AWS_ACCOUNT_ID = /^\d{12}$/u;

const HTTPS_URL = /^https:\/\/[^\s]+$/u;

/** AWS credentials Mailquilt uses on hosted installs to call `sts:AssumeRole`. */
export interface HostedAwsCredentials {
  readonly accessKeyId: Redacted.Redacted<string>;
  readonly secretAccessKey: Redacted.Redacted<string>;
}

/**
 * Port: deployment settings for guided Amazon SES CloudFormation setup and
 * hosted cross-account `sts:AssumeRole`.
 */
export class SesSetupConfig extends Context.Service<
  SesSetupConfig,
  {
    readonly hostedAwsAccountId: Option.Option<string>;
    readonly hostedAwsCredentials: Option.Option<HostedAwsCredentials>;
    readonly roleTemplateUrl: string;
    readonly userTemplateUrl: string;
  }
>()("@repo/core/SesSetupConfig") {}

const optionalTrimmed = (name: string) =>
  Config.String(name).pipe(
    Config.option,
    Config.map(
      Option.flatMap((value) => {
        const trimmed = value.trim();

        return trimmed === "" ? Option.none() : Option.some(trimmed);
      })
    )
  );

const optionalRedacted = (name: string) =>
  Config.Redacted(name).pipe(
    Config.option,
    Config.map(
      Option.flatMap((value) => {
        const trimmed = Redacted.value(value).trim();

        return trimmed === ""
          ? Option.none()
          : Option.some(Redacted.make(trimmed));
      })
    )
  );

/**
 * Reads optional AWS CloudFormation template URLs and hosted IAM Role
 * (`sts:AssumeRole`) settings from the environment. Half-configured hosted
 * credentials or a malformed AWS account ID or template URL stops boot early.
 */
export const SesSetupConfigFromEnv = Layer.effect(
  SesSetupConfig,
  Effect.gen(function* readSesSetupConfig() {
    const accountId = yield* optionalTrimmed("HOSTED_AWS_ACCOUNT_ID");
    const accessKeyId = yield* optionalRedacted("HOSTED_AWS_ACCESS_KEY_ID");

    const secretAccessKey = yield* optionalRedacted(
      "HOSTED_AWS_SECRET_ACCESS_KEY"
    );

    const roleTemplateUrl = Option.getOrElse(
      yield* optionalTrimmed("SES_CFN_ROLE_TEMPLATE_URL"),
      () => DEFAULT_ROLE_TEMPLATE_URL
    );

    const userTemplateUrl = Option.getOrElse(
      yield* optionalTrimmed("SES_CFN_USER_TEMPLATE_URL"),
      () => DEFAULT_USER_TEMPLATE_URL
    );

    if (!HTTPS_URL.test(roleTemplateUrl)) {
      return yield* Effect.fail(
        new Error("SES_CFN_ROLE_TEMPLATE_URL must be an https:// URL.")
      );
    }

    if (!HTTPS_URL.test(userTemplateUrl)) {
      return yield* Effect.fail(
        new Error("SES_CFN_USER_TEMPLATE_URL must be an https:// URL.")
      );
    }

    if (Option.isSome(accountId) && !AWS_ACCOUNT_ID.test(accountId.value)) {
      return yield* Effect.fail(
        new Error("HOSTED_AWS_ACCOUNT_ID must be a 12-digit AWS account ID.")
      );
    }

    const hasAccountId = Option.isSome(accountId);
    const hasAccessKeyId = Option.isSome(accessKeyId);
    const hasSecretAccessKey = Option.isSome(secretAccessKey);

    if (
      hasAccountId !== hasAccessKeyId ||
      hasAccessKeyId !== hasSecretAccessKey
    ) {
      return yield* Effect.fail(
        new Error(
          "Set HOSTED_AWS_ACCOUNT_ID, HOSTED_AWS_ACCESS_KEY_ID, and HOSTED_AWS_SECRET_ACCESS_KEY together, or leave all three unset."
        )
      );
    }

    const hostedAwsCredentials =
      Option.isSome(accessKeyId) && Option.isSome(secretAccessKey)
        ? Option.some({
            accessKeyId: accessKeyId.value,
            secretAccessKey: secretAccessKey.value,
          } satisfies HostedAwsCredentials)
        : Option.none<HostedAwsCredentials>();

    return {
      hostedAwsAccountId: accountId,
      hostedAwsCredentials,
      roleTemplateUrl,
      userTemplateUrl,
    };
  })
);

/** Default self-hosted SES setup config (IAM User CloudFormation template, no hosted AssumeRole). */
export const sesSetupConfigLayer = (
  overrides: {
    readonly hostedAwsAccountId?: Option.Option<string>;
    readonly hostedAwsCredentials?: Option.Option<HostedAwsCredentials>;
    readonly roleTemplateUrl?: string;
    readonly userTemplateUrl?: string;
  } = {}
) =>
  Layer.succeed(SesSetupConfig, {
    hostedAwsAccountId: overrides.hostedAwsAccountId ?? Option.none(),
    hostedAwsCredentials: overrides.hostedAwsCredentials ?? Option.none(),
    roleTemplateUrl: overrides.roleTemplateUrl ?? DEFAULT_ROLE_TEMPLATE_URL,
    userTemplateUrl: overrides.userTemplateUrl ?? DEFAULT_USER_TEMPLATE_URL,
  });
