import type {
  CredentialsRequired,
  LettermintCredentials,
  LettermintTarget,
  MailgunCredentials,
  MailgunTarget,
  PostmarkCredentials,
  PostmarkTarget,
  Sender,
  SendGridCredentials,
  SesCredentials,
  SetupClosed,
  SignUpPolicy,
  SmtpCredentials,
  SmtpServer,
  SystemMailerSesAccount,
  SystemMailerSettings,
  UserId,
} from "@repo/domain";
import {
  DEFAULT_SECURITY_LOG_RETENTION_DAYS,
  InstanceAdminRequired,
  InstanceSettings,
  InstanceStatus,
  SystemMailerFromEnvironment,
  TelemetryDisabledByEnvironment,
} from "@repo/domain";
import { Context, Effect, Option } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { Storage, storageBackendOf } from "../images/storage.ts";
import {
  captureTelemetry,
  notifyTelemetryInstanceState,
  Telemetry,
} from "../observability/telemetry-port.ts";
import type { TelemetryInstanceState } from "../observability/telemetry-port.ts";
import { SecurityLogRetention } from "../security/security-log-retention.ts";
import { InstanceAdmin } from "./instance-admin.ts";
import { SystemMailerConfig } from "./system-mailer-config.ts";
import type { SystemMailerTarget } from "./system-mailer-config.ts";

/** The install's first account, made by first-run setup. */
export interface NewInstanceAdmin {
  readonly name: string;
  /** Lowercased, as Better Auth stores and looks up addresses. */
  readonly email: string;
  /** The password, already hashed the way Better Auth checks it at sign-in. */
  readonly passwordHash: string;
  /** Whether anonymous server-side usage telemetry is enabled (default `true`). */
  readonly telemetryEnabled?: boolean | undefined;
}

/** A saved System Mailer, as the instance admin sees it: no credentials. */
export type SavedSystemMailer =
  | {
      readonly provider: "smtp";
      readonly from: typeof Sender.Type;
      readonly smtp: typeof SmtpServer.Type;
      readonly signsIn: boolean;
    }
  | {
      readonly provider: "ses";
      readonly from: typeof Sender.Type;
      readonly ses: typeof SystemMailerSesAccount.Type;
    }
  | {
      readonly provider: "mailgun";
      readonly from: typeof Sender.Type;
      readonly mailgun: typeof MailgunTarget.Type;
    }
  | {
      readonly provider: "postmark";
      readonly from: typeof Sender.Type;
      readonly postmark: typeof PostmarkTarget.Type;
    }
  | {
      readonly provider: "sendgrid";
      readonly from: typeof Sender.Type;
    }
  | {
      readonly provider: "lettermint";
      readonly from: typeof Sender.Type;
      readonly lettermint: typeof LettermintTarget.Type;
    };

/**
 * New System Mailer settings. `credentials` is `"keep"` to keep the saved
 * ones, or the new ones (`None` for an SMTP server that needs no sign-in).
 */
export type SystemMailerChanges =
  | {
      readonly provider: "smtp";
      readonly from: typeof Sender.Type;
      readonly smtp: typeof SmtpServer.Type;
      readonly credentials: "keep" | Option.Option<typeof SmtpCredentials.Type>;
    }
  | {
      readonly provider: "ses";
      readonly from: typeof Sender.Type;
      readonly ses: typeof SystemMailerSesAccount.Type;
      readonly credentials: "keep" | typeof SesCredentials.Type;
    }
  | {
      readonly provider: "mailgun";
      readonly from: typeof Sender.Type;
      readonly mailgun: typeof MailgunTarget.Type;
      readonly credentials: "keep" | typeof MailgunCredentials.Type;
    }
  | {
      readonly provider: "postmark";
      readonly from: typeof Sender.Type;
      readonly postmark: typeof PostmarkTarget.Type;
      readonly credentials: "keep" | typeof PostmarkCredentials.Type;
    }
  | {
      readonly provider: "sendgrid";
      readonly from: typeof Sender.Type;
      readonly credentials: "keep" | typeof SendGridCredentials.Type;
    }
  | {
      readonly provider: "lettermint";
      readonly from: typeof Sender.Type;
      readonly lettermint: typeof LettermintTarget.Type;
      readonly credentials: "keep" | typeof LettermintCredentials.Type;
    };

const settingsFromTarget = (target: SystemMailerTarget) => {
  if (target.provider === "ses") {
    return {
      from: target.from,
      provider: "ses" as const,
      ses: target.ses,
      source: "environment" as const,
    } satisfies SystemMailerSettings;
  }

  if (target.provider === "mailgun") {
    return {
      from: target.from,
      mailgun: target.mailgun,
      provider: "mailgun" as const,
      source: "environment" as const,
    } satisfies SystemMailerSettings;
  }

  if (target.provider === "postmark") {
    return {
      from: target.from,
      postmark: target.postmark,
      provider: "postmark" as const,
      source: "environment" as const,
    } satisfies SystemMailerSettings;
  }

  if (target.provider === "sendgrid") {
    return {
      from: target.from,
      provider: "sendgrid" as const,
      source: "environment" as const,
    } satisfies SystemMailerSettings;
  }

  if (target.provider === "lettermint") {
    return {
      from: target.from,
      lettermint: target.lettermint,
      provider: "lettermint" as const,
      source: "environment" as const,
    } satisfies SystemMailerSettings;
  }

  return {
    from: target.from,
    provider: "smtp" as const,
    signsIn: Option.isSome(target.credentials),
    smtp: target.smtp,
    source: "environment" as const,
  } satisfies SystemMailerSettings;
};

