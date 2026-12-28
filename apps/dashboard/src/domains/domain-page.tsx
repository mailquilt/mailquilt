import { Banner, Button, LinkButton } from "@cloudflare/kumo";
import {
  hasRole,
  DnsLookupFailed,
  DomainConnectStateInvalid,
  DomainConnectUnavailable,
} from "@repo/domain";
import type {
  CampaignId,
  Organization,
  ProviderConnection,
  SendingDomain,
  SendingDomainId,
} from "@repo/domain";
import { useNavigate } from "@tanstack/react-router";
import { DateTime } from "effect";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { matchApiError, rateLimitedMessage } from "../api-errors.ts";
import { isTerminalClientError, loadingFirstTime } from "../api.ts";
import { SquareChip, StepBlock, StepSeam } from "../brand/quilt-block.tsx";
import type { StepState } from "../brand/quilt-block.tsx";
import { ArrowSquareOutIcon } from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { useDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { CardRadioGroup, Radio } from "../layout/radio.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useProviderConnections } from "../providers/providers-api.ts";
import { CloudflareDnsDialog } from "./cloudflare-dns-dialog.tsx";
import type { DmarcPolicy, DnsRecordRow, RecordGroup } from "./dns-records.ts";
import {
  checkedWhen,
  recordsOf,
  sesConnectionFor,
  statusOf,
  warningsIn,
} from "./dns-records.ts";
import { domainConnectCallbackErrorMessage } from "./domain-search.ts";
import {
  CopyValue,
  DomainStatusLabel,
  statusWords,
  Found,
  FromProvider,
  MarkBlock,
} from "./domain-status.tsx";
import { DomainTrackingStep } from "./domain-tracking-step.tsx";
import {
  useCheckSendingDomain,
  useCompleteSendingDomainConnect,
  useSendingDomainConnect,
  useSendingDomains,
  useStartSendingDomainConnect,
} from "./domains-api.ts";
import { EditDomainDialog } from "./edit-domain-dialog.tsx";
import {
  allowsCloudflareTokenAction,
  buildBindZoneFile,
  dnsHostMeta,
  formatRecordNameForHost,
  isTrackingDomainInZone,
} from "./registrar-format.ts";
import { DomainMenu, RemoveDomainDialog } from "./remove-domain-dialog.tsx";

const BODY = "text-base text-pretty text-(--mq-body)";

const CHECK_AGAIN_MS = 60_000;

const NOW_EVERY_MS = 30_000;

const GROUPS: readonly RecordGroup[] = ["dkim", "dmarc", "spf"];

const CRUMBS = [{ href: "/domains", label: "Domains" }];

const STEP_NOTE: Record<StepState, string> = {
  done: ", done: ",
  later: ": ",
  next: ", next: ",
  waiting: ", missing: ",
};

const COUNT_WORDS = new Map([
  [3, "three"],
  [4, "four"],
  [5, "five"],
]);

const useNow = () => {
  const [now, setNow] = useState(() => DateTime.nowUnsafe());

  useEffect(() => {
    const timer = setInterval(() => setNow(DateTime.nowUnsafe()), NOW_EVERY_MS);

    return () => clearInterval(timer);
  }, []);

  return now;
};

const stepStates = (records: readonly DnsRecordRow[]) => {
  let nextTaken = false;

  return GROUPS.map((group) => {
    const inGroup = records.filter((record) => record.group === group);
    let state: StepState = "later";

    if (inGroup.every((record) => record.mark === "pass")) {
      state = "done";
    } else if (inGroup.some((record) => record.mark === "fail")) {
      state = nextTaken ? "waiting" : "next";
      nextTaken = true;
    }

    return state;
  });
};

const stepTitle = (
  group: RecordGroup,
  domain: SendingDomain,
  ses: ProviderConnection | undefined
) => {
  if (group === "dkim") {
    return ses === undefined
      ? "Publish your provider’s DKIM keys"
      : "Publish Amazon SES’s DKIM keys";
  }

  if (group === "dmarc") {
    return "Add a DMARC policy";
  }

  return domain.returnPath === null ? "Add SPF" : "Set up the return path";
};

const stepAbout = (
  group: RecordGroup,
  domain: SendingDomain,
  ses: ProviderConnection | undefined
) => {
  const selectors = domain.dkimSelectors.length;

  if (group === "dkim") {
    let each = `all ${COUNT_WORDS.get(selectors) ?? selectors}`;

    if (selectors <= 2) {
      each = selectors === 1 ? "it" : "both";
    }

    return ses === undefined
      ? `Your provider signs your email with ${selectors === 1 ? "this key" : "these keys"}. Add ${each}, with the value your provider gave you.`
      : `Amazon SES signs your email with ${selectors === 1 ? "this key" : "these keys"}, as ${ses.name} sends as ${ses.from.email}. Add ${each}.`;
  }

  if (group === "dmarc") {
    return `Tells inboxes what to do with email that fails DKIM. If other services send email as ${domain.domain}, such as your office email, make sure they sign with DKIM before adding it.`;
  }

  if (domain.returnPath === null) {
    return `Lists who may send email as ${domain.domain}. Required alongside DKIM and DMARC (at least p=none) for bulk senders (>5,000 emails/day) by Microsoft Outlook.com (550 5.7.515) and Gmail (550 5.7.27).`;
  }

  return ses === undefined
    ? `Where your provider sends bounces back to. It needs an SPF record (required alongside DKIM and DMARC for bulk senders >5,000/day by Outlook.com 550 5.7.515 and Gmail 550 5.7.27) and an MX record so bounces arrive.`
    : `Where SES sends bounces back to, set as the custom MAIL FROM domain on its identity. It needs an SPF record (required alongside DKIM and DMARC for bulk senders >5,000/day by Outlook.com 550 5.7.515 and Gmail 550 5.7.27) and an MX record so bounces arrive.`;
};

const Passed = ({ record }: { record: DnsRecordRow }) => (
  <p className="flex items-start gap-2.5 text-sm">
    <span className="flex h-lh items-center">
      <MarkBlock mark="pass" />
    </span>
    <span className="min-w-0 text-kumo-subtle">
      <span className="font-medium text-kumo-default">{record.type}</span>{" "}
      <span className="mq-inline-mono mr-0.5">
        <Breakable value={record.name} />
      </span>{" "}
      passes.
    </span>
  </p>
);

const ToDo = ({
  displayName,
  record,
}: {
  displayName: string;
  record: DnsRecordRow;
}) => {
  const box = useRef<HTMLDivElement>(null);

  // WARNING: a check that makes this record pass takes its copy buttons; a layout effect's cleanup runs while they're still in the page, so focus on one moves to its step's heading rather than dropping to the page.
  useLayoutEffect(() => {
    const node = box.current;

    return () => {
      if (node?.contains(document.activeElement)) {
        node.closest("li")?.querySelector<HTMLElement>("h2")?.focus();
      }
    };
  }, []);

  return (
    <div
      className="flex min-w-0 flex-col gap-3.5 rounded-xl bg-kumo-base px-4 py-3.5 ring ring-kumo-hairline max-sm:px-3.5 max-sm:py-3"
      ref={box}
    >
      <Found record={record} />
      <dl className="grid grid-cols-[4rem_minmax(0,1fr)] items-start gap-x-4 gap-y-3 text-sm max-sm:grid-cols-[minmax(0,1fr)] max-sm:gap-y-1 max-sm:[&_dd]:mb-2.5 max-sm:[&_dd:last-child]:mb-0">
        <dt className="text-kumo-subtle">Type</dt>
        <dd className="font-medium text-kumo-strong">{record.type}</dd>
        <dt className="pt-2 text-kumo-subtle max-sm:pt-0">Name</dt>
        <dd className="min-w-0">
          <CopyValue label={`${record.label} name`} text={displayName} />
        </dd>
        <dt className="pt-2 text-kumo-subtle max-sm:pt-0">Value</dt>
        <dd className="min-w-0">
          {record.value === undefined ? (
            <FromProvider text={record.valueFrom ?? ""} />
          ) : (
            <CopyValue label={`${record.label} value`} text={record.value} />
          )}
        </dd>
      </dl>
    </div>
  );
};

const DmarcPolicyPicker = ({
  dmarcRecordName,
  domain,
  isPolicyNone,
  onChange,
  policy,
}: {
  dmarcRecordName: string;
  domain: string;
  isPolicyNone: boolean;
  onChange: (policy: DmarcPolicy) => void;
  policy: DmarcPolicy;
}) => (
  <div className="flex flex-col gap-3">
    {isPolicyNone ? (
      <p className="max-w-[42rem] text-sm text-pretty text-kumo-default">
        Update your existing{" "}
        <span className="mq-inline-mono">{dmarcRecordName}</span> TXT record. Do
        not add a second one.
      </p>
    ) : null}
    <CardRadioGroup
      legend="DMARC policy"
      name={`dmarc-policy-${domain}`}
      onValueChange={(value) =>
        onChange(value === "quarantine" ? "quarantine" : "none")
      }
      value={policy}
    >
      <Radio.Item
        description="v=DMARC1; p=none. Watches mail without quarantining other senders on your domain."
        label={
          isPolicyNone
            ? "Monitor only (current policy)"
            : "Monitor only (recommended safe start)"
        }
        value="none"
      />
      <Radio.Item
        description="v=DMARC1; p=quarantine. Asks inboxes to send failing mail to spam."
        label={
          isPolicyNone
            ? "Quarantine failing mail (recommended next step)"
            : "Quarantine failing mail"
        }
        value="quarantine"
      />
    </CardRadioGroup>
    <p className="max-w-[42rem] text-sm text-pretty text-kumo-subtle">
      Optional: add{" "}
      <span className="mq-inline-mono">; rua=mailto:dmarc@{domain}</span> to
      receive daily aggregate DMARC reports.
    </p>
  </div>
);

const Steps = ({
  canManage,
  dmarcPolicy,
  domain,
  onDmarcPolicyChange,
  organization,
  records,
  ses,
  showDnsHelperBar,
  showFullNames,
  trackingCnameTarget,
}: {
  canManage: boolean;
  dmarcPolicy: DmarcPolicy;
  domain: SendingDomain;
  onDmarcPolicyChange: (policy: DmarcPolicy) => void;
  organization: Organization;
  records: readonly DnsRecordRow[];
  ses: ProviderConnection | undefined;
  showDnsHelperBar: boolean;
  showFullNames: boolean;
  trackingCnameTarget: string | null;
}) => {
  const states = stepStates(records);
  const dnsHost = domain.check?.dnsHost;
  const dnsZoneApex = domain.check?.dnsZoneApex ?? null;
  const showTrackingStep = trackingCnameTarget !== null;

  return (
    <ol className="flex flex-col">
      {GROUPS.map((group, index) => {
        const last = index === GROUPS.length - 1 && !showTrackingStep;
        const state = states[index] ?? "later";

        return (
          <li
            aria-current={state === "next" ? "step" : undefined}
            className={`relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-5 max-sm:grid-cols-1 max-sm:gap-y-3 ${last ? "" : "pb-10 max-sm:pb-8"}`}
            key={group}
          >
            {last ? null : (
              <span className="contents max-sm:hidden">
                <StepSeam done={state === "done"} />
              </span>
            )}
            <span className="contents max-sm:hidden">
              <StepBlock number={index + 1} state={state} />
            </span>
            <div className="flex min-w-0 flex-col gap-3 pt-1.5 max-sm:pt-0">
              <div className="flex items-start gap-3">
                <span className="hidden shrink-0 max-sm:inline-flex">
                  <StepBlock number={index + 1} state={state} />
                </span>
                <h2
                  className="rounded-sm font-display text-display-xs font-semibold text-kumo-strong outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                  tabIndex={-1}
                >
                  <span className="sr-only">
                    Step {index + 1}
                    {STEP_NOTE[state]}
                  </span>
                  {stepTitle(group, domain, ses)}
                  {group === "spf" ? (
                    <span className="font-normal text-kumo-subtle">
                      {" "}
                      (required for bulk)
                    </span>
                  ) : null}
                </h2>
              </div>
              <p className={`max-w-[42rem] ${BODY}`}>
                {stepAbout(group, domain, ses)}
              </p>
              {group === "dmarc" &&
              records.some(
                (record) => record.group === "dmarc" && record.mark !== "pass"
              ) ? (
                <DmarcPolicyPicker
                  dmarcRecordName={
                    domain.check?.dmarc.name ?? `_dmarc.${domain.domain}`
                  }
                  domain={domain.domain}
                  isPolicyNone={domain.check?.dmarc.problem === "policy-none"}
                  onChange={onDmarcPolicyChange}
                  policy={dmarcPolicy}
                />
              ) : null}
              {records
                .filter((record) => record.group === group)
                .map((record) =>
                  record.mark === "pass" ? (
                    <Passed key={record.key} record={record} />
                  ) : (
                    <ToDo
                      displayName={formatRecordNameForHost(
                        record.name,
                        dnsZoneApex,
                        dnsHost,
                        showFullNames
                      )}
                      key={record.key}
                      record={record}
                    />
                  )
                )}
            </div>
          </li>
        );
      })}
      {showTrackingStep ? (
        <DomainTrackingStep
          canManage={canManage}
          domain={domain}
          organization={organization}
          showDnsHelperBar={showDnsHelperBar}
          showFullNames={showFullNames}
          trackingCnameTarget={trackingCnameTarget}
        />
      ) : null}
    </ol>
  );
};

const checkProblem = (
  error: Error,
  domain: SendingDomain,
  now: DateTime.Utc
) => {
  const since =
    domain.check === null
      ? ""
      : ` The results below are from the last check, ${checkedWhen(domain.check.checkedAt, now)}.`;

  if (error instanceof DnsLookupFailed) {
    return {
      description: `Looking up ${error.name} failed: ${error.detail}${since}`,
      title: "Mailquilt couldn’t check its DNS records",
    };
  }

  return {
    description: matchApiError(error, {
      fallback: `Check your connection, then try again.${since}`,
      overrides: {
        InsufficientRole: `Only an organization owner or admin can check DNS records.${since}`,
        RateLimited: (failure) => `${rateLimitedMessage(failure)}${since}`,
        SendingDomainNotFound:
          "Someone may have removed it. Reload Domains to see your list.",
        SignInRequired: "Sign in again, then check it.",
      },
    }),
    title: matchApiError(error, {
      fallback: "Mailquilt couldn’t reach its server",
      overrides: {
        InsufficientRole: "You don’t have permission to check this domain",
        RateLimited: "Too many checks right now",
        SendingDomainNotFound: "This domain no longer exists",
        SignInRequired: "You’ve been signed out",
      },
    }),
  };
};

const NotHere = ({ organization }: { organization: Organization }) => (
  <TableRegion label="Domain">
    <EmptyState
      actions={
        <LinkButton href="/domains" variant="primary">
          Go to Domains
        </LinkButton>
      }
      description={`${organization.name} has no such domain. Someone may have removed it, or the link is out of date.`}
      title="This domain isn’t here"
    />
  </TableRegion>
);

const useDomainCheckPolling = ({
  canManage,
  checking,
  checkNow,
  error,
  hasAttemptedCheck = false,
  paused = false,
  ready,
  unchecked,
}: {
  canManage: boolean;
  checking: boolean;
  checkNow: () => void;
  error: Error | null;
  hasAttemptedCheck?: boolean;
  paused?: boolean;
  ready: boolean;
  unchecked: boolean;
}) => {
  const checkingRef = useRef(checking);
  const initialCheckStarted = useRef(false);

  useEffect(() => {
    checkingRef.current = checking;
  }, [checking]);

  const stopPolling = error !== null && isTerminalClientError(error);

  // WARNING: a domain is checked once it's added, so its page never sits on "Not checked yet". Suppressed while editing so EditDomainDialog owns its post-save recheck.
  useEffect(() => {
    if (
      paused ||
      !canManage ||
      !unchecked ||
      hasAttemptedCheck ||
      initialCheckStarted.current
    ) {
      return;
    }

    initialCheckStarted.current = true;
    checkNow();
  }, [canManage, checkNow, hasAttemptedCheck, paused, unchecked]);

  // WARNING: check again every minute while it isn't ready and the page is in view, skipping overlapping checks and stopping on terminal client errors.
  useEffect(() => {
    if (paused || !canManage || ready || stopPolling) {
      return;
    }

    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !checkingRef.current) {
        checkNow();
      }
    }, CHECK_AGAIN_MS);

    return () => clearInterval(timer);
  }, [canManage, checkNow, paused, ready, stopPolling]);
};

