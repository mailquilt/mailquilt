import { Banner, Button, LayerCard, LinkButton } from "@cloudflare/kumo";
import { SendFailed, SES_BOUNCE_SIMULATOR_ADDRESS } from "@repo/domain";
import type { Organization, SesConnection } from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { DateTime } from "effect";
import { useEffect, useRef, useState } from "react";

import { matchApiError, rateLimitedMessage } from "../api-errors.ts";
import { formatDay } from "../audience/format.ts";
import { QuiltStatusBlock } from "../brand/quilt-block.tsx";
import type { QuiltStatusTone } from "../brand/quilt-block.tsx";
import { domainOf } from "../domains/dns-records.ts";
import { useSendingDomains } from "../domains/domains-api.ts";
import {
  ArrowSquareOutIcon,
  CheckIcon,
  CopyIcon,
  PaperPlaneTiltIcon,
  WarningCircleIcon,
  WarningIcon,
} from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { DoneLine } from "./provider-assistants.tsx";
import { useRunSesBouncePreflight } from "./providers-api.ts";
import {
  buildSesProductionAccessTemplate,
  buildSesReadinessChecks,
  copySesRequestTemplate,
  isSesBouncePreflightTimedOut,
  SES_BOUNCE_PREFLIGHT_TIMEOUT_MS,
  sesAccountConsoleUrl,
  sesHealthSummary,
} from "./ses-sandbox.ts";
import type {
  SesReadinessAction,
  SesReadinessCheckStatus,
} from "./ses-sandbox.ts";

/** Tracks whether a pending SES bounce-loop preflight probe has exceeded the 5-minute auto-poll window. */
export const useSesBouncePreflightTimedOut = (
  bouncePreflight: SesConnection["ses"]["bouncePreflight"]
) => {
  const startedAtMs =
    bouncePreflight?.status === "pending"
      ? DateTime.toEpochMillis(bouncePreflight.startedAt)
      : null;

  const [nowMs, setNowMs] = useState(() => Date.now());
  const timedOut = isSesBouncePreflightTimedOut(bouncePreflight, nowMs);

  useEffect(() => {
    if (startedAtMs === null || timedOut) {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = () => {
      const now = Date.now();
      const remaining = startedAtMs + SES_BOUNCE_PREFLIGHT_TIMEOUT_MS - now;

      if (remaining <= 0) {
        setNowMs(now);

        return;
      }

      timer = setTimeout(schedule, remaining);
    };

    schedule();

    return () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    };
  }, [startedAtMs, timedOut]);

  return timedOut;
};

const READINESS_ACTION_CLASS =
  "inline-flex min-h-6 shrink-0 items-center rounded-sm text-sm font-medium text-kumo-strong underline decoration-kumo-line underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus";

const ReadinessActionLink = ({
  action,
}: {
  readonly action: SesReadinessAction;
}) => {
  if (action.kind === "add-domain") {
    return (
      <Link
        className={READINESS_ACTION_CLASS}
        search={{ domain: action.domain }}
        to="/domains/new"
      >
        {action.label}
      </Link>
    );
  }

  if (action.kind === "view-domain") {
    return (
      <Link
        className={READINESS_ACTION_CLASS}
        params={{ sendingDomainId: action.domainId }}
        to="/domains/$sendingDomainId"
      >
        {action.label}
      </Link>
    );
  }

  return (
    <Link className={READINESS_ACTION_CLASS} to="/settings">
      {action.label}
    </Link>
  );
};

const preflightErrorMessage = (error: Error) => {
  if (error instanceof SendFailed) {
    return error.detail;
  }

  return matchApiError(error, {
    fallback:
      "Mailquilt couldn’t reach its server. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can run a bounce-loop preflight check.",
      OrganizationSuspended:
        "This organization is suspended and cannot send email.",
      ProviderConnectionNotFound:
        "This connection no longer exists. Someone may have deleted it.",
      RateLimited: (failure) => rateLimitedMessage(failure),
    },
  });
};

