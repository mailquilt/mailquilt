import type {
  MailgunAccountInspection,
  OrganizationId,
  ProviderSetupSessionId,
  SendGridAccountInspection,
  SesAuthMode,
  SesSetupSession,
} from "@repo/domain";
import { useForm, useStore } from "@tanstack/react-form";
import type { AnyFieldApi } from "@tanstack/react-form";
import { Schema } from "effect";
import { useCallback, useEffect, useRef, useState } from "react";

import { RecentSignInDisclosure } from "../auth/recent-sign-in-notice.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useSyncedDraft } from "../forms/use-synced-draft.ts";
import { Breakable } from "../layout/breakable.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import {
  LettermintSections,
  MailgunSections,
  PostmarkSections,
  SendGridSections,
} from "./connection-form/api-provider-sections.tsx";
import {
  clearSmtpIfChoosing,
  clearUntouchedPresetValues,
  clearUntouchedSessionConfigSet,
  pickDraftFields,
  resultFrom,
  useDraftInitialValues,
  usePersistProviderDraft,
} from "./connection-form/defaults-and-drafts.ts";
import type { PresetAppliedValues } from "./connection-form/defaults-and-drafts.ts";
import {
  AccountEmailsShortcutSection,
  AutoAddDomainOption,
  CancelAction,
  DownstreamSuppressionSyncSection,
  FailureBanner,
  OptionalBlock,
  Part,
  ProviderPickerControl,
  useFocusOnRequest,
} from "./connection-form/shared-sections.tsx";
import {
  SesSections,
  SmtpSections,
} from "./connection-form/smtp-and-ses-sections.tsx";
import {
  canShowAccountEmailsShortcut,
  CHECKS,
  ConnectionFormValues,
  FIELD,
  formFlagsFor,
  hasLettermintTargetChanged,
  hasPostmarkTargetChanged,
  hasRegionChanged,
  mailgunDomainChanged,
  NAME_EXAMPLE,
  ProviderSchema,
  RATE_DESCRIPTION,
  rateIssue,
  readSuppressionSync,
  serverSettingsChanged,
  sesAuthModeFor,
  shouldSaveAsAccountEmails,
} from "./connection-form/types-and-validation.ts";
import type {
  ConnectionFormResult,
  Provider,
  SavedConnection,
} from "./connection-form/types-and-validation.ts";
import type {
  DiscoveredSendingDomain,
  SesSetupSessionFailure,
} from "./provider-assistants.tsx";

export { clearProviderDraft } from "./connection-form/defaults-and-drafts.ts";

export {
  connectionFailureMessage,
  isAccountEmailEligible,
  serverFailureMessage,
} from "./connection-form/types-and-validation.ts";

