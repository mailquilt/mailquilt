import { Banner, Button } from "@cloudflare/kumo";
import type {
  CloudflareAccountSummary,
  OrganizationId,
  ProviderSetupSessionId,
  SesAccountInspection,
  SesDiscoveredIdentity,
  SesSetupSession,
  SmtpSecurity,
} from "@repo/domain";
import { SendFailed } from "@repo/domain";
import { Redacted } from "effect";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  isApiErrorTag,
  matchApiError,
  rateLimitedMessage,
} from "../api-errors.ts";
import { ArrowSquareOutIcon } from "../icons/icons.tsx";
import { cloudflareEmailTokenTemplateUrl } from "./cloudflare-links.ts";
import {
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

interface CloudflareInspectPayload {
  accountId?: string;
  readonly credentials: { readonly apiToken: Redacted.Redacted<string> };
  readonly provider: "cloudflare";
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

const DoneLine = ({ children }: { children: React.ReactNode }) => (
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
 * Microsoft 365) that fills server settings in one click.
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

const CloudflareStatusMessage = ({
  status,
}: {
  status?: { readonly done: boolean; readonly text: string } | undefined;
}) => {
  if (status === undefined) {
    return null;
  }

  return status.done ? (
    <DoneLine>{status.text}</DoneLine>
  ) : (
    <p aria-live="polite" className="text-sm text-kumo-subtle">
      {status.text}
    </p>
  );
};

/**
 * Pre-filled Cloudflare API token link + automatic Account ID discovery and
 * Email Sending readiness check.
 */
export const CloudflareTokenAssistant = ({
  getValues,
  onSelectAccount,
  organizationId,
  resetKey,
}: {
  getValues: () => {
    readonly accountId: string;
    readonly apiToken: string;
  };
  onSelectAccount: (accountId: string) => void;
  organizationId: OrganizationId;
  resetKey: string;
}) => {
  const inspect = useInspectProviderConnection(organizationId);
  const { isPending: inspectPending, reset: resetInspect } = inspect;
  const [localError, setLocalError] = useState<string>();

  const [accounts, setAccounts] = useState<
    readonly (typeof CloudflareAccountSummary.Type)[]
  >([]);

  const [status, setStatus] = useState<{
    readonly done: boolean;
    readonly text: string;
  }>();

  const lastResetKey = useRef(resetKey);
  const autoSelectedKey = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (lastResetKey.current === resetKey) {
      return;
    }

    lastResetKey.current = resetKey;

    if (autoSelectedKey.current === resetKey) {
      autoSelectedKey.current = undefined;

      return;
    }

    setLocalError(undefined);
    setStatus(undefined);
    setAccounts([]);

    if (!inspectPending) {
      resetInspect();
    }
  }, [inspectPending, resetInspect, resetKey]);

  const handleCheck = () => {
    if (inspect.isPending) {
      return;
    }

    const values = getValues();
    const token = values.apiToken.trim();

    if (token === "") {
      setLocalError("Paste your Cloudflare API token first.");
      setStatus(undefined);

      return;
    }

    setLocalError(undefined);
    setStatus(undefined);
    setAccounts([]);

    const accountId = values.accountId.trim();

    const payload: CloudflareInspectPayload = {
      credentials: { apiToken: Redacted.make(token) },
      provider: "cloudflare",
    };

    if (accountId !== "") {
      payload.accountId = accountId;
    }

    inspect.mutate(payload, {
      onSuccess: (result) => {
        if (result.provider !== "cloudflare") {
          return;
        }

        setAccounts(result.accounts);

        if (result.selectedAccountId !== null) {
          const matched = result.accounts.find(
            (account) => account.id === result.selectedAccountId
          );

          const label = matched === undefined ? "Account" : matched.name;

          autoSelectedKey.current = `${result.selectedAccountId}|${values.apiToken}`;
          onSelectAccount(result.selectedAccountId);
          setStatus({
            done: true,
            text: result.sendingReady
              ? `${label} selected and Email Sending token verified.`
              : `${label} selected.`,
          });

          return;
        }

        if (result.accounts.length > 1) {
          setStatus({
            done: false,
            text: "Choose which Cloudflare account to use below.",
          });

          return;
        }

        if (!result.accountLookupAllowed) {
          setStatus({
            done: false,
            text: "Token is active, but can’t list accounts automatically. Enter your 32-character Account ID above.",
          });
        }
      },
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <ExternalLink href={cloudflareEmailTokenTemplateUrl()}>
          Create API token in Cloudflare
        </ExternalLink>
        <Button
          aria-disabled={inspect.isPending || undefined}
          onClick={handleCheck}
          size="sm"
          type="button"
          variant="secondary"
        >
          {inspect.isPending
            ? "Checking token…"
            : "Find account and check token"}
        </Button>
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
          title="Cloudflare token check failed"
          variant="error"
        />
      )}

      <CloudflareStatusMessage status={status} />

      {accounts.length > 1 ? (
        <div className="flex flex-wrap gap-2">
          {accounts.map((account) => (
            <Button
              className="h-auto min-h-8 max-w-full py-1.5 text-left break-all whitespace-normal"
              key={account.id}
              onClick={() => {
                autoSelectedKey.current = `${account.id}|${getValues().apiToken}`;
                onSelectAccount(account.id);
                setStatus({ done: true, text: `Selected ${account.name}.` });
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              {account.name} ({account.id.slice(0, 6)}…)
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
};