/**
 * Surfaces AWS SES account enforcement issues (`PROBATION`, `SHUTDOWN`, or
 * `SendingEnabled: false`) as clear danger or warning alerts with direct links
 * to the AWS SES Account dashboard.
 */
export const SesHealthAlertBanner = ({
  connections,
}: {
  readonly connections: readonly SesConnection[];
}) => {
  const summaries = connections
    .map((connection) => ({
      connection,
      summary: sesHealthSummary(connection),
    }))
    .filter(
      (
        entry
      ): entry is {
        readonly connection: SesConnection;
        readonly summary: NonNullable<ReturnType<typeof sesHealthSummary>>;
      } => entry.summary !== null
    );

  if (summaries.length === 0) {
    return null;
  }

  if (summaries.length === 1) {
    const [only] = summaries;

    if (only === undefined) {
      return null;
    }

    const { connection, summary } = only;
    const isDanger = summary.severity === "danger";

    const containerClasses = isDanger
      ? "border-(--mq-danger-border) bg-(--mq-danger-bg) text-(--mq-danger-text)"
      : "border-(--mq-warning-border) bg-(--mq-warning-bg) text-(--mq-warning-text)";

    const Icon = isDanger ? WarningCircleIcon : WarningIcon;

    return (
      <section
        aria-label={summary.title}
        className={`rounded-xl border p-4 sm:px-5 sm:py-4 ${containerClasses}`}
        role="alert"
      >
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 max-sm:flex-col max-sm:items-stretch">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0 flex-1 space-y-1">
              <h2 className="text-base font-semibold">{summary.title}</h2>
              <p className="text-sm leading-5 text-pretty">
                {summary.description}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full max-sm:flex-col max-sm:items-stretch">
            <LinkButton
              className="min-h-9 max-sm:min-h-11 max-sm:w-full max-sm:justify-center"
              href={sesAccountConsoleUrl(connection.ses.region)}
              rel="noopener noreferrer"
              size="base"
              target="_blank"
              variant="secondary"
            >
              Open AWS console
              <ArrowSquareOutIcon
                aria-hidden="true"
                className="size-3.5 shrink-0"
              />
              <span className="sr-only"> (opens in a new tab)</span>
            </LinkButton>
          </div>
        </div>
      </section>
    );
  }

  const hasDanger = summaries.some(
    ({ summary }) => summary.severity === "danger"
  );

  const hasWarn = summaries.some(({ summary }) => summary.severity === "warn");

  const containerClasses = hasDanger
    ? "border-(--mq-danger-border) bg-(--mq-danger-bg) text-(--mq-danger-text)"
    : "border-(--mq-warning-border) bg-(--mq-warning-bg) text-(--mq-warning-text)";

  const dividerClasses = hasDanger
    ? "divide-(--mq-danger-border) border-(--mq-danger-border)"
    : "divide-(--mq-warning-border) border-(--mq-warning-border)";

  const Icon = hasDanger ? WarningCircleIcon : WarningIcon;
  const heading = `${summaries.length} Amazon SES connections need attention`;

  let overview =
    "Active campaigns on disabled or shut down connections pause automatically until sending is restored in AWS SES.";

  if (!hasDanger) {
    overview =
      "Review recent campaigns, verify bounce routing, and resolve the cause before AWS suspends sending.";
  } else if (hasWarn) {
    overview =
      "Resolve the enforcement and tenant notices below in AWS SES. Disabled or shut down connections pause active campaigns automatically.";
  }

  return (
    <section
      aria-label={heading}
      className={`rounded-xl border p-4 sm:px-5 sm:py-4 ${containerClasses}`}
      role="alert"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="text-base font-semibold">{heading}</h2>
          <p className="text-sm leading-5 text-pretty">{overview}</p>
        </div>
      </div>
      <ul className={`mt-3 divide-y border-t ${dividerClasses}`}>
        {summaries.map(({ connection, summary }) => (
          <li
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5 last:pb-0 max-sm:flex-col max-sm:items-stretch"
            key={connection.id}
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <QuiltStatusBlock tone={summary.severity} />
                <span className="text-sm font-semibold">{connection.name}</span>
                <span className="text-xs font-medium">{summary.rowLabel}</span>
              </div>
              <p className="text-sm leading-5 text-pretty">
                {summary.description}
              </p>
            </div>
            <LinkButton
              className="min-h-9 shrink-0 max-sm:min-h-11 max-sm:w-full max-sm:justify-center"
              href={sesAccountConsoleUrl(connection.ses.region)}
              rel="noopener noreferrer"
              size="base"
              target="_blank"
              variant="secondary"
            >
              AWS console ({connection.ses.region})
              <ArrowSquareOutIcon
                aria-hidden="true"
                className="size-3.5 shrink-0"
              />
              <span className="sr-only">
                {" "}
                for {connection.name} (opens in a new tab)
              </span>
            </LinkButton>
          </li>
        ))}
      </ul>
    </section>
  );
};

