import { Banner, Button } from "@cloudflare/kumo";
import type {
  MailgunAccountInspection,
  MailgunDiscoveredDomain,
  MailgunRegion,
  MailtrapAccountInspection,
  MailtrapDiscoveredDomain,
  MailtrapStream,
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
import { DomainName, SendFailed } from "@repo/domain";
import { Option, Redacted, Schema } from "effect";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  isApiErrorTag,
  matchApiError,
  rateLimitedMessage,
} from "../api-errors.ts";
import { ArrowSquareOutIcon } from "../icons/icons.tsx";
import {
  useCreatePostmarkBroadcastStream,
  useCreateSesSetupSession,
  useInspectProviderConnection,
  useSesSetupSession,
} from "./providers-api.ts";
import type { SmtpPreset } from "./smtp-presets.ts";
import { SMTP_PRESETS } from "./smtp-presets.ts";

interface SmtpInspectPayload {
  credentials?: {
    readonly password: Redacted.Redacted<string>;
    readonly username: Redacted.Redacted<string>;
  };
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
    className="hover:decoration-kumo-strong inline-flex w-fit items-center gap-1.5 rounded-sm text-sm font-medium text-kumo-strong underline decoration-kumo-line underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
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
    <span>{children}</span>
  </span>
);

/**
 * Curated SMTP preset strip (Postmark, Mailgun, Resend, Brevo, SendGrid,
 * Microsoft 365, Cloudflare Email) that fills server settings in one click.
 */