const openHttpsRedirect = (url: string) => {
  if (url.startsWith("https://")) {
    window.location.assign(url);
  }
};

type DomainConnectBannerState =
  | {
      readonly kind: "confirmed";
      readonly providerName: string;
      readonly ready: boolean;
    }
  | { readonly kind: "error"; readonly detail: string; readonly title: string }
  | { readonly kind: "verifying" };

const domainConnectErrorMessage = (error: Error) => {
  if (
    error instanceof DnsLookupFailed ||
    error instanceof DomainConnectStateInvalid ||
    error instanceof DomainConnectUnavailable
  ) {
    return error.detail;
  }

  return matchApiError(error, {
    fallback:
      "Mailquilt couldn’t complete Domain Connect right now. Review the DNS records below or click Check now.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can use Domain Connect.",
      RateLimited: (failure) => rateLimitedMessage(failure),
      SendingDomainNotFound:
        "Someone may have removed it. Reload Domains to see your list.",
    },
  });
};

const DomainConnectNotice = ({
  banner,
}: {
  readonly banner: DomainConnectBannerState | null;
}) => {
  if (banner === null) {
    return null;
  }

  if (banner.kind === "verifying") {
    return (
      <Banner
        description="Mailquilt is running a live DNS check for your DKIM, DMARC, and SPF records."
        title="Checking DNS after Domain Connect…"
        variant="default"
      />
    );
  }

  if (banner.kind === "confirmed") {
    return (
      <Banner
        description={
          banner.ready
            ? "All required DNS records passed the live check."
            : "Mailquilt ran a live DNS check. New records can take a few minutes to propagate; this page checks again every minute."
        }
        title={`Returned from ${banner.providerName}`}
        variant="default"
      />
    );
  }

  return (
    <Banner
      description={banner.detail}
      role="alert"
      title={banner.title}
      variant="error"
    />
  );
};