const SesBouncePreflightStatus = ({
  hasLiveError,
  state,
  timedOut,
}: {
  readonly hasLiveError: boolean;
  readonly state: SesConnection["ses"]["bouncePreflight"];
  readonly timedOut: boolean;
}) => {
  if (state?.status === "passed" && state.confirmedAt !== null) {
    return (
      <div className="space-y-1.5">
        <DoneLine>
          Bounce-loop preflight verified on {formatDay(state.confirmedAt)}
        </DoneLine>
        <p className="text-sm text-pretty text-(--mq-body)">
          AWS delivered a simulator bounce to Mailquilt’s signed SNS webhook and
          the feedback queue processed it cleanly.
        </p>
      </div>
    );
  }

  if (state?.status === "pending" && timedOut) {
    return (
      <div className="space-y-1.5">
        <div className="flex items-start gap-2.5 text-sm font-medium text-kumo-strong">
          <span className="flex h-lh items-center">
            <QuiltStatusBlock tone="warn" />
          </span>
          <span>No SNS bounce received after 5 minutes</span>
        </div>
        <p className="text-sm text-pretty text-(--mq-body)">
          Automatic checking has paused. Confirm that your SNS subscription
          shows Confirmed in AWS, that the topic access policy allows{" "}
          <span className="mq-inline-mono text-kumo-strong">
            ses.amazonaws.com
          </span>{" "}
          to call{" "}
          <span className="mq-inline-mono text-kumo-strong">sns:Publish</span>,
          and that Bounce feedback is attached to your verified identity or
          configuration set. Then use Check status or Send again.
        </p>
      </div>
    );
  }

  if (state?.status === "pending") {
    return (
      <div className="space-y-1.5">
        <div className="flex items-start gap-2.5 text-sm font-medium text-kumo-strong">
          <span className="flex h-lh items-center">
            <QuiltStatusBlock pulse tone="accent" />
          </span>
          <span>Waiting for AWS SNS bounce notification…</span>
        </div>
        <p className="text-sm text-pretty text-(--mq-body)">
          Probe sent to{" "}
          <span className="mq-inline-mono text-kumo-strong">
            {SES_BOUNCE_SIMULATOR_ADDRESS}
          </span>
          . Most bounces arrive within 10 to 30 seconds. If this stays pending,
          check that your SNS topic allows{" "}
          <span className="mq-inline-mono text-kumo-strong">
            ses.amazonaws.com
          </span>{" "}
          to publish and that bounce feedback is attached to your identity or
          configuration set.
        </p>
      </div>
    );
  }

  if (state?.status === "failed" && !hasLiveError) {
    return (
      <Banner
        description="Amazon SES refused the previous preflight probe. Check that your sender address is verified in this region and your credentials can call ses:SendEmail, then try again."
        role="alert"
        title="Last bounce-loop preflight failed"
        variant="error"
      />
    );
  }

  return (
    <div className="flex items-start gap-2.5 text-sm text-(--mq-body)">
      <span className="flex h-lh items-center">
        <QuiltStatusBlock tone="slot" />
      </span>
      <p className="text-pretty">
        Not verified yet. Sends one probe to{" "}
        <span className="mq-inline-mono text-kumo-strong">
          {SES_BOUNCE_SIMULATOR_ADDRESS}
        </span>{" "}
        (works in Amazon SES Sandbox) and confirms the bounce lands in Mailquilt
        without creating a Contact or permanent Suppression.
      </p>
    </div>
  );
};