const settingsFromSaved = (saved: SavedSystemMailer) => {
  if (saved.provider === "ses") {
    return {
      from: saved.from,
      provider: "ses" as const,
      ses: saved.ses,
      source: "settings" as const,
    } satisfies SystemMailerSettings;
  }

  if (saved.provider === "mailgun") {
    return {
      from: saved.from,
      mailgun: saved.mailgun,
      provider: "mailgun" as const,
      source: "settings" as const,
    } satisfies SystemMailerSettings;
  }

  if (saved.provider === "postmark") {
    return {
      from: saved.from,
      postmark: saved.postmark,
      provider: "postmark" as const,
      source: "settings" as const,
    } satisfies SystemMailerSettings;
  }

  if (saved.provider === "sendgrid") {
    return {
      from: saved.from,
      provider: "sendgrid" as const,
      source: "settings" as const,
    } satisfies SystemMailerSettings;
  }

  if (saved.provider === "lettermint") {
    return {
      from: saved.from,
      lettermint: saved.lettermint,
      provider: "lettermint" as const,
      source: "settings" as const,
    } satisfies SystemMailerSettings;
  }

  return {
    from: saved.from,
    provider: "smtp" as const,
    signsIn: saved.signsIn,
    smtp: saved.smtp,
    source: "settings" as const,
  } satisfies SystemMailerSettings;
};

/** Port: the install itself, its instance admin and its settings. */
export class Instance extends Context.Service<
  Instance,
  {
    /** Whether first-run setup has made the instance admin, who may sign up, and whether a saved System Mailer is configured. */
    readonly status: Effect.Effect<{
      readonly setUp: boolean;
      readonly signUp: SignUpPolicy;
      readonly hasSystemMailer: boolean;
    }>;
    /**
     * Makes the instance admin and closes setup for good, in one
     * transaction, so of two setups at once only one succeeds. Fails with
     * `SetupClosed` once setup has run.
     */
    readonly setUp: (
      admin: NewInstanceAdmin
    ) => Effect.Effect<TelemetryInstanceState, SetupClosed>;
    /** Persisted anonymous telemetry ID and toggle on the singleton `instance` row, or `None` before setup. */
    readonly telemetryState: Effect.Effect<
      Option.Option<TelemetryInstanceState>
    >;
    readonly isAdmin: (user: UserId) => Effect.Effect<boolean>;
    readonly setSignUp: (
      policy: SignUpPolicy
    ) => Effect.Effect<void, never, InstanceAdmin>;
    /** Saves the install's anonymous telemetry preference and returns the updated state. */
    readonly setTelemetryEnabled: (
      enabled: boolean
    ) => Effect.Effect<TelemetryInstanceState, never, InstanceAdmin>;
    readonly systemMailer: Effect.Effect<
      Option.Option<SavedSystemMailer>,
      never,
      InstanceAdmin
    >;
    /**
     * Saves the System Mailer. Keeping its saved credentials (`"keep"`)
     * while the provider, server, or Region changes fails with
     * `CredentialsRequired`, checked in the same statement as the write.
     */
    readonly saveSystemMailer: (
      changes: SystemMailerChanges
    ) => Effect.Effect<void, CredentialsRequired, InstanceAdmin>;
    /** The saved System Mailer with its credentials opened, for sending only. */
    readonly systemMailerWithCredentials: Effect.Effect<
      Option.Option<SystemMailerTarget>
    >;
  }
>()("@repo/core/Instance") {}

/** Whether setup has run, and who may sign up, for checks that need only that, such as sign-up's. */
export const setUpAndSignUp = Effect.gen(function* setUpAndSignUp() {
  const instance = yield* Instance;

  return yield* instance.status;
});

/**
 * Whether setup has run, who may sign up, and public sign-in capabilities.
 * Anyone may ask.
 */
export const instanceStatus = Effect.gen(function* instanceStatus() {
  const instance = yield* Instance;
  const envMailer = yield* SystemMailerConfig;
  const storage = yield* Storage;
  const telemetry = yield* Effect.serviceOption(Telemetry);

  const securityLogRetention =
    yield* Effect.serviceOption(SecurityLogRetention);

  const status = yield* instance.status;

  const telemetryEnvDisabled =
    Option.isSome(telemetry) && telemetry.value.disabledByEnvironment;

  const securityLogRetentionDays = Option.isSome(securityLogRetention)
    ? securityLogRetention.value.days
    : DEFAULT_SECURITY_LOG_RETENTION_DAYS;

  return new InstanceStatus({
    imageUploadsEnabled: storage.configured,
    magicLinkEnabled: Option.isSome(envMailer) || status.hasSystemMailer,
    securityLogRetentionDays,
    setUp: status.setUp,
    signUp: status.signUp,
    telemetryEnvDisabled,
  });
});

