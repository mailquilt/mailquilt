import { Banner, Button, LayerCard, LinkButton } from "@cloudflare/kumo";
import { SendFailed, SES_BOUNCE_SIMULATOR_ADDRESS } from "@repo/domain";
import type { Organization, SesConnection } from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { matchApiError, rateLimitedMessage } from "../api-errors.ts";
import { formatDay } from "../audience/format.ts";
import { QuiltStatusBlock } from "../brand/quilt-block.tsx";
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
  sesAccountConsoleUrl,
  sesHealthSummary,
} from "./ses-sandbox.ts";
import type { SesReadinessAction } from "./ses-sandbox.ts";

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

  return (
    <div className="flex flex-col gap-3">
      {summaries.map(({ connection, summary }) => {
        const isDanger = summary.severity === "danger";

        const containerClasses = isDanger
          ? "border-(--mq-danger-border) bg-(--mq-danger-bg) text-(--mq-danger-text)"
          : "border-(--mq-warning-border) bg-(--mq-warning-bg) text-(--mq-warning-text)";

        const Icon = isDanger ? WarningCircleIcon : WarningIcon;

        return (
          <section
            aria-label={summary.title}
            className={`rounded-xl border p-4 sm:px-5 sm:py-4 ${containerClasses}`}
            key={connection.id}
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
                  className="h-9 max-sm:h-11 max-sm:w-full max-sm:justify-center"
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
      })}
    </div>
  );
};

const SesBouncePreflightStatus = ({
  hasLiveError,
  state,
}: {
  readonly hasLiveError: boolean;
  readonly state: SesConnection["ses"]["bouncePreflight"];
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
}: {
  readonly connection: SesConnection;
  readonly onRefresh: () => void;
  readonly organization: Organization;
  readonly refreshing: boolean;
}) => {
  const preflight = useRunSesBouncePreflight(organization.id, connection.id);
  const toasts = useConfirmationToast();
  const state = connection.ses.bouncePreflight;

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
    <SesBouncePreflightStatus hasLiveError={preflight.isError} state={state} />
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

/**
 * Interactive SES Production-Access Readiness Audit checklist and 5-part AWS
 * Support brief helper with explicit pricing and review-window guidance.
 */
export const SesProductionReadinessCard = ({
  connection,
  organization,
}: {
  readonly connection: SesConnection;
  readonly organization: Organization;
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

  const checks = buildSesReadinessChecks({
    connection,
    domains: domains.data,
    organization,
  });

  const passedCount = checks.filter((item) => item.passed).length;
  const domain = domainOf(connection.from.email);
  const snsConfigured = connection.ses.snsConfirmedAt !== null;

  const bouncePreflightVerified =
    connection.ses.bouncePreflight?.status === "passed";

  const template = buildSesProductionAccessTemplate({
    bouncePreflightVerified,
    domain,
    organizationName: organization.name,
    postalAddress: organization.postalAddress,
    region: connection.ses.region,
    snsConfigured,
  });

  const handleCopy = async () => {
    const ok = await copySesRequestTemplate({
      bouncePreflightVerified,
      domain,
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
          <p className="mt-0.5 text-sm text-kumo-subtle">
            {passedCount} of {checks.length} checks ready for AWS Trust &amp;
            Safety review.
          </p>
        </div>
        {connection.ses.productionAccessEnabled === true ? (
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-kumo-strong">
            <QuiltStatusBlock tone="ink" />
            Production access active
          </span>
        ) : null}
      </LayerCard.Secondary>
      <LayerCard.Primary className="flex flex-col gap-5">
        <ul className="divide-y divide-kumo-hairline">
          {checks.map((item) => (
            <li
              className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0"
              key={item.id}
            >
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <span className="flex h-lh items-center">
                  <QuiltStatusBlock tone={item.passed ? "ink" : "slot-warn"} />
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
              {item.action === undefined ? null : (
                <ReadinessActionLink action={item.action} />
              )}
            </li>
          ))}
        </ul>

        <div className="rounded-lg border border-(--mq-warning-border) bg-(--mq-warning-bg) px-3.5 py-3 text-sm leading-5 text-(--mq-warning-text)">
          <p className="font-medium">
            Watch AWS’s $0.16/1k Essentials pricing default and 96-hour review
            window
          </p>
          <p className="mt-1 text-pretty">
            AWS defaults new SES production requests to SES Essentials ($0.16
            per 1,000 emails). Choose À-la-carte ($0.10 per 1,000 emails) if you
            do not need AWS Virtual Deliverability Manager, and plan for up to
            96 hours for AWS Trust &amp; Safety to approve your request.
          </p>
        </div>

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
            <ArrowSquareOutIcon
              aria-hidden="true"
              className="size-3.5 shrink-0"
            />
            <span className="sr-only"> (opens in a new tab)</span>
          </LinkButton>
        </div>

        <details>
          <summary className="inline-flex min-h-6 w-fit cursor-pointer items-center rounded-sm text-sm font-medium text-kumo-strong underline decoration-kumo-line underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus">
            Preview 5-part AWS brief
          </summary>
          <pre className="mt-3 overflow-x-auto rounded-lg border border-kumo-line bg-kumo-recessed p-3.5 font-mono text-xs leading-5 whitespace-pre-wrap text-kumo-default">
            {template}
          </pre>
        </details>
      </LayerCard.Primary>
    </LayerCard>
  );
};
