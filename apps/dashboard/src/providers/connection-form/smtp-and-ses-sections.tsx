import { SmtpSecuritySchema } from "@repo/domain";
import type {
  OrganizationId,
  ProviderSetupSessionId,
  SesSetupSession,
} from "@repo/domain";
import { Schema } from "effect";

import { PasswordField } from "../../auth/password-field.tsx";
import { FormField } from "../../forms/form-field.tsx";
import { WarningIcon } from "../../icons/icons.tsx";
import { CardRadioGroup, Radio } from "../../layout/radio.tsx";
import type {
  DiscoveredSendingDomain,
  SesSetupSessionFailure,
} from "../provider-assistants.tsx";
import {
  SesGuidedSetupCard,
  SesVerifyAndDiscover,
  SmtpPresetStrip,
  SmtpVerifyControl,
} from "../provider-assistants.tsx";
import { getTransactionalOnlySmtpPreset } from "../smtp-presets.ts";
import {
  Part,
  RegionField,
  SavedSecretChoice,
  SignInChoice,
} from "./shared-sections.tsx";
import {
  accessKeyIssue,
  CHECKS,
  credentialIssue,
  ENCRYPTION,
  FIELD,
  isConfigurationSetName,
  isRoleArn,
  isSes,
  isSesTenantName,
  issue,
  nextAccountEmailsState,
  portIssue,
  REGION_CHANGED_MESSAGE,
  roleArnDescription,
  senderEmailForIdentity,
  SERVER_CHANGED_MESSAGE,
  sesCredentialPartCopy,
  USUAL_PORT,
  USUAL_PORTS,
} from "./types-and-validation.ts";
import type {
  ConnectionFormApi,
  ConnectionFormValues,
  Provider,
  SavedConnection,
} from "./types-and-validation.ts";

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
  resetKey,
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
      resetKey={resetKey}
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

export const SmtpSections = ({
  activePresetId,
  assistantOrgId,
  chooseProvider,
  form,
  nested,
  onSelectPreset,
  saved,
  serverChanged,
  serverListeners,
  setFocusProviderRequest,
  switchToProvider,
}: {
  readonly activePresetId: string | undefined;
  readonly assistantOrgId: OrganizationId | undefined;
  readonly chooseProvider: boolean;
  readonly form: ConnectionFormApi;
  readonly nested: boolean;
  readonly onSelectPreset: Parameters<typeof SmtpPresetStrip>[0]["onSelect"];
  readonly saved: boolean;
  readonly serverChanged: (
    values: typeof ConnectionFormValues.Encoded
  ) => boolean;
  readonly serverListeners: { readonly onChange: () => void };
  readonly setFocusProviderRequest: React.Dispatch<
    React.SetStateAction<number>
  >;
  readonly switchToProvider: (
    provider: Provider,
    preservePresetName?: boolean
  ) => void;
}) => (
  <>
    <Part
      about="Your provider lists these under its SMTP settings."
      nested={nested}
      title="Server"
    >
      {chooseProvider ? (
        <SmtpPresetStrip
          activePresetId={activePresetId}
          onSelect={onSelectPreset}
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
      <form.Subscribe selector={(state) => state.values.host}>
        {(hostValue) => {
          const transactionalOnlyPreset =
            getTransactionalOnlySmtpPreset(hostValue);

          if (
            transactionalOnlyPreset === undefined ||
            activePresetId === transactionalOnlyPreset.id
          ) {
            return null;
          }

          return (
            <div
              className="flex items-start gap-2.5 rounded-xl border border-(--mq-warning-border) bg-(--mq-warning-bg) px-3.5 py-2.5 text-sm leading-5 text-pretty text-(--mq-warning-text)"
              role="note"
            >
              <WarningIcon
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="font-semibold">
                  {transactionalOnlyPreset.label} is transactional only
                </p>
                <p>{transactionalOnlyPreset.transactionalOnlyReason}</p>
              </div>
            </div>
          );
        }}
      </form.Subscribe>
      <form.Field listeners={serverListeners} name="security">
        {(field) => (
          <CardRadioGroup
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
          </CardRadioGroup>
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

export const SesSections = ({
  assistantOrgId,
  chooseProvider,
  clearAutoFilledConfigSet,
  clearDiscoveredDomain,
  clearSessionFailure,
  connection,
  existingSesRole,
  focusStartRequest,
  form,
  handleSesSessionExpired,
  handleSesSessionReset,
  handleStartSesSession,
  isSesRole,
  named,
  nested,
  onDiscoveredDomain,
  onSesSessionChange,
  regionChanged,
  requireNewKeyIfRegionChanged,
  sesCredentialListeners,
  sesSetupAreaRef,
  sessionAppliedConfigSet,
  sessionFailure,
  setAlsoUseForAccountEmails,
  setSessionFailure,
  setSetupSession,
  setupSession,
  setupSessionIdRef,
}: {
  readonly assistantOrgId: OrganizationId | undefined;
  readonly chooseProvider: boolean;
  readonly clearAutoFilledConfigSet: () => void;
  readonly clearDiscoveredDomain: () => void;
  readonly clearSessionFailure: () => void;
  readonly connection: SavedConnection | undefined;
  readonly existingSesRole: boolean;
  readonly focusStartRequest: number;
  readonly form: ConnectionFormApi;
  readonly handleSesSessionExpired: (
    expiredSessionId: ProviderSetupSessionId,
    failure: SesSetupSessionFailure
  ) => void;
  readonly handleSesSessionReset: () => void;
  readonly handleStartSesSession: () => void;
  readonly isSesRole: boolean;
  readonly named: boolean;
  readonly nested: boolean;
  readonly onDiscoveredDomain:
    | ((domain: DiscoveredSendingDomain | undefined) => void)
    | undefined;
  readonly onSesSessionChange: (() => void) | undefined;
  readonly regionChanged: (
    values: typeof ConnectionFormValues.Encoded
  ) => boolean;
  readonly requireNewKeyIfRegionChanged: () => void;
  readonly sesCredentialListeners: { readonly onChange: () => void };
  readonly sesSetupAreaRef: React.RefObject<HTMLDivElement | null>;
  readonly sessionAppliedConfigSet: React.RefObject<string | undefined>;
  readonly sessionFailure: SesSetupSessionFailure | undefined;
  readonly setAlsoUseForAccountEmails: React.Dispatch<
    React.SetStateAction<boolean>
  >;
  readonly setSessionFailure: React.Dispatch<
    React.SetStateAction<SesSetupSessionFailure | undefined>
  >;
  readonly setSetupSession: React.Dispatch<
    React.SetStateAction<SesSetupSession | undefined>
  >;
  readonly setupSession: SesSetupSession | undefined;
  readonly setupSessionIdRef: React.RefObject<
    ProviderSetupSessionId | undefined
  >;
}) => {
  const sesCredentialCopy = sesCredentialPartCopy(isSesRole);

  return (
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
        {named && (chooseProvider || isSes(connection)) ? (
          <form.Field
            name="tenantName"
            validators={{
              onSubmit: ({ value }) => {
                const trimmed = value.trim();

                if (trimmed === "") {
                  return;
                }

                return isSesTenantName(trimmed)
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
                description="Isolates sending reputation, per-tenant suppressions, and EventBridge status alerts to one AWS SES tenant."
                field={field}
                label="SES Tenant name (optional)"
                placeholder="client-acme"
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
          <form.Subscribe
            selector={(state) => ({
              fromEmail: state.values.fromEmail,
              region: state.values.region,
            })}
          >
            {({ fromEmail: fromEmailValue, region: regionValue }) => {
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
                  resetKey={regionValue}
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
};