/**
 * Interactive guided bounce-loop simulator preflight card for Amazon SES
 * connections: sends one signed probe email to `bounce@simulator.amazonses.com`
 * and confirms the resulting SNS bounce arrives in Mailquilt.
 */
export const SesBouncePreflightCard = ({
  connection,
  onRefresh,
  organization,
  refreshing,
  timedOut,
}: {
  readonly connection: SesConnection;
  readonly onRefresh: () => void;
  readonly organization: Organization;
  readonly refreshing: boolean;
  readonly timedOut?: boolean;
}) => {
  const preflight = useRunSesBouncePreflight(organization.id, connection.id);
  const toasts = useConfirmationToast();
  const state = connection.ses.bouncePreflight;

  const derivedTimedOut = useSesBouncePreflightTimedOut(
    timedOut === undefined ? state : null
  );

  const isTimedOut = timedOut ?? derivedTimedOut;

  const handleRun = () => {
    if (preflight.isPending) {
      return;
    }

    preflight.mutate(undefined, {
      onSuccess: () => {
        toasts.add({
          description: `Waiting for AWS SNS to deliver the bounce for ${SES_BOUNCE_SIMULATOR_ADDRESS}.`,
          title: "Bounce-loop probe sent",
        });
      },
    });
  };

  const statusContent = (
    <SesBouncePreflightStatus
      hasLiveError={preflight.isError}
      state={state}
      timedOut={isTimedOut}
    />
  );

  let runLabel = "Run bounce-loop test";

  if (state?.status === "passed") {
    runLabel = "Run again";
  } else if (state?.status === "pending") {
    runLabel = "Send again";
  } else if (state?.status === "failed" || preflight.isError) {
    runLabel = "Try again";
  }

  return (
    <LayerCard aria-labelledby="ses-bounce-preflight-heading">
      <LayerCard.Secondary className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            className="font-display text-display-xs font-semibold text-kumo-strong"
            id="ses-bounce-preflight-heading"
          >
            Bounce-loop preflight
          </h2>
          <p className="mt-0.5 text-sm text-kumo-subtle">
            Confirm live bounce delivery before emailing subscribers.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:flex-col max-sm:items-stretch">
          {state?.status === "pending" ? (
            <BusyButton
              busy={refreshing}
              busyLabel="Checking…"
              className="h-9 max-sm:h-11 max-sm:w-full max-sm:justify-center"
              onClick={onRefresh}
              size="base"
              type="button"
              variant="secondary"
            >
              Check status
            </BusyButton>
          ) : null}
          <BusyButton
            busy={preflight.isPending}
            busyLabel="Sending probe…"
            className="h-9 max-sm:h-11 max-sm:w-full max-sm:justify-center"
            onClick={handleRun}
            size="base"
            type="button"
            variant={state?.status === "passed" ? "secondary" : "primary"}
          >
            <PaperPlaneTiltIcon aria-hidden="true" className="size-4" />
            {runLabel}
          </BusyButton>
        </div>
      </LayerCard.Secondary>
      <LayerCard.Primary className="flex flex-col gap-3">
        {statusContent}
        {preflight.isError ? (
          <Banner
            role="alert"
            title={preflightErrorMessage(preflight.error)}
            variant="error"
          />
        ) : null}
      </LayerCard.Primary>
    </LayerCard>
  );
};

const COPY_RESET_MS = 2000;

const READINESS_STATUS_TONE: Record<SesReadinessCheckStatus, QuiltStatusTone> =
  {
    error: "slot-danger",
    loading: "slot",
    pass: "ink",
    warn: "slot-warn",
  };