const DomainConnectHelperCard = ({
  canDownloadBindZone,
  canShorten,
  domainConnectProvider,
  hasPrimaryAction,
  hostLabel,
  isSes,
  onDownloadBindZone,
  onStartDomainConnect,
  onToggleFullNames,
  showFullNames,
  startingDomainConnect,
}: {
  readonly canDownloadBindZone: boolean;
  readonly canShorten: boolean;
  readonly domainConnectProvider: string;
  readonly hasPrimaryAction: boolean;
  readonly hostLabel: string;
  readonly isSes: boolean;
  readonly onDownloadBindZone: () => void;
  readonly onStartDomainConnect: () => void;
  readonly onToggleFullNames: () => void;
  readonly showFullNames: boolean;
  readonly startingDomainConnect: boolean;
}) => {
  const description = isSes
    ? `Redirects to ${domainConnectProvider} to review and confirm missing DKIM, DMARC, and SPF records (existing SPF records are never overwritten). Mailquilt never sees your credentials.`
    : `Redirects to ${domainConnectProvider} to review and confirm your DMARC record. Copy your provider’s DKIM keys below. Mailquilt never sees your credentials.`;

  return (
    <div className="mb-8 flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-3.5 ring ring-kumo-hairline">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium text-kumo-strong">
            DNS hosted on {domainConnectProvider}
          </p>
          <SquareChip>Domain Connect</SquareChip>
        </div>
        <p className="text-sm text-pretty text-kumo-subtle">{description}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <BusyButton
          busy={startingDomainConnect}
          busyLabel="Opening…"
          onClick={onStartDomainConnect}
          size="sm"
          type="button"
          variant={hasPrimaryAction ? "secondary" : "primary"}
        >
          <span>Connect with {domainConnectProvider}</span>
          <ArrowSquareOutIcon
            aria-hidden="true"
            className="size-3.5 shrink-0"
          />
        </BusyButton>
        {canShorten ? (
          <Button onClick={onToggleFullNames} size="sm" variant="secondary">
            {showFullNames
              ? `Shorten for ${hostLabel}`
              : "Show full host names"}
          </Button>
        ) : null}
        {canDownloadBindZone ? (
          <Button onClick={onDownloadBindZone} size="sm" variant="secondary">
            Download BIND file
          </Button>
        ) : null}
      </div>
    </div>
  );
};