export type {
  ConnectionFormResult,
  SavedConnection,
} from "./connection-form/types-and-validation.ts";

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
  /** Whether to offer reusing eligible provider credentials for Account emails. */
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

        const restrictedMailgun =
          value.provider === "mailgun" &&
          mailgunInspection !== undefined &&
          !mailgunInspection.canConfigureWebhooks;

        const restrictedSendGrid =
          value.provider === "sendgrid" &&
          sendGridInspection !== undefined &&
          !sendGridInspection.canConfigureWebhooks;

        const effectiveValue =
          restrictedMailgun || restrictedSendGrid
            ? { ...value, autoConfigureWebhook: false }
            : value;

        const result = resultFrom(
          Schema.decodeSync(ConnectionFormValues)(effectiveValue),
          setupSession,
          existingSesRole,
          named,
          readSuppressionSync(connection) ?? undefined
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

  const syncedConnection = useSyncedDraft(initialValues, {
    isEqual: (left, right) => JSON.stringify(left) === JSON.stringify(right),
    resetKey: connection === undefined ? "new" : "edit",
  });

  useEffect(() => {
    if (connection === undefined || busy || isFormDirty) {
      return;
    }

    if (
      JSON.stringify(form.state.values) !==
      JSON.stringify(syncedConnection.draft)
    ) {
      form.reset(syncedConnection.draft);
    }
  }, [busy, connection, form, isFormDirty, syncedConnection.draft]);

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

  const lettermintTargetChanged = (values: typeof form.state.values) =>
    hasLettermintTargetChanged(
      connection,
      values.lettermintTransactionalRoute,
      values.lettermintBroadcastRoute,
      values.lettermintSandboxRoute
    );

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

  const requireNewLettermintTokenIfTargetChanged = () => {
    if (
      form.getFieldValue("lettermintTokenChoice") === "keep" &&
      lettermintTargetChanged(form.state.values)
    ) {
      form.setFieldValue("lettermintTokenChoice", "new");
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
    <BusyButton
      busy={busy}
      busyLabel={busyLabel}
      type="submit"
      variant="primary"
    >
      {submitLabel}
    </BusyButton>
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

    clearSmtpIfChoosing(
      chooseProvider && connection === undefined,
      (name, nextValue) => form.setFieldValue(name, nextValue)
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

  const sectionsByProvider: Record<Provider, React.ReactNode> = {
    lettermint: (
      <LettermintSections
        assistantOrgId={assistantOrgId}
        clearDiscoveredDomain={clearDiscoveredDomain}
        connection={connection}
        form={form}
        lettermintTargetChanged={lettermintTargetChanged}
        named={named}
        nested={nested}
        onDiscoveredDomain={onDiscoveredDomain}
        requireNewLettermintTokenIfTargetChanged={
          requireNewLettermintTokenIfTargetChanged
        }
        showWebhooks={showWebhooks}
      />
    ),
    mailgun: (
      <MailgunSections
        assistantOrgId={assistantOrgId}
        chooseProvider={chooseProvider}
        clearDiscoveredDomain={clearDiscoveredDomain}
        connection={connection}
        form={form}
        mailgunInspection={mailgunInspection}
        mailgunTargetChanged={mailgunTargetChanged}
        named={named}
        nested={nested}
        onDiscoveredDomain={onDiscoveredDomain}
        requireNewMailgunKeyIfTargetChanged={
          requireNewMailgunKeyIfTargetChanged
        }
        setMailgunInspection={setMailgunInspection}
        showWebhooks={showWebhooks}
      />
    ),
    postmark: (
      <PostmarkSections
        assistantOrgId={assistantOrgId}
        connection={connection}
        form={form}
        named={named}
        nested={nested}
        postmarkTargetChanged={postmarkTargetChanged}
        requireNewPostmarkTokenIfTargetChanged={
          requireNewPostmarkTokenIfTargetChanged
        }
        setAlsoUseForAccountEmails={setAlsoUseForAccountEmails}
        showWebhooks={showWebhooks}
      />
    ),
    sendgrid: (
      <SendGridSections
        assistantOrgId={assistantOrgId}
        clearDiscoveredDomain={clearDiscoveredDomain}
        connection={connection}
        form={form}
        nested={nested}
        onDiscoveredDomain={onDiscoveredDomain}
        sendGridInspection={sendGridInspection}
        setSendGridInspection={setSendGridInspection}
        showWebhooks={showWebhooks}
      />
    ),
    ses: (
      <SesSections
        assistantOrgId={assistantOrgId}
        chooseProvider={chooseProvider}
        clearAutoFilledConfigSet={clearAutoFilledConfigSet}
        clearDiscoveredDomain={clearDiscoveredDomain}
        clearSessionFailure={clearSessionFailure}
        connection={connection}
        existingSesRole={existingSesRole}
        focusStartRequest={focusStartRequest}
        form={form}
        handleSesSessionExpired={handleSesSessionExpired}
        handleSesSessionReset={handleSesSessionReset}
        handleStartSesSession={handleStartSesSession}
        isSesRole={isSesRole}
        named={named}
        nested={nested}
        onDiscoveredDomain={onDiscoveredDomain}
        onSesSessionChange={onSesSessionChange}
        regionChanged={regionChanged}
        requireNewKeyIfRegionChanged={requireNewKeyIfRegionChanged}
        sesCredentialListeners={sesCredentialListeners}
        sesSetupAreaRef={sesSetupAreaRef}
        sessionAppliedConfigSet={sessionAppliedConfigSet}
        sessionFailure={sessionFailure}
        setAlsoUseForAccountEmails={setAlsoUseForAccountEmails}
        setSessionFailure={setSessionFailure}
        setSetupSession={setSetupSession}
        setupSession={setupSession}
        setupSessionIdRef={setupSessionIdRef}
      />
    ),
    smtp: (
      <SmtpSections
        activePresetId={activePresetId}
        assistantOrgId={assistantOrgId}
        chooseProvider={chooseProvider}
        form={form}
        nested={nested}
        onSelectPreset={(preset) => {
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
        saved={saved}
        serverChanged={serverChanged}
        serverListeners={serverListeners}
        setFocusProviderRequest={setFocusProviderRequest}
        switchToProvider={switchToProvider}
      />
    ),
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
              {named && !nested && connection !== undefined ? (
                <DownstreamSuppressionSyncSection
                  connection={connection}
                  form={form}
                  provider={provider}
                />
              ) : null}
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