/**
 * Interactive SES Production-Access Readiness Audit checklist and 5-part AWS
 * Support brief helper with explicit pricing and review-window guidance.
 */
export const SesProductionReadinessCard = ({
  connection,
  organization,
  preflightTimedOut = false,
}: {
  readonly connection: SesConnection;
  readonly organization: Organization;
  readonly preflightTimedOut?: boolean;
}) => {
  const domains = useSendingDomains(organization.id);
  const toasts = useConfirmationToast();
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (resetTimer.current !== null) {
        clearTimeout(resetTimer.current);
      }
    },
    []
  );

  let domainsState: "error" | "loading" | "ready" = "loading";

  if (domains.data !== undefined) {
    domainsState = "ready";
  } else if (domains.isError) {
    domainsState = "error";
  }

  const checks = buildSesReadinessChecks({
    connection,
    domains: domains.data,
    domainsState,
    organization,
    preflightTimedOut,
  });

  const isProduction = connection.ses.productionAccessEnabled === true;
  const passedCount = checks.filter((item) => item.passed).length;
  const domain = domainOf(connection.from.email);
  const snsConfigured = connection.ses.snsConfirmedAt !== null;

  const bouncePreflightVerified =
    connection.ses.bouncePreflight?.status === "passed";

  const domainReady =
    domainsState === "ready"
      ? checks.find((item) => item.id === "domain")?.passed === true
      : undefined;

  const template = buildSesProductionAccessTemplate({
    bouncePreflightVerified,
    domain,
    domainReady,
    organizationName: organization.name,
    postalAddress: organization.postalAddress,
    region: connection.ses.region,
    snsConfigured,
  });

  const handleCopy = async () => {
    const ok = await copySesRequestTemplate({
      bouncePreflightVerified,
      domain,
      domainReady,
      organizationName: organization.name,
      postalAddress: organization.postalAddress,
      region: connection.ses.region,
      snsConfigured,
      toasts,
    });

    if (ok) {
      setCopied(true);

      if (resetTimer.current !== null) {
        clearTimeout(resetTimer.current);
      }

      resetTimer.current = setTimeout(() => {
        resetTimer.current = null;
        setCopied(false);
      }, COPY_RESET_MS);
    }
  };

  let subtitle: string;

  if (domainsState === "loading") {
    subtitle = isProduction
      ? "Checking deliverability readiness…"
      : "Checking readiness for AWS Trust & Safety review…";
  } else if (domainsState === "error") {
    subtitle =
      "Couldn’t load sending domains — retry to complete the readiness audit.";
  } else if (isProduction) {
    subtitle = `${passedCount} of ${checks.length} deliverability checks ready.`;
  } else {
    subtitle = `${passedCount} of ${checks.length} checks ready for AWS Trust & Safety review.`;
  }

  const briefActions = (
    <div className="flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch">
      <Button
        className="h-9 max-sm:h-11 max-sm:w-full max-sm:justify-center"
        icon={copied ? CheckIcon : CopyIcon}
        onClick={() => {
          void handleCopy();
        }}
        size="base"
        type="button"
        variant="secondary"
      >
        {copied ? "Copied" : "Copy 5-part AWS brief"}
      </Button>
      <LinkButton
        className="h-9 max-sm:h-11 max-sm:w-full max-sm:justify-center"
        href={sesAccountConsoleUrl(connection.ses.region)}
        rel="noopener noreferrer"
        size="base"
        target="_blank"
        variant="secondary"
      >
        Open AWS console
        <ArrowSquareOutIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="sr-only"> (opens in a new tab)</span>
      </LinkButton>
    </div>
  );

  return (
    <LayerCard aria-labelledby="ses-production-readiness-heading">
      <LayerCard.Secondary className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2
            className="font-display text-display-xs font-semibold text-kumo-strong"
            id="ses-production-readiness-heading"
          >
            Production-access readiness audit
          </h2>
          <p className="mt-0.5 text-sm text-kumo-subtle">{subtitle}</p>
        </div>
        {isProduction ? (
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-kumo-strong">
            <QuiltStatusBlock tone="ink" />
            Production access active
          </span>
        ) : null}
      </LayerCard.Secondary>
      <LayerCard.Primary className="gap-0 p-0">
        <div className="flex flex-col gap-5 p-4">
          <ul className="divide-y divide-kumo-hairline">
            {checks.map((item) => (
              <li
                className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0"
                key={item.id}
              >
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  <span className="flex h-lh items-center">
                    <QuiltStatusBlock
                      pulse={item.status === "loading"}
                      tone={READINESS_STATUS_TONE[item.status]}
                    />
                  </span>
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-medium text-kumo-strong">
                      {item.label}
                    </p>
                    <p className="text-sm text-pretty text-kumo-subtle">
                      {item.detail}
                    </p>
                  </div>
                </div>
                {(() => {
                  if (item.id === "domain" && item.status === "error") {
                    return (
                      <BusyButton
                        busy={domains.isFetching}
                        busyLabel="Trying again…"
                        className="h-8 shrink-0 max-sm:h-10 max-sm:text-base"
                        onClick={() => {
                          void domains.refetch();
                        }}
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        Try again
                      </BusyButton>
                    );
                  }

                  if (item.action !== undefined) {
                    return <ReadinessActionLink action={item.action} />;
                  }

                  return null;
                })()}
              </li>
            ))}
          </ul>

          {isProduction ? (
            <details className="border-t border-kumo-hairline pt-4">
              <summary className="inline-flex min-h-6 w-fit cursor-pointer items-center rounded-sm text-sm font-medium text-kumo-subtle underline decoration-kumo-line underline-offset-4 hover:text-kumo-strong hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus">
                Preview 5-part AWS brief (for another region)
              </summary>
              <div className="mt-3 flex min-w-0 flex-col gap-3">
                <p className="text-sm text-pretty text-kumo-subtle">
                  Production access is already active in {connection.ses.region}
                  . If you request access in another AWS region, switch AWS’s
                  $0.16/1k Essentials default to À-la-carte ($0.10/1k) if you do
                  not need VDM, and allow up to 96 hours for review.
                </p>
                {briefActions}
                <pre className="max-w-full min-w-0 overflow-x-auto rounded-lg border border-kumo-line bg-kumo-recessed p-3.5 font-mono text-xs leading-5 whitespace-pre-wrap text-kumo-default">
                  {template}
                </pre>
              </div>
            </details>
          ) : (
            <>
              {briefActions}

              <details>
                <summary className="inline-flex min-h-6 w-fit cursor-pointer items-center rounded-sm text-sm font-medium text-kumo-strong underline decoration-kumo-line underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus">
                  Preview 5-part AWS brief
                </summary>
                <pre className="mt-3 max-w-full min-w-0 overflow-x-auto rounded-lg border border-kumo-line bg-kumo-recessed p-3.5 font-mono text-xs leading-5 whitespace-pre-wrap text-kumo-default">
                  {template}
                </pre>
              </details>
            </>
          )}
        </div>
        {isProduction ? null : (
          <div className="flex items-start gap-2.5 border-t border-kumo-hairline bg-kumo-elevated px-4.5 py-3 text-sm leading-5 text-kumo-subtle">
            <WarningIcon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-(--mq-warning-text)"
            />
            <p className="min-w-0 text-pretty">
              <strong className="font-medium text-kumo-strong">
                Pricing note:
              </strong>{" "}
              AWS defaults new SES production requests to SES Essentials
              ($0.16/1k emails). Choose À-la-carte ($0.10/1k emails) if you do
              not need AWS Virtual Deliverability Manager, and plan for up to 96
              hours for AWS Trust &amp; Safety to approve your request.
            </p>
          </div>
        )}
      </LayerCard.Primary>
    </LayerCard>
  );
};
