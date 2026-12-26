import { Banner, Button, Input } from "@cloudflare/kumo";
import type {
  LettermintAccountInspection,
  LettermintDiscoveredDomain,
  LettermintDiscoveredRoute,
  MailgunAccountInspection,
  MailgunDiscoveredDomain,
  MailgunRegion,
  OrganizationId,
  PostmarkAccountInspection,
  PostmarkDiscoveredStream,
  ProviderSetupSessionId,
  SendGridAccountInspection,
  SendGridDiscoveredDomain,
  SesAccountInspection,
  SesDiscoveredIdentity,
  SesSetupSession,
  SmtpSecurity,
} from "@repo/domain";
import {
  AwsRoleArn,
  DomainName,
  LettermintCredentials,
  MailgunCredentials,
  PostmarkCredentials,
  SendFailed,
  SendGridCredentials,
  SesConfigurationSetName,
  SesCredentials,
  SmtpCredentials,
  SmtpHost,
} from "@repo/domain";
import { Option, Result, Schema } from "effect";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  isApiErrorTag,
  matchApiError,
  rateLimitedMessage,
} from "../api-errors.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import { ArrowSquareOutIcon, WarningIcon } from "../icons/icons.tsx";
import { Breakable } from "../layout/breakable.tsx";
import {
  useCreatePostmarkBroadcastStream,
  useCreateSesSetupSession,
  useInspectProviderConnection,
  useSesSetupSession,
} from "./providers-api.ts";
import type { SmtpPreset } from "./smtp-presets.ts";
import { SMTP_PRESETS } from "./smtp-presets.ts";

interface SmtpInspectPayload {
  credentials?: typeof SmtpCredentials.Type;
  readonly provider: "smtp";
  readonly smtp: {
    readonly host: string;
    readonly port: number;
    readonly security: SmtpSecurity;
  };
}

interface SesSessionPayload {
  configurationSetName?: string;
  domain?: string;
  readonly region: string;
}

/** Discovered Sending Domain metadata ready to auto-register when connecting a provider. */
export interface DiscoveredSendingDomain {
  readonly dkimSelectors: readonly [string, ...string[]];
  readonly domain: string;
  readonly returnPath: string | null;
}

/** Terminal SES guided setup session error preserved after clearing the active session. */
export interface SesSetupSessionFailure {
  readonly description: string;
  readonly title: string;
}

/**
 * Returns user-facing Banner copy when `error` indicates a terminal SES setup
 * session failure (`SesSetupSessionExpired` or `SesSetupSessionNotFound`), or
 * `undefined` for transient or unrelated errors.
 */
export const sesSetupSessionFailure = (error: Error | null | undefined) => {
  if (isApiErrorTag(error, "SesSetupSessionExpired")) {
    return {
      description:
        "This AWS setup session expired. Start a new one and try again.",
      title: "AWS setup session expired",
    } satisfies SesSetupSessionFailure;
  }

  if (isApiErrorTag(error, "SesSetupSessionNotFound")) {
    return {
      description:
        "This AWS setup session wasn’t found. Start a new one and try again.",
      title: "AWS setup session wasn’t found",
    } satisfies SesSetupSessionFailure;
  }
};

const inspectErrorText = (error: Error) => {
  if (error instanceof SendFailed) {
    return error.detail;
  }

  return matchApiError(error, {
    fallback:
      "Mailquilt couldn’t check these credentials right now. Check your connection and try again.",
    overrides: {
      RateLimited: (failure) => rateLimitedMessage(failure),
      SesSetupSessionExpired:
        "This AWS setup session expired. Start a new one and try again.",
      SesSetupSessionNotFound:
        "This AWS setup session wasn’t found. Start a new one and try again.",
    },
  });
};

const ExternalLink = ({
  children,
  href,
  ref,
}: {
  children: React.ReactNode;
  href: string;
  ref?: React.Ref<HTMLAnchorElement>;
}) => (
  <a
    className="inline-flex min-h-6 w-fit items-center gap-1.5 rounded-sm text-sm font-medium text-kumo-strong underline decoration-kumo-line underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
    href={href}
    ref={ref}
    rel="noopener noreferrer"
    target="_blank"
  >
    {children}
    <ArrowSquareOutIcon aria-hidden="true" className="size-3.5 shrink-0" />
    <span className="sr-only"> (opens in a new tab)</span>
  </a>
);

export const DoneLine = ({ children }: { children: React.ReactNode }) => (
  <span
    aria-live="polite"
    className="flex items-start gap-2 text-sm font-medium text-kumo-strong"
  >
    <span aria-hidden="true" className="flex h-lh shrink-0 items-center">
      <span className="mq-done-block" />
    </span>
    <span className="min-w-0">{children}</span>
  </span>
);

/**
 * Curated SMTP preset strip (Postmark, Mailgun, Resend, Brevo, SendGrid,
 * Microsoft 365, Cloudflare Email) that fills server settings in one click.
 */