const dnsHelperDescription = ({
  canDownloadBindZone,
  detectedHost,
  hostLabel,
  isSes,
  shortening,
  showCloudflareAction,
}: {
  readonly canDownloadBindZone: boolean;
  readonly detectedHost: Parameters<typeof dnsHostMeta>[0];
  readonly hostLabel: string;
  readonly isSes: boolean;
  readonly shortening: boolean;
  readonly showCloudflareAction: boolean;
}) => {
  if (detectedHost === "cloudflare") {
    if (shortening) {
      return isSes
        ? "Publish missing DNS records automatically with a one-time Cloudflare token, or copy the shortened names below."
        : "Publish DMARC automatically with a one-time Cloudflare token, and copy your provider’s DKIM keys below (names are shortened for Cloudflare).";
    }

    return isSes
      ? "Publish missing DNS records automatically with a one-time Cloudflare token, or copy the full host names below."
      : "Publish DMARC automatically with a one-time Cloudflare token, and copy your provider’s DKIM keys below.";
  }

  if (shortening) {
    return `Record names below are shortened for ${hostLabel}.`;
  }

  if (isSes) {
    return canDownloadBindZone
      ? "Copy each record into your DNS host, or download a BIND zone file."
      : "Copy each record into your DNS host, or update existing records there.";
  }

  if (!showCloudflareAction) {
    return `Copy each record into your ${hostLabel} DNS settings.`;
  }

  return "Copy each record into your DNS host, or publish DMARC to Cloudflare with a one-time token.";
};