/** First-run setup: makes the instance admin, once. */
export const setUpInstance = (admin: NewInstanceAdmin) =>
  Effect.gen(function* setUpInstanceAdmin() {
    const instance = yield* Instance;

    const telemetryState = yield* instance.setUp(admin);

    yield* notifyTelemetryInstanceState(telemetryState);
    yield* captureTelemetry({
      dedupKey: telemetryState.telemetryId,
      event: "instance_set_up",
      properties: {},
    });
  });

/**
 * Runs `effect` as the instance admin, if the signed-in person is one.
 * Otherwise it fails with `InstanceAdminRequired`. This is the only place
 * `InstanceAdmin` comes from.
 */
export const asInstanceAdmin = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* asAdmin() {
    const user = yield* CurrentUser;
    const instance = yield* Instance;

    const isAdmin =
      user.instanceAdmin === undefined
        ? yield* instance.isAdmin(user.id)
        : user.instanceAdmin;

    if (!isAdmin) {
      return yield* new InstanceAdminRequired();
    }

    return yield* effect.pipe(Effect.provideService(InstanceAdmin, user));
  });

/**
 * The install's settings. A System Mailer set by environment variables is
 * shown in place of a saved one, because it is the one used.
 */
export const getInstanceSettings = Effect.gen(function* getInstanceSettings() {
  const instance = yield* Instance;
  const fromEnvironment = yield* SystemMailerConfig;
  const storage = yield* Storage;
  const telemetry = yield* Effect.serviceOption(Telemetry);
  const status = yield* instance.status;

  const systemMailer: Option.Option<SystemMailerSettings> = Option.isSome(
    fromEnvironment
  )
    ? Option.some(settingsFromTarget(fromEnvironment.value))
    : (yield* instance.systemMailer).pipe(Option.map(settingsFromSaved));

  const telemetryDisabledByEnv =
    Option.isSome(telemetry) && telemetry.value.disabledByEnvironment;

  let telemetrySettings: InstanceSettings["telemetry"];

  if (telemetryDisabledByEnv) {
    telemetrySettings = { enabled: false, source: "environment" };
  } else {
    const persisted = yield* instance.telemetryState;

    telemetrySettings = {
      enabled: Option.match(persisted, {
        onNone: () => true,
        onSome: (state) => state.telemetryEnabled,
      }),
      source: "settings",
    };
  }

  const pendingLocalStorageSync =
    storage.hasPendingLocalSync === undefined
      ? false
      : yield* storage.hasPendingLocalSync;

  return new InstanceSettings({
    imageStorage: storageBackendOf(storage),
    pendingLocalStorageSync,
    signUp: status.signUp,
    systemMailer: Option.getOrNull(systemMailer),
    telemetry: telemetrySettings,
  });
});

/** Sets who may sign up, and answers with the settings. */
export const updateSignUp = (policy: SignUpPolicy) =>
  Effect.gen(function* updateSignUpPolicy() {
    const instance = yield* Instance;

    yield* instance.setSignUp(policy);

    return yield* getInstanceSettings;
  });

/**
 * Enables or disables anonymous server-side usage telemetry and answers with
 * the settings. Refused with `TelemetryDisabledByEnvironment` while
 * `DISABLE_TELEMETRY=true` or `DO_NOT_TRACK=1` is set on the server.
 */
export const updateTelemetry = (enabled: boolean) =>
  Effect.gen(function* updateInstanceTelemetry() {
    const telemetry = yield* Effect.serviceOption(Telemetry);

    if (Option.isSome(telemetry) && telemetry.value.disabledByEnvironment) {
      return yield* new TelemetryDisabledByEnvironment();
    }

    const instance = yield* Instance;
    const updated = yield* instance.setTelemetryEnabled(enabled);

    yield* notifyTelemetryInstanceState(updated);

    return yield* getInstanceSettings;
  });

/**
 * Saves the System Mailer, and answers with the settings. Refused with
 * `SystemMailerFromEnvironment` while environment variables set it, since a
 * saved one would never be used.
 */
export const updateSystemMailer = (changes: SystemMailerChanges) =>
  Effect.gen(function* updateSavedSystemMailer() {
    if (Option.isSome(yield* SystemMailerConfig)) {
      return yield* new SystemMailerFromEnvironment();
    }

    const instance = yield* Instance;

    yield* instance.saveSystemMailer(changes);
    yield* captureTelemetry({
      event: "system_mailer_configured",
      properties: { provider: changes.provider },
    });

    return yield* getInstanceSettings;
  });