export const SmtpPresetStrip = ({
  activePresetId,
  onSelect,
}: {
  activePresetId?: string | undefined;
  onSelect: (preset: SmtpPreset) => void;
}) => {
  const active = SMTP_PRESETS.find((preset) => preset.id === activePresetId);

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
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-kumo-subtle">
          {active.note === undefined ? null : <span>{active.note}</span>}
          <ExternalLink href={active.docsUrl}>
            {active.label} SMTP guide
          </ExternalLink>
        </div>
      )}
    </div>
  );
};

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
  const lastResetKey = useRef(resetKey);

  useEffect(() => {
    if (lastResetKey.current !== resetKey) {
      lastResetKey.current = resetKey;
      setLocalError(undefined);
      setVerifiedMessage(undefined);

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
    const host = values.host.trim();
    const port = Number(values.port.trim());

    if (host === "" || !Number.isInteger(port) || port < 1 || port > 65_535) {
      setLocalError("Enter a valid SMTP host and port first.");
      setVerifiedMessage(undefined);

      return;
    }

    const requiresCredentials = values.signIn === "new";
    const username = values.username.trim();

    if (requiresCredentials && (username === "" || values.password === "")) {
      setLocalError("Enter your username and password first.");
      setVerifiedMessage(undefined);

      return;
    }

    setLocalError(undefined);
    setVerifiedMessage(undefined);

    const payload: SmtpInspectPayload = {
      provider: "smtp",
      smtp: { host, port, security: values.security },
    };

    if (requiresCredentials) {
      payload.credentials = {
        password: Redacted.make(values.password),
        username: Redacted.make(username),
      };
    }

    const successText = requiresCredentials
      ? "Server handshake and sign-in passed"
      : "Server handshake passed";

    inspect.mutate(payload, {
      onSuccess: () => setVerifiedMessage(successText),
    });
  };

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
      {inspect.error === null ? null : (
        <Banner
          description={inspectErrorText(inspect.error)}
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

          return (
            <Button
              aria-pressed={isSelected}
              className="h-auto min-h-8 max-w-full py-1.5 text-left break-all whitespace-normal"
              key={identity.identity}
              onClick={() => onPickIdentity(identity, discovered)}
              size="sm"
              type="button"
              variant={isSelected ? "primary" : "secondary"}
            >
              {identity.identity}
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
      AWS credentials verified — up to {inspection.maxSendRate}{" "}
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
  const domainPart = values.fromEmail.includes("@")
    ? values.fromEmail.slice(values.fromEmail.lastIndexOf("@") + 1).trim()
    : "";

  const sessionPayload: SesSessionPayload = { region: values.region };

  if (values.configurationSetName.trim() !== "") {
    sessionPayload.configurationSetName = values.configurationSetName.trim();
  }

  if (domainPart !== "" && domainPart.includes(".")) {
    sessionPayload.domain = domainPart.toLowerCase();
  }

  return sessionPayload;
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

  return (
    <>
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
    </>
  );
};

/**
 * 1-click AWS CloudFormation setup card rendered above the Amazon SES
 * credential inputs. Reserves the connection's SNS notifications URL and polls
 * until SNS confirms its subscription.
 */
export const SesGuidedSetupCard = ({
  focusStartRequest = 0,
  getValues,
  onSessionExpired,
  onSessionReady,
  onSessionReset,
  onStartSession,
  organizationId,
  sessionFailure,
  setupSession,
}: {
  focusStartRequest?: number | undefined;
  getValues: () => {
    readonly configurationSetName: string;
    readonly fromEmail: string;
    readonly region: string;
  };
  onSessionExpired?: (
    sessionId: ProviderSetupSessionId,
    failure: SesSetupSessionFailure
  ) => void;
  onSessionReady: (session: SesSetupSession) => void;
  onSessionReset?: () => void;
  onStartSession?: () => void;
  organizationId: OrganizationId;
  sessionFailure?: SesSetupSessionFailure | undefined;
  setupSession?: SesSetupSession | undefined;
}) => {
  const startSession = useCreateSesSetupSession(organizationId);
  const cardRef = useRef<HTMLDivElement>(null);
  const startButtonRef = useRef<HTMLButtonElement>(null);
  const launchLinkRef = useRef<HTMLAnchorElement>(null);
  const shouldFocusLaunch = useRef(false);
  const shouldFocusStart = useRef(false);
  const handledFocusStartRequest = useRef(focusStartRequest);
  const [localError, setLocalError] = useState<string>();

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
    setLocalError(undefined);

    if (!startSession.isPending) {
      startSession.reset();
    }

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

    setLocalError(undefined);
    onStartSession?.();

    const sessionPayload = buildSesSessionPayload(values);

    const triggeredFromButton =
      document.activeElement === startButtonRef.current;

    startSession.mutate(sessionPayload, {
      onSuccess: (created) => {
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
            className="hover:decoration-kumo-strong -my-1 inline-flex min-h-7 cursor-pointer items-center rounded-sm text-sm whitespace-nowrap text-kumo-subtle underline decoration-kumo-line underline-offset-4 hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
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

      {startSession.error === null ? null : (
        <Banner
          description={inspectErrorText(startSession.error)}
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
          <Button
            onClick={() => {
              void polled.refetch();
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            Check again
          </Button>
        </div>
      )}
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
      if (values.roleArn.trim() === "") {
        setLocalError("Paste the IAM role ARN from CloudFormation Outputs.");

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
            roleArn: values.roleArn.trim(),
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

    setInspectedResetKey(startedResetKey);
    onInspectStart?.();
    inspect.mutate(
      {
        credentials: {
          accessKeyId: Redacted.make(values.accessKeyId.trim()),
          secretAccessKey: Redacted.make(values.secretAccessKey.trim()),
        },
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

              return (
                <Button
                  aria-pressed={isSelected}
                  className="h-auto min-h-8 max-w-full py-1.5 text-left break-all whitespace-normal"
                  key={item.domain}
                  onClick={() => onPickDomain(item, discovered)}
                  size="sm"
                  type="button"
                  variant={isSelected ? "primary" : "secondary"}
                >
                  {item.domain}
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

    setLocalError(undefined);
    setInspection(undefined);
    setSelectedDomain(undefined);
    onInspectionChange?.(undefined);
    onResetDiscovery?.();

    const startedResetKey = resetKey;
    const parsedDomain = decodeOptionalDomain(values.domain.trim());

    setInspectedResetKey(startedResetKey);
    inspect.mutate(
      {
        credentials: { apiKey: Redacted.make(apiKey) },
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

const MAILTRAP_API_TOKENS_URL = "https://mailtrap.io/api-tokens";

const MailtrapInspectionSummary = ({
  inspection,
  onPickDomain,
  selectedDomainId,
}: {
  inspection: typeof MailtrapAccountInspection.Type;
  onPickDomain: (
    domain: typeof MailtrapDiscoveredDomain.Type,
    discovered?: DiscoveredSendingDomain
  ) => void;
  selectedDomainId?: number | undefined;
}) => {
  if (!inspection.canListDomains && inspection.domains.length === 0) {
    return (
      <Banner
        description="This token can send email, but cannot list account sending domains or configure webhooks automatically. Connect now, then finish webhook setup from Bounces and complaints."
        title="Send-only API token detected"
        variant="default"
      />
    );
  }

  const streamLabel =
    inspection.stream === "bulk" ? "Bulk stream" : "Transactional stream";

  return (
    <div className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
      <DoneLine>Mailtrap API token verified ({streamLabel})</DoneLine>

      {inspection.canConfigureWebhooks ? null : (
        <Banner
          description="This token cannot configure account webhooks automatically. Connect now, then finish webhook setup from Bounces and complaints."
          title="Manual webhook setup needed"
          variant="default"
        />
      )}

      {inspection.domains.length === 0 ? (
        <p className="text-sm text-kumo-subtle">
          No sending domains were found in this Mailtrap account yet.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium text-kumo-strong">
            Discovered Mailtrap sending domains. Choose one to fill Sender and
            DKIM.
          </p>
          <div className="flex flex-wrap gap-2">
            {inspection.domains.map((item) => {
              const [firstSelector, ...otherSelectors] = item.dkimSelectors;
              const isSelected = selectedDomainId === item.id;

              const discovered: DiscoveredSendingDomain | undefined =
                firstSelector === undefined
                  ? undefined
                  : {
                      dkimSelectors: [firstSelector, ...otherSelectors],
                      domain: item.domain.toLowerCase(),
                      returnPath: null,
                    };

              return (
                <Button
                  aria-pressed={isSelected}
                  className="h-auto min-h-8 max-w-full py-1.5 text-left break-all whitespace-normal"
                  key={item.id}
                  onClick={() => onPickDomain(item, discovered)}
                  size="sm"
                  type="button"
                  variant={isSelected ? "primary" : "secondary"}
                >
                  {item.domain}
                  {item.verified ? "" : " (pending)"}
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
 * Live Mailtrap API token verification and verified sending-domain discovery
 * panel rendered below the Mailtrap API token field.
 */
export const MailtrapVerifyAndDiscover = ({
  getValues,
  onInspectionChange,
  onPickDomain,
  onResetDiscovery,
  organizationId,
  resetKey,
}: {
  getValues: () => {
    readonly apiToken: string;
    readonly stream: MailtrapStream;
  };
  onInspectionChange?:
    | ((inspection: typeof MailtrapAccountInspection.Type | undefined) => void)
    | undefined;
  onPickDomain: (
    domain: typeof MailtrapDiscoveredDomain.Type,
    discoveredDomain?: DiscoveredSendingDomain
  ) => void;
  onResetDiscovery?: (() => void) | undefined;
  organizationId: OrganizationId;
  resetKey: string;
}) => {
  const inspect = useInspectProviderConnection(organizationId);
  const { isPending: inspectPending, reset: resetInspect } = inspect;
  const [localError, setLocalError] = useState<string>();
  const [selectedDomainId, setSelectedDomainId] = useState<number>();

  const [inspection, setInspection] =
    useState<typeof MailtrapAccountInspection.Type>();

  const [inspectedResetKey, setInspectedResetKey] = useState<string>();
  const lastResetKey = useRef(resetKey);

  useEffect(() => {
    if (lastResetKey.current !== resetKey) {
      lastResetKey.current = resetKey;
      setLocalError(undefined);
      setInspection(undefined);
      setSelectedDomainId(undefined);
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
    const apiToken = values.apiToken.trim();

    if (apiToken === "") {
      setLocalError("Enter your Mailtrap API token first.");

      return;
    }

    setLocalError(undefined);
    setInspection(undefined);
    setSelectedDomainId(undefined);
    onInspectionChange?.(undefined);
    onResetDiscovery?.();

    const startedResetKey = resetKey;

    setInspectedResetKey(startedResetKey);
    inspect.mutate(
      {
        credentials: { apiToken: Redacted.make(apiToken) },
        mailtrap: { stream: values.stream },
        provider: "mailtrap",
      },
      {
        onSuccess: (result) => {
          if (
            lastResetKey.current === startedResetKey &&
            result.provider === "mailtrap"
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
            ? "Checking Mailtrap token…"
            : "Check token and discover domains"}
        </Button>
        <ExternalLink href={MAILTRAP_API_TOKENS_URL}>
          Manage Mailtrap API tokens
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
          title="Mailtrap check failed"
          variant="error"
        />
      )}

      {inspection === undefined ? null : (
        <MailtrapInspectionSummary
          inspection={inspection}
          onPickDomain={(item, discovered) => {
            setSelectedDomainId(item.id);
            onPickDomain(item, discovered);
          }}
          selectedDomainId={selectedDomainId}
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
}) => (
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

            return (
              <Button
                aria-pressed={isSelected}
                className="h-auto min-h-8 max-w-full py-1.5 text-left break-all whitespace-normal"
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
                {stream.id} ({streamTypeLabel(stream.streamType)})
              </Button>
            );
          })}
        </div>
      </div>
    )}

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

    const token = getValues().serverToken.trim();

    if (token === "") {
      setLocalError("Enter your Postmark Server API token first.");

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
        credentials: { serverToken: Redacted.make(token) },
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

    const token = getValues().serverToken.trim();

    if (token === "") {
      setLocalError("Enter your Postmark Server API token first.");

      return;
    }

    const startedResetKey = resetKey;

    createStream.mutate(
      {
        credentials: { serverToken: Redacted.make(token) },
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
    : `SendGrid API key verified — ${capabilities.join(", ")}`;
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

          return (
            <Button
              aria-pressed={isSelected}
              className="h-auto min-h-8 max-w-full py-1.5 text-left break-all whitespace-normal"
              key={item.domain}
              onClick={() => onPickDomain(item, discovered)}
              size="sm"
              type="button"
              variant={isSelected ? "primary" : "secondary"}
            >
              {item.domain}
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
    const apiKey = values.apiKey.trim();

    if (apiKey === "") {
      setLocalError("Enter your SendGrid API key first.");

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
        credentials: { apiKey: Redacted.make(apiKey) },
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