export const SmtpPresetStrip = ({
  activePresetId,
  onSelect,
  onSwitchToNative,
}: {
  activePresetId?: string | undefined;
  onSelect: (preset: SmtpPreset) => void;
  onSwitchToNative?:
    | ((provider: NonNullable<SmtpPreset["nativeProvider"]>) => void)
    | undefined;
}) => {
  const active = SMTP_PRESETS.find((preset) => preset.id === activePresetId);
  const nativeProvider = active?.nativeProvider;

  return (
    <div className="flex flex-col gap-2.5">
      <fieldset className="flex flex-wrap gap-2 border-0 p-0">
        <legend className="sr-only">SMTP provider presets</legend>
        {SMTP_PRESETS.map((preset) => (
          <Button
            aria-pressed={preset.id === activePresetId}
            key={preset.id}
            onClick={() => onSelect(preset)}
            size="sm"
            type="button"
            variant={preset.id === activePresetId ? "primary" : "secondary"}
          >
            {preset.label}
          </Button>
        ))}
      </fieldset>
      {active === undefined ? null : (
        <div className="flex flex-col gap-2.5 text-sm text-kumo-subtle">
          {nativeProvider !== undefined && onSwitchToNative !== undefined ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-kumo-elevated px-3.5 py-2.5 ring ring-kumo-hairline">
              <span className="min-w-0 text-pretty text-kumo-default">
                {active.note}
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  onClick={() => onSwitchToNative(nativeProvider)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Switch to native {active.label}
                </Button>
                <ExternalLink href={active.docsUrl}>
                  {active.label} SMTP guide
                </ExternalLink>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {active.note === undefined ? null : <span>{active.note}</span>}
              <ExternalLink href={active.docsUrl}>
                {active.label} SMTP guide
              </ExternalLink>
            </div>
          )}
          {active.transactionalOnly === true ? (
            <div
              className="flex items-start gap-2.5 rounded-xl border border-(--mq-warning-border) bg-(--mq-warning-bg) px-3.5 py-2.5 text-sm leading-5 text-pretty text-(--mq-warning-text)"
              role="note"
            >
              <WarningIcon
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  <span>{active.label} is transactional only</span>
                  <SquareChip>Transactional only</SquareChip>
                </p>
                <p>
                  {active.transactionalOnlyReason ??
                    "Use this SMTP relay for Transactional Messages only, not as a Campaigns default."}
                </p>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
};

const decodeSmtpHost = Schema.decodeUnknownOption(SmtpHost);
const decodeAwsRoleArn = Schema.decodeUnknownOption(AwsRoleArn);
const decodeSmtpCredentials = Schema.decodeUnknownResult(SmtpCredentials);
const decodeSesCredentials = Schema.decodeUnknownResult(SesCredentials);
const decodeMailgunCredentials = Schema.decodeUnknownResult(MailgunCredentials);

const decodePostmarkCredentials =
  Schema.decodeUnknownResult(PostmarkCredentials);

const decodeSendGridCredentials =
  Schema.decodeUnknownResult(SendGridCredentials);

const decodeLettermintCredentials = Schema.decodeUnknownResult(
  LettermintCredentials
);

const firstSchemaError = (error: Schema.SchemaError) =>
  error.message.split("\n")[0] ?? error.message;

const decodeSesConfigurationSetName = Schema.decodeUnknownOption(
  SesConfigurationSetName
);

/** Live SMTP handshake verification button (via `OutboundGuard`) before saving. */
export const SmtpVerifyControl = ({
  getValues,
  organizationId,
  resetKey,
}: {
  getValues: () => {
    readonly host: string;
    readonly password: string;
    readonly port: string;
    readonly security: SmtpSecurity;
    readonly signIn: string;
    readonly username: string;
  };
  organizationId: OrganizationId;
  resetKey: string;
}) => {
  const inspect = useInspectProviderConnection(organizationId);
  const { isPending: inspectPending, reset: resetInspect } = inspect;
  const [localError, setLocalError] = useState<string>();
  const [verifiedMessage, setVerifiedMessage] = useState<string>();
  const [inspectedResetKey, setInspectedResetKey] = useState<string>();
  const lastResetKey = useRef(resetKey);

  useEffect(() => {
    if (lastResetKey.current !== resetKey) {
      lastResetKey.current = resetKey;
      setLocalError(undefined);
      setVerifiedMessage(undefined);
      setInspectedResetKey(undefined);

      if (!inspectPending) {
        resetInspect();
      }
    }
  }, [inspectPending, resetInspect, resetKey]);

  const handleVerify = () => {
    if (inspect.isPending) {
      return;
    }

    const values = getValues();
    const parsedHost = decodeSmtpHost(values.host.trim());
    const port = Number(values.port.trim());

    if (
      Option.isNone(parsedHost) ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65_535
    ) {
      setLocalError("Enter a valid SMTP host and port first.");
      setVerifiedMessage(undefined);

      return;
    }

    const requiresCredentials = values.signIn === "new";
    const username = values.username.trim();
    let decodedCredentials: typeof SmtpCredentials.Type | undefined;

    if (requiresCredentials) {
      if (username === "" || values.password === "") {
        setLocalError("Enter your username and password first.");
        setVerifiedMessage(undefined);

        return;
      }

      const parsedCredentials = decodeSmtpCredentials({
        password: values.password,
        username,
      });

      if (Result.isFailure(parsedCredentials)) {
        setLocalError(firstSchemaError(parsedCredentials.failure));
        setVerifiedMessage(undefined);

        return;
      }

      decodedCredentials = parsedCredentials.success;
    }

    setLocalError(undefined);
    setVerifiedMessage(undefined);

    const startedResetKey = resetKey;

    const payload: SmtpInspectPayload = {
      provider: "smtp",
      smtp: { host: parsedHost.value, port, security: values.security },
    };

    if (decodedCredentials !== undefined) {
      payload.credentials = decodedCredentials;
    }

    const successText = requiresCredentials
      ? "Server handshake and sign-in passed"
      : "Server handshake passed";

    setInspectedResetKey(startedResetKey);
    inspect.mutate(payload, {
      onSuccess: () => {
        if (lastResetKey.current === startedResetKey) {
          setVerifiedMessage(successText);
        }
      },
    });
  };

  const visibleInspectError =
    inspectedResetKey === resetKey ? inspect.error : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          aria-disabled={inspect.isPending || undefined}
          onClick={handleVerify}
          size="sm"
          type="button"
          variant="secondary"
        >
          {inspect.isPending ? "Checking server…" : "Verify server"}
        </Button>
        {verifiedMessage === undefined ? null : (
          <DoneLine>{verifiedMessage}</DoneLine>
        )}
      </div>
      {localError === undefined ? null : (
        <p className="text-sm text-kumo-danger" role="alert">
          {localError}
        </p>
      )}
      {visibleInspectError === null ? null : (
        <Banner
          description={inspectErrorText(visibleInspectError)}
          role="alert"
          title="SMTP check failed"
          variant="error"
        />
      )}
    </div>
  );
};

const SesDiscoveredIdentityList = ({
  inspection,
  onPickIdentity,
  selectedIdentity,
}: {
  inspection: typeof SesAccountInspection.Type;
  onPickIdentity: (
    identity: typeof SesDiscoveredIdentity.Type,
    discoveredDomain?: DiscoveredSendingDomain
  ) => void;
  selectedIdentity?: string | undefined;
}) => {
  if (!inspection.canListIdentities) {
    return (
      <p className="text-sm text-kumo-subtle">
        This key can send email, but doesn’t include ses:ListEmailIdentities.
        Enter your sender address below and add your DKIM selectors in Domains.
      </p>
    );
  }

  if (inspection.identities.length === 0) {
    return (
      <p className="text-sm text-kumo-subtle">
        No verified domains or email addresses were found in this Region yet.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium text-kumo-strong">
        Discovered SES identities. Choose one to fill Sender and DKIM.
      </p>
      <div className="flex flex-wrap gap-2">
        {inspection.identities.map((identity) => {
          const [firstSelector, ...otherSelectors] = identity.dkimSelectors;
          const isSelected = selectedIdentity === identity.identity;

          const discovered: DiscoveredSendingDomain | undefined =
            identity.type === "DOMAIN" && firstSelector !== undefined
              ? {
                  dkimSelectors: [firstSelector, ...otherSelectors],
                  domain: identity.identity.toLowerCase(),
                  returnPath: identity.mailFromDomain,
                }
              : undefined;

          const label = `${identity.identity}${identity.verified ? "" : " (pending)"}`;

          return (
            <Button
              aria-label={label}
              aria-pressed={isSelected}
              className="h-auto min-h-8 max-w-full py-1.5 text-left whitespace-normal"
              key={identity.identity}
              onClick={() => onPickIdentity(identity, discovered)}
              size="sm"
              type="button"
              variant={isSelected ? "primary" : "secondary"}
            >
              <Breakable value={identity.identity} />
              {identity.verified ? "" : " (pending)"}
            </Button>
          );
        })}
      </div>
    </div>
  );
};

const SesInspectionSummary = ({
  inspection,
  onPickIdentity,
  selectedIdentity,
}: {
  inspection: typeof SesAccountInspection.Type;
  onPickIdentity: (
    identity: typeof SesDiscoveredIdentity.Type,
    discoveredDomain?: DiscoveredSendingDomain
  ) => void;
  selectedIdentity?: string | undefined;
}) => (
  <div className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
    <DoneLine>
      AWS credentials verified. Up to {inspection.maxSendRate}{" "}
      {inspection.maxSendRate === 1 ? "email" : "emails"} a second (
      {Math.round(inspection.max24HourSend).toLocaleString("en")}/day)
    </DoneLine>

    {inspection.sendingEnabled ? null : (
      <Banner
        description="Amazon SES has paused sending on this account. Emails sent through this connection will fail until AWS re-enables sending."
        role="alert"
        title="SES sending paused"
        variant="error"
      />
    )}

    {inspection.productionAccessEnabled ? null : (
      <Banner
        description="This AWS account is in the Amazon SES sandbox. Until AWS grants production access, it can only deliver to verified recipient addresses."
        title="SES sandbox mode"
        variant="alert"
      />
    )}

    <SesDiscoveredIdentityList
      inspection={inspection}
      onPickIdentity={onPickIdentity}
      selectedIdentity={selectedIdentity}
    />
  </div>
);

const buildSesSessionPayload = (values: {
  readonly configurationSetName: string;
  readonly fromEmail: string;
  readonly region: string;
}) => {
  const sessionPayload: SesSessionPayload = { region: values.region };
  const rawConfigSet = values.configurationSetName.trim();

  if (rawConfigSet !== "") {
    const parsedConfigSet = decodeSesConfigurationSetName(rawConfigSet);

    if (Option.isNone(parsedConfigSet)) {
      return {
        error:
          "Enter a valid SES configuration set name (letters, numbers, hyphens, or underscores).",
        ok: false as const,
      };
    }

    sessionPayload.configurationSetName = parsedConfigSet.value;
  }

  const rawDomain = values.fromEmail.includes("@")
    ? values.fromEmail.slice(values.fromEmail.lastIndexOf("@") + 1).trim()
    : values.fromEmail.trim();

  if (rawDomain !== "") {
    const parsedDomain = decodeOptionalDomain(rawDomain);

    if (Option.isNone(parsedDomain)) {
      return {
        error: "Enter a valid sending domain (for example, example.com).",
        ok: false as const,
      };
    }

    sessionPayload.domain = parsedDomain.value.toLowerCase();
  }

  return { ok: true as const, payload: sessionPayload };
};

const SesGuidedSetupBody = ({
  isPending,
  launchLinkRef,
  onStart,
  setupSession,
  snsConfirmedAt,
  startButtonRef,
}: {
  isPending: boolean;
  launchLinkRef: React.Ref<HTMLAnchorElement>;
  onStart: () => void;
  setupSession?: SesSetupSession | undefined;
  snsConfirmedAt: SesSetupSession["snsConfirmedAt"];
  startButtonRef: React.Ref<HTMLButtonElement>;
}) => {
  if (setupSession === undefined) {
    return (
      <Button
        aria-disabled={isPending || undefined}
        onClick={onStart}
        ref={startButtonRef}
        size="sm"
        type="button"
        variant="secondary"
      >
        {isPending ? "Preparing AWS link…" : "Start 1-click AWS setup"}
      </Button>
    );
  }

  const outputLabel =
    setupSession.authMode === "iam-role"
      ? "the IAM role ARN"
      : "the access key ID and secret access key";

  return (
    <div className="flex w-full flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <ExternalLink
          href={setupSession.cloudFormationQuickCreateUrl}
          ref={launchLinkRef}
        >
          Launch CloudFormation in {setupSession.region}
        </ExternalLink>
        {snsConfirmedAt === null ? (
          <span aria-live="polite" className="text-sm text-kumo-subtle">
            Waiting for SNS confirmation…
          </span>
        ) : (
          <DoneLine>SNS bounce notifications confirmed</DoneLine>
        )}
      </div>
      <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm text-pretty text-kumo-default">
        <li>
          Open the CloudFormation link above and click{" "}
          <strong className="font-medium text-kumo-strong">Create stack</strong>
          .
        </li>
        <li>
          Wait until the stack reaches{" "}
          <span className="mq-inline-mono text-kumo-strong">
            CREATE_COMPLETE
          </span>
          . Mailquilt confirms the SNS subscription automatically.
        </li>
        <li>
          Open the stack’s{" "}
          <strong className="font-medium text-kumo-strong">Outputs</strong> tab
          and copy {outputLabel} into the fields below.
        </li>
      </ol>
    </div>
  );
};

const SesGuidedDomainField = ({
  id,
  onChange,
  value,
}: {
  id: string;
  onChange: (domain: string) => void;
  value: string;
}) => (
  <Input
    autoCapitalize="none"
    autoComplete="off"
    className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
    description="Included in the CloudFormation launch URL and synced with From email below."
    id={id}
    label="Sending domain (optional)"
    onChange={(event) => onChange(event.target.value)}
    placeholder="example.com"
    size="base"
    spellCheck={false}
    type="text"
    value={value}
  />
);

const SesGuidedSetupFeedback = ({
  localError,
  onRefetch,
  sessionFailure,
  setupSession,
  startError,
  transientPollError,
}: {
  localError: string | undefined;
  onRefetch: () => void;
  sessionFailure: SesSetupSessionFailure | undefined;
  setupSession: SesSetupSession | undefined;
  startError: Error | null;
  transientPollError: Error | null;
}) => (
  <>
    {setupSession === undefined && sessionFailure !== undefined ? (
      <Banner
        description={sessionFailure.description}
        role="alert"
        title={sessionFailure.title}
        variant="error"
      />
    ) : null}

    {localError === undefined ? null : (
      <p className="text-sm text-kumo-danger" role="alert">
        {localError}
      </p>
    )}

    {startError === null ? null : (
      <Banner
        description={inspectErrorText(startError)}
        role="alert"
        title="Couldn’t start AWS setup"
        variant="error"
      />
    )}

    {transientPollError === null ? null : (
      <div className="flex flex-wrap items-center gap-3" role="alert">
        <span className="text-sm text-kumo-danger">
          {inspectErrorText(transientPollError)}
        </span>
        <Button onClick={onRefetch} size="sm" type="button" variant="secondary">
          Check again
        </Button>
      </div>
    )}
  </>
);

/**
 * 1-click AWS CloudFormation setup card rendered above the Amazon SES
 * credential inputs. Reserves the connection's SNS notifications URL and polls
 * until SNS confirms its subscription.
 */
export const SesGuidedSetupCard = ({
  focusStartRequest = 0,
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
}: {
  focusStartRequest?: number | undefined;
  getValues: () => {
    readonly configurationSetName: string;
    readonly fromEmail: string;
    readonly region: string;
  };
  onSendingDomainChange?: ((domain: string) => void) | undefined;
  onSessionExpired?: (
    sessionId: ProviderSetupSessionId,
    failure: SesSetupSessionFailure
  ) => void;
  onSessionReady: (session: SesSetupSession) => void;
  onSessionReset?: () => void;
  onStartSession?: () => void;
  organizationId: OrganizationId;
  resetKey?: string | undefined;
  sendingDomain?: string | undefined;
  sessionFailure?: SesSetupSessionFailure | undefined;
  setupSession?: SesSetupSession | undefined;
}) => {
  const startSession = useCreateSesSetupSession(organizationId);
  const { reset: resetStart } = startSession;
  const cardRef = useRef<HTMLDivElement>(null);
  const startButtonRef = useRef<HTMLButtonElement>(null);
  const launchLinkRef = useRef<HTMLAnchorElement>(null);
  const shouldFocusLaunch = useRef(false);
  const shouldFocusStart = useRef(false);
  const handledFocusStartRequest = useRef(focusStartRequest);
  const mountedRef = useRef(true);
  const startRequestSequence = useRef(0);
  const lastResetKey = useRef(resetKey);
  const [localError, setLocalError] = useState<string>();
  const [startedResetKey, setStartedResetKey] = useState<string>();
  const domainFieldId = `ses-guided-domain-${organizationId}`;

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      startRequestSequence.current += 1;
    };
  }, []);

  useEffect(() => {
    if (lastResetKey.current !== resetKey) {
      lastResetKey.current = resetKey;
      startRequestSequence.current += 1;
      setLocalError(undefined);
      setStartedResetKey(undefined);
      resetStart();
    }
  }, [resetKey, resetStart]);

  const polled = useSesSetupSession(organizationId, setupSession?.id, {
    poll: setupSession !== undefined,
  });

  const snsConfirmedAt =
    polled.data?.snsConfirmedAt ?? setupSession?.snsConfirmedAt ?? null;

  const transientPollError =
    polled.error !== null &&
    (onSessionExpired === undefined ||
      sesSetupSessionFailure(polled.error) === undefined)
      ? polled.error
      : null;

  useEffect(() => {
    if (
      setupSession === undefined ||
      polled.error === null ||
      onSessionExpired === undefined
    ) {
      return;
    }

    const failure = sesSetupSessionFailure(polled.error);

    if (failure === undefined) {
      return;
    }

    if (cardRef.current?.contains(document.activeElement)) {
      shouldFocusStart.current = true;
    }

    onSessionExpired(setupSession.id, failure);
  }, [onSessionExpired, polled.error, setupSession]);

  useLayoutEffect(() => {
    if (setupSession !== undefined && shouldFocusLaunch.current) {
      shouldFocusLaunch.current = false;
      launchLinkRef.current?.focus();
    }

    if (
      setupSession === undefined &&
      (shouldFocusStart.current ||
        focusStartRequest !== handledFocusStartRequest.current)
    ) {
      shouldFocusStart.current = false;
      handledFocusStartRequest.current = focusStartRequest;
      startButtonRef.current?.focus();
    }
  }, [focusStartRequest, setupSession]);

  const handleReset = () => {
    startRequestSequence.current += 1;
    setLocalError(undefined);
    setStartedResetKey(undefined);
    resetStart();

    shouldFocusStart.current = true;
    onSessionReset?.();
  };

  const handleStartGuided = () => {
    if (startSession.isPending) {
      return;
    }

    const values = getValues();

    if (values.region === "") {
      setLocalError("Choose an AWS Region first.");

      return;
    }

    const built = buildSesSessionPayload(values);

    if (!built.ok) {
      setLocalError(built.error);

      return;
    }

    setLocalError(undefined);
    setStartedResetKey(resetKey);
    onStartSession?.();

    const startedSequence = startRequestSequence.current + 1;
    startRequestSequence.current = startedSequence;

    const triggeredFromButton =
      document.activeElement === startButtonRef.current;

    startSession.mutate(built.payload, {
      onSuccess: (created) => {
        if (
          !mountedRef.current ||
          startRequestSequence.current !== startedSequence
        ) {
          return;
        }

        shouldFocusLaunch.current = triggeredFromButton;
        onSessionReady(created);
      },
    });
  };

  return (
    <div
      className="flex flex-col gap-2.5 rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline"
      ref={cardRef}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium text-kumo-strong">
          1-click AWS CloudFormation setup
        </p>
        {setupSession !== undefined && onSessionReset !== undefined ? (
          <button
            className="-my-1 inline-flex min-h-7 cursor-pointer items-center rounded-sm text-sm whitespace-nowrap text-kumo-subtle underline decoration-kumo-line underline-offset-4 hover:text-kumo-strong hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
            onClick={handleReset}
            type="button"
          >
            Start over
          </button>
        ) : null}
      </div>
      <p className="text-sm text-pretty text-kumo-subtle">
        Creates the least-privilege IAM{" "}
        {setupSession?.authMode === "iam-role" ? "role" : "user"}, Amazon SNS
        bounce topic, confirmed notifications subscription, and SES
        configuration set in one AWS stack.
      </p>
      {setupSession === undefined && onSendingDomainChange !== undefined ? (
        <SesGuidedDomainField
          id={domainFieldId}
          onChange={onSendingDomainChange}
          value={sendingDomain ?? ""}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <SesGuidedSetupBody
          isPending={startSession.isPending}
          launchLinkRef={launchLinkRef}
          onStart={handleStartGuided}
          setupSession={setupSession}
          snsConfirmedAt={snsConfirmedAt}
          startButtonRef={startButtonRef}
        />
      </div>

      <SesGuidedSetupFeedback
        localError={localError}
        onRefetch={() => {
          void polled.refetch();
        }}
        sessionFailure={sessionFailure}
        setupSession={setupSession}
        startError={startedResetKey === resetKey ? startSession.error : null}
        transientPollError={transientPollError}
      />
    </div>
  );
};

/**
 * Live Amazon SES credential verification and verified-identity discovery
 * panel rendered below the AWS credential fields.
 */
export const SesVerifyAndDiscover = ({
  getValues,
  onInspectStart,
  onPickIdentity,
  onResetDiscovery,
  onSessionExpired,
  organizationId,
  resetKey,
  setupSession,
}: {
  getValues: () => {
    readonly accessKeyId: string;
    readonly region: string;
    readonly roleArn: string;
    readonly secretAccessKey: string;
  };
  onInspectStart?: (() => void) | undefined;
  onPickIdentity: (
    identity: typeof SesDiscoveredIdentity.Type,
    discoveredDomain?: DiscoveredSendingDomain
  ) => void;
  onResetDiscovery?: (() => void) | undefined;
  onSessionExpired?: (
    sessionId: ProviderSetupSessionId,
    failure: SesSetupSessionFailure
  ) => void;
  organizationId: OrganizationId;
  resetKey: string;
  setupSession?: SesSetupSession | undefined;
}) => {
  const inspect = useInspectProviderConnection(organizationId);
  const { isPending: inspectPending, reset: resetInspect } = inspect;
  const [localError, setLocalError] = useState<string>();
  const [selectedIdentity, setSelectedIdentity] = useState<string>();

  const [inspection, setInspection] =
    useState<typeof SesAccountInspection.Type>();

  const [inspectedResetKey, setInspectedResetKey] = useState<string>();
  const lastResetKey = useRef(resetKey);

  useEffect(() => {
    if (lastResetKey.current !== resetKey) {
      lastResetKey.current = resetKey;
      setLocalError(undefined);
      setInspection(undefined);
      setSelectedIdentity(undefined);
      setInspectedResetKey(undefined);

      if (!inspectPending) {
        resetInspect();
      }

      onResetDiscovery?.();
    }
  }, [inspectPending, onResetDiscovery, resetInspect, resetKey]);

  const handleInspect = () => {
    if (inspect.isPending) {
      return;
    }

    const values = getValues();

    if (values.region === "") {
      setLocalError("Choose an AWS Region first.");

      return;
    }

    setLocalError(undefined);
    setInspection(undefined);
    setSelectedIdentity(undefined);
    onResetDiscovery?.();

    const startedResetKey = resetKey;

    if (setupSession?.authMode === "iam-role") {
      const rawRoleArn = values.roleArn.trim();

      if (rawRoleArn === "") {
        setLocalError("Paste the IAM role ARN from CloudFormation Outputs.");

        return;
      }

      const parsedRoleArn = decodeAwsRoleArn(rawRoleArn);

      if (Option.isNone(parsedRoleArn)) {
        setLocalError(
          "Enter a valid IAM role ARN (for example, arn:aws:iam::123456789012:role/mailquilt-ses)."
        );

        return;
      }

      const inspectedSessionId = setupSession.id;

      setInspectedResetKey(startedResetKey);
      onInspectStart?.();
      inspect.mutate(
        {
          provider: "ses",
          ses: {
            authMode: "iam-role",
            region: values.region,
            roleArn: parsedRoleArn.value,
          },
          setupSessionId: inspectedSessionId,
        },
        {
          onError: (error) => {
            if (lastResetKey.current !== startedResetKey) {
              return;
            }

            const failure = sesSetupSessionFailure(error);

            if (failure !== undefined) {
              onSessionExpired?.(inspectedSessionId, failure);
            }
          },
          onSuccess: (result) => {
            if (
              lastResetKey.current === startedResetKey &&
              result.provider === "ses"
            ) {
              setInspection(result);
            }
          },
        }
      );

      return;
    }

    if (
      values.accessKeyId.trim() === "" ||
      values.secretAccessKey.trim() === ""
    ) {
      setLocalError("Enter your access key ID and secret access key first.");

      return;
    }

    const parsedCredentials = decodeSesCredentials({
      accessKeyId: values.accessKeyId,
      secretAccessKey: values.secretAccessKey,
    });

    if (Result.isFailure(parsedCredentials)) {
      setLocalError(firstSchemaError(parsedCredentials.failure));

      return;
    }

    setInspectedResetKey(startedResetKey);
    onInspectStart?.();
    inspect.mutate(
      {
        credentials: parsedCredentials.success,
        provider: "ses",
        ses: { authMode: "access-key", region: values.region },
      },
      {
        onSuccess: (result) => {
          if (
            lastResetKey.current === startedResetKey &&
            result.provider === "ses"
          ) {
            setInspection(result);
          }
        },
      }
    );
  };

  const visibleInspectError =
    inspectedResetKey === resetKey &&
    inspect.error !== null &&
    (onSessionExpired === undefined ||
      sesSetupSessionFailure(inspect.error) === undefined)
      ? inspect.error
      : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          aria-disabled={inspect.isPending || undefined}
          onClick={handleInspect}
          size="sm"
          type="button"
          variant="secondary"
        >
          {inspect.isPending
            ? "Checking AWS account…"
            : "Check credentials and discover domains"}
        </Button>
      </div>

      {localError === undefined ? null : (
        <p className="text-sm text-kumo-danger" role="alert">
          {localError}
        </p>
      )}

      {visibleInspectError === null ? null : (
        <Banner
          description={inspectErrorText(visibleInspectError)}
          role="alert"
          title="SES check failed"
          variant="error"
        />
      )}

      {inspection === undefined ? null : (
        <SesInspectionSummary
          inspection={inspection}
          onPickIdentity={(identity, discovered) => {
            setSelectedIdentity(identity.identity);
            onPickIdentity(identity, discovered);
          }}
          selectedIdentity={selectedIdentity}
        />
      )}
    </div>
  );
};

const MAILGUN_API_KEYS_URL = "https://app.mailgun.com/settings/api_security";

const decodeOptionalDomain = Schema.decodeUnknownOption(DomainName);

const MailgunInspectionSummary = ({
  inspection,
  onPickDomain,
  selectedDomain,
}: {
  inspection: typeof MailgunAccountInspection.Type;
  onPickDomain: (
    domain: typeof MailgunDiscoveredDomain.Type,
    discovered?: DiscoveredSendingDomain
  ) => void;
  selectedDomain?: string | undefined;
}) => {
  if (!inspection.canListDomains && inspection.domains.length === 0) {
    return (
      <Banner
        description="This key can send email, but cannot list account domains or configure webhooks automatically. Enter your sending domain above, then finish webhook setup from Bounces and complaints after connecting."
        title="Domain sending key detected"
        variant="default"
      />
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
      <DoneLine>
        Mailgun API key verified ({inspection.region.toUpperCase()})
      </DoneLine>

      {inspection.canConfigureWebhooks ? null : (
        <Banner
          description="This key cannot read your account HTTP webhook signing key automatically. Connect now, then finish webhook setup from Bounces and complaints."
          title="Manual webhook setup needed"
          variant="default"
        />
      )}

      {inspection.domains.length === 0 ? (
        <p className="text-sm text-kumo-subtle">
          No domains were found in this Mailgun region yet.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium text-kumo-strong">
            Discovered Mailgun domains. Choose one to fill Sending domain,
            Sender, and DKIM.
          </p>
          <div className="flex flex-wrap gap-2">
            {inspection.domains.map((item) => {
              const [firstSelector, ...otherSelectors] = item.dkimSelectors;
              const isSelected = selectedDomain === item.domain;

              const discovered: DiscoveredSendingDomain | undefined =
                firstSelector === undefined
                  ? undefined
                  : {
                      dkimSelectors: [firstSelector, ...otherSelectors],
                      domain: item.domain.toLowerCase(),
                      returnPath: null,
                    };

              const label = `${item.domain}${item.verified ? "" : ` (${item.state})`}`;

              return (
                <Button
                  aria-label={label}
                  aria-pressed={isSelected}
                  className="h-auto min-h-8 max-w-full py-1.5 text-left whitespace-normal"
                  key={item.domain}
                  onClick={() => onPickDomain(item, discovered)}
                  size="sm"
                  type="button"
                  variant={isSelected ? "primary" : "secondary"}
                >
                  <Breakable value={item.domain} />
                  {item.verified ? "" : ` (${item.state})`}
                </Button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * Live Mailgun API key verification and verified-domain discovery panel
 * rendered below the Mailgun API key field.
 */
export const MailgunVerifyAndDiscover = ({
  getValues,
  onInspectionChange,
  onPickDomain,
  onResetDiscovery,
  organizationId,
  resetKey,
}: {
  getValues: () => {
    readonly apiKey: string;
    readonly domain: string;
    readonly region: MailgunRegion;
  };
  onInspectionChange?:
    | ((inspection: typeof MailgunAccountInspection.Type | undefined) => void)
    | undefined;
  onPickDomain: (
    domain: typeof MailgunDiscoveredDomain.Type,
    discoveredDomain?: DiscoveredSendingDomain
  ) => void;
  onResetDiscovery?: (() => void) | undefined;
  organizationId: OrganizationId;
  resetKey: string;
}) => {
  const inspect = useInspectProviderConnection(organizationId);
  const { isPending: inspectPending, reset: resetInspect } = inspect;
  const [localError, setLocalError] = useState<string>();
  const [selectedDomain, setSelectedDomain] = useState<string>();

  const [inspection, setInspection] =
    useState<typeof MailgunAccountInspection.Type>();

  const [inspectedResetKey, setInspectedResetKey] = useState<string>();
  const lastResetKey = useRef(resetKey);

  useEffect(() => {
    if (lastResetKey.current !== resetKey) {
      lastResetKey.current = resetKey;
      setLocalError(undefined);
      setInspection(undefined);
      setSelectedDomain(undefined);
      setInspectedResetKey(undefined);
      onInspectionChange?.(undefined);

      if (!inspectPending) {
        resetInspect();
      }

      onResetDiscovery?.();
    }
  }, [
    inspectPending,
    onInspectionChange,
    onResetDiscovery,
    resetInspect,
    resetKey,
  ]);

  const handleInspect = () => {
    if (inspect.isPending) {
      return;
    }

    const values = getValues();
    const apiKey = values.apiKey.trim();

    if (apiKey === "") {
      setLocalError("Enter your Mailgun API key first.");

      return;
    }

    const parsedCredentials = decodeMailgunCredentials({
      apiKey: values.apiKey,
    });

    if (Result.isFailure(parsedCredentials)) {
      setLocalError(firstSchemaError(parsedCredentials.failure));

      return;
    }

    const rawDomain = values.domain.trim();
    const parsedDomain = decodeOptionalDomain(rawDomain);

    if (rawDomain !== "" && Option.isNone(parsedDomain)) {
      setLocalError(
        "Enter a valid sending domain (for example, mg.example.com)."
      );

      return;
    }

    setLocalError(undefined);
    setInspection(undefined);
    setSelectedDomain(undefined);
    onInspectionChange?.(undefined);
    onResetDiscovery?.();

    const startedResetKey = resetKey;

    setInspectedResetKey(startedResetKey);
    inspect.mutate(
      {
        credentials: parsedCredentials.success,
        mailgun: Option.isSome(parsedDomain)
          ? { domain: parsedDomain.value, region: values.region }
          : { region: values.region },
        provider: "mailgun",
      },
      {
        onSuccess: (result) => {
          if (
            lastResetKey.current === startedResetKey &&
            result.provider === "mailgun"
          ) {
            setInspection(result);
            onInspectionChange?.(result);
          }
        },
      }
    );
  };

  const visibleInspectError =
    inspectedResetKey === resetKey ? inspect.error : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button
          aria-disabled={inspect.isPending || undefined}
          onClick={handleInspect}
          size="sm"
          type="button"
          variant="secondary"
        >
          {inspect.isPending
            ? "Checking Mailgun key…"
            : "Check key and discover domains"}
        </Button>
        <ExternalLink href={MAILGUN_API_KEYS_URL}>
          Manage Mailgun API keys
        </ExternalLink>
      </div>

      {localError === undefined ? null : (
        <p className="text-sm text-kumo-danger" role="alert">
          {localError}
        </p>
      )}

      {visibleInspectError === null ? null : (
        <Banner
          description={inspectErrorText(visibleInspectError)}
          role="alert"
          title="Mailgun check failed"
          variant="error"
        />
      )}

      {inspection === undefined ? null : (
        <MailgunInspectionSummary
          inspection={inspection}
          onPickDomain={(item, discovered) => {
            setSelectedDomain(item.domain);
            onPickDomain(item, discovered);
          }}
          selectedDomain={selectedDomain}
        />
      )}
    </div>
  );
};

const POSTMARK_SERVERS_URL = "https://account.postmarkapp.com/servers";

const streamTypeLabel = (streamType: "broadcast" | "transactional") =>
  streamType === "broadcast" ? "Broadcast" : "Transactional";

const PostmarkInspectionSummary = ({
  createError,
  creatingStream,
  inspection,
  onCreateBroadcastStream,
  onPickStream,
  selectedStreamId,
  streamButtonRefs,
}: {
  createError: Error | null;
  creatingStream: boolean;
  inspection: typeof PostmarkAccountInspection.Type;
  onCreateBroadcastStream: () => void;
  onPickStream: (stream: typeof PostmarkDiscoveredStream.Type) => void;
  selectedStreamId?: string | undefined;
  streamButtonRefs: React.RefObject<Map<string, HTMLButtonElement>>;
}) => {
  const selectedStream = inspection.streams.find(
    (stream) => stream.id === selectedStreamId
  );

  return (
    <div className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
      <DoneLine>
        Postmark server “{inspection.serverName}” verified. Automatic webhook
        setup is ready.
      </DoneLine>

      {inspection.streams.length === 0 ? (
        <p className="text-sm text-kumo-subtle">
          No outbound Message Streams were found on this Postmark server yet.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium text-kumo-strong">
            Discovered Message Streams. Choose one to fill Message stream ID.
          </p>
          <div className="flex flex-wrap gap-2">
            {inspection.streams.map((stream) => {
              const isSelected = selectedStreamId === stream.id;

              const label = `${stream.id} (${streamTypeLabel(stream.streamType)})`;

              return (
                <Button
                  aria-label={label}
                  aria-pressed={isSelected}
                  className="h-auto min-h-8 max-w-full py-1.5 text-left whitespace-normal"
                  key={stream.id}
                  onClick={() => onPickStream(stream)}
                  ref={(element) => {
                    if (element === null) {
                      streamButtonRefs.current.delete(stream.id);
                    } else {
                      streamButtonRefs.current.set(stream.id, element);
                    }
                  }}
                  size="sm"
                  type="button"
                  variant={isSelected ? "primary" : "secondary"}
                >
                  <Breakable value={stream.id} /> (
                  {streamTypeLabel(stream.streamType)})
                </Button>
              );
            })}
          </div>
        </div>
      )}

      {selectedStream?.streamType === "broadcast" &&
      selectedStream.unsubscribeHandling === "postmark" ? (
        <div className="border-t border-kumo-hairline pt-2.5">
          <p className="text-sm text-pretty text-kumo-subtle">
            This Broadcast stream uses Postmark’s default unsubscribe footer and
            header. Mailquilt syncs Postmark unsubscribes back automatically, or
            ask Postmark Support to enable “Manage unsubscribes on your own” on
            this stream to use only Mailquilt’s unsubscribe link.
          </p>
        </div>
      ) : null}

      {inspection.hasBroadcastStream ? null : (
        <div className="flex flex-col gap-2 border-t border-kumo-hairline pt-2.5">
          <p className="text-sm text-pretty text-kumo-subtle">
            This server doesn’t have a Broadcast stream yet. Postmark requires a
            Broadcast stream for Campaigns and bulk newsletters.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              aria-disabled={creatingStream || undefined}
              onClick={onCreateBroadcastStream}
              size="sm"
              type="button"
              variant="secondary"
            >
              {creatingStream
                ? "Creating Broadcast stream…"
                : "Create Broadcast stream"}
            </Button>
          </div>
          {createError === null ? null : (
            <Banner
              description={inspectErrorText(createError)}
              role="alert"
              title="Couldn’t create Broadcast stream"
              variant="error"
            />
          )}
        </div>
      )}
    </div>
  );
};

/**
 * Live Postmark Server API token verification, Message Stream discovery, and
 * 1-click Broadcast stream creation panel rendered below the token field.
 */
export const PostmarkVerifyAndDiscover = ({
  getValues,
  onPickStream,
  organizationId,
  resetKey,
}: {
  getValues: () => {
    readonly messageStream: string;
    readonly serverToken: string;
  };
  onPickStream: (stream: typeof PostmarkDiscoveredStream.Type) => void;
  organizationId: OrganizationId;
  resetKey: string;
}) => {
  const inspect = useInspectProviderConnection(organizationId);
  const createStream = useCreatePostmarkBroadcastStream(organizationId);
  const { isPending: inspectPending, reset: resetInspect } = inspect;
  const { isPending: createPending, reset: resetCreate } = createStream;
  const [localError, setLocalError] = useState<string>();
  const [selectedStreamId, setSelectedStreamId] = useState<string>();

  const [inspection, setInspection] =
    useState<typeof PostmarkAccountInspection.Type>();

  const [inspectedResetKey, setInspectedResetKey] = useState<string>();
  const lastResetKey = useRef(resetKey);
  const pendingFocusStreamId = useRef<string | undefined>(undefined);
  const streamButtonRefs = useRef(new Map<string, HTMLButtonElement>());

  useEffect(() => {
    const targetId = pendingFocusStreamId.current;

    if (targetId === undefined || inspection === undefined) {
      return;
    }

    pendingFocusStreamId.current = undefined;
    streamButtonRefs.current.get(targetId)?.focus();
  }, [inspection]);

  useEffect(() => {
    if (lastResetKey.current !== resetKey) {
      lastResetKey.current = resetKey;
      setLocalError(undefined);
      setInspection(undefined);
      setSelectedStreamId(undefined);
      setInspectedResetKey(undefined);

      if (!inspectPending) {
        resetInspect();
      }

      if (!createPending) {
        resetCreate();
      }
    }
  }, [createPending, inspectPending, resetCreate, resetInspect, resetKey]);

  const handleInspect = () => {
    if (inspect.isPending) {
      return;
    }

    const rawToken = getValues().serverToken;

    if (rawToken.trim() === "") {
      setLocalError("Enter your Postmark Server API token first.");

      return;
    }

    const parsedCredentials = decodePostmarkCredentials({
      serverToken: rawToken,
    });

    if (Result.isFailure(parsedCredentials)) {
      setLocalError(firstSchemaError(parsedCredentials.failure));

      return;
    }

    setLocalError(undefined);
    setInspection(undefined);
    setSelectedStreamId(undefined);

    if (!createStream.isPending) {
      createStream.reset();
    }

    const startedResetKey = resetKey;

    setInspectedResetKey(startedResetKey);
    inspect.mutate(
      {
        credentials: parsedCredentials.success,
        provider: "postmark",
      },
      {
        onSuccess: (result) => {
          if (
            lastResetKey.current === startedResetKey &&
            result.provider === "postmark"
          ) {
            setInspection(result);

            const currentStream = getValues().messageStream.trim();

            const existing =
              currentStream === ""
                ? undefined
                : result.streams.find((s) => s.id === currentStream);

            if (existing !== undefined) {
              setSelectedStreamId(existing.id);
            } else if (currentStream === "") {
              const preferred =
                result.streams.find((s) => s.streamType === "broadcast") ??
                result.streams[0];

              if (preferred !== undefined) {
                setSelectedStreamId(preferred.id);
                onPickStream(preferred);
              }
            }
          }
        },
      }
    );
  };

  const handleCreateBroadcastStream = () => {
    if (createStream.isPending) {
      return;
    }

    const rawToken = getValues().serverToken;

    if (rawToken.trim() === "") {
      setLocalError("Enter your Postmark Server API token first.");

      return;
    }

    const parsedCredentials = decodePostmarkCredentials({
      serverToken: rawToken,
    });

    if (Result.isFailure(parsedCredentials)) {
      setLocalError(firstSchemaError(parsedCredentials.failure));

      return;
    }

    setLocalError(undefined);
    const startedResetKey = resetKey;

    createStream.mutate(
      {
        credentials: parsedCredentials.success,
      },
      {
        onSuccess: (created) => {
          if (lastResetKey.current !== startedResetKey) {
            return;
          }

          const newStream: typeof PostmarkDiscoveredStream.Type = {
            id: created.id,
            name: created.name,
            streamType: "broadcast",
            unsubscribeHandling: created.unsubscribeHandling,
          };

          setInspection((current) =>
            current === undefined
              ? current
              : {
                  ...current,
                  hasBroadcastStream: true,
                  streams: current.streams.some((s) => s.id === newStream.id)
                    ? current.streams
                    : [...current.streams, newStream],
                }
          );
          setSelectedStreamId(newStream.id);
          pendingFocusStreamId.current = newStream.id;
          onPickStream(newStream);
        },
      }
    );
  };

  const visibleInspectError =
    inspectedResetKey === resetKey ? inspect.error : null;

  const visibleCreateError =
    inspectedResetKey === resetKey ? createStream.error : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button
          aria-disabled={inspect.isPending || undefined}
          onClick={handleInspect}
          size="sm"
          type="button"
          variant="secondary"
        >
          {inspect.isPending
            ? "Checking Postmark token…"
            : "Check token and discover streams"}
        </Button>
        <ExternalLink href={POSTMARK_SERVERS_URL}>
          Open Postmark Servers
        </ExternalLink>
      </div>

      {localError === undefined ? null : (
        <p className="text-sm text-kumo-danger" role="alert">
          {localError}
        </p>
      )}

      {visibleInspectError === null ? null : (
        <Banner
          description={inspectErrorText(visibleInspectError)}
          role="alert"
          title="Postmark check failed"
          variant="error"
        />
      )}

      {inspection === undefined ? null : (
        <PostmarkInspectionSummary
          createError={visibleCreateError}
          creatingStream={createStream.isPending}
          inspection={inspection}
          onCreateBroadcastStream={handleCreateBroadcastStream}
          onPickStream={(stream) => {
            setSelectedStreamId(stream.id);
            onPickStream(stream);
          }}
          selectedStreamId={selectedStreamId}
          streamButtonRefs={streamButtonRefs}
        />
      )}
    </div>
  );
};

const SENDGRID_API_KEYS_URL = "https://app.sendgrid.com/settings/api_keys";

const sendGridScopeSummary = (
  inspection: typeof SendGridAccountInspection.Type
) => {
  const capabilities: string[] = [];

  if (inspection.canSend) {
    capabilities.push("Mail Send");
  }

  if (inspection.canListDomains) {
    capabilities.push("Authenticated Domains");
  }

  if (inspection.canConfigureWebhooks) {
    capabilities.push("Event Webhooks");
  }

  return capabilities.length === 0
    ? "SendGrid API key verified"
    : `SendGrid API key verified: ${capabilities.join(", ")}`;
};

const SendGridDiscoveredDomainsList = ({
  domains,
  onPickDomain,
  selectedDomain,
}: {
  domains: readonly (typeof SendGridDiscoveredDomain.Type)[];
  onPickDomain: (
    domain: typeof SendGridDiscoveredDomain.Type,
    discovered?: DiscoveredSendingDomain
  ) => void;
  selectedDomain?: string | undefined;
}) => {
  if (domains.length === 0) {
    return (
      <p className="text-sm text-kumo-subtle">
        No authenticated domains were found in this SendGrid account yet.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium text-kumo-strong">
        Authenticated SendGrid domains. Choose one to fill Sender and DKIM.
      </p>
      <div className="flex flex-wrap gap-2">
        {domains.map((item) => {
          const [firstSelector, ...otherSelectors] = item.dkimSelectors;
          const isSelected = selectedDomain === item.domain;

          const discovered: DiscoveredSendingDomain | undefined =
            firstSelector === undefined
              ? undefined
              : {
                  dkimSelectors: [firstSelector, ...otherSelectors],
                  domain: item.domain.toLowerCase(),
                  returnPath: null,
                };

          const label = `${item.domain}${item.verified ? "" : " (pending)"}`;

          return (
            <Button
              aria-label={label}
              aria-pressed={isSelected}
              className="h-auto min-h-8 max-w-full py-1.5 text-left whitespace-normal"
              key={item.domain}
              onClick={() => onPickDomain(item, discovered)}
              size="sm"
              type="button"
              variant={isSelected ? "primary" : "secondary"}
            >
              <Breakable value={item.domain} />
              {item.verified ? "" : " (pending)"}
            </Button>
          );
        })}
      </div>
    </div>
  );
};

const SendGridInspectionSummary = ({
  inspection,
  onPickDomain,
  selectedDomain,
}: {
  inspection: typeof SendGridAccountInspection.Type;
  onPickDomain: (
    domain: typeof SendGridDiscoveredDomain.Type,
    discovered?: DiscoveredSendingDomain
  ) => void;
  selectedDomain?: string | undefined;
}) => {
  if (!inspection.canSend) {
    return (
      <Banner
        description="This SendGrid API key doesn’t include the Mail Send permission (mail.send). Grant Mail Send in SendGrid and generate a new API key."
        role="alert"
        title="API key cannot send email"
        variant="error"
      />
    );
  }

  if (!inspection.canListDomains && !inspection.canConfigureWebhooks) {
    return (
      <Banner
        description="This key can send email, but doesn’t include domain discovery or Event Webhook permissions. Connect now, then finish webhook setup from Bounces and complaints."
        title="Send-only API key detected"
        variant="default"
      />
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
      <DoneLine>{sendGridScopeSummary(inspection)}</DoneLine>

      {inspection.canConfigureWebhooks ? null : (
        <Banner
          description="This key cannot configure Event Webhooks automatically. Connect now, then add your signed webhook URL and ECDSA verification key from Bounces and complaints."
          title="Send-only API key detected"
          variant="default"
        />
      )}

      {inspection.canListDomains ? (
        <SendGridDiscoveredDomainsList
          domains={inspection.domains}
          onPickDomain={onPickDomain}
          selectedDomain={selectedDomain}
        />
      ) : null}
    </div>
  );
};

/**
 * Live SendGrid API key scope inspection and authenticated-domain discovery
 * panel rendered below the SendGrid API key field.
 */
export const SendGridVerifyAndDiscover = ({
  getValues,
  onInspectionChange,
  onPickDomain,
  onResetDiscovery,
  organizationId,
  resetKey,
}: {
  getValues: () => {
    readonly apiKey: string;
  };
  onInspectionChange?:
    | ((inspection: typeof SendGridAccountInspection.Type | undefined) => void)
    | undefined;
  onPickDomain: (
    domain: typeof SendGridDiscoveredDomain.Type,
    discoveredDomain?: DiscoveredSendingDomain
  ) => void;
  onResetDiscovery?: (() => void) | undefined;
  organizationId: OrganizationId;
  resetKey: string;
}) => {
  const inspect = useInspectProviderConnection(organizationId);
  const { isPending: inspectPending, reset: resetInspect } = inspect;
  const [localError, setLocalError] = useState<string>();
  const [selectedDomain, setSelectedDomain] = useState<string>();

  const [inspection, setInspection] =
    useState<typeof SendGridAccountInspection.Type>();

  const [inspectedResetKey, setInspectedResetKey] = useState<string>();
  const lastResetKey = useRef(resetKey);

  useEffect(() => {
    if (lastResetKey.current !== resetKey) {
      lastResetKey.current = resetKey;
      setLocalError(undefined);
      setInspection(undefined);
      setSelectedDomain(undefined);
      setInspectedResetKey(undefined);
      onInspectionChange?.(undefined);

      if (!inspectPending) {
        resetInspect();
      }

      onResetDiscovery?.();
    }
  }, [
    inspectPending,
    onInspectionChange,
    onResetDiscovery,
    resetInspect,
    resetKey,
  ]);

  const handleInspect = () => {
    if (inspect.isPending) {
      return;
    }

    const values = getValues();

    if (values.apiKey.trim() === "") {
      setLocalError("Enter your SendGrid API key first.");

      return;
    }

    const parsedCredentials = decodeSendGridCredentials({
      apiKey: values.apiKey,
    });

    if (Result.isFailure(parsedCredentials)) {
      setLocalError(firstSchemaError(parsedCredentials.failure));

      return;
    }

    setLocalError(undefined);
    setInspection(undefined);
    setSelectedDomain(undefined);
    onInspectionChange?.(undefined);
    onResetDiscovery?.();

    const startedResetKey = resetKey;

    setInspectedResetKey(startedResetKey);
    inspect.mutate(
      {
        credentials: parsedCredentials.success,
        provider: "sendgrid",
      },
      {
        onSuccess: (result) => {
          if (
            lastResetKey.current === startedResetKey &&
            result.provider === "sendgrid"
          ) {
            setInspection(result);
            onInspectionChange?.(result);
          }
        },
      }
    );
  };

  const visibleInspectError =
    inspectedResetKey === resetKey ? inspect.error : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button
          aria-disabled={inspect.isPending || undefined}
          onClick={handleInspect}
          size="sm"
          type="button"
          variant="secondary"
        >
          {inspect.isPending
            ? "Checking SendGrid key…"
            : "Check key and discover domains"}
        </Button>
        <ExternalLink href={SENDGRID_API_KEYS_URL}>
          Create API key in SendGrid
        </ExternalLink>
      </div>

      {localError === undefined ? null : (
        <p className="text-sm text-kumo-danger" role="alert">
          {localError}
        </p>
      )}

      {visibleInspectError === null ? null : (
        <Banner
          description={inspectErrorText(visibleInspectError)}
          role="alert"
          title="SendGrid check failed"
          variant="error"
        />
      )}

      {inspection === undefined ? null : (
        <SendGridInspectionSummary
          inspection={inspection}
          onPickDomain={(item, discovered) => {
            setSelectedDomain(item.domain);
            onPickDomain(item, discovered);
          }}
          selectedDomain={selectedDomain}
        />
      )}
    </div>
  );
};

const LETTERMINT_DASHBOARD_URL = "https://dash.lettermint.co";

const lettermintRouteTypeLabel = (
  routeType: typeof LettermintDiscoveredRoute.Type.routeType
) => {
  if (routeType === "broadcast") {
    return "Broadcast";
  }

  if (routeType === "sandbox") {
    return "Sandbox";
  }

  return "Transactional";
};

const LettermintInspectionSummary = ({
  inspection,
  onPickDomain,
  onPickRoute,
  selectedBroadcastRoute,
  selectedDomain,
  selectedSandboxRoute,
  selectedTransactionalRoute,
}: {
  readonly inspection: typeof LettermintAccountInspection.Type;
  readonly onPickDomain: (
    domain: typeof LettermintDiscoveredDomain.Type,
    discovered?: DiscoveredSendingDomain
  ) => void;
  readonly onPickRoute: (route: typeof LettermintDiscoveredRoute.Type) => void;
  readonly selectedBroadcastRoute?: string | undefined;
  readonly selectedDomain?: string | undefined;
  readonly selectedSandboxRoute?: string | undefined;
  readonly selectedTransactionalRoute?: string | undefined;
}) => (
  <div className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
    <DoneLine>Lettermint EU API token verified.</DoneLine>

    {inspection.routes.length > 0 ? (
      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium text-kumo-strong">
          Discovered Lettermint routes. Choose one to fill its route slug.
        </p>
        <div className="flex flex-wrap gap-2">
          {inspection.routes.map((route) => {
            const isSelected =
              (route.routeType === "transactional" &&
                selectedTransactionalRoute === route.id) ||
              (route.routeType === "broadcast" &&
                selectedBroadcastRoute === route.id) ||
              (route.routeType === "sandbox" &&
                selectedSandboxRoute === route.id);

            const typeLabel = lettermintRouteTypeLabel(route.routeType);

            return (
              <Button
                aria-label={`${route.id} (${typeLabel})`}
                aria-pressed={isSelected}
                className="h-auto min-h-8 max-w-full py-1.5 text-left whitespace-normal"
                key={route.id}
                onClick={() => onPickRoute(route)}
                size="sm"
                type="button"
                variant={isSelected ? "primary" : "secondary"}
              >
                <Breakable value={route.id} /> ({typeLabel})
              </Button>
            );
          })}
        </div>
      </div>
    ) : (
      <p className="text-sm text-kumo-subtle">
        No routes were returned for this token. Enter your Transactional and
        optional Broadcast route slugs below.
      </p>
    )}

    {inspection.canListDomains && inspection.domains.length > 0 ? (
      <div className="flex flex-col gap-2 border-t border-kumo-hairline pt-2.5">
        <p className="text-sm font-medium text-kumo-strong">
          Discovered sending domains. Choose one to fill Sender and DKIM.
        </p>
        <div className="flex flex-wrap gap-2">
          {inspection.domains.map((item) => {
            const [firstSelector, ...otherSelectors] = item.dkimSelectors;
            const isSelected = selectedDomain === item.domain;

            const discovered: DiscoveredSendingDomain | undefined =
              firstSelector === undefined
                ? undefined
                : {
                    dkimSelectors: [firstSelector, ...otherSelectors],
                    domain: item.domain,
                    returnPath: item.returnPath,
                  };

            const dnsLabel = [
              item.dns.dkim ? "DKIM" : null,
              item.dns.spf ? "SPF" : null,
              item.dns.dmarc ? "DMARC" : null,
            ]
              .filter((part): part is string => part !== null)
              .join(", ");

            const verifiedSuffix = dnsLabel === "" ? "" : ` (${dnsLabel})`;

            const statusSuffix = item.verified
              ? verifiedSuffix
              : ` (${item.state})`;

            return (
              <Button
                aria-label={`${item.domain}${item.verified ? "" : ` (${item.state})`}`}
                aria-pressed={isSelected}
                className="h-auto min-h-8 max-w-full py-1.5 text-left whitespace-normal"
                key={item.domain}
                onClick={() => onPickDomain(item, discovered)}
                size="sm"
                type="button"
                variant={isSelected ? "primary" : "secondary"}
              >
                <Breakable value={item.domain} />
                {statusSuffix}
              </Button>
            );
          })}
        </div>
      </div>
    ) : null}
  </div>
);

/** Live Lettermint API token verification + route and domain discovery assistant. */
export const LettermintVerifyAndDiscover = ({
  getValues,
  onPickDomain,
  onPickRoute,
  onResetDiscovery,
  organizationId,
  resetKey,
}: {
  readonly getValues: () => {
    readonly apiToken: string;
    readonly broadcastRoute: string;
    readonly sandboxRoute: string;
    readonly transactionalRoute: string;
  };
  readonly onPickDomain: (
    domain: typeof LettermintDiscoveredDomain.Type,
    discovered?: DiscoveredSendingDomain
  ) => void;
  readonly onPickRoute: (route: typeof LettermintDiscoveredRoute.Type) => void;
  readonly onResetDiscovery?: () => void;
  readonly organizationId: OrganizationId;
  readonly resetKey: string;
}) => {
  const inspect = useInspectProviderConnection(organizationId);
  const { isPending: inspectPending, reset: resetInspect } = inspect;
  const [localError, setLocalError] = useState<string>();

  const [inspection, setInspection] =
    useState<typeof LettermintAccountInspection.Type>();

  const [selectedDomain, setSelectedDomain] = useState<string>();
  const [inspectedResetKey, setInspectedResetKey] = useState<string>();
  const lastResetKey = useRef(resetKey);

  useEffect(() => {
    if (lastResetKey.current !== resetKey) {
      lastResetKey.current = resetKey;
      setLocalError(undefined);
      setInspection(undefined);
      setSelectedDomain(undefined);
      setInspectedResetKey(undefined);
      onResetDiscovery?.();

      if (!inspectPending) {
        resetInspect();
      }
    }
  }, [inspectPending, onResetDiscovery, resetInspect, resetKey]);

  const handleInspect = () => {
    if (inspect.isPending) {
      return;
    }

    const values = getValues();
    const apiToken = values.apiToken.trim();

    if (apiToken === "") {
      setLocalError("Enter your Lettermint API token first.");

      return;
    }

    const parsedCredentials = decodeLettermintCredentials({
      apiToken: values.apiToken,
    });

    if (Result.isFailure(parsedCredentials)) {
      setLocalError(firstSchemaError(parsedCredentials.failure));

      return;
    }

    setLocalError(undefined);
    setInspection(undefined);
    setSelectedDomain(undefined);
    onResetDiscovery?.();

    const startedResetKey = resetKey;

    setInspectedResetKey(startedResetKey);
    inspect.mutate(
      {
        credentials: parsedCredentials.success,
        provider: "lettermint",
      },
      {
        onSuccess: (result) => {
          if (
            lastResetKey.current === startedResetKey &&
            result.provider === "lettermint"
          ) {
            setInspection(result);
          }
        },
      }
    );
  };

  const visibleInspectError =
    inspectedResetKey === resetKey ? inspect.error : null;

  const currentValues = getValues();

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button
          aria-disabled={inspect.isPending || undefined}
          onClick={handleInspect}
          size="sm"
          type="button"
          variant="secondary"
        >
          {inspect.isPending
            ? "Checking Lettermint token…"
            : "Check token and discover routes"}
        </Button>
        <ExternalLink href={LETTERMINT_DASHBOARD_URL}>
          Open Lettermint dashboard
        </ExternalLink>
      </div>

      {localError === undefined ? null : (
        <p className="text-sm text-kumo-danger" role="alert">
          {localError}
        </p>
      )}

      {visibleInspectError === null ? null : (
        <Banner
          description={inspectErrorText(visibleInspectError)}
          role="alert"
          title="Lettermint check failed"
          variant="error"
        />
      )}

      {inspection === undefined ? null : (
        <LettermintInspectionSummary
          inspection={inspection}
          onPickDomain={(item, discovered) => {
            setSelectedDomain(item.domain);
            onPickDomain(item, discovered);
          }}
          onPickRoute={onPickRoute}
          selectedBroadcastRoute={currentValues.broadcastRoute.trim()}
          selectedDomain={selectedDomain}
          selectedSandboxRoute={currentValues.sandboxRoute.trim()}
          selectedTransactionalRoute={currentValues.transactionalRoute.trim()}
        />
      )}
    </div>
  );
};