const DnsHelperBar = ({
  canDownloadBindZone,
  canShorten,
  cloudflareButton,
  detectedHost,
  domainConnectProvider,
  hasPrimaryAction = false,
  isSes,
  onDownloadBindZone,
  onOpenCloudflareDns,
  onStartDomainConnect,
  onToggleFullNames,
  showFullNames,
  startingDomainConnect,
}: {
  canDownloadBindZone: boolean;
  canShorten: boolean;
  cloudflareButton: React.RefObject<HTMLButtonElement | null>;
  detectedHost: Parameters<typeof dnsHostMeta>[0];
  domainConnectProvider: string | null;
  hasPrimaryAction?: boolean;
  isSes: boolean;
  onDownloadBindZone: () => void;
  onOpenCloudflareDns: () => void;
  onStartDomainConnect: () => void;
  onToggleFullNames: () => void;
  showFullNames: boolean;
  startingDomainConnect: boolean;
}) => {
  const hostMeta = dnsHostMeta(detectedHost);
  const shortening = canShorten && !showFullNames;
  const showCloudflareAction = allowsCloudflareTokenAction(detectedHost);

  if (domainConnectProvider !== null) {
    return (
      <DomainConnectHelperCard
        canDownloadBindZone={canDownloadBindZone}
        canShorten={canShorten}
        domainConnectProvider={domainConnectProvider}
        hasPrimaryAction={hasPrimaryAction}
        hostLabel={hostMeta.label}
        isSes={isSes}
        onDownloadBindZone={onDownloadBindZone}
        onStartDomainConnect={onStartDomainConnect}
        onToggleFullNames={onToggleFullNames}
        showFullNames={showFullNames}
        startingDomainConnect={startingDomainConnect}
      />
    );
  }

  const description = dnsHelperDescription({
    canDownloadBindZone,
    detectedHost,
    hostLabel: hostMeta.label,
    isSes,
    shortening,
    showCloudflareAction,
  });

  const hasActions = showCloudflareAction || canShorten || canDownloadBindZone;

  return (
    <div className="mb-8 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="text-sm font-medium text-kumo-strong">
          {detectedHost !== undefined && detectedHost !== "unknown"
            ? `DNS hosted on ${hostMeta.label}`
            : "DNS setup helpers"}
        </p>
        <p className="text-sm text-pretty text-kumo-subtle">{description}</p>
      </div>
      {hasActions ? (
        <div className="flex flex-wrap items-center gap-2">
          {showCloudflareAction ? (
            <Button
              onClick={onOpenCloudflareDns}
              ref={cloudflareButton}
              size="sm"
              variant={
                detectedHost === "cloudflare" && !hasPrimaryAction
                  ? "primary"
                  : "secondary"
              }
            >
              Add records to Cloudflare
            </Button>
          ) : null}
          {canShorten ? (
            <Button onClick={onToggleFullNames} size="sm" variant="secondary">
              {showFullNames
                ? `Shorten for ${hostMeta.label}`
                : "Show full host names"}
            </Button>
          ) : null}
          {canDownloadBindZone ? (
            <Button onClick={onDownloadBindZone} size="sm" variant="secondary">
              Download BIND file
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

const checkedLineFor = ({
  canManage,
  checking,
  domain,
  firstCheckRunning,
  now,
  ready,
}: {
  canManage: boolean;
  checking: boolean;
  domain: SendingDomain;
  firstCheckRunning: boolean;
  now: DateTime.Utc;
  ready: boolean;
}) => {
  if (domain.check !== null) {
    const when = `Checked ${checkedWhen(domain.check.checkedAt, now)}.`;

    if (checking) {
      return `${when} Checking again now…`;
    }

    if (ready || !canManage) {
      return when;
    }

    return `${when} Checks again every minute while this page is open.`;
  }

  if (!canManage) {
    return "Not checked yet. Ask an organization admin or owner to check its records.";
  }

  return firstCheckRunning
    ? "Mailquilt is looking up each record now."
    : "Check now to look its records up.";
};

const ShortenHint = ({
  canShorten,
  domain,
  showFullNames,
  zoneApex,
}: {
  canShorten: boolean;
  domain: string;
  showFullNames: boolean;
  zoneApex: string | null;
}) => {
  if (canShorten && !showFullNames) {
    return null;
  }

  const zone = zoneApex ?? domain;

  const dmarcExample = formatRecordNameForHost(
    `_dmarc.${domain}`,
    zone,
    "cloudflare",
    false
  );

  return (
    <p className="mt-8 max-w-[42rem] text-sm text-pretty text-kumo-subtle">
      Some DNS hosts add .{zone} to a name for you. There, enter only the part
      before it, such as {dmarcExample}.
    </p>
  );
};

const shorteningInfoOf = (check: SendingDomain["check"]) => {
  const detectedHost = check?.dnsHost;
  const zoneApex = check?.dnsZoneApex ?? null;

  return {
    canShorten: dnsHostMeta(detectedHost).appendsOrigin && zoneApex !== null,
    detectedHost,
    zoneApex,
  };
};

const resolveDmarcPolicy = (
  selected: DmarcPolicy | null,
  domain: SendingDomain
) => {
  if (selected !== null) {
    return selected;
  }

  return domain.check?.dmarc.problem === "policy-none"
    ? ("quarantine" as const)
    : ("none" as const);
};

const hasBackToCampaignPrimary = (
  returnToCampaign: CampaignId | undefined,
  readyToSend: boolean
) => returnToCampaign !== undefined && readyToSend;

const configuredTrackingTarget = (
  status:
    | { readonly hosted: boolean; readonly trackingCnameTarget: string | null }
    | undefined
) => {
  if (status?.hosted !== true) {
    return null;
  }

  const trimmed = status.trackingCnameTarget?.trim() ?? "";

  return trimmed === "" ? null : trimmed;
};

const shouldShowDnsHelperBar = ({
  canManage,
  firstCheckRunning,
  pendingTrackingCname,
  ready,
}: {
  readonly canManage: boolean;
  readonly firstCheckRunning: boolean;
  readonly pendingTrackingCname: {
    readonly name: string;
    readonly target: string;
  } | null;
  readonly ready: boolean;
}) =>
  canManage && !firstCheckRunning && (!ready || pendingTrackingCname !== null);

const pendingTrackingCnameFor = ({
  domain,
  organization,
  trackingCnameTarget,
  zoneApex,
}: {
  readonly domain: string;
  readonly organization: Organization;
  readonly trackingCnameTarget: string | null;
  readonly zoneApex: string | null;
}) => {
  if (
    trackingCnameTarget === null ||
    organization.trackingDomain === null ||
    organization.trackingDomainVerifiedAt !== null ||
    !isTrackingDomainInZone(organization.trackingDomain, domain, zoneApex)
  ) {
    return null;
  }

  return { name: organization.trackingDomain, target: trackingCnameTarget };
};

const useSendingDomainConnectFlow = ({
  canManage,
  dmarcPolicy,
  domainConnectEnabled,
  domainConnectError,
  domainConnectState,
  onClearDomainConnectSearch,
  onDomainConnectRedirect,
  organizationId,
  sendingDomainId,
  showDnsHelperBar,
}: {
  readonly canManage: boolean;
  readonly dmarcPolicy: DmarcPolicy;
  readonly domainConnectEnabled: boolean;
  readonly domainConnectError: string | undefined;
  readonly domainConnectState: string | undefined;
  readonly onClearDomainConnectSearch: (() => void) | undefined;
  readonly onDomainConnectRedirect: (url: string) => void;
  readonly organizationId: Organization["id"];
  readonly sendingDomainId: SendingDomainId;
  readonly showDnsHelperBar: boolean;
}) => {
  const startDomainConnect = useStartSendingDomainConnect(
    organizationId,
    sendingDomainId
  );

  const completeDomainConnect = useCompleteSendingDomainConnect(
    organizationId,
    sendingDomainId
  );

  const domainConnectQuery = useSendingDomainConnect(
    organizationId,
    sendingDomainId,
    showDnsHelperBar && domainConnectEnabled
  );

  const handledCallbackRef = useRef<string | null>(null);
  const [banner, setBanner] = useState<DomainConnectBannerState | null>(null);
  const { mutate: runComplete } = completeDomainConnect;

  useEffect(() => {
    if (domainConnectError !== undefined) {
      const marker = `error:${domainConnectError}`;

      if (handledCallbackRef.current !== marker) {
        handledCallbackRef.current = marker;
        setBanner({
          detail: domainConnectCallbackErrorMessage(domainConnectError),
          kind: "error",
          title: "Domain Connect was not completed",
        });
        onClearDomainConnectSearch?.();
      }

      return;
    }

    if (domainConnectState === undefined || !canManage) {
      return;
    }

    const marker = `state:${domainConnectState}`;

    if (handledCallbackRef.current === marker) {
      return;
    }

    handledCallbackRef.current = marker;
    setBanner({ kind: "verifying" });
    onClearDomainConnectSearch?.();

    runComplete(domainConnectState, {
      onError: (error) => {
        setBanner({
          detail: domainConnectErrorMessage(error),
          kind: "error",
          title: "Couldn’t finish Domain Connect check",
        });
      },
      onSuccess: (result) => {
        const refreshedStatus = statusOf(result.domain);

        setBanner({
          kind: "confirmed",
          providerName: result.providerName,
          ready: refreshedStatus === "ready" || refreshedStatus === "warning",
        });
      },
    });
  }, [
    canManage,
    domainConnectError,
    domainConnectState,
    onClearDomainConnectSearch,
    runComplete,
  ]);

  const handleStart = () => {
    if (startDomainConnect.isPending) {
      return;
    }

    setBanner(null);
    startDomainConnect.mutate(dmarcPolicy, {
      onError: (error) => {
        setBanner({
          detail: domainConnectErrorMessage(error),
          kind: "error",
          title: "Couldn’t start Domain Connect",
        });
      },
      onSuccess: (result) => {
        onDomainConnectRedirect(result.url);
      },
    });
  };

  return {
    banner,
    handleStart,
    provider:
      domainConnectQuery.data?.available === true
        ? domainConnectQuery.data.providerName
        : null,
    starting: startDomainConnect.isPending,
  };
};

const hasCloudflareReturnFocus = ({
  detectedHost,
  domainConnectProvider,
  showDnsHelperBar,
}: {
  readonly detectedHost: Parameters<typeof dnsHostMeta>[0];
  readonly domainConnectProvider: string | null;
  readonly showDnsHelperBar: boolean;
}) =>
  showDnsHelperBar &&
  domainConnectProvider === null &&
  allowsCloudflareTokenAction(detectedHost);

const DomainView = ({
  connections,
  domain,
  domainConnectEnabled,
  domainConnectError,
  domainConnectState,
  onClearDomainConnectSearch,
  onDomainConnectRedirect = openHttpsRedirect,
  organization,
  returnToCampaign,
  trackingCnameTarget,
}: {
  connections: readonly ProviderConnection[];
  domain: SendingDomain;
  domainConnectEnabled: boolean;
  domainConnectError?: string;
  domainConnectState?: string;
  onClearDomainConnectSearch?: () => void;
  onDomainConnectRedirect?: (url: string) => void;
  organization: Organization;
  returnToCampaign?: CampaignId;
  trackingCnameTarget: string | null;
}) => {
  const check = useCheckSendingDomain(organization.id, domain.id);
  const editing = useDialog();
  const removing = useDialog();
  const cloudflareDns = useDialog();
  const cloudflareButton = useRef<HTMLButtonElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const now = useNow();
  const toasts = useConfirmationToast();
  const [showFullNames, setShowFullNames] = useState(false);

  const [selectedDmarcPolicy, setSelectedDmarcPolicy] =
    useState<DmarcPolicy | null>(null);

  const dmarcPolicy = resolveDmarcPolicy(selectedDmarcPolicy, domain);

  const setDmarcPolicy = (policy: DmarcPolicy) => {
    setSelectedDmarcPolicy(policy);
  };

  const records = recordsOf(domain, connections, dmarcPolicy);
  const ses = sesConnectionFor(domain, connections);
  const status = statusOf(domain);
  const ready = status === "ready";
  const readyToSend = status === "ready" || status === "warning";
  const backIsPrimary = hasBackToCampaignPrimary(returnToCampaign, readyToSend);
  const canManage = hasRole(organization.role, "admin");
  const { isPending: checking, mutate: checkNow } = check;
  const unchecked = domain.check === null;
  const { canShorten, detectedHost, zoneApex } = shorteningInfoOf(domain.check);

  const pendingTrackingCname = pendingTrackingCnameFor({
    domain: domain.domain,
    organization,
    trackingCnameTarget,
    zoneApex,
  });

  const bindZone = buildBindZoneFile(
    domain.domain,
    records,
    zoneApex,
    pendingTrackingCname
  );

  const downloadBindZone = () => {
    if (bindZone === null) {
      return;
    }

    const blob = new Blob([bindZone], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `${domain.domain}-mailquilt-dns.txt`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  useDomainCheckPolling({
    canManage,
    checking,
    checkNow,
    error: check.error,
    hasAttemptedCheck: !check.isIdle,
    paused: editing.open,
    ready,
    unchecked,
  });

  // WARNING: an unchecked domain is drawn as being checked from the first paint, as its check starts just after, and only before a check has been attempted (check.isIdle) or while actively checking; drawing "Not checked yet" first would flash, while staying stuck after a failed edit recheck would hide DnsHelperBar.
  const firstCheckRunning =
    canManage &&
    unchecked &&
    (checking || (check.isIdle && check.error === null));

  const showDnsHelperBar = shouldShowDnsHelperBar({
    canManage,
    firstCheckRunning,
    pendingTrackingCname,
    ready,
  });

  const domainConnect = useSendingDomainConnectFlow({
    canManage,
    dmarcPolicy,
    domainConnectEnabled,
    domainConnectError,
    domainConnectState,
    onClearDomainConnectSearch,
    onDomainConnectRedirect,
    organizationId: organization.id,
    sendingDomainId: domain.id,
    showDnsHelperBar,
  });

  const checkedLine = checkedLineFor({
    canManage,
    checking,
    domain,
    firstCheckRunning,
    now,
    ready,
  });

  const failing = records.filter((record) => record.mark === "fail").length;

  const problem =
    check.error === null ? undefined : checkProblem(check.error, domain, now);

  const backButton =
    returnToCampaign === undefined ? null : (
      <LinkButton
        href={`/campaigns/${returnToCampaign}`}
        variant={backIsPrimary ? "primary" : "secondary"}
      >
        Back to campaign
      </LinkButton>
    );

  const checkNowButton = canManage ? (
    <BusyButton
      busy={checking}
      busyLabel="Checking…"
      onClick={() => {
        checkNow(undefined, {
          onSuccess: (checked) =>
            toasts.add({
              description: statusWords(
                statusOf(checked),
                warningsIn(recordsOf(checked, connections, dmarcPolicy))
              ),
              title: `Checked ${checked.domain}`,
            }),
        });
      }}
      type="button"
      variant="secondary"
    >
      Check now
    </BusyButton>
  ) : null;

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          actions={
            <>
              {backIsPrimary ? (
                <>
                  {checkNowButton}
                  {backButton}
                </>
              ) : (
                <>
                  {backButton}
                  {checkNowButton}
                </>
              )}
              {canManage ? (
                <DomainMenu
                  bordered
                  domain={domain}
                  onEdit={() => editing.setOpen(true)}
                  onRemove={() => removing.setOpen(true)}
                  triggerRef={menuButton}
                />
              ) : null}
            </>
          }
          crumbs={CRUMBS}
          description={
            <span className="flex flex-col gap-1">
              <span aria-live="polite">
                <DomainStatusLabel
                  checking={firstCheckRunning}
                  status={status}
                  warnings={warningsIn(records)}
                />
              </span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-kumo-subtle">
                <span>{checkedLine}</span>
                <a
                  className="inline-flex min-h-6 items-center gap-1 font-medium text-kumo-strong underline underline-offset-2 hover:text-kumo-default focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                  href="https://mailquilt.com/docs/deliverability/sending-domains"
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  Read the guide
                  <ArrowSquareOutIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0"
                  />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </span>
            </span>
          }
          title={domain.domain}
        />
        <div className="flex flex-col gap-3 empty:hidden [&:not(:empty)]:mb-8 [&>*]:w-full">
          <DomainConnectNotice banner={domainConnect.banner} />
          {problem === undefined ? null : (
            <Banner
              description={problem.description}
              role="alert"
              title={problem.title}
              variant="error"
            />
          )}
          {problem === undefined && status === "blocked" ? (
            <Banner
              description={`Gmail and Yahoo reject email from a domain whose DKIM fails or that has no DMARC record, so Campaigns from ${domain.domain} are held until both pass. Fix ${failing === 1 ? "it" : "them"} at your DNS host.`}
              title={`${failing} ${failing === 1 ? "record needs" : "records need"} fixing`}
              variant="alert"
            />
          ) : null}
        </div>
        {showDnsHelperBar ? (
          <DnsHelperBar
            canDownloadBindZone={bindZone !== null}
            canShorten={canShorten}
            cloudflareButton={cloudflareButton}
            detectedHost={detectedHost}
            domainConnectProvider={domainConnect.provider}
            hasPrimaryAction={backIsPrimary}
            isSes={ses !== undefined}
            onDownloadBindZone={downloadBindZone}
            onOpenCloudflareDns={() => cloudflareDns.setOpen(true)}
            onStartDomainConnect={domainConnect.handleStart}
            onToggleFullNames={() => setShowFullNames((current) => !current)}
            showFullNames={showFullNames}
            startingDomainConnect={domainConnect.starting}
          />
        ) : null}
        <Steps
          canManage={canManage}
          dmarcPolicy={dmarcPolicy}
          domain={domain}
          onDmarcPolicyChange={setDmarcPolicy}
          organization={organization}
          records={records}
          ses={ses}
          showDnsHelperBar={showDnsHelperBar}
          showFullNames={showFullNames}
          trackingCnameTarget={trackingCnameTarget}
        />
        <ShortenHint
          canShorten={canShorten}
          domain={domain.domain}
          showFullNames={showFullNames}
          zoneApex={zoneApex}
        />
      </div>
      <CloudflareDnsDialog
        dmarcPolicy={dmarcPolicy}
        domain={domain}
        finalFocus={
          hasCloudflareReturnFocus({
            detectedHost,
            domainConnectProvider: domainConnect.provider,
            showDnsHelperBar,
          })
            ? cloudflareButton
            : menuButton
        }
        isSes={ses !== undefined}
        key={cloudflareDns.key}
        onApplied={() => check.reset()}
        onDmarcPolicyChange={setDmarcPolicy}
        onExited={cloudflareDns.handleExited}
        onOpenChange={cloudflareDns.handleOpenChange}
        open={cloudflareDns.open}
        organization={organization}
      />
      <EditDomainDialog
        domain={domain}
        finalFocus={menuButton}
        key={editing.key}
        onExited={editing.handleExited}
        onOpenChange={editing.handleOpenChange}
        onRecheck={() => check.mutateAsync()}
        open={editing.open}
        organization={organization}
      />
      <RemoveDomainDialog
        domain={domain}
        finalFocus={menuButton}
        key={removing.key}
        onExited={removing.handleExited}
        onOpenChange={removing.handleOpenChange}
        onRemoved={() =>
          // WARNING: the page, and the ⋯ button focus would go back to, leave with the domain, so focus moves to Domains' page area.
          navigate({
            search: returnToCampaign === undefined ? {} : { returnToCampaign },
            to: "/domains",
          }).then(() => document.querySelector<HTMLElement>("#main")?.focus())
        }
        open={removing.open}
        organization={organization}
      />
    </PageFrame>
  );
};

/**
 * A Sending Domain's page: the DNS records it needs, in three steps that
 * fill in as checks find them, checked once it's added and every minute
 * while it isn't ready. Waits for the domains and the connections, and
 * draws once.
 */
export const DomainPage = ({
  domainConnectError,
  domainConnectState,
  onClearDomainConnectSearch,
  onDomainConnectRedirect,
  organization,
  returnToCampaign,
  sendingDomainId,
}: {
  domainConnectError?: string;
  domainConnectState?: string;
  onClearDomainConnectSearch?: () => void;
  onDomainConnectRedirect?: (url: string) => void;
  organization: Organization;
  returnToCampaign?: CampaignId;
  sendingDomainId: SendingDomainId;
}) => {
  const domains = useSendingDomains(organization.id);
  const connections = useProviderConnections(organization.id);
  const instanceStatus = useInstanceStatus();

  if (
    loadingFirstTime(domains) ||
    loadingFirstTime(connections) ||
    loadingFirstTime(instanceStatus)
  ) {
    return <PageAreaLoading label="Loading the domain" />;
  }

  const domain = domains.data?.find(
    (candidate) => candidate.id === sendingDomainId
  );

  if (domains.data === undefined || connections.data === undefined) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            crumbs={CRUMBS}
            description="The DNS records a domain needs, and what its last check found."
            title="Domain"
          />
          <TableRegion label="Domain">
            <LoadFailed
              onRetry={() => {
                for (const query of [domains, connections]) {
                  if (query.isError) {
                    query.refetch();
                  }
                }
              }}
              retrying={domains.isFetching || connections.isFetching}
              title="This domain didn’t load"
            />
          </TableRegion>
        </div>
      </PageFrame>
    );
  }

  if (domain === undefined) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            crumbs={CRUMBS}
            description="The DNS records a domain needs, and what its last check found."
            title="Domain"
          />
          <NotHere organization={organization} />
        </div>
      </PageFrame>
    );
  }

  return (
    <DomainView
      connections={connections.data}
      // WARNING: a check's error belongs to its domain; moving to another domain starts a fresh view, so it doesn't carry over.
      key={domain.id}
      domain={domain}
      domainConnectEnabled={instanceStatus.data?.domainConnectEnabled === true}
      domainConnectError={domainConnectError}
      domainConnectState={domainConnectState}
      onClearDomainConnectSearch={onClearDomainConnectSearch}
      onDomainConnectRedirect={onDomainConnectRedirect}
      organization={organization}
      returnToCampaign={returnToCampaign}
      trackingCnameTarget={configuredTrackingTarget(instanceStatus.data)}
    />
  );
};
